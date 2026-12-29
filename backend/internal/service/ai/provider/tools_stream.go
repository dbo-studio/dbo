package aiProvider

import (
	"context"
	"strings"
	"time"

	"github.com/dbo-studio/dbo/internal/model"
	"github.com/dbo-studio/dbo/pkg/apperror"
	"github.com/openai/openai-go/v2"
)

func (p *BaseProvider) StreamChatWithTools(
	ctx context.Context,
	req *ChatRequest,
	cb StreamChatCallback,
) (*ChatResponse, []ToolCall, error) {
	messages := p.buildChatCompletionMessages(req)

	params := openai.ChatCompletionNewParams{
		Messages:      messages,
		Model:         req.Model,
		StreamOptions: openai.ChatCompletionStreamOptionsParam{IncludeUsage: openai.Bool(true)},
	}
	applyReasoningEffort(&params, req.Effort)

	if len(req.Tools) > 0 {
		params.Tools = req.Tools
	}

	stream := p.client.Chat.Completions.NewStreaming(ctx, params)
	if stream.Err() != nil {
		return nil, nil, apperror.InternalServerError(stream.Err())
	}

	var (
		contentBuilder strings.Builder
		usage          TokenUsage
	)

	answeringStarted := false
	accumulator := openai.ChatCompletionAccumulator{}
	thinkingStart := time.Now()
	reasoningState := newStreamReasoningState(
		func() error {
			thinkingStart = time.Now()
			return cb(StreamEvent{Type: "thinking_start"})
		},
		func(content string) error {
			return cb(StreamEvent{Type: "thinking_delta", Content: content})
		},
		func() error {
			durationMs := time.Since(thinkingStart).Milliseconds()
			return cb(StreamEvent{Type: "thinking_end", DurationMs: durationMs})
		},
	)

	for stream.Next() {
		select {
		case <-ctx.Done():
			stream.Close()
			return nil, nil, ctx.Err()
		default:
		}

		chunk := stream.Current()
		if chunk.Usage.TotalTokens > 0 || chunk.Usage.PromptTokens > 0 || chunk.Usage.CompletionTokens > 0 {
			usage = usageFromOpenAI(chunk.Usage)
		}

		if len(chunk.Choices) == 0 {
			continue
		}

		accumulator.AddChunk(chunk)

		delta := chunk.Choices[0].Delta
		if err := reasoningState.processReasoningField(delta.RawJSON()); err != nil {
			stream.Close()
			return nil, nil, err
		}

		if delta.Content != "" {
			answer, err := reasoningState.processContentField(delta.Content)
			if err != nil {
				stream.Close()
				return nil, nil, err
			}

			leaked := stripToolCallLeak(answer)
			if leaked == "" {
				continue
			}

			if !answeringStarted {
				answeringStarted = true

				if err := cb(StreamEvent{Type: "block_start", BlockType: "explanation"}); err != nil {
					stream.Close()
					return nil, nil, err
				}
			}

			contentBuilder.WriteString(leaked)

			if err := cb(StreamEvent{Type: "content_delta", Content: leaked}); err != nil {
				stream.Close()
				return nil, nil, err
			}
		}
	}

	stream.Close()

	if stream.Err() != nil {
		return nil, nil, apperror.InternalServerError(stream.Err())
	}

	if err := reasoningState.finish(); err != nil {
		return nil, nil, err
	}

	// Some OpenAI-compatible hosts (Qwen via AvalAI) send the calls and then
	// finish with "stop" or an empty reason. The calls are still the turn.
	var toolCalls []ToolCall

	if len(accumulator.Choices) > 0 {
		for _, tc := range accumulator.Choices[0].Message.ToolCalls {
			if tc.Function.Name == "" {
				continue
			}

			toolCalls = append(toolCalls, ToolCall{
				ID:        tc.ID,
				Name:      tc.Function.Name,
				Arguments: tc.Function.Arguments,
			})
		}
	}

	if usage.TotalTokens == 0 && (len(req.Context) > 0 || contentBuilder.Len() > 0 || len(toolCalls) > 0) {
		promptLen := len(req.Context)
		for _, m := range req.Messages {
			promptLen += len(m.Content)
		}

		outLen := contentBuilder.Len()
		for _, tc := range toolCalls {
			outLen += len(tc.Name) + len(tc.Arguments)
		}

		usage = estimateUsage(promptLen, outLen)
	}

	if len(toolCalls) > 0 {
		return &ChatResponse{
			Role:     model.AiChatMessageRoleAssistant,
			Content:  "",
			Type:     model.AiChatMessageTypeExplanation,
			Language: model.AiChatMessageLanguageText,
			Usage:    usage,
		}, toolCalls, nil
	}

	if answeringStarted {
		if err := cb(StreamEvent{Type: "block_end"}); err != nil {
			return nil, nil, err
		}
	}

	fullContent := strings.TrimSpace(stripToolCallLeak(contentBuilder.String()))
	if fullContent == "" {
		return &ChatResponse{
			Role:     model.AiChatMessageRoleAssistant,
			Content:  "",
			Type:     model.AiChatMessageTypeExplanation,
			Language: model.AiChatMessageLanguageText,
			Usage:    usage,
		}, nil, nil
	}

	resp, err := p.convertToStructuredResponse(fullContent, model.AiChatMessageRoleAssistant)
	if resp != nil {
		resp.Usage = usage
	}

	return resp, nil, err
}
