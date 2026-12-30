package processors

import (
	"archive/zip"
	"context"
	"encoding/base64"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/dbo-studio/dbo/internal/app/dto"
	"github.com/dbo-studio/dbo/internal/database"
	databaseConnection "github.com/dbo-studio/dbo/internal/database/connection"
	databaseContract "github.com/dbo-studio/dbo/internal/database/contract"
	databaseCore "github.com/dbo-studio/dbo/internal/database/core"
	"github.com/dbo-studio/dbo/internal/model"
	"github.com/dbo-studio/dbo/internal/repository"
	serviceJob "github.com/dbo-studio/dbo/internal/service/job"
	serviceSecretStore "github.com/dbo-studio/dbo/internal/service/secret_store"
	"github.com/dbo-studio/dbo/pkg/cache"
	"github.com/dbo-studio/dbo/pkg/csv"
	"github.com/dbo-studio/dbo/pkg/helper"
	"github.com/dbo-studio/dbo/pkg/sqlguard"
	"github.com/samber/lo"
	"gorm.io/gorm"
)

type ImportProcessor struct {
	jobManager     serviceJob.IJobManager
	cm             *databaseConnection.ConnectionManager
	connectionRepo repository.IConnectionRepo
	cache          cache.Cache
	secrets        serviceSecretStore.ISecretStore
}

func NewImportProcessor(jobManager serviceJob.IJobManager, cm *databaseConnection.ConnectionManager, connectionRepo repository.IConnectionRepo, secrets serviceSecretStore.ISecretStore, appCache cache.Cache) *ImportProcessor {
	return &ImportProcessor{
		jobManager:     jobManager,
		cm:             cm,
		connectionRepo: connectionRepo,
		cache:          appCache,
		secrets:        secrets,
	}
}

func (p *ImportProcessor) GetType() model.JobType {
	return model.JobTypeImport
}

func (p *ImportProcessor) Process(ctx context.Context, job *model.Job) error {
	if ctx.Err() != nil {
		return fmt.Errorf("job was canceled")
	}

	data, err := helper.ConvertToDTO[dto.ImportJob]([]byte(job.Data))
	if err != nil {
		return fmt.Errorf("could not convert job data to DTO: %w", err)
	}

	ownerID := data.OwnerID
	ctx = helper.CtxWithOwnerID(ctx, ownerID)

	if data.FilePath == "" && len(data.Data) > 0 {
		path, err := writeLegacyImportFile(data)
		if err != nil {
			return err
		}

		data.FilePath = path
	}

	if data.FilePath != "" {
		defer func() {
			if underImportDir(data.FilePath) {
				_ = os.Remove(data.FilePath)
			}
		}()
	}

	connection, err := p.connectionRepo.Find(ctx, data.ConnectionID)
	if err != nil {
		return err
	}

	// Pin password in-memory for the whole job so reconnects don't depend on SecretStore TTL.
	if connection.ConnectionType != "sqlite" {
		pw, err := p.secrets.GetConnectionPassword(ctx, ownerID, connection.ID)
		if err != nil {
			return err
		}

		ctx = helper.CtxWithConnectionPassword(ctx, pw)
	}

	repo, err := database.NewDatabaseRepository(ctx, connection, p.cm)
	if err != nil {
		return err
	}

	err = p.jobManager.UpdateJobProgress(ctx, job, 10, "Connected to database")
	if err != nil {
		return err
	}

	if ctx.Err() != nil {
		return fmt.Errorf("job was canceled")
	}

	err = p.jobManager.UpdateJobProgress(ctx, job, 20, "Starting import process")
	if err != nil {
		return err
	}

	if data.Scope == dto.ImportScopeDatabase {
		return p.processDatabase(ctx, job, connection, repo, data)
	}

	return p.processLargeFile(ctx, job, connection, repo, data, true)
}

