package model

import "time"

// CatalogLevel is one level of a connection's object tree: the names below ParentID ("" is the root), gzipped JSON.
type CatalogLevel struct {
	OwnerID      string `gorm:"primaryKey"`
	ConnectionID uint   `gorm:"primaryKey;autoIncrement:false"`
	ParentID     string `gorm:"primaryKey"`
	Payload      []byte
	ReadAt       time.Time
}

// CatalogState says how complete an owner's catalog of a connection is.
type CatalogState struct {
	OwnerID      string `gorm:"primaryKey"`
	ConnectionID uint   `gorm:"primaryKey;autoIncrement:false"`
	// Version grows with every write.
	Version int64
	// OptedIn: the user asked to index this connection. A production one is not indexed before that.
	OptedIn  bool
	TooLarge bool
	// Units is when each child of the root (a database, or a schema on SQL Server) was last read in full.
	Units  map[string]time.Time `gorm:"serializer:json"`
	Failed []string             `gorm:"serializer:json"`
	// CompletedAt is nil until one run got through the whole connection.
	CompletedAt *time.Time
}
