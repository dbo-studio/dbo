package serviceDbtools

import (
	"github.com/openai/openai-go/v2"
	"github.com/openai/openai-go/v2/shared"
)

const (
	ToolListConnections = "list_connections"
	ToolListBackups     = "list_backups"
	ToolDownloadBackup  = "download_backup"
	ToolCreateBackup    = "create_backup"
	ToolRestoreBackup   = "restore_backup"
	ToolCopyDatabase    = "copy_database"
)

// actionTools reach every connection of the user, not only the chat's. The read
// ones are in both modes; the others are Agent mode only.
var actionTools = map[string]bool{
	ToolListConnections: true, ToolListBackups: true, ToolDownloadBackup: true,
	ToolCreateBackup: true, ToolRestoreBackup: true, ToolCopyDatabase: true,
}

var readActionTools = map[string]bool{ToolListConnections: true, ToolListBackups: true, ToolDownloadBackup: true}

// IsActionTool reports whether name is a backup, restore or copy tool.
func IsActionTool(name string) bool { return actionTools[name] }

func allowedActionTool(agent bool, name string) bool {
	return readActionTools[name] || agent && actionTools[name]
}

// ActionChatTools returns the backup, restore and copy tools a turn may use.
func ActionChatTools(agent bool) []openai.ChatCompletionToolUnionParam {
	connectionID := func(description string) map[string]any {
		return map[string]any{"type": "integer", "description": description}
	}
	name := func(description string) map[string]any {
		return map[string]any{"type": "string", "description": description}
	}

	tools := []openai.ChatCompletionToolUnionParam{
		functionTool(ToolListConnections, "List the user's saved connections (id, name, type). Call it to find the connection the user names before a backup, restore or copy.",
			shared.FunctionParameters{"type": "object", "properties": map[string]any{}}),
		functionTool(ToolListBackups, "List recent backups (newest first) with their id, connection, database, status, file and size.", shared.FunctionParameters{
			"type": "object",
			"properties": map[string]any{
				"connectionId": connectionID("Only backups of this connection. Omit for all connections."),
			},
		}),
		functionTool(ToolDownloadBackup, "Show the user a button that downloads a completed backup to their computer.", shared.FunctionParameters{
			"type":       "object",
			"properties": map[string]any{"backupId": map[string]any{"type": "integer", "description": "Id from list_backups."}},
			"required":   []string{"backupId"},
		}),
	}

	if !agent {
		return tools
	}

	return append(tools,
		functionTool(ToolCreateBackup, "Back up a database now. It only reads the source and runs as a job; the user sees its progress and, when it ends, a download button. "+
			"Use savePath when the user wants the file in a folder on their computer.", shared.FunctionParameters{
			"type": "object",
			"properties": map[string]any{
				"connectionId": connectionID("Connection to back up. Omit for this chat's connection."),
				"database":     name("Database to back up. PostgreSQL and MySQL need it; omit for this chat's database."),
				"schema":       name("PostgreSQL only: back up one schema instead of the whole database."),
				"compress":     map[string]any{"type": "boolean", "description": "Gzip the backup file."},
				"savePath":     name("Absolute folder on the user's computer to also copy the file to, e.g. /home/me/backups. Desktop app only."),
				"note":         name("Short note shown in the backup history."),
			},
		}),
		functionTool(ToolRestoreBackup, "Propose restoring a completed backup into a database. A restore overwrites data, so it does NOT run now: "+
			"the user sees a card, types the target database name and approves it.", shared.FunctionParameters{
			"type": "object",
			"properties": map[string]any{
				"backupId":           map[string]any{"type": "integer", "description": "Id from list_backups."},
				"targetConnectionId": connectionID("Connection to restore into. Omit for this chat's connection."),
				"targetDatabase":     name("Database to restore into. On SQLite give anything; the connection name is used."),
				"targetSchema":       name("PostgreSQL only: schema to restore into."),
				"createDatabase":     map[string]any{"type": "boolean", "description": "Create targetDatabase first, to restore into a new, empty database."},
				"safetyBackup":       map[string]any{"type": "boolean", "description": "Back up the target before overwriting it. Defaults to true."},
			},
			"required": []string{"backupId", "targetDatabase"},
		}),
		functionTool(ToolCopyDatabase, "Propose copying a database into another connection (or another database of the same one): a fresh backup of the source "+
			"is restored into the target. It overwrites the target, so it does NOT run now: the user sees a card, types the target database name and approves it. "+
			"Both connections must be the same engine family.", shared.FunctionParameters{
			"type": "object",
			"properties": map[string]any{
				"sourceConnectionId": connectionID("Connection to copy from. Omit for this chat's connection."),
				"sourceDatabase":     name("Database to copy from."),
				"sourceSchema":       name("PostgreSQL only: copy one schema."),
				"targetConnectionId": connectionID("Connection to copy into."),
				"targetDatabase":     name("Database to copy into. On SQLite give anything; the connection name is used."),
				"targetSchema":       name("PostgreSQL only: schema to copy into."),
				"createDatabase":     map[string]any{"type": "boolean", "description": "Create targetDatabase first, to copy into a new, empty database."},
				"safetyBackup":       map[string]any{"type": "boolean", "description": "Back up the target before overwriting it. Defaults to true."},
			},
			"required": []string{"targetConnectionId", "targetDatabase"},
		}),
	)
}