func writeLegacyImportFile(data dto.ImportJob) (string, error) {
	raw := data.Data
	if decoded, err := base64.StdEncoding.DecodeString(string(data.Data)); err == nil {
		raw = decoded
	}

	if err := os.MkdirAll(helper.ImportDir, 0o700); err != nil {
		return "", err
	}

	f, err := os.CreateTemp(helper.ImportDir, "legacy-*")
	if err != nil {
		return "", err
	}

	if _, err := f.Write(raw); err != nil {
		_ = f.Close()
		_ = os.Remove(f.Name())

		return "", err
	}

	if err := f.Close(); err != nil {
		_ = os.Remove(f.Name())

		return "", err
	}

	return f.Name(), nil
}

func underImportDir(path string) bool {
	abs, err := filepath.Abs(path)
	if err != nil {
		return false
	}

	root, err := filepath.Abs(helper.ImportDir)
	if err != nil {
		return false
	}

	rel, err := filepath.Rel(root, abs)
	if err != nil {
		return false
	}

	return rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

func (p *ImportProcessor) processLargeFile(ctx context.Context, job *model.Job, connection *model.Connection, dbRepo databaseContract.DatabaseRepository, data dto.ImportJob, report bool) error {
	if ctx.Err() != nil {
		return fmt.Errorf("job was canceled")
	}

	if report {
		if err := p.jobManager.UpdateJobProgress(ctx, job, 30, "Parsing file"); err != nil {
			return err
		}
	}

	chunkSize := data.ChunkSize
	if chunkSize <= 0 {
		chunkSize = 1000
	}

	var (
		successRows, failedRows, totalRows int
		errors                             []databaseContract.ImportError
		columnNames                        []string
	)

	flush := func(rows [][]string) error {
		if len(rows) == 0 {
			return nil
		}

		mapped, cols, err := ApplyImportMapping(rows, columnNames, data.Mapping)
		if err != nil {
			return err
		}

		chunkSuccess, chunkFailed, chunkErrors := p.processChunk(ctx, dbRepo, data, cols, mapped)
		successRows += chunkSuccess
		failedRows += chunkFailed

		errors = append(errors, chunkErrors...)

		if !data.ContinueOnError && len(chunkErrors) > 0 {
			return fmt.Errorf("import failed: %v", chunkErrors[0].Message)
		}

		if data.MaxErrors > 0 && len(errors) >= data.MaxErrors {
			return fmt.Errorf("maximum errors reached (%d)", data.MaxErrors)
		}

		return nil
	}

	var err error

	switch data.Format {
	case "csv":
		err = streamCSVChunks(data.FilePath, data.Delimiter, chunkSize, func(cols []string, rows [][]string) error {
			columnNames = cols
			totalRows += len(rows)

			return flush(rows)
		})
	case "json":
		err = streamJSONChunks(data.FilePath, chunkSize, func(cols []string, rows [][]string) error {
			columnNames = cols
			totalRows += len(rows)

			return flush(rows)
		})
	case "sql":
		raw, readErr := os.ReadFile(data.FilePath)
		if readErr != nil {
			return readErr
		}

		rows, cols, parseErr := parseSQLFile(databaseContract.SyntaxOf(connection.ConnectionType), raw)
		if parseErr != nil {
			return parseErr
		}

		columnNames = cols
		totalRows = len(rows)

		for _, chunk := range lo.Chunk(rows, chunkSize) {
			if err := flush(chunk); err != nil {
				return err
			}
		}
	default:
		return fmt.Errorf("unsupported file format: %s", data.Format)
	}

	if err != nil {
		return err
	}

	if report {
		if err := p.jobManager.UpdateJobProgress(ctx, job, 100, "Import completed successfully"); err != nil {
			return err
		}
	}

	job.Result = model.JobResult{
		TotalRows:   totalRows,
		SuccessRows: successRows,
		FailedRows:  failedRows,
		Errors:      errors,
		Format:      data.Format,
		TableName:   data.Table,
	}

	return nil
}

func streamCSVChunks(path, delimiter string, chunkSize int, fn func(columns []string, rows [][]string) error) error {
	f, _, err := openImportFile(path)
	if err != nil {
		return err
	}

	defer func() { _ = f.Close() }()

	var (
		columns []string
		chunk   [][]string
	)

	err = csv.Stream(f, csvComma(delimiter), func(headers []string, row []string) error {
		if row == nil {
			columns = headers

			return nil
		}

		chunk = append(chunk, row)
		if len(chunk) < chunkSize {
			return nil
		}

		if err := fn(columns, chunk); err != nil {
			return err
		}

		chunk = nil

		return nil
	})
	if err != nil {
		return err
	}

	return fn(columns, chunk)
}

func streamJSONChunks(path string, chunkSize int, fn func(columns []string, rows [][]string) error) error {
	f, _, err := openImportFile(path)
	if err != nil {
		return err
	}

	defer func() { _ = f.Close() }()

	seen := map[string]bool{}

	var columns []string

	if err := streamJSONArray(f, func(obj map[string]any) error {
		for key := range obj {
			if !seen[key] {
				seen[key] = true
				columns = append(columns, key)
			}
		}

		return nil
	}); err != nil {
		return err
	}

	sortStrings(columns)

	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return err
	}

	var chunk [][]string

	err = streamJSONArray(f, func(obj map[string]any) error {
		row := make([]string, len(columns))
		for i, col := range columns {
			row[i] = helper.FormatSQLValue(obj[col])
		}

		chunk = append(chunk, row)
		if len(chunk) < chunkSize {
			return nil
		}

		if err := fn(columns, chunk); err != nil {
			return err
		}

		chunk = nil

		return nil
	})
	if err != nil {
		return err
	}

	return fn(columns, chunk)
}

