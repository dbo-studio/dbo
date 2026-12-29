package serviceBackup

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"github.com/dbo-studio/dbo/pkg/permission"
	"io"
	"mime/multipart"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/dbo-studio/dbo/config"
	"github.com/dbo-studio/dbo/internal/app/dto"
	databaseContract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/dbo-studio/dbo/internal/model"
	"github.com/dbo-studio/dbo/internal/repository"
	serviceJob "github.com/dbo-studio/dbo/internal/service/job"
	serviceSafemode "github.com/dbo-studio/dbo/internal/service/safemode"
	"github.com/dbo-studio/dbo/pkg/apperror"
	"github.com/dbo-studio/dbo/pkg/cache"
	"github.com/dbo-studio/dbo/pkg/helper"
	"github.com/dbo-studio/dbo/pkg/response"
	"github.com/dbo-studio/dbo/pkg/sqlguard"
	"github.com/samber/lo"
)

type IBackupService interface {
	Create(ctx context.Context, req *dto.BackupRequest) (*dto.BackupResponse, error)
	Restore(ctx context.Context, req *dto.RestoreRequest) (*dto.RestoreResponse, error)
	Copy(ctx context.Context, req *dto.BackupCopyRequest) (*dto.BackupCopyResponse, error)
	Upload(ctx context.Context, req *dto.BackupUploadRequest) (*dto.BackupArtifactResponse, error)
	History(ctx context.Context, req *dto.BackupHistoryRequest) ([]dto.BackupArtifactResponse, error)
	// Delete removes one backup from history and deletes its stored file.
	Delete(ctx context.Context, id uint) error
	Download(ctx context.Context, req *dto.BackupDownloadRequest) (*response.FileDownload, error)
	Verify(ctx context.Context, req *dto.BackupVerifyRequest) (*dto.BackupVerifyResponse, error)
	// Drill queues a restore test: the backup is restored into a scratch database that is dropped afterwards.
	Drill(ctx context.Context, req *dto.BackupDrillRequest) (*dto.BackupDrillResponse, error)
	Tools(ctx context.Context) ([]dto.BackupTool, error)
	ToolDownloads(ctx context.Context) ([]dto.BackupToolDownload, error)
	InstallTool(ctx context.Context, req *dto.ToolInstallRequest) (*dto.ToolInstallResponse, error)
	RemoveTool(ctx context.Context, req *dto.ToolRemoveRequest) error
	SetToolPath(ctx context.Context, req *dto.ToolPathRequest) (*dto.BackupTool, error)
	TestToolPath(ctx context.Context, req *dto.ToolPathRequest) (*dto.BackupTool, error)
	ClearToolPath(ctx context.Context, name string) error
}

type IBackupServiceImpl struct {
	jobManager     serviceJob.IJobManager
	connectionRepo repository.IConnectionRepo
	shareRepo      repository.IConnectionShareRepo
	artifactRepo   repository.IBackupArtifactRepo
	connectorRepo  repository.IBackupConnectorRepo
	remote         Remote
	cfg            *config.Config
	unlockStore    *serviceSafemode.UnlockStore
}

func NewBackupService(jobManager serviceJob.IJobManager, connectionRepo repository.IConnectionRepo, shareRepo repository.IConnectionShareRepo, artifactRepo repository.IBackupArtifactRepo, connectorRepo repository.IBackupConnectorRepo, remote Remote, cfg *config.Config, appCache cache.Cache) IBackupService {
	return &IBackupServiceImpl{
		jobManager:     jobManager,
		connectionRepo: connectionRepo,
		shareRepo:      shareRepo,
		artifactRepo:   artifactRepo,
		connectorRepo:  connectorRepo,
		remote:         remote,
		cfg:            cfg,
		unlockStore:    serviceSafemode.NewUnlockStore(appCache),
	}
}

