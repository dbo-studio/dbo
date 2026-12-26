package serviceAi

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/dbo-studio/dbo/internal/app/dto"
	contract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/dbo-studio/dbo/internal/model"
	aiProvider "github.com/dbo-studio/dbo/internal/service/ai/provider"
	serviceBackup "github.com/dbo-studio/dbo/internal/service/backup"
	serviceDbtools "github.com/dbo-studio/dbo/internal/service/dbtools"
	"github.com/goccy/go-json"
	"github.com/samber/lo"
)

const actionInstructions = `To back up, download, restore or copy databases of any of the user's connections: call list_connections to find a connection by name and list_backups to find a backup. ` +
	`create_backup runs at once (savePath also puts the file in a folder on the user's computer) and download_backup shows a download button. ` +
	`restore_backup and copy_database only propose: the user approves them on a card by typing the target database name. Never claim a restore or copy ran.`

// maxListedBackups bounds what list_backups returns.
const maxListedBackups = 30

type actionArgs struct {
	ConnectionID       int32  `json:"connectionId"`
	Database           string `json:"database"`
	Schema             string `json:"schema"`
	Compress           bool   `json:"compress"`
	SavePath           string `json:"savePath"`
	Note               string `json:"note"`
	BackupID           uint   `json:"backupId"`
	SourceConnectionID int32  `json:"sourceConnectionId"`
	SourceDatabase     string `json:"sourceDatabase"`
	SourceSchema       string `json:"sourceSchema"`
	TargetConnectionID int32  `json:"targetConnectionId"`
	TargetDatabase     string `json:"targetDatabase"`
	TargetSchema       string `json:"targetSchema"`
	CreateDatabase     bool   `json:"createDatabase"`
	SafetyBackup       *bool  `json:"safetyBackup"`
}

// runAction runs a backup, download, restore or copy tool. Backups and
// downloads happen now; a restore or copy only becomes a card the user approves.
func (s *AiServiceImpl) runAction(ctx context.Context, call aiProvider.ToolCall, toolCtx serviceDbtools.ToolContext) (string, *dto.AiAction, error) {
	if call.Name == serviceDbtools.ToolListConnections {
		out, err := s.toolRegistry.Execute(ctx, call.Name, map[string]any{}, toolCtx)
		return out, nil, err
	}

	var args actionArgs
	if call.Arguments != "" {
		if err := json.Unmarshal([]byte(call.Arguments), &args); err != nil {
			return "", nil, fmt.Errorf("invalid arguments: %w", err)
		}
	}

	switch call.Name {
	case serviceDbtools.ToolListBackups:
		out, err := s.listBackups(ctx, args.ConnectionID)
		return out, nil, err
	case serviceDbtools.ToolDownloadBackup:
		return s.downloadBackup(ctx, call.ID, args)
	case serviceDbtools.ToolCreateBackup:
		return s.createBackup(ctx, call.ID, args, toolCtx)
	case serviceDbtools.ToolRestoreBackup:
		return s.proposeRestore(ctx, call.ID, args, toolCtx)
	case serviceDbtools.ToolCopyDatabase:
		return s.proposeCopy(ctx, call.ID, args, toolCtx)
	}

	return "", nil, fmt.Errorf("unknown tool: %s", call.Name)
}

// actionEnd finds a connection of the user; id 0 is the chat's connection. With
// chatDefaults, the chat's database and schema fill what was left out.
func (s *AiServiceImpl) actionEnd(ctx context.Context, id int32, database, schema string, toolCtx serviceDbtools.ToolContext, chatDefaults bool) (*model.Connection, *dto.AiActionEnd, error) {
	if id == 0 {
		id = toolCtx.ConnectionID
	}

	conn, err := s.connectionRepo.Find(ctx, id)
	if err != nil {
		return nil, nil, fmt.Errorf("connection %d not found; call list_connections", id)
	}

	if chatDefaults && id == toolCtx.ConnectionID {
		database = lo.CoalesceOrEmpty(database, lo.FromPtr(toolCtx.Database))
		schema = lo.CoalesceOrEmpty(schema, lo.FromPtr(toolCtx.Schema))
	}

	// SQLite has no database name: a restore into it confirms with the connection name, as on the Backup page.
	if !chatDefaults && conn.ConnectionType == string(contract.Sqlite) {
		database = conn.Name
	}

	if !contract.IsPostgresFamily(conn.ConnectionType) {
		schema = ""
	}

	return conn, &dto.AiActionEnd{ConnectionID: id, ConnectionName: conn.Name, Database: strings.TrimSpace(database), Schema: strings.TrimSpace(schema)}, nil
}

// agentMayOverwrite keeps restores and copies off connections whose agent level forbids schema changes.
func agentMayOverwrite(conn *model.Connection) error {
	if conn.AgentTier == model.AgentTierReadOnly || conn.AgentTier == model.AgentTierDataWrite {
		return blockedError{fmt.Sprintf("the agent level of %q does not allow overwriting it; the user can restore from the Backup page", conn.Name)}
	}

	return nil
}

