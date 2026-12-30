package databaseCore

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/dbo-studio/dbo/internal/app/dto"
	databaseContract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/dbo-studio/dbo/pkg/apperror"
	"github.com/dbo-studio/dbo/pkg/sqlguard"
	"github.com/dbo-studio/dbo/pkg/txsession"
	"github.com/samber/lo"
	"gorm.io/gorm"
)

// Syntax is how this connection's engine reads a statement.
func (r *BaseRepository) Syntax() sqlguard.Syntax {
	return databaseContract.SyntaxOf(r.connection.ConnectionType)
}

func (r *BaseRepository) RunRawQuery(ctx context.Context, req *dto.RawQueryRequest) (*dto.RawQueryResponse, error) {
	db := r.db
	database := strings.TrimSpace(lo.FromPtr(req.Database))

	if database != "" {
		scoped, err := r.DBForDatabase(ctx, database)
		if err != nil {
			if isContextCancelErr(ctx, err) {
				return nil, apperror.QueryCanceled()
			}

			return r.CommandResponseBuilder(&dto.RawQueryResponse{Query: req.Query}, 0, err), nil
		}

		db = scoped
	}

	return r.RunRawQueryOn(ctx, db, req)
}

func (r *BaseRepository) RunRawQueryOn(ctx context.Context, db *gorm.DB, req *dto.RawQueryRequest) (*dto.RawQueryResponse, error) {
	if tx := txsession.FromCtx(ctx); tx != nil {
		db = tx
	}

	run := runRawScript

	switch {
	case req.CheckOnly:
		run = checkStatement
	case req.ReadOnly:
		run = runReadOnly
	}

	startTime := time.Now()
	result, err := run(ctx, r, db, req)
	endTime := time.Since(startTime)

	if err != nil {
		if isContextCancelErr(ctx, err) {
			return nil, apperror.QueryCanceled()
		}

		response := r.CommandResponseBuilder(&dto.RawQueryResponse{Query: req.Query}, endTime, err)
		response.ErrorAt = ErrorLocation(r.Syntax(), req.Query, err)

		return response, nil
	}

	// No result columns means the (last) statement returned no rows, e.g. UPDATE/INSERT.
	if len(result.Columns) == 0 {
		return r.CommandResponseBuilder(result, endTime, nil), nil
	}

	return result, nil
}

func isContextCancelErr(ctx context.Context, err error) bool {
	if err == nil {
		return false
	}

	if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
		return true
	}

	if ctx.Err() != nil {
		return true
	}

	return false
}

// openRows runs the statement. With bound arguments it goes to the driver as it is, with the engine's own
// placeholders: gorm's Raw would rewrite every ? in the text, quoted or not.
func openRows(ctx context.Context, db *gorm.DB, req *dto.RawQueryRequest) (*sql.Rows, error) {
	if len(req.Args) == 0 {
		return db.WithContext(ctx).Raw(req.Query).Rows()
	}

	return db.WithContext(ctx).Statement.ConnPool.QueryContext(ctx, req.Query, req.Args...)
}

// runRawScript runs a multi-statement script one statement at a time on a single pinned connection, so
// BEGIN/COMMIT hold and the prepared-statement one-command limit does not apply. The last statement's
// result is returned. A single statement, or one with bound args, goes straight to runRawQuery. Inside a
// tab's open transaction (ctx carries it) the statements run on that transaction.
func runRawScript(ctx context.Context, r *BaseRepository, db *gorm.DB, req *dto.RawQueryRequest) (*dto.RawQueryResponse, error) {
	statements := sqlguard.SplitToRun(r.Syntax(), req.Query)
	if len(req.Args) > 0 || len(statements) < 2 {
		return runRawQuery(ctx, r, db, req)
	}

	inTx := txsession.FromCtx(ctx) != nil

	var result *dto.RawQueryResponse

	scope := db.WithContext(ctx).Connection
	// A session switched to another database already holds its one connection, and gorm cannot take one from it.
	if _, pinned := db.Statement.ConnPool.(*sql.Conn); inTx || pinned {
		scope = func(fc func(tx *gorm.DB) error) error { return fc(db) }
	}

	err := scope(func(conn *gorm.DB) error {
		for i, statement := range statements[:len(statements)-1] {
			if err := conn.Exec(statement).Error; err != nil {
				if !inTx {
					// Leave no aborted transaction on the pooled connection.
					_ = conn.Exec("ROLLBACK").Error
				}

				return &statementError{index: i, total: len(statements), err: err}
			}
		}

		last := *req
		last.Query = statements[len(statements)-1]

		var err error

		result, err = runRawQuery(ctx, r, conn, &last)
		if err != nil {
			if !inTx {
				_ = conn.Exec("ROLLBACK").Error
			}

			return &statementError{index: len(statements) - 1, total: len(statements), err: err}
		}

		return nil
	})

	if result == nil {
		result = &dto.RawQueryResponse{Data: []map[string]any{}}
	}

	result.Query = req.Query

	return result, err
}

