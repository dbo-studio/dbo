package serviceMCP

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/dbo-studio/dbo/internal/app/dto"
	contract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/dbo-studio/dbo/internal/model"
	serviceBackup "github.com/dbo-studio/dbo/internal/service/backup"
	"github.com/goccy/go-json"
	sdkmcp "github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/samber/lo"
)

// registerBackupTools exposes backups, restores and copies. A restore or copy overwrites a database, so it needs
// a connection whose agent level allows schema changes, the user's typed confirmation, and passes Safe Mode.
func (ns *NativeServer) registerBackupTools() {
	if ns.backupService == nil {
		return
	}

	type listArgs struct {
		ConnectionID *float64 `json:"connection_id,omitempty" jsonschema:"Optional DBO connection ID. Omit to list the backups of every connection."`
	}

	type createArgs struct {
		ConnectionID *float64 `json:"connection_id,omitempty" jsonschema:"Optional DBO connection ID. Omit to use the default active connection."`
		Database     string   `json:"database,omitempty" jsonschema:"Database to back up. SQLite ignores it."`
		Schema       string   `json:"schema,omitempty" jsonschema:"Optional Postgres schema to back up alone."`
		Compress     bool     `json:"compress,omitempty" jsonschema:"Gzip the backup."`
		SavePath     string   `json:"save_path,omitempty" jsonschema:"Absolute folder the finished file is also copied to. Desktop app only."`
		Note         string   `json:"note,omitempty" jsonschema:"Optional note shown in the backup history."`
	}

	type jobArgs struct {
		JobID int `json:"job_id" jsonschema:"Job ID returned by create_backup, restore_backup or copy_database."`
	}

	type restoreArgs struct {
		BackupID       int    `json:"backup_id" jsonschema:"ID of a completed backup from list_backups."`
		ConnectionID   int    `json:"connection_id" jsonschema:"Target DBO connection ID."`
		Database       string `json:"database,omitempty" jsonschema:"Target database, overwritten by the restore. On SQLite the connection name is used."`
		Schema         string `json:"schema,omitempty" jsonschema:"Optional Postgres target schema."`
		CreateDatabase bool   `json:"create_database,omitempty" jsonschema:"Create the target database first (Postgres, MySQL)."`
		SafetyBackup   *bool  `json:"safety_backup,omitempty" jsonschema:"Back up the target first and only restore if that works. Default true."`
	}

	type copyArgs struct {
		SourceConnectionID int    `json:"source_connection_id" jsonschema:"DBO connection ID to copy from."`
		SourceDatabase     string `json:"source_database,omitempty" jsonschema:"Database to copy. SQLite ignores it."`
		SourceSchema       string `json:"source_schema,omitempty" jsonschema:"Optional Postgres schema to copy alone."`
		TargetConnectionID int    `json:"target_connection_id" jsonschema:"DBO connection ID to copy into."`
		TargetDatabase     string `json:"target_database,omitempty" jsonschema:"Target database, overwritten by the copy. On SQLite the connection name is used."`
		TargetSchema       string `json:"target_schema,omitempty" jsonschema:"Optional Postgres target schema."`
		CreateDatabase     bool   `json:"create_database,omitempty" jsonschema:"Create the target database first (Postgres, MySQL)."`
		SafetyBackup       *bool  `json:"safety_backup,omitempty" jsonschema:"Back up the target first and only restore if that works. Default true."`
	}

	readOnly := &sdkmcp.ToolAnnotations{ReadOnlyHint: true}
	destructive := &sdkmcp.ToolAnnotations{DestructiveHint: lo.ToPtr(true)}

	addTool(ns, &sdkmcp.Tool{
		Name:        "list_backups",
		Description: "List DBO backups (id, connection, database, status, file name), newest first.",
		Annotations: readOnly,
	}, func(ctx context.Context, in listArgs) (string, error) {
		req := &dto.BackupHistoryRequest{}
		if in.ConnectionID != nil {
			req.ConnectionID = lo.ToPtr(uint(*in.ConnectionID))
		}

		return serviceBackup.ListForAgent(ctx, ns.backupService, req)
	})

	addTool(ns, &sdkmcp.Tool{
		Name:        "create_backup",
		Description: "Start a backup of a DBO connection. It runs as a job; poll job_status with the returned job_id.",
		Annotations: &sdkmcp.ToolAnnotations{DestructiveHint: lo.ToPtr(false)},
	}, func(ctx context.Context, in createArgs) (string, error) {
		args := map[string]any{}
		if in.ConnectionID != nil {
			args["connection_id"] = *in.ConnectionID
		}

		connID, err := ns.resolveConnection(ctx, args)
		if err != nil {
			return "", err
		}

		req := &dto.BackupRequest{
			ConnectionID: connID,
			Database:     strings.TrimSpace(in.Database),
			Schema:       strings.TrimSpace(in.Schema),
			Note:         lo.CoalesceOrEmpty(strings.TrimSpace(in.Note), "Backup over MCP"),
			Compress:     in.Compress,
			SavePath:     strings.TrimSpace(in.SavePath),
		}
		if err := req.Validate(); err != nil {
			return "", fmt.Errorf("invalid backup: %w", err)
		}

		resp, err := ns.backupService.Create(ctx, req)
		if err != nil {
			return "", err
		}

		return toJSON(map[string]any{"job_id": resp.JobID})
	})

	addTool(ns, &sdkmcp.Tool{
		Name:        "job_status",
		Description: "Status, progress and error of a DBO backup, restore or copy job.",
		Annotations: readOnly,
	}, func(ctx context.Context, in jobArgs) (string, error) {
		job, err := ns.jobService.Detail(ctx, &dto.JobDetailRequest{JobID: int32(in.JobID)})
		if err != nil {
			return "", err
		}

		return toJSON(map[string]any{
			"id": job.ID, "type": job.Type, "status": job.Status, "progress": job.Progress,
			"message": job.Message, "error": job.Error, "completed_at": job.CompletedAt,
		})
	})

	addTool(ns, &sdkmcp.Tool{
		Name:        "restore_backup",
		Description: "Restore a completed backup into a database, overwriting it. DBO asks the user to type the target database name first, so the MCP client must support elicitation.",
		Annotations: destructive,
	}, func(ctx context.Context, in restoreArgs) (string, error) {
		artifact, err := ns.completedBackup(ctx, uint(in.BackupID))
		if err != nil {
			return "", err
		}

		conn, database, schema, err := ns.overwriteTarget(ctx, int32(in.ConnectionID), in.Database, in.Schema)
		if err != nil {
			return "", err
		}

		if !serviceBackup.SameFamily(artifact.Driver, conn.ConnectionType) {
			return "", fmt.Errorf("backup %d was made on %s and cannot be restored into %q (%s)", artifact.ID, artifact.Driver, conn.Name, conn.ConnectionType)
		}

		req := &dto.RestoreRequest{
			ConnectionID: int32(in.ConnectionID), Database: database, Schema: schema, ArtifactID: artifact.ID,
			CreateDatabase: in.CreateDatabase, SafetyBackup: lo.FromPtrOr(in.SafetyBackup, true) && !in.CreateDatabase,
		}

		req.ConfirmName, err = confirmOverwrite(ctx, fmt.Sprintf("Restore %s into %s on %q? This overwrites it.", artifact.FileName, database, conn.Name), database)
		if err != nil {
			return "", err
		}

		if err := req.Validate(); err != nil {
			return "", fmt.Errorf("invalid restore: %w", err)
		}

		resp, err := ns.backupService.Restore(ctx, req)
		if err != nil {
			return "", err
		}

		return toJSON(map[string]any{"job_id": resp.JobID})
	})

	addTool(ns, &sdkmcp.Tool{
		Name:        "copy_database",
		Description: "Back up a database of one DBO connection and restore it into another, overwriting the target. DBO asks the user to type the target database name first, so the MCP client must support elicitation.",
		Annotations: destructive,
	}, func(ctx context.Context, in copyArgs) (string, error) {
		source, err := ns.connectionRepo.Find(ctx, int32(in.SourceConnectionID))
		if err != nil {
			return "", fmt.Errorf("connection %d not found; call list_connections", in.SourceConnectionID)
		}

		conn, database, schema, err := ns.overwriteTarget(ctx, int32(in.TargetConnectionID), in.TargetDatabase, in.TargetSchema)
		if err != nil {
			return "", err
		}

		if !serviceBackup.SameFamily(source.ConnectionType, conn.ConnectionType) {
			return "", fmt.Errorf("%q (%s) cannot be copied into %q (%s): the engines differ", source.Name, source.ConnectionType, conn.Name, conn.ConnectionType)
		}

		req := &dto.BackupCopyRequest{
			SourceConnectionID: int32(in.SourceConnectionID), SourceDatabase: strings.TrimSpace(in.SourceDatabase), SourceSchema: strings.TrimSpace(in.SourceSchema),
			ConnectionID: int32(in.TargetConnectionID), Database: database, Schema: schema,
			CreateDatabase: in.CreateDatabase, SafetyBackup: lo.FromPtrOr(in.SafetyBackup, true) && !in.CreateDatabase,
		}
		if !contract.IsPostgresFamily(source.ConnectionType) {
			req.SourceSchema = ""
		}

		if req.SourceConnectionID == req.ConnectionID && req.SourceDatabase == req.Database && req.SourceSchema == req.Schema {
			return "", errors.New("the source and the target are the same database")
		}

		req.ConfirmName, err = confirmOverwrite(ctx, fmt.Sprintf("Copy %q into %s on %q? This overwrites it.", source.Name, database, conn.Name), database)
		if err != nil {
			return "", err
		}

		if err := req.Validate(); err != nil {
			return "", fmt.Errorf("invalid copy: %w", err)
		}

		resp, err := ns.backupService.Copy(ctx, req)
		if err != nil {
			return "", err
		}

		return toJSON(map[string]any{"backup_job_id": resp.BackupJobID, "job_id": resp.JobID})
	})
}