func describeEnd(end *dto.AiActionEnd) string {
	return fmt.Sprintf("%s on %q", lo.CoalesceOrEmpty(end.Database, "the default database"), end.ConnectionName)
}

func (s *AiServiceImpl) listBackups(ctx context.Context, connectionID int32) (string, error) {
	req := &dto.BackupHistoryRequest{}
	if connectionID > 0 {
		req.ConnectionID = lo.ToPtr(uint(connectionID))
	}

	items, err := s.backupService.History(ctx, req)
	if err != nil {
		return "", err
	}

	type backup struct {
		ID           uint      `json:"id"`
		ConnectionID uint      `json:"connectionId"`
		Database     string    `json:"database,omitempty"`
		Schema       string    `json:"schema,omitempty"`
		Driver       string    `json:"driver"`
		Status       string    `json:"status"`
		FileName     string    `json:"fileName"`
		Size         int64     `json:"size"`
		Encrypted    bool      `json:"encrypted,omitempty"`
		Note         string    `json:"note,omitempty"`
		StartedAt    time.Time `json:"startedAt"`
	}

	out := lo.Map(lo.Slice(items, 0, maxListedBackups), func(item dto.BackupArtifactResponse, _ int) backup {
		return backup{
			ID: item.ID, ConnectionID: item.ConnectionID, Database: item.Database, Schema: item.Schema, Driver: item.Driver,
			Status: item.Status, FileName: item.FileName, Size: item.Size, Encrypted: item.Encrypted, Note: item.Note, StartedAt: item.StartedAt,
		}
	})

	encoded, err := json.Marshal(out)

	return string(encoded), err
}

// completedBackup finds one of the user's backups that finished.
func (s *AiServiceImpl) completedBackup(ctx context.Context, id uint) (*dto.BackupArtifactResponse, *dto.AiActionEnd, error) {
	items, err := s.backupService.History(ctx, &dto.BackupHistoryRequest{})
	if err != nil {
		return nil, nil, err
	}

	artifact, found := lo.Find(items, func(item dto.BackupArtifactResponse) bool { return item.ID == id })
	if !found {
		return nil, nil, fmt.Errorf("backup %d not found; call list_backups", id)
	}

	if artifact.Status != string(model.BackupStatusCompleted) {
		return nil, nil, fmt.Errorf("backup %d is %s; only a completed backup can be used", id, artifact.Status)
	}

	source := &dto.AiActionEnd{ConnectionID: int32(artifact.ConnectionID), Database: artifact.Database, Schema: artifact.Schema}
	if conn, err := s.connectionRepo.Find(ctx, source.ConnectionID); err == nil {
		source.ConnectionName = conn.Name
	}

	return &artifact, source, nil
}

func (s *AiServiceImpl) downloadBackup(ctx context.Context, callID string, args actionArgs) (string, *dto.AiAction, error) {
	artifact, source, err := s.completedBackup(ctx, args.BackupID)
	if err != nil {
		return "", nil, err
	}

	action := &dto.AiAction{
		ID: callID, Kind: dto.AiActionDownload, Status: dto.AiActionReady,
		Source: source, ArtifactID: artifact.ID, FileName: artifact.FileName, Encrypted: artifact.Encrypted,
	}

	return fmt.Sprintf("Showed the user a download button for %s.", artifact.FileName), action, nil
}

func (s *AiServiceImpl) createBackup(ctx context.Context, callID string, args actionArgs, toolCtx serviceDbtools.ToolContext) (string, *dto.AiAction, error) {
	_, source, err := s.actionEnd(ctx, args.ConnectionID, args.Database, args.Schema, toolCtx, true)
	if err != nil {
		return "", nil, err
	}

	req := &dto.BackupRequest{
		ConnectionID: source.ConnectionID,
		Database:     source.Database,
		Schema:       source.Schema,
		Note:         lo.CoalesceOrEmpty(strings.TrimSpace(args.Note), "Backup by the AI agent"),
		Compress:     args.Compress,
		SavePath:     strings.TrimSpace(args.SavePath),
	}
	if err := req.Validate(); err != nil {
		return "", nil, fmt.Errorf("invalid backup: %w", err)
	}

	resp, err := s.backupService.Create(ctx, req)
	if err != nil {
		return "", nil, err
	}

	action := &dto.AiAction{ID: callID, Kind: dto.AiActionBackup, Status: dto.AiActionQueued, Source: source, SavePath: req.SavePath, JobID: resp.JobID}

	text := fmt.Sprintf("Started backing up %s as job %d. The user sees its progress and gets a download button when it ends.", describeEnd(source), resp.JobID)
	if req.SavePath != "" {
		text += " The finished file is also copied to " + req.SavePath + "."
	}

	return text, action, nil
}

