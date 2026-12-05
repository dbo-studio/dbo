package model

import "time"

type McpSettings struct {
	ID        uint   `gorm:"primaryKey,autoIncrement"`
	OwnerID   string `gorm:"index;default:'desktop'"`
	Enabled   bool   `gorm:"default:false"`
	Port      int    `gorm:"default:5001"`
	TokenHash *string
	TokenEnc  *string
	// Token is the plaintext, never persisted; the repo fills it from TokenEnc.
	Token               string `gorm:"-"`
	DefaultConnectionID *uint
	CreatedAt           *time.Time `gorm:"autoCreateTime"`
	UpdatedAt           *time.Time `gorm:"autoUpdateTime"`
}
