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

type CollectionTeam struct {
	ID           uint                   `json:"id"`
	ConnectionID uint                   `json:"connectionId"`
	OwnerID      string                 `json:"-"`
	Name         string                 `json:"name"`
	Members      []CollectionTeamMember `json:"members" gorm:"foreignKey:TeamID"`
}

type CollectionTeamMember struct {
	TeamID       uint   `gorm:"primaryKey" json:"-"`
	ConnectionID uint   `json:"-"`
	UserID       string `gorm:"primaryKey" json:"userId"`
}
