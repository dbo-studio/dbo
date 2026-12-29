package serviceAi

import (
	"context"
	"crypto/sha1"
	"fmt"
	"time"

	"github.com/dbo-studio/dbo/internal/app/dto"
	"github.com/dbo-studio/dbo/internal/model"
	"github.com/dbo-studio/dbo/pkg/cache"
	"github.com/dbo-studio/dbo/pkg/helper"
)

func (cm *AiServiceImpl) getCompletionResponse(ctx context.Context, key string) (*dto.AiInlineCompleteResponse, bool) {
	var response *dto.AiInlineCompleteResponse

	err := cm.cache.Get(ctx, key, &response)
	if err != nil {
		return nil, false
	}

	if response == nil {
		return nil, false
	}

	return response, true
}

func (cm *AiServiceImpl) setCompletionResponse(ctx context.Context, key string, response *dto.AiInlineCompleteResponse, ttl time.Duration) error {
	return cm.cache.Set(ctx, key, response, &ttl)
}

func (cm *AiServiceImpl) generateCompletionKey(ctx context.Context, req *dto.AiInlineCompleteRequest, provider *model.AiProvider) string {
	var keyBuilder string

	keyBuilder += fmt.Sprintf("model:%d/%s/%s|", provider.ID, provider.Model, provider.CompletionModel)

	if req.ContextOpts.Database != nil {
		keyBuilder += fmt.Sprintf("db:%s|", *req.ContextOpts.Database)
	}

	if req.ContextOpts.Schema != nil {
		keyBuilder += fmt.Sprintf("schema:%s|", *req.ContextOpts.Schema)
	}

	keyBuilder += fmt.Sprintf("prompt:%s|", req.ContextOpts.Prompt)
	if req.ContextOpts.Suffix != nil {
		keyBuilder += fmt.Sprintf("suffix:%s|", *req.ContextOpts.Suffix)
	}

	hash := sha1.Sum([]byte(keyBuilder))

	return cache.AICompleteKey(helper.CtxOwnerID(ctx), uint(req.ConnectionID), fmt.Sprintf("%x", hash))
}
