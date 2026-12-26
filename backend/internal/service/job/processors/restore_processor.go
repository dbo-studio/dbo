package processors

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/dbo-studio/dbo/internal/app/dto"
	databaseConnection "github.com/dbo-studio/dbo/internal/database/connection"
	databaseContract "github.com/dbo-studio/dbo/internal/database/contract"
	databaseCore "github.com/dbo-studio/dbo/internal/database/core"
	"github.com/dbo-studio/dbo/internal/model"
	"github.com/dbo-studio/dbo/internal/repository"
	serviceBackup "github.com/dbo-studio/dbo/internal/service/backup"
	serviceJob "github.com/dbo-studio/dbo/internal/service/job"
	serviceSecretStore "github.com/dbo-studio/dbo/internal/service/secret_store"
	"github.com/dbo-studio/dbo/pkg/apperror"
	"github.com/dbo-studio/dbo/pkg/helper"
	"github.com/dbo-studio/dbo/pkg/sqlguard"
)

// maxRestoreErrors bounds the error lines kept in a job result.
const maxRestoreErrors = 20

// RestoreProcessor replays a completed backup artifact into the target
// database: psql or mysql for SQL dumps, ATTACH-and-copy for SQLite files. The
// typed confirmation and Safe Mode were already enforced when the job was
// queued.
type RestoreProcessor struct {
	jobManager     serviceJob.IJobManager
	cm             *databaseConnection.ConnectionManager
	connectionRepo repository.IConnectionRepo
	artifactRepo   repository.IBackupArtifactRepo
	secrets        serviceSecretStore.ISecretStore
	remote         serviceBackup.Remote
}

func NewRestoreProcessor(jobManager serviceJob.IJobManager, cm *databaseConnection.ConnectionManager, connectionRepo repository.IConnectionRepo, artifactRepo repository.IBackupArtifactRepo, secrets serviceSecretStore.ISecretStore, remote serviceBackup.Remote) *RestoreProcessor {
	return &RestoreProcessor{
		jobManager:     jobManager,
		cm:             cm,
		connectionRepo: connectionRepo,
		artifactRepo:   artifactRepo,
		secrets:        secrets,
		remote:         remote,
	}
}

func (p *RestoreProcessor) GetType() model.JobType {
	return model.JobTypeRestore
}

func (p *RestoreProcessor) Process(ctx context.Context, job *model.Job) error {
	jobData, err := helper.ConvertToDTO[dto.RestoreJob]([]byte(job.Data))
	if err != nil {
		return err
	}

	ctx = helper.CtxWithOwnerID(ctx, jobData.OwnerID)

	connection, err := p.connectionRepo.Find(ctx, jobData.ConnectionID)
	if err != nil {
		return err
	}

	artifact, err := p.artifact(ctx, &jobData)
	if err != nil {
		return err
	}

	if jobData.SafetyJobID > 0 {
		safety, err := p.artifactRepo.FindByJob(ctx, jobData.SafetyJobID, jobData.OwnerID)
		if err != nil || safety.Status != model.BackupStatusCompleted {
			return apperror.ErrSafetyBackupFailed
		}
	}

	if err := serviceBackup.EnsureLocal(ctx, p.remote, artifact); err != nil {
		return err
	}

	if !helper.IsReadableBackupPath(artifact.FilePath) {
		return apperror.ErrInvalidSavePath
	}

	if err := p.jobManager.UpdateJobProgress(ctx, job, 10, "Restoring "+artifact.FileName); err != nil {
		return err
	}

	// A compressed or encrypted backup is opened into a private temp file that
	// is removed when the restore ends, whatever the outcome.
	if serviceBackup.IsEncrypted(artifact.FileName) || serviceBackup.IsCompressed(artifact.FileName) {
		plain := *artifact
		plain.FileName = serviceBackup.PlainName(artifact.FileName)
		plain.FilePath = filepath.Join(helper.BackupDir, fmt.Sprintf("restore_%d_%s", job.ID, plain.FileName))

		if err := serviceBackup.Unseal(artifact.FilePath, plain.FilePath, serviceBackup.TakePassphrase(job.ID)); err != nil {
			return err
		}

		defer func() { _ = os.Remove(plain.FilePath) }()

		artifact = &plain
	}

	if connection.ConnectionType == string(databaseContract.Sqlite) {
		return p.restoreSQLite(ctx, job, connection, artifact)
	}

	if databaseContract.IsMongo(connection.ConnectionType) {
		return p.restoreMongo(ctx, job, connection, &jobData, artifact)
	}

	if databaseContract.IsHostSQL(connection.ConnectionType) {
		return p.restoreHostSQL(ctx, job, connection, &jobData, artifact)
	}

	return p.restoreSQL(ctx, job, connection, &jobData, artifact)
}

