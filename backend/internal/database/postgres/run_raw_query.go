package databasePostgres

import (
	"context"
	"fmt"
	"strings"

	"github.com/dbo-studio/dbo/internal/app/dto"
	databaseConnection "github.com/dbo-studio/dbo/internal/database/connection"
	databaseCore "github.com/dbo-studio/dbo/internal/database/core"
	quote "github.com/dbo-studio/dbo/internal/database/ddl/quote"
	"github.com/dbo-studio/dbo/pkg/txsession"
	"github.com/samber/lo"
	"gorm.io/gorm"
)

type postgresRawQueryResolver struct {
	repo *PostgresRepository
}

func (r *PostgresRepository) RunRawQuery(ctx context.Context, req *dto.RawQueryRequest) (*dto.RawQueryResponse, error) {
	resp, err := r.runInSchema(ctx, req)
	if err != nil || resp == nil {
		return resp, err
	}

	return databaseCore.EnrichRawQueryResponse(ctx, req, resp, &postgresRawQueryResolver{repo: r})
}

func (r *postgresRawQueryResolver) IsBaseTable(ctx context.Context, database, schema *string, table string) (bool, error) {
	conn, err := r.repo.db(ctx, database)
	if err != nil {
		return false, err
	}

	var relkind string

	query := conn.WithContext(ctx).Raw(`
		SELECT c.relkind
		FROM pg_class c
		JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE c.relname = ?
			AND c.relkind IN ('r', 'v', 'm')
			AND n.nspname NOT IN ('pg_catalog', 'information_schema')
	`, table)

	if schema != nil && *schema != "" {
		query = conn.WithContext(ctx).Raw(`
			SELECT c.relkind
			FROM pg_class c
			JOIN pg_namespace n ON n.oid = c.relnamespace
			WHERE c.relname = ?
				AND n.nspname = ?
				AND c.relkind IN ('r', 'v', 'm')
		`, table, *schema)
	}

	err = query.Scan(&relkind).Error
	if err != nil {
		return false, err
	}

	return relkind == "r", nil
}

func (r *postgresRawQueryResolver) LoadTableColumns(ctx context.Context, database, schema *string, table string) ([]dto.Column, error) {
	columns, err := r.repo.columns(ctx, database, lo.ToPtr(table), schema, nil, true, true)
	if err != nil {
		return nil, err
	}

	return columnListToResponse(columns), nil
}

func (r *postgresRawQueryResolver) BuildNodeID(ctx context.Context, database, schema, table string) string {
	if database == "" {
		database = databaseConnection.DefaultPostgresqlDatabase(r.repo.base.Connection())
	}

	if schema == "" {
		if resolved, err := r.repo.tableSchema(ctx, stringPtrOrNil(database), table); err == nil && resolved != "" {
			schema = resolved
		} else {
			schema = "public"
		}
	}

	return fmt.Sprintf("%s.%s.%s", database, schema, table)
}

func (r *PostgresRepository) tableSchema(ctx context.Context, database *string, table string) (string, error) {
	conn, err := r.db(ctx, database)
	if err != nil {
		return "", err
	}

	var schema string

	err = conn.WithContext(ctx).Raw(`
		SELECT n.nspname
		FROM pg_class c
		JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE c.relname = ?
			AND c.relkind = 'r'
			AND n.nspname NOT IN ('pg_catalog', 'information_schema')
		ORDER BY CASE WHEN n.nspname = 'public' THEN 0 ELSE 1 END, n.nspname
		LIMIT 1
	`, table).Scan(&schema).Error
	if err != nil {
		return "", err
	}

	return schema, nil
}

func stringPtrOrNil(value string) *string {
	if value == "" {
		return nil
	}

	return lo.ToPtr(value)
}

func (r *PostgresRepository) StreamRawQuery(ctx context.Context, req *dto.RawQueryRequest, chunkSize int, fn func(columns []dto.Column, rows []map[string]any) error) error {
	pinned, release, err := r.pinSchema(ctx, req)
	if err != nil {
		return err
	}

	if pinned == nil {
		return r.base.StreamRawQuery(ctx, req, chunkSize, fn)
	}

	defer release()

	return r.base.StreamRawQueryOn(ctx, pinned, req.Query, chunkSize, fn)
}

// runInSchema runs the editor's query with the chosen schema first on search_path, so unqualified names
// resolve there. Inside a tab transaction the setting is local to it; otherwise a pinned connection is used.
func (r *PostgresRepository) runInSchema(ctx context.Context, req *dto.RawQueryRequest) (*dto.RawQueryResponse, error) {
	schema := strings.TrimSpace(lo.FromPtr(req.Schema))
	if tx := txsession.FromCtx(ctx); tx != nil && schema != "" {
		if err := tx.Exec("SET LOCAL search_path TO " + quote.PostgresIdent(schema) + ", public").Error; err != nil {
			return nil, err
		}

		return r.base.RunRawQuery(ctx, req)
	}

	pinned, release, err := r.pinSchema(ctx, req)
	if err != nil {
		return nil, err
	}

	if pinned == nil {
		return r.base.RunRawQuery(ctx, req)
	}

	defer release()

	return r.base.RunRawQueryOn(txsession.WithTx(ctx, pinned), pinned, req)
}

// pinSchema takes one pooled connection with the request's schema first on search_path. It returns nil when
// no schema was chosen. release puts the connection back clean: no open transaction, the default search_path.
func (r *PostgresRepository) pinSchema(ctx context.Context, req *dto.RawQueryRequest) (*gorm.DB, func(), error) {
	schema := strings.TrimSpace(lo.FromPtr(req.Schema))
	if schema == "" {
		return nil, nil, nil
	}

	db, err := r.db(ctx, req.Database)
	if err != nil {
		return nil, nil, err
	}

	sqlDB, err := db.DB()
	if err != nil {
		return nil, nil, err
	}

	conn, err := sqlDB.Conn(ctx)
	if err != nil {
		return nil, nil, err
	}

	pinned := db.Session(&gorm.Session{NewDB: true, Context: ctx})
	pinned.Statement.ConnPool = conn

	release := func() {
		cleanup := pinned.Session(&gorm.Session{Context: context.WithoutCancel(ctx)})
		_ = cleanup.Exec("ROLLBACK").Error
		_ = cleanup.Exec("RESET search_path").Error
		_ = conn.Close()
	}

	if err := pinned.Exec("SET search_path TO " + quote.PostgresIdent(schema) + ", public").Error; err != nil {
		release()
		return nil, nil, err
	}

	return pinned, release, nil
}