func (ns *NativeServer) completedBackup(ctx context.Context, id uint) (*dto.BackupArtifactResponse, error) {
	artifact, err := serviceBackup.CompletedForAgent(ctx, ns.backupService, id)
	if err != nil {
		return nil, err
	}

	if artifact.Encrypted {
		return nil, fmt.Errorf("backup %d is encrypted; restore it from the Backup page in DBO", id)
	}

	return artifact, nil
}

// overwriteTarget finds the connection a restore or copy writes into, and the database and schema it overwrites.
func (ns *NativeServer) overwriteTarget(ctx context.Context, id int32, database, schema string) (*model.Connection, string, string, error) {
	conn, err := ns.connectionRepo.Find(ctx, id)
	if err != nil {
		return nil, "", "", fmt.Errorf("connection %d not found; call list_connections", id)
	}

	if err := serviceBackup.AgentMayOverwrite(conn); err != nil {
		return nil, "", "", err
	}

	database, schema = serviceBackup.OverwriteTarget(conn, database, schema)
	if database == "" {
		return nil, "", "", errors.New("the target database is required")
	}

	return conn, database, schema, nil
}

// confirmOverwrite asks the user, through their MCP client (elicitation), to type want. A name passed as a tool
// argument would prove nothing, since the model writes the arguments, so a client that cannot ask is refused.
func confirmOverwrite(ctx context.Context, message, want string) (string, error) {
	session, _ := ctx.Value(sessionKey{}).(*sdkmcp.ServerSession)
	if session == nil || !canElicit(session) {
		return "", errors.New("this MCP client cannot ask the user to confirm an overwrite, so nothing was changed; the user can do it on the Backup page or in the AI chat of DBO")
	}

	res, err := session.Elicit(ctx, &sdkmcp.ElicitParams{
		Message: message + fmt.Sprintf(" Type %q to confirm.", want),
		RequestedSchema: map[string]any{
			"type": "object",
			"properties": map[string]any{
				"confirm_name": map[string]any{"type": "string", "title": "Database name", "description": fmt.Sprintf("Type %s to confirm", want)},
			},
			"required": []string{"confirm_name"},
		},
	})
	if err != nil {
		return "", err
	}

	if res.Action != "accept" {
		return "", errors.New("the user did not confirm; nothing was changed")
	}

	if typed, _ := res.Content["confirm_name"].(string); typed != want {
		return "", errors.New("the typed name did not match; nothing was changed")
	}

	return want, nil
}

func canElicit(session *sdkmcp.ServerSession) bool {
	params := session.InitializeParams()
	return params != nil && params.Capabilities != nil && params.Capabilities.Elicitation != nil
}

func toJSON(v any) (string, error) {
	encoded, err := json.Marshal(v)
	return string(encoded), err
}
