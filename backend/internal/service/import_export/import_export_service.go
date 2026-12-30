package serviceImportExport

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"os"
	"path/filepath"
	"strings"

	"github.com/dbo-studio/dbo/config"
	"github.com/dbo-studio/dbo/internal/app/dto"
	"github.com/dbo-studio/dbo/internal/database"
	databaseConnection "github.com/dbo-studio/dbo/internal/database/connection"
	databaseContract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/dbo-studio/dbo/internal/model"
	"github.com/dbo-studio/dbo/internal/repository"
	serviceJob "github.com/dbo-studio/dbo/internal/service/job"
	"github.com/dbo-studio/dbo/internal/service/job/processors"
	serviceSecretStore "github.com/dbo-studio/dbo/internal/service/secret_store"
	"github.com/dbo-studio/dbo/pkg/apperror"
	"github.com/dbo-studio/dbo/pkg/cache"
	"github.com/dbo-studio/dbo/pkg/helper"
	"github.com/dbo-studio/dbo/pkg/logger"
	"github.com/dbo-studio/dbo/pkg/permission"
	"github.com/dbo-studio/dbo/pkg/sqlguard"
	"github.com/samber/lo"
)

type IImportExport interface {
	Import(ctx context.Context, req *dto.ImportRequest) (*dto.ImportResponse, error)
	ImportPreview(ctx context.Context, req *dto.ImportPreviewRequest) (*dto.ImportPreviewResponse, error)
	Export(ctx context.Context, req *dto.ExportRequest) (*dto.ExportResponse, error)
	ExportEstimate(ctx context.Context, req *dto.ExportRequest) (*dto.ExportEstimateResponse, error)
}

type IImportExportImpl struct {
	jobManager     serviceJob.IJobManager
	cfg            *config.Config
	logger         logger.Logger
	connectionRepo repository.IConnectionRepo
	cm             *databaseConnection.ConnectionManager
	secrets        serviceSecretStore.ISecretStore
	cache          cache.Cache
}

func NewImportExportService(jobManager serviceJob.IJobManager, cfg *config.Config, appLogger logger.Logger, connectionRepo repository.IConnectionRepo, cm *databaseConnection.ConnectionManager, secrets serviceSecretStore.ISecretStore, appCache cache.Cache) IImportExport {
	return IImportExportImpl{
		jobManager:     jobManager,
		cfg:            cfg,
		logger:         appLogger,
		connectionRepo: connectionRepo,
		cm:             cm,
		secrets:        secrets,
		cache:          appCache,
	}
}

func (s IImportExportImpl) desktop() bool {
	return s.cfg != nil && s.cfg.App.Client == config.ClientDesktop
}

func (s IImportExportImpl) stageUpload(header *multipart.FileHeader, filePath, format string) (string, int64, error) {
	if err := os.MkdirAll(helper.ImportDir, 0o700); err != nil {
		return "", 0, apperror.InternalServerError(err)
	}

	if filePath != "" {
		if !s.desktop() {
			return "", 0, apperror.BadRequest(apperror.ErrInvalidSavePath)
		}

		if err := helper.ValidateExportSavePath(filePath, true); err != nil {
			return "", 0, apperror.BadRequest(apperror.ErrInvalidSavePath)
		}

		src, err := os.Open(filePath)
		if err != nil {
			return "", 0, apperror.BadRequest(err)
		}

		defer func() { _ = src.Close() }()

		return copyImportFile(src, format)
	}

	if header == nil {
		return "", 0, apperror.BadRequest(fmt.Errorf("import file is required"))
	}

	file, err := header.Open()
	if err != nil {
		return "", 0, apperror.BadRequest(err)
	}

	defer func(file multipart.File) {
		if err := file.Close(); err != nil {
			s.logger.Error(fmt.Errorf("failed to close upload: %w", err))
		}
	}(file)

	return copyImportFile(file, format)
}

