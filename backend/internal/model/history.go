package model

import (
	"time"
)

type History struct {
	ID           uint   `gorm:"primaryKey,autoIncrement"`
	OwnerID      string `gorm:"index;default:''"`
	ConnectionID uint
	Query        string     `gorm:"type:text"`
	IsSystem     bool       `gorm:"not null;default:false"`
	SourceFile   string     `gorm:"not null;default:''"`
	CreatedAt    *time.Time `gorm:"autoCreateTime"`
	Connection   Connection `gorm:"foreignKey:ConnectionID"`
}