func (s *AiServiceImpl) proposeRestore(ctx context.Context, callID string, args actionArgs, toolCtx serviceDbtools.ToolContext) (string, *dto.AiAction, error) {
	artifact, source, err := s.completedBackup(ctx, args.BackupID)
	if err != nil {
		return "", nil, err
	}

	conn, target, err := s.actionEnd(ctx, args.TargetConnectionID, args.TargetDatabase, args.TargetSchema, toolCtx, false)
	if err != nil {
		return "", nil, err
	}

	if err := agentMayOverwrite(conn); err != nil {
		return "", nil, err
	}

	if !serviceBackup.SameFamily(artifact.Driver, conn.ConnectionType) {
		return "", nil, fmt.Errorf("backup %d was made on %s and cannot be restored into %q (%s)", artifact.ID, artifact.Driver, conn.Name, conn.ConnectionType)
	}

	req := &dto.RestoreRequest{
		ConnectionID:   target.ConnectionID,
		Database:       target.Database,
		Schema:         target.Schema,
		ArtifactID:     artifact.ID,
		CreateDatabase: args.CreateDatabase,
		SafetyBackup:   lo.FromPtrOr(args.SafetyBackup, true) && !args.CreateDatabase,
	}

	check := *req
	check.ConfirmName = req.Database

	if err := check.Validate(); err != nil {
		return "", nil, fmt.Errorf("invalid restore: %w", err)
	}

	action := &dto.AiAction{
		ID: callID, Kind: dto.AiActionRestore, Status: dto.AiActionPending, Source: source, Target: target,
		ArtifactID: artifact.ID, FileName: artifact.FileName, Encrypted: artifact.Encrypted, Restore: req,
	}

	return fmt.Sprintf("Proposed restoring %s into %s. It has NOT run: it waits for the user to type %q and approve it.",
		artifact.FileName, describeEnd(target), target.Database), action, nil
}

func (s *AiServiceImpl) proposeCopy(ctx context.Context, callID string, args actionArgs, toolCtx serviceDbtools.ToolContext) (string, *dto.AiAction, error) {
	if args.TargetConnectionID == 0 {
		return "", nil, fmt.Errorf("targetConnectionId is required; call list_connections")
	}

	sourceConn, source, err := s.actionEnd(ctx, args.SourceConnectionID, args.SourceDatabase, args.SourceSchema, toolCtx, true)
	if err != nil {
		return "", nil, err
	}

	conn, target, err := s.actionEnd(ctx, args.TargetConnectionID, args.TargetDatabase, args.TargetSchema, toolCtx, false)
	if err != nil {
		return "", nil, err
	}

	if err := agentMayOverwrite(conn); err != nil {
		return "", nil, err
	}

	if !serviceBackup.SameFamily(sourceConn.ConnectionType, conn.ConnectionType) {
		return "", nil, fmt.Errorf("%q (%s) cannot be copied into %q (%s): the engines differ", sourceConn.Name, sourceConn.ConnectionType, conn.Name, conn.ConnectionType)
	}

	if source.ConnectionID == target.ConnectionID && source.Database == target.Database && source.Schema == target.Schema {
		return "", nil, fmt.Errorf("the source and the target are the same database")
	}

	req := &dto.BackupCopyRequest{
		SourceConnectionID: source.ConnectionID,
		SourceDatabase:     source.Database,
		SourceSchema:       source.Schema,
		ConnectionID:       target.ConnectionID,
		Database:           target.Database,
		Schema:             target.Schema,
		CreateDatabase:     args.CreateDatabase,
		SafetyBackup:       lo.FromPtrOr(args.SafetyBackup, true) && !args.CreateDatabase,
	}

	check := *req
	check.ConfirmName = req.Database

	if err := check.Validate(); err != nil {
		return "", nil, fmt.Errorf("invalid copy: %w", err)
	}

	action := &dto.AiAction{ID: callID, Kind: dto.AiActionCopy, Status: dto.AiActionPending, Source: source, Target: target, Copy: req}

	return fmt.Sprintf("Proposed copying %s into %s. It has NOT run: it waits for the user to type %q and approve it.",
		describeEnd(source), describeEnd(target), target.Database), action, nil
}

// maxDescribedActions bounds the actions recalled in the instructions.
const maxDescribedActions = 10

// describeActions tells the model what became of the backups, restores and
// copies of this chat, since their cards are not part of the history it sees.
func (s *AiServiceImpl) describeActions(ctx context.Context, chatID uint) string {
	messages, err := s.aiChatRepo.MessagesOfType(ctx, chatID, model.AiChatMessageTypeAction)
	if err != nil || len(messages) == 0 {
		return ""
	}

	lines := []string{"Backup actions of this chat so far:"}

	for _, msg := range lo.Slice(messages, max(0, len(messages)-maxDescribedActions), len(messages)) {
		var action dto.AiAction
		if json.Unmarshal([]byte(msg.Content), &action) != nil {
			continue
		}

		line := "- " + action.Kind
		if action.Source != nil {
			line += " from " + describeEnd(action.Source)
		}

		if action.Target != nil {
			line += " into " + describeEnd(action.Target)
		}

		line += ": " + action.Status
		if action.JobID != 0 {
			line += fmt.Sprintf(" (job %d)", action.JobID)
		}

		lines = append(lines, line)
	}

	return strings.Join(lines, "\n")
}
