package aiProvider

import (
	"context"
	"errors"
	"strings"

	"github.com/dbo-studio/dbo/internal/model"
	aiLocalAgent "github.com/dbo-studio/dbo/internal/service/ai/local_agent"
)

var ErrLocalAgentNoCompletion = errors.New("inline completion needs an API provider; local agents only chat")

const localAgentTools = `Tools: use only the tools of the MCP server named "dbo". They are DBO Studio's tools for this connection. ` +
	`Do not read or write files and do not run shell commands.`

// LocalAgentProvider chats through a coding agent installed on this computer. The agent runs its own tool loop and
// reaches the turn's tools over MCP (ChatRequest.McpURL), so StreamChatWithTools never returns tool calls.
type LocalAgentProvider struct {
	BaseProvider
	provider *model.AiProvider
}

func NewLocalAgentProvider(provider *model.AiProvider) IAiProvider {
	return &LocalAgentProvider{provider: provider}
}

func (p *LocalAgentProvider) Chat(ctx context.Context, req *ChatRequest) (*ChatResponse, error) {
	return p.StreamChat(ctx, req, func(StreamEvent) error { return nil })
}

func (p *LocalAgentProvider) StreamChat(ctx context.Context, req *ChatRequest, cb StreamChatCallback) (*ChatResponse, error) {
	ctx, cancel := context.WithTimeout(ctx, requestTimeout(p.provider.Timeout))
	defer cancel()

	started := false

	answer, usage, err := aiLocalAgent.Stream(ctx, p.provider.Type, aiLocalAgent.Run{
		Command:  p.provider.URL,
		Model:    req.Model,
		Effort:   req.Effort,
		Prompt:   p.prompt(req),
		McpURL:   req.McpURL,
		McpToken: req.McpToken,
	}, func(chunk string) error {
		if !started {
			started = true

			if err := cb(StreamEvent{Type: "block_start", BlockType: "explanation"}); err != nil {
				return err
			}
		}

		return cb(StreamEvent{Type: "content_delta", Content: chunk})
	})
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) {
			return nil, ErrRequestTooLong
		}

		return nil, err
	}

	if started {
		if err := cb(StreamEvent{Type: "block_end"}); err != nil {
			return nil, err
		}
	}

	tokenUsage := TokenUsage{
		InputTokens:     usage.InputTokens,
		OutputTokens:    usage.OutputTokens,
		CachedTokens:    usage.CachedTokens,
		ReasoningTokens: usage.ReasoningTokens,
		TotalTokens:     usage.TotalTokens,
		CostUSD:         usage.CostUSD,
		Estimated:       usage.Estimated,
	}

	if answer == "" {
		return &ChatResponse{
			Role:     model.AiChatMessageRoleAssistant,
			Type:     model.AiChatMessageTypeExplanation,
			Language: model.AiChatMessageLanguageText,
			Usage:    tokenUsage,
		}, nil
	}

	resp, err := p.convertToStructuredResponse(answer, model.AiChatMessageRoleAssistant)
	if resp != nil {
		resp.Usage = tokenUsage
	}

	return resp, err
}

func (p *LocalAgentProvider) StreamChatWithTools(ctx context.Context, req *ChatRequest, cb StreamChatCallback) (*ChatResponse, []ToolCall, error) {
	resp, err := p.StreamChat(ctx, req, cb)
	return resp, nil, err
}

func (p *LocalAgentProvider) Complete(context.Context, *CompletionRequest) (*CompletionResponse, error) {
	return nil, ErrLocalAgentNoCompletion
}

// prompt puts the system prompt and the conversation into the one message an agent CLI takes.
func (p *LocalAgentProvider) prompt(req *ChatRequest) string {
	var sb strings.Builder

	sb.WriteString(p.buildSystemPrompt(req))

	if req.McpURL != "" {
		sb.WriteString("\n\n" + localAgentTools)
	}

	if len(req.Messages) > 1 {
		sb.WriteString("\n\nConversation so far:\n")

		for _, msg := range req.Messages[:len(req.Messages)-1] {
			sb.WriteString(string(msg.Role) + ": " + msg.Content + "\n")
		}
	}

	if len(req.Messages) > 0 {
		sb.WriteString("\n\nThe user's message:\n" + req.Messages[len(req.Messages)-1].Content + "\n")
	}

	return sb.String()
}