// Create queues a backup job. Backups only read, so Safe Mode does not gate
// them. The job data holds ids only, never credentials.
func (s IBackupServiceImpl) Create(ctx context.Context, req *dto.BackupRequest) (*dto.BackupResponse, error) {
	if err := helper.RequirePermission(ctx, permission.BackupCreate); err != nil {
		return nil, err
	}

	if _, err := s.connectionRepo.Find(ctx, req.ConnectionID); err != nil {
		return nil, apperror.NotFound(apperror.ErrConnectionNotFound)
	}

	ownerID := helper.CtxOwnerID(ctx)

	if req.DestinationID != 0 {
		if c, err := s.connectorRepo.FindByOwner(ctx, req.DestinationID, ownerID); err != nil || c.Kind != model.ConnectorKindDestination {
			return nil, apperror.Validation(errors.New("destinationId: unknown destination"))
		}
	}

	// A web client must never choose where the server writes; desktop gets the path from the native dialog.
	if req.SavePath != "" {
		if s.cfg == nil || s.cfg.App.Client != config.ClientDesktop || !filepath.IsAbs(req.SavePath) ||
			helper.ValidateExportSavePath(req.SavePath, true) != nil {
			return nil, apperror.BadRequest(apperror.ErrInvalidSavePath)
		}
	}

	jobData := dto.BackupJob{OwnerID: ownerID, BackupRequest: *req}
	jobData.Passphrase = ""

	// The passphrase becomes key material here and is dropped: the job, its
	// row and the logs never see it.
	if req.Passphrase != "" {
		enc, err := NewEncryption(req.Passphrase)
		if err != nil {
			return nil, apperror.InternalServerError(err)
		}

		jobData.PublicKey = hex.EncodeToString(enc.PublicKey)
		jobData.WrappedKey = hex.EncodeToString(enc.WrappedKey)
	}

	job, err := s.jobManager.CreateJob(model.JobTypeBackup, ownerID, helper.StructToJSON(jobData))
	if err != nil {
		return nil, apperror.InternalServerError(err)
	}

	return &dto.BackupResponse{JobID: int32(job.ID)}, nil
}

// Restore queues a restore job after the typed confirmation and Safe Mode
// check. A restore overwrites data, so it is classified like destructive DDL.
func (s IBackupServiceImpl) Restore(ctx context.Context, req *dto.RestoreRequest) (*dto.RestoreResponse, error) {
	if err := helper.RequirePermission(ctx, permission.BackupRestore); err != nil {
		return nil, err
	}

	connection, err := s.connectionRepo.Find(ctx, req.ConnectionID)
	if err != nil {
		return nil, apperror.NotFound(apperror.ErrConnectionNotFound)
	}

	ownerID := helper.CtxOwnerID(ctx)

	if !s.canWrite(ctx, connection, ownerID) {
		return nil, apperror.Forbidden(apperror.ErrConnectionEditForbidden)
	}

	artifact, err := s.artifactRepo.FindByOwner(ctx, req.ArtifactID, ownerID)
	if err != nil {
		return nil, apperror.NotFound(apperror.ErrBackupNotFound)
	}

	if artifact.Status != model.BackupStatusCompleted {
		return nil, apperror.BadRequest(apperror.ErrBackupNotCompleted)
	}

	if !SameFamily(artifact.Driver, connection.ConnectionType) {
		return nil, apperror.BadRequest(apperror.ErrRestoreDriverMismatch)
	}

	if artifact.Encrypted && req.Passphrase == "" {
		return nil, apperror.BadRequest(ErrNeedPassphrase)
	}

	if err := s.authorizeRestore(ctx, connection, ownerID, req); err != nil {
		return nil, err
	}

	jobID, err := s.queueRestore(ownerID, req, 0)
	if err != nil {
		return nil, err
	}

	if req.Passphrase != "" {
		StashPassphrase(jobID, req.Passphrase)
	}

	return &dto.RestoreResponse{JobID: int32(jobID)}, nil
}

