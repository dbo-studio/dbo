package dto

type (
	AiProviderListResponse struct {
		Items []AiProvider
	}
)

type (
	AiProvider struct {
		ID              uint     `json:"id"`
		Type            string   `json:"type"`
		APIKey          *string  `json:"apiKey"`
		URL             string   `json:"url"`
		Timeout         int      `json:"timeout"`
		Models          []string `json:"models"`
		IsActive        bool     `json:"isActive"`
		Model           string   `json:"model"`
		CompletionModel string   `json:"completionModel"`
		ReasoningEffort string   `json:"reasoningEffort"`
		LastUsedAt      string   `json:"lastUsedAt"`
		// Installed is set for a local agent: whether its command is found on this computer.
		Installed *bool `json:"installed,omitempty"`
	}
)
