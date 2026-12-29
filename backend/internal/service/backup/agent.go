package serviceBackup

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/dbo-studio/dbo/internal/app/dto"
	databaseContract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/dbo-studio/dbo/internal/model"
	"github.com/goccy/go-json"
	"github.com/samber/lo"
)

// maxListedBackups bounds what an agent's list_backups returns.
const maxListedBackups = 30

// ListForAgent is the newest backups as the JSON both the chat agent and MCP clients read.
func ListForAgent(ctx context.Context, backups IBackupService, req *dto.BackupHistoryRequest) (string, error) {
	items, err := backups.History(ctx, req)
	if err != nil {
		return "", err
	}

	type backup struct {
		ID           uint      `json:"id"`
		ConnectionID uint      `json:"connection_id"`
		Database     string    `json:"database,omitempty"`
		Schema       string    `json:"schema,omitempty"`
		Driver       string    `json:"driver"`
		Status       string    `json:"status"`
		FileName     string    `json:"file_name"`
		Size         int64     `json:"size"`
		Encrypted    bool      `json:"encrypted,omitempty"`
		Note         string    `json:"note,omitempty"`
		StartedAt    time.Time `json:"started_at"`
	}

	encoded, err := json.Marshal(lo.Map(lo.Slice(items, 0, maxListedBackups), func(item dto.BackupArtifactResponse, _ int) backup {
		return backup{
			ID: item.ID, ConnectionID: item.ConnectionID, Database: item.Database, Schema: item.Schema, Driver: item.Driver,
			Status: item.Status, FileName: item.FileName, Size: item.Size, Encrypted: item.Encrypted, Note: item.Note, StartedAt: item.StartedAt,
		}
	}))

	return string(encoded), err
}

// CompletedForAgent finds one of the user's backups that finished.
func CompletedForAgent(ctx context.Context, backups IBackupService, id uint) (*dto.BackupArtifactResponse, error) {
	items, err := backups.History(ctx, &dto.BackupHistoryRequest{})
	if err != nil {
		return nil, err
	}

	artifact, found := lo.Find(items, func(item dto.BackupArtifactResponse) bool { return item.ID == id })
	if !found {
		return nil, fmt.Errorf("backup %d not found; call list_backups", id)
	}

	if artifact.Status != string(model.BackupStatusCompleted) {
		return nil, fmt.Errorf("backup %d is %s; only a completed backup can be used", id, artifact.Status)
	}

	return &artifact, nil
}

// AgentMayOverwrite keeps restores and copies off connections whose agent level forbids schema changes.
func AgentMayOverwrite(conn *model.Connection) error {
	if conn.AgentTier == model.AgentTierReadOnly || conn.AgentTier == model.AgentTierDataWrite {
		return fmt.Errorf("the agent level of %q does not allow overwriting it; the user can restore from the Backup page", conn.Name)
	}

	return nil
}

// OverwriteTarget is the database and schema a restore into conn overwrites.
func OverwriteTarget(conn *model.Connection, database, schema string) (string, string) {
	// SQLite has no database name: a restore into it confirms with the connection name, as on the Backup page.
	if conn.ConnectionType == databaseContract.Sqlite {
		database = conn.Name
	}

	if !databaseContract.IsPostgresFamily(conn.ConnectionType) {
		schema = ""
	}

	return strings.TrimSpace(database), strings.TrimSpace(schema)
}
