package aiProvider

import (
	"context"
	"fmt"

	"github.com/dbo-studio/dbo/internal/model"
)

func NewOllamaProvider(ctx context.Context, provider *model.AiProvider) (IAiProvider, error) {
	if provider.URL == "" {
		return nil, fmt.Errorf("ollama url is required")
	}

	return &BaseProvider{client: newClient(ctx, provider, requestTimeout(provider.Timeout))}, nil
}
