package serviceAiProvider

import (
	"strings"

	"github.com/dbo-studio/dbo/internal/app/dto"
	"github.com/dbo-studio/dbo/internal/model"
	aiLocalAgent "github.com/dbo-studio/dbo/internal/service/ai/local_agent"
	"github.com/samber/lo"
)

func aiProviderDetailModelToResponse(aiProvider *model.AiProvider) *dto.AiProviderDetailResponse {
	return &dto.AiProviderDetailResponse{
		AiProvider: aiProviderModelToDto(aiProvider),
	}
}

func aiProviderListModelToResponse(aiProviders *[]model.AiProvider) *dto.AiProviderListResponse {
	data := make([]dto.AiProvider, 0)
	for _, aiProvider := range *aiProviders {
		data = append(data, aiProviderModelToDto(&aiProvider))
	}

	return &dto.AiProviderListResponse{
		Items: data,
	}
}

func aiProviderModelToDto(aiProvider *model.AiProvider) dto.AiProvider {
	if len(aiProvider.Models) == 0 {
		aiProvider.Models = make([]string, 0)
	}

	item := dto.AiProvider{
		ID:              aiProvider.ID,
		Type:            string(aiProvider.Type),
		URL:             aiProvider.URL,
		APIKey:          maskAPIKey(aiProvider.APIKey),
		Timeout:         aiProvider.Timeout,
		Models:          aiProvider.Models,
		Model:           aiProvider.Model,
		CompletionModel: aiProvider.CompletionModel,
		ReasoningEffort: aiProvider.ReasoningEffort,
		IsActive:        aiProvider.IsActive,
		LastUsedAt:      aiProvider.LastUsedAt.Format("2006-01-02 15:04:05"),
	}

	if model.IsLocalAgent(aiProvider.Type) {
		_, err := aiLocalAgent.Resolve(aiProvider.URL)
		item.Installed = lo.ToPtr(err == nil)
	}

	return item
}

// maskAPIKey hides the stored key: the API never returns provider secrets to
// the client. The mask is sent back verbatim on update to keep the key intact.
func maskAPIKey(key *string) *string {
	if key == nil || *key == "" {
		return nil
	}

	value := "****"

	return &value
}

func isMaskedAPIKey(key string) bool {
	return strings.HasPrefix(key, "****")
}