func copyImportFile(src io.Reader, format string) (string, int64, error) {
	ext := format
	if ext == "" {
		ext = "bin"
	}

	dst, err := os.CreateTemp(helper.ImportDir, "import-*."+ext)
	if err != nil {
		return "", 0, apperror.InternalServerError(err)
	}

	n, err := io.Copy(dst, io.LimitReader(src, helper.MaxUploadSize+1))

	closeErr := dst.Close()
	if err != nil {
		_ = os.Remove(dst.Name())

		return "", 0, apperror.BadRequest(err)
	}

	if closeErr != nil {
		_ = os.Remove(dst.Name())

		return "", 0, apperror.InternalServerError(closeErr)
	}

	if n > helper.MaxUploadSize {
		_ = os.Remove(dst.Name())

		return "", 0, apperror.BadRequest(apperror.ErrImportFileTooLarge)
	}

	return dst.Name(), n, nil
}

func (s IImportExportImpl) ImportPreview(ctx context.Context, req *dto.ImportPreviewRequest) (*dto.ImportPreviewResponse, error) {
	if err := helper.RequirePermission(ctx, permission.DataImport); err != nil {
		return nil, err
	}

	path, size, err := s.stageUpload(req.Data, req.FilePath, req.Format)
	if err != nil {
		return nil, err
	}

	defer func() { _ = os.Remove(path) }()

	var syntax sqlguard.Syntax

	if req.Format == "sql" && req.ConnectionID > 0 {
		connection, err := s.connectionRepo.Find(ctx, req.ConnectionID)
		if err != nil {
			return nil, apperror.NotFound(apperror.ErrConnectionNotFound)
		}

		syntax = databaseContract.SyntaxOf(connection.ConnectionType)
	}

	preview, err := previewByFormat(syntax, req, path, size)
	if err != nil {
		return nil, err
	}

	if req.Scope == dto.ImportScopeDatabase && req.ConnectionID > 0 {
		tables, listErr := s.listImportTables(ctx, req)
		if listErr != nil {
			return nil, listErr
		}

		preview.ExistingTables = tables
	}

	return preview, nil
}

func previewByFormat(syntax sqlguard.Syntax, req *dto.ImportPreviewRequest, path string, size int64) (*dto.ImportPreviewResponse, error) {
	switch req.Format {
	case "zip":
		return previewZip(path, size, req.Delimiter)
	case "sql":
		if req.Scope == dto.ImportScopeDatabase {
			statements, tables, err := processors.PreviewSQLDump(syntax, path)
			if err != nil {
				return nil, apperror.BadRequest(err)
			}

			files := make([]dto.ImportPreviewFile, 0, len(tables))
			for _, table := range tables {
				files = append(files, dto.ImportPreviewFile{Name: table, Format: "sql", Table: table})
			}

			return &dto.ImportPreviewResponse{FileSize: size, Statements: statements, TotalRows: statements, Files: files}, nil
		}

		columns, rows, total, statements, err := processors.PreviewSQLInserts(syntax, path)
		if err != nil {
			return nil, apperror.BadRequest(err)
		}

		return &dto.ImportPreviewResponse{Columns: columns, Rows: rows, TotalRows: total, FileSize: size, Statements: statements}, nil
	case "csv":
		columns, rows, total, err := processors.PreviewCSV(path, req.Delimiter)
		if err != nil {
			return nil, apperror.BadRequest(err)
		}

		return &dto.ImportPreviewResponse{Columns: columns, Rows: rows, TotalRows: total, FileSize: size}, nil
	case "json":
		columns, rows, total, err := processors.PreviewJSON(path)
		if err != nil {
			return nil, apperror.BadRequest(err)
		}

		return &dto.ImportPreviewResponse{Columns: columns, Rows: rows, TotalRows: total, FileSize: size}, nil
	default:
		return nil, apperror.BadRequest(fmt.Errorf("unsupported file format: %s", req.Format))
	}
}

