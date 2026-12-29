package serviceAiProvider

import (
	"context"
	"slices"
	"time"

	"github.com/dbo-studio/dbo/internal/app/dto"
	"github.com/dbo-studio/dbo/internal/model"
	aiLocalAgent "github.com/dbo-studio/dbo/internal/service/ai/local_agent"
	"github.com/dbo-studio/dbo/pkg/helper"
	"github.com/dbo-studio/dbo/pkg/permission"
	"github.com/samber/lo"
)

type AiProviderConfig struct {
	Type     model.AIProviderType
	URL      string
	Models   []string
	Model    string
	IsActive bool
	Timeout  int
}

var configs = []AiProviderConfig{
	{
		Type:     model.AIProviderTypeOpenAI,
		URL:      "https://api.openai.com/v1",
		Models:   []string{"gpt-4o", "gpt-4o-mini"},
		Model:    "gpt-4o",
		IsActive: false,
		Timeout:  300,
	},
	{
		Type:     model.AIProviderTypeAnthropic,
		URL:      "https://api.anthropic.com/v1",
		Models:   []string{"claude-sonnet-5-5"},
		Model:    "claude-sonnet-5-5",
		IsActive: false,
		Timeout:  300,
	},
	{
		Type:     model.AIProviderTypeGemini,
		URL:      "https://generativelanguage.googleapis.com/v1beta/openai",
		Models:   []string{"gemini-2.0-flash"},
		Model:    "gemini-2.0-flash",
		IsActive: false,
		Timeout:  300,
	},
	{
		Type:     model.AIProviderTypeOllama,
		URL:      "http://localhost:11434/v1",
		Models:   []string{"llama3.1"},
		Model:    "llama3.1",
		IsActive: false,
		Timeout:  300,
	},
}

// localAgentConfigs are the agents a desktop user can chat through; URL is the command that starts each one.
var localAgentConfigs = []AiProviderConfig{
	localAgentConfig(model.AIProviderTypeClaudeCode, "claude"),
	localAgentConfig(model.AIProviderTypeCodex, "codex"),
	localAgentConfig(model.AIProviderTypeGrokBuild, "grok"),
	localAgentConfig(model.AIProviderTypePi, "pi"),
	localAgentConfig(model.AIProviderTypeOpencode, "opencode"),
	localAgentConfig(model.AIProviderTypeHermes, "hermes"),
}

func localAgentConfig(t model.AIProviderType, command string) AiProviderConfig {
	return AiProviderConfig{Type: t, URL: command, Models: []string{aiLocalAgent.DefaultModel}, Model: aiLocalAgent.DefaultModel, Timeout: 600}
}

func (i *IAiProviderServiceImpl) Index(ctx context.Context) (*dto.AiProviderListResponse, error) {
	result, err := i.aiProviderRepo.Index(ctx)
	if err != nil {
		return nil, err
	}

	canLocalAgents := helper.HasPermission(ctx, permission.AiAgents)

	seed := configs
	if canLocalAgents {
		seed = append(slices.Clone(configs), localAgentConfigs...)
	}

	if len(result) < len(seed) {
		for _, config := range seed {
			provider := &model.AiProvider{
				Type:       config.Type,
				URL:        config.URL,
				Models:     config.Models,
				Timeout:    config.Timeout,
				Model:      config.Model,
				IsActive:   config.IsActive,
				LastUsedAt: time.Now(),
			}

			_, err := i.aiProviderRepo.CreateIfNotExists(ctx, provider)
			if err != nil {
				return nil, err
			}
		}
	}

	result, err = i.aiProviderRepo.Index(ctx)
	if err != nil {
		return nil, err
	}

	if !canLocalAgents {
		result = lo.Filter(result, func(item model.AiProvider, _ int) bool { return !model.IsLocalAgent(item.Type) })
	}

	return aiProviderListModelToResponse(&result), nil
}
