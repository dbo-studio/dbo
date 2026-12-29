package model

import "time"

type AiUsageKind string

const (
	AiUsageKindChat       AiUsageKind = "chat"
	AiUsageKindCompletion AiUsageKind = "completion"
	AiUsageKindSummary    AiUsageKind = "summary"
)

type AiUsageEvent struct {
	ID              uint        `gorm:"primaryKey,autoIncrement"`
	OwnerID         string      `gorm:"column:owner_id;index;not null;default:desktop"`
	ProviderType    string      `gorm:"size:64;not null"`
	Model           string      `gorm:"size:128;not null;default:''"`
	Effort          string      `gorm:"size:32;not null;default:''"`
	Kind            AiUsageKind `gorm:"size:32;not null;default:chat"`
	InputTokens     int64       `gorm:"not null;default:0"`
	OutputTokens    int64       `gorm:"not null;default:0"`
	CachedTokens    int64       `gorm:"not null;default:0"`
	ReasoningTokens int64       `gorm:"not null;default:0"`
	TotalTokens     int64       `gorm:"not null;default:0"`
	CostUSD         float64     `gorm:"not null;default:0"`
	DurationMs      int64       `gorm:"not null;default:0"`
	Estimated       bool        `gorm:"not null;default:false"`
	CreatedAt       time.Time   `gorm:"autoCreateTime"`
}

func (AiUsageEvent) TableName() string {
	return "ai_usage_events"
}