func (s IImportExportImpl) listImportTables(ctx context.Context, req *dto.ImportPreviewRequest) ([]string, error) {
	connection, err := s.connectionRepo.Find(ctx, req.ConnectionID)
	if err != nil {
		return nil, err
	}

	if connection.ConnectionType != "sqlite" {
		pw, err := s.secrets.GetConnectionPassword(ctx, helper.CtxOwnerID(ctx), connection.ID)
		if err != nil {
			return nil, err
		}

		ctx = helper.CtxWithConnectionPassword(ctx, pw)
	}

	repo, err := database.NewDatabaseRepository(ctx, connection, s.cm)
	if err != nil {
		return nil, err
	}

	tables, err := repo.ListTableNames(ctx, lo.EmptyableToPtr(req.Database), lo.EmptyableToPtr(req.Schema))
	if err != nil {
		return nil, apperror.DriverError(err)
	}

	return tables, nil
}

func previewZip(path string, size int64, delimiter string) (*dto.ImportPreviewResponse, error) {
	entries, err := processors.ListZipFiles(path)
	if err != nil {
		return nil, apperror.BadRequest(err)
	}

	if len(entries) == 0 {
		return nil, apperror.BadRequest(fmt.Errorf("zip contains no csv or json files"))
	}

	staging, err := os.MkdirTemp(helper.ImportDir, "preview-*")
	if err != nil {
		return nil, apperror.InternalServerError(err)
	}

	defer func() { _ = os.RemoveAll(staging) }()

	files := make([]dto.ImportPreviewFile, 0, len(entries))
	total := 0

	for _, name := range entries {
		base := filepath.Base(name)
		dest := filepath.Join(staging, base)

		if err := processors.ExtractZipEntry(path, name, dest); err != nil {
			return nil, apperror.BadRequest(err)
		}

		format := strings.TrimPrefix(strings.ToLower(filepath.Ext(base)), ".")

		var (
			columns []string
			rows    [][]string
			n       int
		)

		switch format {
		case "csv":
			columns, rows, n, err = processors.PreviewCSV(dest, delimiter)
		case "json":
			columns, rows, n, err = processors.PreviewJSON(dest)
		}

		if err != nil {
			return nil, apperror.BadRequest(fmt.Errorf("%s: %w", base, err))
		}

		total += n
		files = append(files, dto.ImportPreviewFile{
			Name:      base,
			Format:    format,
			Columns:   columns,
			Rows:      rows,
			TotalRows: n,
			Table:     processors.TableNameFromFile(base),
		})
	}

	return &dto.ImportPreviewResponse{Files: files, TotalRows: total, FileSize: size}, nil
}

func (s IImportExportImpl) Import(ctx context.Context, req *dto.ImportRequest) (*dto.ImportResponse, error) {
	if err := helper.RequirePermission(ctx, permission.DataImport); err != nil {
		return nil, err
	}

	path, _, err := s.stageUpload(req.Data, req.FilePath, req.Format)
	if err != nil {
		return nil, err
	}

	var mapping map[string]string
	if req.Mapping != "" {
		if err := json.Unmarshal([]byte(req.Mapping), &mapping); err != nil {
			_ = os.Remove(path)

			return nil, apperror.BadRequest(fmt.Errorf("invalid column mapping: %w", err))
		}
	}

	tables, err := dto.ParseImportTables(req.Tables)
	if err != nil {
		_ = os.Remove(path)

		return nil, apperror.BadRequest(fmt.Errorf("invalid table mapping: %w", err))
	}

	chunkSize := req.ChunkSize
	if chunkSize <= 0 {
		chunkSize = 1000
	}

	scope := req.Scope
	if scope == "" {
		scope = dto.ImportScopeTable
	}

	jobData := helper.StructToJSON(dto.ImportJob{
		OwnerID:         helper.CtxOwnerID(ctx),
		ConnectionID:    req.ConnectionID,
		Table:           req.Table,
		FilePath:        path,
		Format:          req.Format,
		Delimiter:       req.Delimiter,
		Mapping:         mapping,
		ContinueOnError: req.ContinueOnError,
		SkipErrors:      req.SkipErrors,
		MaxErrors:       req.MaxErrors,
		ChunkSize:       chunkSize,
		Scope:           scope,
		Database:        req.Database,
		Schema:          req.Schema,
		Tables:          tables,
	})

	j, err := s.jobManager.CreateJob(model.JobTypeImport, helper.CtxOwnerID(ctx), jobData)
	if err != nil {
		_ = os.Remove(path)

		return nil, apperror.InternalServerError(err)
	}

	return &dto.ImportResponse{
		JobID: int32(j.ID),
	}, nil
}

