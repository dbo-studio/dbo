package model

// "*" represents the connection team. Individual roles override the team role.
type ReportCollection struct {
	ID           uint              `json:"id"`
	ConnectionID uint              `json:"connectionId"`
	OwnerID      string            `json:"-"`
	ParentID     uint              `json:"parentId"`
	Name         string            `json:"name"`
	Grants       map[string]string `gorm:"serializer:json" json:"grants,omitempty"`
	Owned        bool              `gorm:"-" json:"owned"`
}
