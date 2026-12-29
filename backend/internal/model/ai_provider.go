package model

import "time"

type AiProvider struct {
	ID                     uint           `gorm:"primaryKey,autoIncrement"`
	OwnerID                string         `gorm:"column:owner_id;index;not null;default:desktop"`
	Type                   AIProviderType `gorm:"size:64;not null"`
	URL                    string         `gorm:"size:255"`
	APIKey                 *string        `gorm:"size:2048"`
	Timeout                int
	Models                 []string `gorm:"type:json;serializer:json"`
	IsActive               bool     `gorm:"default:false"`
	Model                  string   `gorm:"size:50"`
	CompletionModel        string   `gorm:"size:255"`
	ReasoningEffort        string   `gorm:"size:32;not null;default:''"`
	LastModelListUpdatedAt *time.Time
	LastUsedAt             time.Time
	CreatedAt              *time.Time `gorm:"autoCreateTime"`
	UpdatedAt              *time.Time `gorm:"autoUpdateTime"`
}

type AIProviderType string

const (
	AIProviderTypeOpenAI    AIProviderType = "openai"
	AIProviderTypeAnthropic AIProviderType = "anthropic"
	AIProviderTypeGemini    AIProviderType = "gemini"
	AIProviderTypeOllama    AIProviderType = "ollama"

	// Local agents are coding agents installed on the user's computer; URL holds the command that starts one.
	AIProviderTypeClaudeCode AIProviderType = "claude_code"
	AIProviderTypeCodex      AIProviderType = "codex"
	AIProviderTypeGrokBuild  AIProviderType = "grok_build"
	AIProviderTypePi         AIProviderType = "pi"
	AIProviderTypeOpencode   AIProviderType = "opencode"
	AIProviderTypeHermes     AIProviderType = "hermes"
)

// IsLocalAgent reports whether t runs an agent installed on this computer instead of calling an API.
func IsLocalAgent(t AIProviderType) bool {
	switch t {
	case AIProviderTypeClaudeCode, AIProviderTypeCodex, AIProviderTypeGrokBuild, AIProviderTypePi, AIProviderTypeOpencode, AIProviderTypeHermes:
		return true
	default:
		return false
	}
}

// RequiresAPIKey is false for Ollama, OpenAI-compatible local servers and local agents.
func RequiresAPIKey(t AIProviderType) bool {
	return t != AIProviderTypeOllama && t != AIProviderTypeOpenAI && !IsLocalAgent(t)
}