func runRawQuery(ctx context.Context, r *BaseRepository, db *gorm.DB, req *dto.RawQueryRequest) (*dto.RawQueryResponse, error) {
	limit, _ := sqlguard.ResolveLimitPage(req.Limit, req.Page)

	rows, err := openRows(ctx, db, req)
	if err != nil {
		return &dto.RawQueryResponse{
			Query: req.Query,
			Data:  []map[string]any{},
			Limit: limit,
			Page:  lo.FromPtrOr(req.Page, 1),
		}, err
	}

	defer func(rows *sql.Rows) {
		if err := rows.Close(); err != nil {
			r.Logger().Error(fmt.Errorf("failed to close rows: %w", err))
		}
	}(rows)

	structures, queryResults, err := r.readRows(ctx, db, rows, limit)
	if err != nil {
		return nil, err
	}

	// A batch sent in one piece answers with a result for each statement; the last one with columns is shown.
	parts := sqlguard.Split(r.Syntax(), req.Query)
	for len(parts) > 1 && (len(structures) == 0 || lo.SomeBy(parts[:len(parts)-1], mayReturnRows)) {
		// The next result comes only after all rows of this one.
		for rows.Next() {
		}

		if !rows.NextResultSet() {
			break
		}

		columns, data, err := r.readRows(ctx, db, rows, limit)
		if err != nil {
			return nil, err
		}

		if len(columns) > 0 {
			structures, queryResults = columns, data
		}
	}

	if err := rows.Err(); err != nil {
		return nil, err
	}

	return &dto.RawQueryResponse{
		Query:   req.Query,
		Data:    queryResults,
		Columns: structures,
		Limit:   limit,
		Page:    max(lo.FromPtr(req.Page), 1),
	}, nil
}

// silentPattern finds the T-SQL statements that surely answer without rows.
var silentPattern = regexp.MustCompile(`(?i)^(?:declare|set|insert|update|delete|merge|select\s+@\w+\s*=)`)

func mayReturnRows(statement string) bool {
	return !silentPattern.MatchString(statement) || strings.Contains(strings.ToLower(statement), "output")
}

// readRows reads one result, up to limit rows.
func (r *BaseRepository) readRows(ctx context.Context, db *gorm.DB, rows *sql.Rows, limit int) ([]dto.Column, []map[string]any, error) {
	queryResults := make([]map[string]any, 0)

	columns, err := rows.Columns()
	if err != nil {
		return nil, nil, err
	}

	columnTypes, err := rows.ColumnTypes()
	if err != nil {
		return nil, nil, err
	}

	for rows.Next() {
		if err := ctx.Err(); err != nil {
			return nil, nil, err
		}

		var data map[string]any

		err := db.WithContext(ctx).ScanRows(rows, &data)
		if err != nil {
			return nil, nil, err
		}

		queryResults = append(queryResults, data)

		if len(queryResults) >= limit {
			break
		}
	}

	if err := rows.Err(); err != nil {
		return nil, nil, err
	}

	structures, columnMappedTypes := r.columnStructures(columns, columnTypes)

	for i := range queryResults {
		queryResults[i]["dbo_index"] = i
		queryResults[i]["editable"] = false
		queryResults[i] = SanitizeQueryResultsWithTypes(queryResults[i], columnMappedTypes)
	}

	return structures, queryResults, nil
}

func (r *BaseRepository) columnStructures(columns []string, columnTypes []*sql.ColumnType) ([]dto.Column, map[string]string) {
	structures := make([]dto.Column, 0, len(columns))
	columnMappedTypes := make(map[string]string, len(columns))

	for i, column := range columns {
		dbType := columnTypes[i].DatabaseTypeName()

		mappedType := r.ColumnMappedFormat(dbType)
		if length, ok := columnTypes[i].Length(); ok && strings.EqualFold(dbType, "TINYINT") && length == 1 {
			mappedType = MappedTypeBoolean
		}

		columnMappedTypes[column] = mappedType
		structures = append(structures, dto.Column{
			Name:       column,
			Type:       strings.ToLower(dbType),
			MappedType: mappedType,
			IsActive:   true,
		})
	}

	return structures, columnMappedTypes
}
