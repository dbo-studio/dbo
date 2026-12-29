package serviceAi

import (
	"context"
	"fmt"
	"github.com/dbo-studio/dbo/pkg/helper"
	"github.com/dbo-studio/dbo/pkg/permission"
	"time"

	"github.com/dbo-studio/dbo/internal/app/dto"
	"github.com/dbo-studio/dbo/internal/database"
	databaseContract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/dbo-studio/dbo/internal/model"
	aiProvider "github.com/dbo-studio/dbo/internal/service/ai/provider"
	serviceDbtools "github.com/dbo-studio/dbo/internal/service/dbtools"
	"github.com/dbo-studio/dbo/pkg/apperror"
)

func (s *AiServiceImpl) Complete(ctx context.Context, req *dto.AiInlineCompleteRequest) (*dto.AiInlineCompleteResponse, error) {
	if err := helper.RequirePermission(ctx, permission.AiUse); err != nil {
		return nil, err
	}

	if err := ctx.Err(); err != nil {
		return nil, apperror.QueryCanceled()
	}

	provider, dbProvider, err := s.createProvider(ctx, nil)
	if err != nil {
		return nil, err
	}

	if err := ctx.Err(); err != nil {
		return nil, apperror.QueryCanceled()
	}

	cacheKey := s.generateCompletionKey(ctx, req, dbProvider)
	if cachedResponse, found := s.getCompletionResponse(ctx, cacheKey); found {
		return cachedResponse, nil
	}

	conn, err := s.connectionRepo.Find(ctx, req.ConnectionID)
	if err != nil {
		return nil, apperror.NotFound(apperror.ErrConnectionNotFound)
	}

	var contextStr string

	if databaseContract.IsNoSQL(conn.ConnectionType) {
		// MongoDB and Redis have no SQL schema; the model gets the container list instead.
		nosqlRepo, err := database.NewNoSQLRepository(ctx, conn, s.cm)
		if err != nil {
			return nil, err
		}

		contextStr, _ = serviceDbtools.ListContainers(ctx, nosqlRepo)
	} else {
		repo, err := database.NewAIContextRepository(ctx, conn, s.cm)
		if err != nil {
			return nil, err
		}

		if err := ctx.Err(); err != nil {
			return nil, apperror.QueryCanceled()
		}

		contextStr = repo.AiCompleteContext(ctx, toAICompleteInput(req))
	}

	if err := ctx.Err(); err != nil {
		return nil, apperror.QueryCanceled()
	}

	completeModel := dbProvider.CompletionModel
	if completeModel == "" {
		completeModel = dbProvider.Model
	}

	providerReq := &aiProvider.CompletionRequest{
		Prompt:  req.ContextOpts.Prompt,
		Suffix:  req.ContextOpts.Suffix,
		Model:   completeModel,
		Context: contextStr,
		Engine:  conn.ConnectionType,
	}

	startedAt := time.Now()

	providerResp, err := provider.Complete(ctx, providerReq)
	if err != nil {
		if isRequestCanceled(ctx, err) {
			return nil, apperror.QueryCanceled()
		}

		s.logger.Error(fmt.Sprintf("AI Complete error: %v", err))

		return nil, err
	}

	s.recordUsage(ctx, dbProvider.Type, completeModel, "", model.AiUsageKindCompletion, providerResp.Usage, time.Since(startedAt))

	response := &dto.AiInlineCompleteResponse{
		Completion: providerResp.Completion,
	}

	if providerResp.Completion != "" {
		err := s.setCompletionResponse(ctx, cacheKey, response, 5*time.Minute)
		if err != nil {
			s.logger.Error(err)
		}
	}

	return response, nil
}
