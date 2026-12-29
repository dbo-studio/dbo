package dto

import (
	"github.com/invopop/validation"
)

type (
	AiProviderUpdateRequest struct {
		URL             *string   `json:"url"`
		APIKey          *string   `json:"apiKey"`
		Timeout         *int      `json:"timeout"`
		IsActive        *bool     `json:"isActive"`
		Model           *string   `json:"model"`
		CompletionModel *string   `json:"completionModel"`
		ReasoningEffort *string   `json:"reasoningEffort"`
		Models          *[]string `json:"models"`
	}
)

func (req AiProviderUpdateRequest) Validate() error {
	return validation.ValidateStruct(&req,
		validation.Field(&req.URL, validation.Length(1, 255)),
		validation.Field(&req.APIKey, validation.Length(0, 2048)),
		validation.Field(&req.Timeout, validation.Min(1), validation.Max(1000)),
		validation.Field(&req.ReasoningEffort, validation.In("", "low", "medium", "high", "xhigh")),
	)
}