func (p *ImportProcessor) processChunk(ctx context.Context, dbRepo databaseContract.DatabaseRepository, options dto.ImportJob, columnNames []string, rows [][]string) (int, int, []databaseContract.ImportError) {
	var (
		successRows, failedRows int
		errors                  []databaseContract.ImportError
	)

	importResult, err := dbRepo.ImportData(ctx, options, rows, columnNames)
	if err != nil {
		for i, row := range rows {
			failedRows++

			errors = append(errors, databaseContract.ImportError{
				Row:     i,
				Message: err.Error(),
				Value:   strings.Join(row, ","),
			})

			if !options.ContinueOnError {
				return successRows, failedRows, errors
			}

			if options.MaxErrors > 0 && len(errors) >= options.MaxErrors {
				return successRows, failedRows, errors
			}
		}
	} else {
		successRows = importResult.SuccessRows
		failedRows = importResult.FailedRows
		errors = importResult.Errors
	}

	return successRows, failedRows, errors
}

func (p *ImportProcessor) processDatabase(ctx context.Context, job *model.Job, connection *model.Connection, repo databaseContract.DatabaseRepository, data dto.ImportJob) error {
	switch data.Format {
	case "sql":
		return p.importSQLDump(ctx, job, connection, data)
	case "zip":
		return p.importZip(ctx, job, connection, repo, data)
	default:
		return fmt.Errorf("database import requires sql or zip")
	}
}

