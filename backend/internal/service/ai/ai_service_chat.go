package serviceAi

import (
	"context"
	"fmt"
	"github.com/dbo-studio/dbo/pkg/helper"
	"github.com/dbo-studio/dbo/pkg/permission"
	"time"

	"github.com/dbo-studio/dbo/internal/app/dto"
	"github.com/dbo-studio/dbo/internal/model"
	aiProvider "github.com/dbo-studio/dbo/internal/service/ai/provider"
	"github.com/dbo-studio/dbo/pkg/apperror"
	"github.com/samber/lo"
)

func (s *AiServiceImpl) Chat(ctx context.Context, req *dto.AiChatRequest) (*dto.AiChatResponse, error) {
	if err := helper.RequirePermission(ctx, permission.AiUse); err != nil {
		return nil, err
	}

	provider, dbProvider, err := s.createProvider(ctx, req)
	if err != nil {
		return nil, err
	}

	chat, err := s.findChat(ctx, req)
	if err != nil {
		return nil, err
	}

	conn, err := s.connectionRepo.Find(ctx, req.ConnectionID)
	if err != nil {
		return nil, apperror.NotFound(apperror.ErrConnectionNotFound)
	}

	contextStr, err := s.aiContext(ctx, conn, req)
	if err != nil {
		return nil, apperror.InternalServerError(err)
	}

	if err := s.updateChatTitle(ctx, chat, req.Message); err != nil {
		return nil, err
	}

	repeated := req.Regenerate && forgetLastTurn(chat, req.Message)

	s.refreshSummary(ctx, provider, dbProvider, chat)

	chat.Messages = append(chat.Messages, model.AiChatMessage{
		Role:    model.AiChatMessageRoleUser,
		Content: req.Message,
	})

	providerReq := buildProviderChatRequest(chat, dbProvider.Model, contextStr, req, conn.ConnectionType)
	providerReq.Effort = dbProvider.ReasoningEffort

	startedAt := time.Now()

	providerResp, providerResErr := provider.Chat(ctx, providerReq)
	if providerResp != nil {
		s.recordUsage(ctx, dbProvider.Type, dbProvider.Model, dbProvider.ReasoningEffort, model.AiUsageKindChat, providerResp.Usage, time.Since(startedAt))
	}

	if err := s.saveChatMessages(ctx, chat, lo.Ternary(repeated, "", req.Message), nil, providerResp, dbProvider.Model); err != nil {
		s.logger.Error(fmt.Sprintf("Failed to save chat messages: %v", err))
	}

	if providerResErr != nil {
		return nil, aiProvider.ProviderError(providerResErr)
	}

	response := &dto.AiChatResponse{
		ChatID: chat.ID,
		Title:  chat.Title,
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

	return response, nil
}
