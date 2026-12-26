package model

import "time"

// Dashboard is a named board of saved reports on one connection.
type Dashboard struct {
	Filters       []DashboardFilter       `gorm:"serializer:json;type:text"`
	ID            uint                    `gorm:"primaryKey,autoIncrement"`
	OwnerID       string                  `gorm:"index;not null;default:''"`
	ConnectionID  uint                    `gorm:"index;not null"`
	Name          string                  `gorm:"not null"`
	Cards         []DashboardCard         `gorm:"foreignKey:DashboardID;constraint:OnDelete:CASCADE"`
	Shares        []DashboardShare        `gorm:"foreignKey:DashboardID;constraint:OnDelete:CASCADE"`
	Subscriptions []DashboardSubscription `gorm:"foreignKey:DashboardID;constraint:OnDelete:CASCADE"`
	CreatedAt     *time.Time              `gorm:"autoCreateTime"`
	UpdatedAt     *time.Time              `gorm:"autoUpdateTime"`
}

// DashboardCard places a saved report on a board. Width is 1 (half) or 2 (full row).
type DashboardCard struct {
	X, Y, W, H  int
	ID          uint     `gorm:"primaryKey,autoIncrement"`
	DashboardID uint     `gorm:"index;not null"`
	QuestionID  uint     `gorm:"index;default:null"`
	Kind        string   `gorm:"not null;default:''"`
	Content     string   `gorm:"not null;default:''"`
	Position    int      `gorm:"not null"`
	Width       int      `gorm:"not null;default:1"`
	Question    Question `gorm:"foreignKey:QuestionID"`
}

// Nil filters preserve automatic name matching on existing dashboards. An empty list disables it.
type DashboardFilter struct {
	Name     string         `json:"name"`
	Type     string         `json:"type"`
	Default  string         `json:"default"`
	Required bool           `json:"required"`
	Targets  []FilterTarget `json:"targets"`
}

type FilterTarget struct {
	CardID uint   `json:"cardId"`
	Param  string `json:"param"`
}