// Copy queues a backup of the source and a restore of that backup into the
// target. The target gets the same typed confirmation and Safe Mode check as
// a restore.
func (s IBackupServiceImpl) Copy(ctx context.Context, req *dto.BackupCopyRequest) (*dto.BackupCopyResponse, error) {
	if err := helper.RequirePermission(ctx, permission.BackupCreate); err != nil {
		return nil, err
	}

	if err := helper.RequirePermission(ctx, permission.BackupRestore); err != nil {
		return nil, err
	}

	source, err := s.connectionRepo.Find(ctx, req.SourceConnectionID)
	if err != nil {
		return nil, apperror.NotFound(apperror.ErrConnectionNotFound)
	}

	target, err := s.connectionRepo.Find(ctx, req.ConnectionID)
	if err != nil {
		return nil, apperror.NotFound(apperror.ErrConnectionNotFound)
	}

	ownerID := helper.CtxOwnerID(ctx)

	if !s.canWrite(ctx, target, ownerID) {
		return nil, apperror.Forbidden(apperror.ErrConnectionEditForbidden)
	}

	if !SameFamily(source.ConnectionType, target.ConnectionType) {
		return nil, apperror.BadRequest(apperror.ErrRestoreDriverMismatch)
	}

	restore := &dto.RestoreRequest{
		ConnectionID:   req.ConnectionID,
		Database:       req.Database,
		Schema:         req.Schema,
		ConfirmName:    req.ConfirmName,
		SafetyBackup:   req.SafetyBackup,
		CreateDatabase: req.CreateDatabase,
	}

	if err := s.authorizeRestore(ctx, target, ownerID, restore); err != nil {
		return nil, err
	}

	backup, err := s.jobManager.CreateJob(model.JobTypeBackup, ownerID, helper.StructToJSON(dto.BackupJob{
		OwnerID: ownerID,
		BackupRequest: dto.BackupRequest{
			ConnectionID: req.SourceConnectionID,
			Database:     req.SourceDatabase,
			Schema:       req.SourceSchema,
			Note:         "Copy to " + target.Name,
		},
	}))
	if err != nil {
		return nil, apperror.InternalServerError(err)
	}

	jobID, err := s.queueRestore(ownerID, restore, backup.ID)
	if err != nil {
		return nil, err
	}

	return &dto.BackupCopyResponse{BackupJobID: int32(backup.ID), JobID: int32(jobID)}, nil
}

// authorizeRestore checks the typed confirmation and Safe Mode for a restore
// into connection, and uses up the Safe Mode unlock.
func (s IBackupServiceImpl) authorizeRestore(ctx context.Context, connection *model.Connection, ownerID string, req *dto.RestoreRequest) error {
	if req.CreateDatabase && databaseContract.IsHostSQL(connection.ConnectionType) {
		return apperror.Validation(errors.New("createDatabase: a restore into a new database is not available for this engine"))
	}

	if req.ConfirmName != req.Database {
		return apperror.BadRequest(apperror.ErrRestoreConfirmMismatch)
	}

	policy := s.unlockStore.WithUnlock(ctx, ownerID, connection.ID, serviceSafemode.FromConnection(connection))
	// The typed name is the confirmation, but only an unlock lifts the
	// password-gated Safe Mode levels.
	if err := serviceSafemode.Enforce(policy, sqlguard.ClassCatastrophicDDL, true); err != nil {
		return err
	}

	s.unlockStore.ConsumeGate(ctx, ownerID, connection.ID, policy.Unlocked)

	return nil
}

// queueRestore queues the safety backup (when asked) and the restore. A
// sourceJobID restores that backup job's artifact instead of req.ArtifactID.
func (s IBackupServiceImpl) queueRestore(ownerID string, req *dto.RestoreRequest, sourceJobID uint) (uint, error) {
	// Jobs run oldest first, so the safety backup finishes before the restore
	// starts; the restore checks that it succeeded.
	var safetyJobID uint

	// A database that does not exist yet has nothing to back up.
	if req.SafetyBackup && !req.CreateDatabase {
		safety, err := s.jobManager.CreateJob(model.JobTypeBackup, ownerID, helper.StructToJSON(dto.BackupJob{
			OwnerID: ownerID,
			BackupRequest: dto.BackupRequest{
				ConnectionID: req.ConnectionID,
				Database:     req.Database,
				Schema:       req.Schema,
				Note:         "Safety copy before restore",
			},
		}))
		if err != nil {
			return 0, apperror.InternalServerError(err)
		}

		safetyJobID = safety.ID
	}

	job, err := s.jobManager.CreateJob(model.JobTypeRestore, ownerID, helper.StructToJSON(dto.RestoreJob{
		OwnerID:        ownerID,
		RestoreRequest: withoutPassphrase(*req),
		SafetyJobID:    safetyJobID,
		SourceJobID:    sourceJobID,
	}))
	if err != nil {
		return 0, apperror.InternalServerError(err)
	}

	return job.ID, nil
}