// artifact is the backup to restore: the one asked for, or the one the copy's backup job made.
func (p *RestoreProcessor) artifact(ctx context.Context, jobData *dto.RestoreJob) (*model.BackupArtifact, error) {
	if jobData.SourceJobID == 0 {
		artifact, err := p.artifactRepo.FindByOwner(ctx, jobData.ArtifactID, jobData.OwnerID)
		if err != nil {
			return nil, apperror.ErrBackupNotFound
		}

		return artifact, nil
	}

	artifact, err := p.artifactRepo.FindByJob(ctx, jobData.SourceJobID, jobData.OwnerID)
	if err != nil || artifact.Status != model.BackupStatusCompleted {
		return nil, apperror.ErrCopyBackupFailed
	}

	return artifact, nil
}

// restoreMongo loads a mongodump archive with mongorestore. Existing documents with the same _id are
// kept, not overwritten: a restore adds what is missing.
func (p *RestoreProcessor) restoreMongo(ctx context.Context, job *model.Job, connection *model.Connection, jobData *dto.RestoreJob, artifact *model.BackupArtifact) error {
	if !strings.HasSuffix(artifact.FileName, ".archive") {
		return errors.New("this backup is not a MongoDB archive")
	}

	password, err := p.secrets.GetConnectionPassword(ctx, jobData.OwnerID, connection.ID)
	if err != nil {
		return err
	}

	cmd, err := serviceBackup.PlanMongoRestore(ctx, connection, password, artifact.Database, jobData.Database, artifact.FilePath)
	if errors.Is(err, serviceBackup.ErrNativeUnavailable) {
		return fmt.Errorf("%w: %s", apperror.ErrRestoreToolMissing, err.Error())
	}

	if err != nil {
		return err
	}

	if err := p.jobManager.UpdateJobProgress(ctx, job, 20, fmt.Sprintf("Running %s %s", cmd.Tool, cmd.Version)); err != nil {
		return err
	}

	if _, err := cmd.Run(ctx); err != nil {
		return err
	}

	return p.jobManager.UpdateJobProgress(ctx, job, 100, "Restore completed successfully")
}

// maxHostRestoreBytes bounds the script read into memory by the built-in restore.
const maxHostRestoreBytes = 256 << 20

// restoreHostSQL replays DBO's own dump into a SQL Server or ClickHouse connection, one statement at a time
// in the target database. Built-in dumps name tables without a database qualifier, so ClickHouse
// must USE the restore target first. It is not atomic: it stops at the first failing statement, and
// the statements before it stay applied (ClickHouse has no transactions, and a dump mixes DDL with data).
func (p *RestoreProcessor) restoreHostSQL(ctx context.Context, job *model.Job, connection *model.Connection, jobData *dto.RestoreJob, artifact *model.BackupArtifact) error {
	if !strings.HasSuffix(artifact.FileName, ".sql") {
		return errors.New("this backup is not a SQL dump")
	}

	info, err := os.Stat(artifact.FilePath)
	if err != nil {
		return err
	}

	if info.Size() > maxHostRestoreBytes {
		return fmt.Errorf("this backup is %d MB; the built-in restore reads at most %d MB", info.Size()>>20, maxHostRestoreBytes>>20)
	}

	raw, err := os.ReadFile(artifact.FilePath)
	if err != nil {
		return err
	}

	statements := sqlguard.Split(string(raw))

	db, err := p.cm.GetConnection(ctx, connection, false)
	if err != nil {
		return err
	}

	// Dump INSERTs are unqualified; without USE they land in the connection's default database.
	if connection.ConnectionType == databaseContract.ClickHouse && jobData.Database != "" {
		if err := db.WithContext(ctx).Exec("USE " + databaseCore.QuoteIdent(connection.ConnectionType, jobData.Database)).Error; err != nil {
			return fmt.Errorf("switch to database %s: %w", jobData.Database, err)
		}
	}

	for i, statement := range statements {
		if ctx.Err() != nil {
			return errors.New("job was canceled")
		}

		if err := db.WithContext(ctx).Exec(statement).Error; err != nil {
			return fmt.Errorf("restore stopped at statement %d of %d: %w", i+1, len(statements), err)
		}

		if i%50 == 0 {
			if err := p.jobManager.UpdateJobProgress(ctx, job, 10+85*i/len(statements), fmt.Sprintf("Restored %d of %d statements", i, len(statements))); err != nil {
				return err
			}
		}
	}

	return p.jobManager.UpdateJobProgress(ctx, job, 100, "Restore completed successfully")
}