func (p *ImportProcessor) importSQLDump(ctx context.Context, job *model.Job, connection *model.Connection, data dto.ImportJob) error {
	raw, err := os.ReadFile(data.FilePath)
	if err != nil {
		return err
	}

	statements := sqlguard.SplitToRun(databaseContract.SyntaxOf(connection.ConnectionType), string(raw))

	db, err := p.cm.GetConnection(ctx, connection, false)
	if err != nil {
		return err
	}

	if err := useImportScope(ctx, db, connection.ConnectionType, data); err != nil {
		return err
	}

	var (
		success, failed int
		errors          []databaseContract.ImportError
		tables          []model.JobTableResult
	)

	runnable := 0

	for _, statement := range statements {
		if stripLeadingSQLComments(statement) != "" {
			runnable++
		}
	}

	done := 0

	for i, statement := range statements {
		if ctx.Err() != nil {
			return fmt.Errorf("job was canceled")
		}

		stmt := stripLeadingSQLComments(statement)
		if stmt == "" {
			continue
		}

		done++
		if err := p.jobManager.UpdateJobProgress(ctx, job, 20+70*done/max(runnable, 1), fmt.Sprintf("Statement %d/%d", done, runnable)); err != nil {
			return err
		}

		if err := db.WithContext(ctx).Exec(stmt).Error; err != nil {
			failed++

			errors = append(errors, databaseContract.ImportError{
				Row:     i + 1,
				Message: fmt.Sprintf("statement %d: %s", i+1, err.Error()),
			})

			if !data.ContinueOnError {
				return fmt.Errorf("import stopped at statement %d of %d: %w", i+1, len(statements), err)
			}

			if data.MaxErrors > 0 && len(errors) >= data.MaxErrors {
				return fmt.Errorf("maximum errors reached (%d)", data.MaxErrors)
			}

			continue
		}

		success++

		if name := sqlTargetTable(stmt); name != "" {
			tables = appendTableRows(tables, name, 1)
		}
	}

	if err := p.jobManager.UpdateJobProgress(ctx, job, 100, "Import completed successfully"); err != nil {
		return err
	}

	job.Result = model.JobResult{
		TotalRows:   runnable,
		SuccessRows: success,
		FailedRows:  failed,
		Errors:      errors,
		Format:      data.Format,
		Tables:      tables,
	}

	return nil
}

func appendTableRows(tables []model.JobTableResult, name string, rows int) []model.JobTableResult {
	for i := range tables {
		if tables[i].Name == name {
			tables[i].Rows += rows

			return tables
		}
	}

	return append(tables, model.JobTableResult{Name: name, Rows: rows})
}

func useImportScope(ctx context.Context, db *gorm.DB, connectionType string, data dto.ImportJob) error {
	switch {
	case data.Database != "" && databaseContract.IsMysqlFamily(connectionType):
		return db.WithContext(ctx).Exec("USE " + databaseCore.QuoteIdent(connectionType, data.Database)).Error
	case data.Schema != "" && databaseContract.IsPostgresFamily(connectionType):
		return db.WithContext(ctx).Exec("SET search_path TO " + databaseCore.QuoteIdent(connectionType, data.Schema)).Error
	default:
		return nil
	}
}