func (s IBackupServiceImpl) History(ctx context.Context, req *dto.BackupHistoryRequest) ([]dto.BackupArtifactResponse, error) {
	if err := helper.RequirePermission(ctx, permission.BackupCreate); err != nil {
		return nil, err
	}

	artifacts, err := s.artifactRepo.ListByOwner(ctx, helper.CtxOwnerID(ctx), req.ConnectionID)
	if err != nil {
		return nil, apperror.InternalServerError(err)
	}

	if req.ScheduleID != nil {
		artifacts = lo.Filter(artifacts, func(a model.BackupArtifact, _ int) bool { return a.ScheduleID == *req.ScheduleID })
	}

	return lo.Map(artifacts, func(a model.BackupArtifact, _ int) dto.BackupArtifactResponse {
		return artifactResponse(a)
	}), nil
}

// Delete drops one of the caller's backups: the local file, the destination copy, then the history row.
// A running backup is left alone so the job can still finish writing it.
func (s IBackupServiceImpl) Delete(ctx context.Context, id uint) error {
	if err := helper.RequirePermission(ctx, permission.BackupCreate); err != nil {
		return err
	}

	artifact, err := s.artifactRepo.FindByOwner(ctx, id, helper.CtxOwnerID(ctx))
	if err != nil {
		return apperror.NotFound(apperror.ErrBackupNotFound)
	}

	if artifact.Status == model.BackupStatusRunning {
		return apperror.BadRequest(apperror.ErrBackupStillRunning)
	}

	if helper.IsReadableBackupPath(artifact.FilePath) {
		if err := os.Remove(artifact.FilePath); err != nil && !os.IsNotExist(err) {
			return apperror.InternalServerError(err)
		}
	}

	removeRemote(ctx, s.remote, *artifact)

	if err := s.artifactRepo.Delete(ctx, artifact.ID); err != nil {
		return apperror.InternalServerError(err)
	}

	return nil
}

func (s IBackupServiceImpl) Download(ctx context.Context, req *dto.BackupDownloadRequest) (*response.FileDownload, error) {
	if err := helper.RequirePermission(ctx, permission.BackupCreate); err != nil {
		return nil, err
	}

	artifact, err := s.artifactRepo.FindByOwner(ctx, req.ID, helper.CtxOwnerID(ctx))
	if err != nil {
		return nil, apperror.NotFound(apperror.ErrBackupNotFound)
	}

	if artifact.Status != model.BackupStatusCompleted {
		return nil, apperror.BadRequest(apperror.ErrBackupNotCompleted)
	}

	if err := EnsureLocal(ctx, s.remote, artifact); err != nil {
		return nil, apperror.InternalServerError(err)
	}

	if !helper.IsReadableBackupPath(artifact.FilePath) {
		return nil, apperror.BadRequest(apperror.ErrInvalidSavePath)
	}

	content, err := os.ReadFile(artifact.FilePath)
	if err != nil {
		return nil, apperror.NotFound(apperror.ErrBackupNotFound)
	}

	contentType := "application/octet-stream"
	if filepath.Ext(artifact.FileName) == ".sql" {
		contentType = "application/sql"
	}

	return &response.FileDownload{
		FileName:    artifact.FileName,
		ContentType: contentType,
		Content:     content,
	}, nil
}

