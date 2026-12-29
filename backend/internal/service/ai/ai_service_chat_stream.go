package serviceAi

import (
	"context"
	"fmt"
	"github.com/dbo-studio/dbo/pkg/helper"
	"github.com/dbo-studio/dbo/pkg/permission"
	"time"

	"github.com/dbo-studio/dbo/internal/app/dto"
	databaseContract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/dbo-studio/dbo/internal/model"
	aiProvider "github.com/dbo-studio/dbo/internal/service/ai/provider"
	serviceDbtools "github.com/dbo-studio/dbo/internal/service/dbtools"
	"github.com/dbo-studio/dbo/pkg/apperror"
	"github.com/goccy/go-json"
	"github.com/samber/lo"
)

func (s *AiServiceImpl) ChatStream(ctx context.Context, req *dto.AiChatRequest, emit func([]byte) error) error {
	if err := helper.RequirePermission(ctx, permission.AiUse); err != nil {
		return err
	}

	emitEvent := func(event aiProvider.StreamEvent) error {
		data, err := json.Marshal(event)
		if err != nil {
			return err
		}

		return emit(data)
	}

	provider, dbProvider, err := s.createProvider(ctx, req)
	if err != nil {
		return err
	}

	chat, err := s.findChat(ctx, req)
	if err != nil {
		return err
	}

	conn, err := s.connectionRepo.Find(ctx, req.ConnectionID)
	if err != nil {
		return apperror.NotFound(apperror.ErrConnectionNotFound)
	}

	// The connection's agent level is the ceiling: a read-only connection always runs in Ask.
	req.AgentTier = string(conn.AgentTier)
	if conn.AgentTier == model.AgentTierReadOnly {
		req.Mode = dto.AiChatModeAsk
	}

	// MongoDB and Redis have their own tool set; a read-only connection already runs in Ask above.
	req.NoSQL = databaseContract.IsNoSQL(conn.ConnectionType)
	req.Redis = databaseContract.IsRedisFamily(conn.ConnectionType)

	if err := emitEvent(aiProvider.StreamEvent{
		Type:  "status",
		Label: "Building schema context...",
	}); err != nil {
		return err
	}

	contextStr, err := s.aiContext(ctx, conn, req)
	if err != nil {
		return apperror.InternalServerError(err)
	}

	s.saveChatContext(ctx, chat.ID, req.ContextOpts)

	if err := s.updateChatTitle(ctx, chat, req.Message); err != nil {
		return err
	}

	repeated := req.Regenerate && forgetLastTurn(chat, req.Message)

	// A summary would start the local agent once more before the turn; it sees the recent messages instead.
	local := model.IsLocalAgent(dbProvider.Type)
	if !local {
		s.refreshSummary(ctx, provider, dbProvider, chat)
	}

	chat.Messages = append(chat.Messages, model.AiChatMessage{
		Role:    model.AiChatMessageRoleUser,
		Content: req.Message,
	})

	providerReq := buildProviderChatRequest(chat, dbProvider.Model, contextStr, req, conn.ConnectionType)
	providerReq.Effort = dbProvider.ReasoningEffort

	providerReq.Tools = serviceDbtools.ChatTools(req.AgentMode(), req.AgentTier)
	if req.NoSQL {
		providerReq.Tools = serviceDbtools.NoSQLChatTools(req.AgentMode(), req.AgentTier, !req.Redis)
	}

	providerReq.ModeInstructions = s.modeInstructions(ctx, chat.ID, req)

	if err := emitEvent(aiProvider.StreamEvent{
		Type:  "status",
		Label: "Thinking...",
	}); err != nil {
		return err
	}

	run := s.runAgentLoop
	if local {
		run = s.runLocalAgent
	}

	startedAt := time.Now()

	providerResp, traces, providerErr := run(ctx, provider, providerReq, chat.ID, req, emitEvent)
	if providerResp != nil {
		s.recordUsage(ctx, dbProvider.Type, dbProvider.Model, dbProvider.ReasoningEffort, model.AiUsageKindChat, providerResp.Usage, time.Since(startedAt))
	}

	// Persist even when the user stopped the turn so the tool cards and any
	// pending diagram proposal survive a reload.
	persistedResp := providerResp
	if providerErr != nil {
		persistedResp = nil
	}

	if saveErr := s.saveChatMessages(context.WithoutCancel(ctx), chat, lo.Ternary(repeated, "", req.Message), traces, persistedResp, dbProvider.Model); saveErr != nil {
		s.logger.Error(fmt.Sprintf("Failed to save chat messages: %v", saveErr))
	}

	if providerErr != nil {
		return aiProvider.ProviderError(providerErr)
	}

	response := &dto.AiChatResponse{
		ChatID: chat.ID,
		Title:  chat.Title,
	}

	for _, trace := range traces {
		response.Messages = append(response.Messages, dto.AiMessage{
			Role:      string(trace.Role),
			Content:   trace.Content,
			Type:      string(trace.Type),
			Language:  string(trace.Language),
			CreatedAt: time.Now().Format("2006-01-02 15:04:05"),
			Model:     dbProvider.Model,
		})
	}

	if len(providerResp.Contents) == 0 {
		response.Messages = append(response.Messages, dto.AiMessage{
			Role:      string(providerResp.Role),
			Content:   providerResp.Content,
			Type:      string(providerResp.Type),
			Language:  string(providerResp.Language),
			CreatedAt: time.Now().Format("2006-01-02 15:04:05"),
			Model:     dbProvider.Model,
		})
	}

	for _, content := range providerResp.Contents {
		response.Messages = append(response.Messages, dto.AiMessage{
			Role:      string(providerResp.Role),
			Content:   content.Content,
			Type:      string(content.Type),
			Language:  string(content.Language),
			CreatedAt: time.Now().Format("2006-01-02 15:04:05"),
			Model:     dbProvider.Model,
		})
	}

	donePayload, err := json.Marshal(map[string]any{
		"type":     "done",
		"chatId":   response.ChatID,
		"title":    response.Title,
		"messages": response.Messages,
	})
	if err != nil {
		return err
	}

	return emit(donePayload)
}