func (p *RestoreProcessor) restoreSQLite(ctx context.Context, job *model.Job, connection *model.Connection, artifact *model.BackupArtifact) error {
	if !strings.HasSuffix(artifact.FileName, ".sqlite") {
		return errors.New("this backup is not a SQLite database file")
	}

	db, err := p.cm.GetConnection(ctx, connection, false)
	if err != nil {
		return err
	}

	if err := serviceBackup.RestoreSQLite(ctx, db, artifact.FilePath, artifact.Method == model.BackupMethodUploaded); err != nil {
		return err
	}

	return p.jobManager.UpdateJobProgress(ctx, job, 100, "Restore completed successfully")
}

func (p *RestoreProcessor) restoreSQL(ctx context.Context, job *model.Job, connection *model.Connection, jobData *dto.RestoreJob, artifact *model.BackupArtifact) error {
	if !strings.HasSuffix(artifact.FileName, ".sql") {
		return errors.New("this backup is not a SQL dump")
	}

	if artifact.Method == model.BackupMethodUploaded {
		if err := serviceBackup.ScanUploadedSQL(connection.ConnectionType, artifact.FilePath); err != nil {
			return err
		}
	}

	password, err := p.secrets.GetConnectionPassword(ctx, jobData.OwnerID, connection.ID)
	if err != nil {
		return err
	}

	if jobData.CreateDatabase {
		if err := p.createDatabase(ctx, connection, jobData.Database); err != nil {
			return err
		}
	}

	cmd, err := serviceBackup.PlanNativeRestore(ctx, connection, password, jobData.Database, artifact)
	if errors.Is(err, serviceBackup.ErrNativeUnavailable) {
		return fmt.Errorf("%w: %s", apperror.ErrRestoreToolMissing, err.Error())
	}

	if err != nil {
		return err
	}

	if err := p.jobManager.UpdateJobProgress(ctx, job, 20, fmt.Sprintf("Running %s %s", cmd.Tool, cmd.Version)); err != nil {
		return err
	}

	stderr, err := cmd.Run(ctx)
	if err != nil {
		return err
	}

	failures := restoreErrors(stderr)
	if len(failures) > 0 {
		return fmt.Errorf("restore finished with %d error(s); first: %s", len(failures), failures[0])
	}

	return p.jobManager.UpdateJobProgress(ctx, job, 100, "Restore completed successfully")
}

var restoreErrorLine = regexp.MustCompile(`^(psql:.*:[0-9]+: )?(ERROR|FATAL|PANIC):`)

// restoreErrors matches the diagnostic severity at the start of the message.
func restoreErrors(stderr string) []string {
	var failures []string

	for _, line := range strings.Split(stderr, "\n") {
		if !restoreErrorLine.MatchString(line) {
			continue
		}

		failures = append(failures, strings.TrimSpace(line))
		if len(failures) == maxRestoreErrors {
			break
		}
	}

	return failures
}

// createDatabase makes the target before the dump is replayed into it. The
// name was validated as a plain identifier when the request came in.
func (p *RestoreProcessor) createDatabase(ctx context.Context, connection *model.Connection, name string) error {
	db, err := p.cm.GetConnection(ctx, connection, false)
	if err != nil {
		return err
	}

	statement := "CREATE DATABASE " + databaseCore.QuoteIdent(connection.ConnectionType, name)
	if err := db.WithContext(ctx).Exec(statement).Error; err != nil {
		return fmt.Errorf("create database %s: %w", name, err)
	}

	return nil
}