func (s IBackupServiceImpl) Tools(ctx context.Context) ([]dto.BackupTool, error) {
	if err := helper.RequirePermission(ctx, permission.BackupTools); err != nil {
		return nil, err
	}

	return DetectTools(ctx), nil
}

func (s IBackupServiceImpl) ToolDownloads(ctx context.Context) ([]dto.BackupToolDownload, error) {
	if err := helper.RequirePermission(ctx, permission.BackupTools); err != nil {
		return nil, err
	}

	downloads, err := ToolDownloads()
	if err != nil {
		return nil, apperror.InternalServerError(err)
	}

	return downloads, nil
}

// InstallTool queues a download of one pinned tool. Tools are host-wide, so
// signed-in users need the admin role.
func (s IBackupServiceImpl) InstallTool(ctx context.Context, req *dto.ToolInstallRequest) (*dto.ToolInstallResponse, error) {
	if err := helper.RequirePermission(ctx, permission.BackupTools); err != nil {
		return nil, err
	}

	downloads, err := s.ToolDownloads(ctx)
	if err != nil {
		return nil, err
	}

	if !lo.ContainsBy(downloads, func(d dto.BackupToolDownload) bool {
		return d.Driver == req.Driver && d.Version == req.Version
	}) {
		return nil, apperror.BadRequest(ErrToolNotInManifest)
	}

	job, err := s.jobManager.CreateJob(model.JobTypeToolInstall, helper.CtxOwnerID(ctx), helper.StructToJSON(dto.ToolInstallJob{ToolInstallRequest: *req}))
	if err != nil {
		return nil, apperror.InternalServerError(err)
	}

	return &dto.ToolInstallResponse{JobID: int32(job.ID)}, nil
}

func (s IBackupServiceImpl) RemoveTool(ctx context.Context, req *dto.ToolRemoveRequest) error {
	if err := helper.RequirePermission(ctx, permission.BackupTools); err != nil {
		return err
	}

	if err := RemoveTool(req.Driver, req.Version); err != nil {
		return apperror.NotFound(err)
	}

	return nil
}

// SetToolPath stores a user-chosen binary for one tool after probing it.
// Overrides are host-wide, so signed-in users need the admin role.
func (s IBackupServiceImpl) SetToolPath(ctx context.Context, req *dto.ToolPathRequest) (*dto.BackupTool, error) {
	if err := helper.RequireInstanceAdmin(ctx); err != nil {
		return nil, err
	}

	tool, err := SetToolPath(ctx, req.Name, req.Path)
	if err != nil {
		return nil, apperror.BadRequest(err)
	}

	return &tool, nil
}

// TestToolPath probes a candidate path without storing it.
func (s IBackupServiceImpl) TestToolPath(ctx context.Context, req *dto.ToolPathRequest) (*dto.BackupTool, error) {
	if err := helper.RequireInstanceAdmin(ctx); err != nil {
		return nil, err
	}

	tool, err := TestToolPath(ctx, req.Name, req.Path)
	if err != nil {
		return nil, apperror.BadRequest(err)
	}

	return &tool, nil
}

func (s IBackupServiceImpl) ClearToolPath(ctx context.Context, name string) error {
	if err := helper.RequireInstanceAdmin(ctx); err != nil {
		return err
	}

	if err := ClearToolPath(name); err != nil {
		return apperror.BadRequest(err)
	}

	return nil
}

// SameFamily reports whether a backup made on driver can be restored into a connection of connectionType.
func SameFamily(driver, connectionType string) bool {
	return familyOf(driver) == familyOf(connectionType)
}

// familyOf groups driver names that share a dump format, e.g. rds_mysql and mysql.
func familyOf(driver string) string {
	switch {
	case databaseContract.IsPostgresFamily(driver):
		return databaseContract.Postgresql
	case databaseContract.IsMysqlFamily(driver):
		return databaseContract.Mysql
	default:
		return driver
	}
}

