package aiProvider

import (
	"context"
	"fmt"

	"github.com/dbo-studio/dbo/internal/model"
)

func NewAnthropicProvider(ctx context.Context, provider *model.AiProvider) (IAiProvider, error) {
	if provider.APIKey == nil || *provider.APIKey == "" || provider.URL == "" {
		return nil, fmt.Errorf("anthropic api key and url are required")
	}

	return &BaseProvider{client: newClient(ctx, provider, requestTimeout(provider.Timeout))}, nil
}
