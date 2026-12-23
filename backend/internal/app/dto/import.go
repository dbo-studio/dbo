package dto

import (
	"encoding/json"
	"mime/multipart"

	"github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/invopop/validation"
)

const (
	ImportScopeTable    = "table"
	ImportScopeDatabase = "database"
)

type (
	ImportRequest struct {
		ConnectionID    int32                 `form:"connectionId"`
		Table           string                `form:"table"`
		Data            *multipart.FileHeader `form:"data"`
		FilePath        string                `form:"filePath"`
		Format          string                `form:"format"`
		Delimiter       string                `form:"delimiter"`
		Mapping         string                `form:"mapping"` // JSON object: file column -> table column
		Tables          string                `form:"tables"`  // JSON array of ImportTableMap
		Scope           string                `form:"scope"`
		Database        string                `form:"database"`
		Schema          string                `form:"schema"`
		ChunkSize       int                   `form:"chunkSize"`
		ContinueOnError bool                  `form:"continueOnError"`
		SkipErrors      bool                  `form:"skipErrors"`
		MaxErrors       int                   `form:"maxErrors"`
	}

	ImportPreviewRequest struct {
		Data         *multipart.FileHeader `form:"data"`
		FilePath     string                `form:"filePath"`
		Format       string                `form:"format"`
		Delimiter    string                `form:"delimiter"`
		Scope        string                `form:"scope"`
		ConnectionID int32                 `form:"connectionId"`
		Database     string                `form:"database"`
		Schema       string                `form:"schema"`
	}

	ImportPreviewFile struct {
		Name      string     `json:"name"`
		Format    string     `json:"format"`
		Columns   []string   `json:"columns"`
		Rows      [][]string `json:"rows"`
		TotalRows int        `json:"totalRows"`
		Table     string     `json:"table"`
	}

	ImportPreviewResponse struct {
		Columns        []string            `json:"columns"`
		Rows           [][]string          `json:"rows"`
		TotalRows      int                 `json:"totalRows"`
		FileSize       int64               `json:"fileSize"`
		Statements     int                 `json:"statements,omitempty"`
		Files          []ImportPreviewFile `json:"files,omitempty"`
		ExistingTables []string            `json:"existingTables,omitempty"`
	}

	ImportResponse struct {
		JobID int32 `json:"jobId"`
	}

	ExportEstimateRequest struct {
		ExportRequest
	}

	ExportEstimateResponse struct {
		Tables         int   `json:"tables"`
		Rows           int64 `json:"rows"`
		EstimatedBytes int64 `json:"estimatedBytes"`
	}
)

type (
	ImportJob = databaseContract.ImportJob
)

func (req ImportRequest) IsDatabase() bool {
	return req.Scope == ImportScopeDatabase
}

func (req ImportRequest) Validate() error {
	database := req.IsDatabase()

	return validation.ValidateStruct(&req,
		validation.Field(&req.ConnectionID, validation.Required, validation.Min(0)),
		validation.Field(&req.Table, validation.When(!database, validation.Required)),
		validation.Field(&req.Data, validation.When(req.FilePath == "", validation.Required)),
		validation.Field(&req.Format, validation.Required, validation.In("sql", "json", "csv", "zip")),
		validation.Field(&req.Delimiter, validation.Length(0, 1)),
		validation.Field(&req.MaxErrors, validation.Min(0), validation.Max(100)),
		validation.Field(&req.ChunkSize, validation.Min(0), validation.Max(1000)),
		validation.Field(&req.Scope, validation.In("", ImportScopeTable, ImportScopeDatabase)),
		validation.Field(&req.Format, validation.When(database, validation.In("sql", "zip").Error("database import requires sql or zip"))),
	)
}

func (req ImportPreviewRequest) Validate() error {
	return validation.ValidateStruct(&req,
		validation.Field(&req.Data, validation.When(req.FilePath == "", validation.Required)),
		validation.Field(&req.Format, validation.Required, validation.In("sql", "json", "csv", "zip")),
		validation.Field(&req.Delimiter, validation.Length(0, 1)),
		validation.Field(&req.Scope, validation.In("", ImportScopeTable, ImportScopeDatabase)),
	)
}

func ParseImportTables(raw string) ([]databaseContract.ImportTableMap, error) {
	if raw == "" {
		return nil, nil
	}

	var tables []databaseContract.ImportTableMap
	if err := json.Unmarshal([]byte(raw), &tables); err != nil {
		return nil, err
	}

	return tables, nil
}