// Upload stores a backup file the user brought, so it can be restored like any
// recorded backup. The file type must match the connection's driver.
func (s IBackupServiceImpl) Upload(ctx context.Context, req *dto.BackupUploadRequest) (*dto.BackupArtifactResponse, error) {
	if err := helper.RequirePermission(ctx, permission.BackupRestore); err != nil {
		return nil, err
	}

	connection, err := s.connectionRepo.Find(ctx, req.ConnectionID)
	if err != nil {
		return nil, apperror.NotFound(apperror.ErrConnectionNotFound)
	}

	ext := strings.ToLower(filepath.Ext(req.File.Filename))
	want := ".sql"

	switch {
	case connection.ConnectionType == databaseContract.Sqlite:
		want = ".sqlite"
	case databaseContract.IsMongo(connection.ConnectionType):
		want = ".archive"
	}

	if ext != want {
		return nil, apperror.BadRequest(apperror.ErrBackupFileType)
	}

	if req.File.Size > helper.MaxUploadSize {
		return nil, apperror.BadRequest(apperror.ErrBackupFileTooLarge)
	}

	now := time.Now()
	artifact := &model.BackupArtifact{
		OwnerID:      helper.CtxOwnerID(ctx),
		ConnectionID: connection.ID,
		Driver:       connection.ConnectionType,
		Method:       model.BackupMethodUploaded,
		Status:       model.BackupStatusRunning,
		Note:         req.Note,
		FileName:     "upload" + ext,
		StartedAt:    now,
	}

	if err := s.artifactRepo.Create(ctx, artifact); err != nil {
		return nil, apperror.InternalServerError(err)
	}

	// The name on disk never comes from the client.
	if err := helper.EnsureBackupDir(); err != nil {
		return nil, apperror.InternalServerError(err)
	}

	path := filepath.Join(helper.BackupDir, fmt.Sprintf("%d_%s", artifact.ID, artifact.FileName))

	size, checksum, err := saveUpload(req.File, path)
	if err != nil {
		_ = os.Remove(path)
		_ = s.artifactRepo.UpdateFields(ctx, artifact.ID, map[string]any{"status": model.BackupStatusFailed, "error": err.Error(), "completed_at": now})

		return nil, apperror.InternalServerError(err)
	}

	if err := s.artifactRepo.UpdateFields(ctx, artifact.ID, map[string]any{
		"status": model.BackupStatusCompleted, "file_path": path, "size": size, "checksum": checksum, "completed_at": now,
	}); err != nil {
		return nil, apperror.InternalServerError(err)
	}

	done, err := s.artifactRepo.FindByOwner(ctx, artifact.ID, artifact.OwnerID)
	if err != nil {
		return nil, apperror.InternalServerError(err)
	}

	res := artifactResponse(*done)

	return &res, nil
}

func saveUpload(header *multipart.FileHeader, dest string) (int64, string, error) {
	in, err := header.Open()
	if err != nil {
		return 0, "", err
	}

	defer func() { _ = in.Close() }()

	out, err := os.OpenFile(dest, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return 0, "", err
	}

	h := sha256.New()

	size, err := io.Copy(io.MultiWriter(out, h), io.LimitReader(in, helper.MaxUploadSize+1))
	if closeErr := out.Close(); err == nil {
		err = closeErr
	}

	if err != nil {
		return 0, "", err
	}

	if size > helper.MaxUploadSize {
		return 0, "", apperror.ErrBackupFileTooLarge
	}

	return size, hex.EncodeToString(h.Sum(nil)), nil
}

func artifactResponse(a model.BackupArtifact) dto.BackupArtifactResponse {
	return dto.BackupArtifactResponse{
		ID:            a.ID,
		ConnectionID:  a.ConnectionID,
		JobID:         a.JobID,
		ScheduleID:    a.ScheduleID,
		Database:      a.Database,
		Schema:        a.Schema,
		Driver:        a.Driver,
		Method:        string(a.Method),
		Log:           a.Log,
		Compressed:    a.Compressed,
		Encrypted:     a.Encrypted,
		Tool:          a.Tool,
		ToolVersion:   a.ToolVersion,
		Status:        string(a.Status),
		Note:          a.Note,
		FileName:      a.FileName,
		Size:          a.Size,
		Checksum:      a.Checksum,
		Error:         a.Error,
		StartedAt:     a.StartedAt,
		CompletedAt:   a.CompletedAt,
		DestinationID: a.DestinationID,
		RemoteStatus:  a.RemoteStatus,
		RemoteError:   a.RemoteError,
		DrillStatus:   a.DrillStatus,
		DrillMessage:  a.DrillMessage,
		DrilledAt:     a.DrilledAt,
	}
}

