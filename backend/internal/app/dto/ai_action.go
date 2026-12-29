package dto

const (
	AiActionBackup   = "backup"
	AiActionDownload = "download"
	AiActionRestore  = "restore"
	AiActionCopy     = "copy"

	// A restore or copy waits as pending for the user; approving it queues it.
	AiActionPending  = "pending"
	AiActionQueued   = "queued"
	AiActionRejected = "rejected"
	// A download is ready as soon as it is shown.
	AiActionReady = "ready"
)

type (
	// AiActionEnd is one side of an action: a connection and the database in it.
	AiActionEnd struct {
		ConnectionID   int32  `json:"connectionId"`
		ConnectionName string `json:"connectionName"`
		Database       string `json:"database,omitempty"`
		Schema         string `json:"schema,omitempty"`
	}

	// AiAction is a backup, download, restore or copy the agent started or
	// proposed in a chat, stored as the content of an "action" message.
	AiAction struct {
		// ID is the tool call that made the action.
		ID     string `json:"id"`
		Kind   string `json:"kind"`
		Status string `json:"status"`
		// Source is what is backed up or copied; Target is what a restore or copy overwrites.
		Source *AiActionEnd `json:"source,omitempty"`
		Target *AiActionEnd `json:"target,omitempty"`
		// ArtifactID and FileName name the backup that is downloaded or restored.
		ArtifactID uint   `json:"artifactId,omitempty"`
		FileName   string `json:"fileName,omitempty"`
		// Encrypted asks the user for the backup's passphrase when approving.
		Encrypted bool   `json:"encrypted,omitempty"`
		SavePath  string `json:"savePath,omitempty"`
		// JobID is the backup or restore job; BackupJobID is a copy's backup of the source.
		JobID       int32 `json:"jobId,omitempty"`
		BackupJobID int32 `json:"backupJobId,omitempty"`
		// Restore and Copy are what approving runs, without the typed name and passphrase.
		Restore *RestoreRequest    `json:"restore,omitempty"`
		Copy    *BackupCopyRequest `json:"copy,omitempty"`
	}

	// AiActionReviewRequest approves or rejects a pending restore or copy. ConfirmName
	// must repeat the target database, as in a restore the user starts.
	AiActionReviewRequest struct {
		Approve     bool   `json:"approve"`
		ConfirmName string `json:"confirmName"`
		Passphrase  string `json:"passphrase"`
	}
)