func (s IImportExportImpl) Export(ctx context.Context, req *dto.ExportRequest) (*dto.ExportResponse, error) {
	if err := helper.RequirePermission(ctx, permission.DataExport); err != nil {
		return nil, err
	}

	if req.ChunkSize <= 0 {
		req.ChunkSize = 1000
	}

	// SavePath is only honored for desktop builds, where it comes from the
	// native save dialog. Web clients must never control an absolute path.
	cfg := s.cfg
	if cfg == nil || cfg.App.Client != config.ClientDesktop {
		if req.SavePath != "" {
			return nil, apperror.BadRequest(apperror.ErrInvalidSavePath)
		}
	} else if err := helper.ValidateExportSavePath(req.SavePath, true); err != nil {
		return nil, apperror.BadRequest(apperror.ErrInvalidSavePath)
	}

	// Exports are read-only by definition; never hand a write statement to the
	// background job, which would bypass Safe Mode gating.
	if !req.IsMultiTable() {
		connection, err := s.connectionRepo.Find(ctx, req.ConnectionID)
		if err != nil {
			return nil, apperror.NotFound(apperror.ErrConnectionNotFound)
		}

		if class := sqlguard.ClassifySQL(databaseContract.SyntaxOf(connection.ConnectionType), req.Query).Class; class != sqlguard.ClassRead {
			return nil, apperror.BadRequest(apperror.ErrExportQueryNotRead)
		}
	}

	j, err := s.jobManager.CreateJob(model.JobTypeExport, helper.CtxOwnerID(ctx), helper.StructToJSON(dto.ExportJob{
		OwnerID:       helper.CtxOwnerID(ctx),
		ExportRequest: *req,
	}))
	if err != nil {
		return nil, err
	}

	return &dto.ExportResponse{
		JobID: int32(j.ID),
	}, nil
}

func (s IImportExportImpl) ExportEstimate(ctx context.Context, req *dto.ExportRequest) (*dto.ExportEstimateResponse, error) {
	if err := helper.RequirePermission(ctx, permission.DataExport); err != nil {
		return nil, err
	}

	if err := req.Validate(); err != nil {
		return nil, apperror.Validation(err)
	}

	connection, err := s.connectionRepo.Find(ctx, req.ConnectionID)
	if err != nil {
		return nil, err
	}

	ownerID := helper.CtxOwnerID(ctx)
	if connection.ConnectionType != "sqlite" {
		pw, err := s.secrets.GetConnectionPassword(ctx, ownerID, connection.ID)
		if err != nil {
			return nil, err
		}

		ctx = helper.CtxWithConnectionPassword(ctx, pw)
	}

	repo, err := database.NewDatabaseRepository(ctx, connection, s.cm)
	if err != nil {
		return nil, err
	}

	job := dto.ExportJob{OwnerID: ownerID, ExportRequest: *req}

	targets, err := processors.ExportTargets(ctx, s.cache, repo, connection, &job)
	if err != nil {
		return nil, apperror.BadRequest(err)
	}

	db, err := s.cm.GetConnection(ctx, connection, false)
	if err != nil {
		return nil, err
	}

	var rows int64

	for _, target := range targets {
		countQuery := "SELECT COUNT(*) FROM (" + target.Query + ") AS dbo_export_count"

		var n int64
		if err := db.WithContext(ctx).Raw(countQuery).Scan(&n).Error; err != nil {
			return nil, apperror.DriverError(err)
		}

		rows += n
	}

	return &dto.ExportEstimateResponse{
		Tables:         len(targets),
		Rows:           rows,
		EstimatedBytes: rows * 64,
	}, nil
}