// canWrite reports whether the caller may overwrite data on the connection:
// its owner or an editor share. Viewers can back up but not restore.
func (s IBackupServiceImpl) canWrite(ctx context.Context, connection *model.Connection, ownerID string) bool {
	if connection.OwnerID == ownerID {
		return true
	}

	share, err := s.shareRepo.Find(ctx, connection.ID, ownerID)

	return err == nil && share.Role == model.ConnectionShareEditor
}

// withoutPassphrase keeps the passphrase out of the job row.
func withoutPassphrase(req dto.RestoreRequest) dto.RestoreRequest {
	req.Passphrase = ""

	return req
}

// Drill queues a restore test of one backup. It creates and drops a scratch database on the
// connection's server, so it needs the same right as a restore.
func (s IBackupServiceImpl) Drill(ctx context.Context, req *dto.BackupDrillRequest) (*dto.BackupDrillResponse, error) {
	if err := helper.RequirePermission(ctx, permission.BackupRestore); err != nil {
		return nil, err
	}

	ownerID := helper.CtxOwnerID(ctx)

	artifact, err := s.artifactRepo.FindByOwner(ctx, req.ID, ownerID)
	if err != nil {
		return nil, apperror.NotFound(apperror.ErrBackupNotFound)
	}

	if artifact.Status != model.BackupStatusCompleted {
		return nil, apperror.BadRequest(apperror.ErrBackupNotCompleted)
	}

	connection, err := s.connectionRepo.Find(ctx, int32(artifact.ConnectionID))
	if err != nil {
		return nil, apperror.NotFound(apperror.ErrConnectionNotFound)
	}

	if !s.canWrite(ctx, connection, ownerID) {
		return nil, apperror.Forbidden(apperror.ErrConnectionEditForbidden)
	}

	job, err := s.jobManager.CreateJob(model.JobTypeRestoreDrill, ownerID, helper.StructToJSON(dto.RestoreDrillJob{OwnerID: ownerID, ArtifactID: artifact.ID, SeedArtifactID: req.SeedArtifactID}))
	if err != nil {
		return nil, apperror.InternalServerError(err)
	}

	if req.Passphrase != "" {
		StashPassphrase(job.ID, req.Passphrase)
	}

	return &dto.BackupDrillResponse{JobID: int32(job.ID)}, nil
}

// Verify checks that a backup file is intact: its checksum matches the one
// recorded when it was made and, when it is compressed or the passphrase is
// given, that it reads back completely.
func (s IBackupServiceImpl) Verify(ctx context.Context, req *dto.BackupVerifyRequest) (*dto.BackupVerifyResponse, error) {
	if err := helper.RequirePermission(ctx, permission.BackupCreate); err != nil {
		return nil, err
	}

	artifact, err := s.artifactRepo.FindByOwner(ctx, req.ID, helper.CtxOwnerID(ctx))
	if err != nil {
		return nil, apperror.NotFound(apperror.ErrBackupNotFound)
	}

	if artifact.Status != model.BackupStatusCompleted {
		return nil, apperror.BadRequest(apperror.ErrBackupNotCompleted)
	}

	if err := EnsureLocal(ctx, s.remote, artifact); err != nil {
		return nil, apperror.InternalServerError(err)
	}

	if !helper.IsReadableBackupPath(artifact.FilePath) {
		return nil, apperror.BadRequest(apperror.ErrInvalidSavePath)
	}

	ok, message := VerifyFile(artifact.FilePath, artifact.FileName, artifact.Checksum, req.Passphrase)

	return &dto.BackupVerifyResponse{OK: ok, Message: message}, nil
}