func (p *ImportProcessor) importZip(ctx context.Context, job *model.Job, connection *model.Connection, repo databaseContract.DatabaseRepository, data dto.ImportJob) error {
	zr, err := zip.OpenReader(data.FilePath)
	if err != nil {
		return err
	}

	defer func() { _ = zr.Close() }()

	byFile := map[string]databaseContract.ImportTableMap{}
	for _, item := range data.Tables {
		byFile[item.File] = item
		byFile[filepath.Base(item.File)] = item
	}

	existing, err := repo.ListTableNames(ctx, lo.EmptyableToPtr(data.Database), lo.EmptyableToPtr(data.Schema))
	if err != nil {
		return err
	}

	known := map[string]string{}
	for _, name := range existing {
		known[strings.ToLower(name)] = name
	}

	db, err := p.cm.GetConnection(ctx, connection, false)
	if err != nil {
		return err
	}

	if err := useImportScope(ctx, db, connection.ConnectionType, data); err != nil {
		return err
	}

	staging, err := os.MkdirTemp(helper.ImportDir, "zip-*")
	if err != nil {
		return err
	}

	defer func() { _ = os.RemoveAll(staging) }()

	var (
		successRows, failedRows, totalRows int
		errors                             []databaseContract.ImportError
		tables                             []model.JobTableResult
		entries                            []*zip.File
	)

	for _, f := range zr.File {
		if f.FileInfo().IsDir() {
			continue
		}

		ext := strings.ToLower(filepath.Ext(f.Name))
		if ext != ".csv" && ext != ".json" {
			continue
		}

		entries = append(entries, f)
	}

	for i, f := range entries {
		if ctx.Err() != nil {
			return fmt.Errorf("job was canceled")
		}

		base := filepath.Base(f.Name)
		item, mapped := byFile[f.Name]

		if !mapped {
			item, mapped = byFile[base]
		}

		if mapped && item.Skip {
			continue
		}

		target := tableNameFromFile(base)
		if mapped && item.Table != "" {
			target = item.Table
		} else if name, ok := known[strings.ToLower(target)]; ok {
			target = name
		}

		msg, _ := jsonPhase("table", i+1, len(entries), target)
		if err := p.jobManager.UpdateJobProgress(ctx, job, 20+70*i/max(len(entries), 1), msg); err != nil {
			return err
		}

		dest := filepath.Join(staging, base)
		if err := extractZipEntry(f, dest); err != nil {
			return err
		}

		format := strings.TrimPrefix(strings.ToLower(filepath.Ext(base)), ".")
		fileJob := data
		fileJob.Table = target
		fileJob.FilePath = dest
		fileJob.Format = format
		fileJob.Scope = dto.ImportScopeTable

		if mapped {
			fileJob.Mapping = item.Mapping
		}

		create := mapped && item.Create
		if !mapped {
			if _, ok := known[strings.ToLower(target)]; !ok {
				create = true
			}
		}

		if create {
			if err := createTableFromFile(ctx, db, connection.ConnectionType, dest, format, data.Delimiter, target); err != nil {
				failedRows++

				errors = append(errors, databaseContract.ImportError{Message: fmt.Sprintf("%s: %s", target, err.Error())})
				if !data.ContinueOnError {
					return err
				}

				continue
			}

			known[strings.ToLower(target)] = target
		}

		chunkJob := &model.Job{ID: job.ID}
		if err := p.processLargeFile(ctx, chunkJob, connection, repo, fileJob, false); err != nil {
			failedRows++

			errors = append(errors, databaseContract.ImportError{Message: fmt.Sprintf("%s: %s", target, err.Error())})
			if !data.ContinueOnError {
				return fmt.Errorf("%s: %w", target, err)
			}

			continue
		}

		successRows += chunkJob.Result.SuccessRows
		failedRows += chunkJob.Result.FailedRows
		totalRows += chunkJob.Result.TotalRows
		errors = append(errors, chunkJob.Result.Errors...)
		tables = append(tables, model.JobTableResult{Name: target, Rows: chunkJob.Result.SuccessRows})
	}

	if err := p.jobManager.UpdateJobProgress(ctx, job, 100, "Import completed successfully"); err != nil {
		return err
	}

	job.Result = model.JobResult{
		TotalRows:   totalRows,
		SuccessRows: successRows,
		FailedRows:  failedRows,
		Errors:      errors,
		Format:      data.Format,
		Tables:      tables,
	}

	return nil
}

func jsonPhase(phase string, done, total int, name string) (string, error) {
	return fmt.Sprintf(`{"phase":"%s","done":%d,"total":%d,"name":"%s"}`, phase, done, total, name), nil
}

func createTableFromFile(ctx context.Context, db *gorm.DB, connectionType, path, format, delimiter, table string) error {
	var (
		columns []string
		err     error
	)

	switch format {
	case "csv":
		columns, _, _, err = previewCSV(path, delimiter)
	case "json":
		columns, _, _, err = previewJSON(path)
	default:
		return fmt.Errorf("unsupported file format: %s", format)
	}

	if err != nil {
		return err
	}

	if len(columns) == 0 {
		return fmt.Errorf("no columns to create table %s", table)
	}

	defs := make([]string, len(columns))
	for i, col := range columns {
		defs[i] = databaseCore.QuoteIdent(connectionType, col) + " TEXT"
	}

	sql := fmt.Sprintf("CREATE TABLE IF NOT EXISTS %s (%s)", databaseCore.QuoteIdent(connectionType, table), strings.Join(defs, ", "))

	return db.WithContext(ctx).Exec(sql).Error
}
