package databaseCore

import (
	"context"
	"errors"
	"slices"

	"github.com/ClickHouse/clickhouse-go/v2"
	"github.com/dbo-studio/dbo/internal/app/dto"
	databaseContract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/dbo-studio/dbo/pkg/sqlguard"
	"github.com/go-sql-driver/mysql"
	"github.com/jackc/pgx/v5/pgconn"
	mssql "github.com/microsoft/go-mssqldb"
	"gorm.io/gorm"
)

// checkStatement has the engine compile the statement; nothing runs. An error is about the statement itself: what
// says nothing about it (a permission, a lock, a statement that cannot be prepared) is dropped.
func checkStatement(ctx context.Context, r *BaseRepository, db *gorm.DB, req *dto.RawQueryRequest) (*dto.RawQueryResponse, error) {
	accepted := &dto.RawQueryResponse{Query: req.Query}
	engine := r.connection.ConnectionType

	if !sqlguard.Compilable(databaseContract.SyntaxOf(engine), req.Query) {
		return accepted, nil
	}

	var err error

	switch engine {
	case databaseContract.SQLServer:
		_, err = ShowPlan(ctx, db, req.Query)
	case databaseContract.ClickHouse:
		err = explainClickHouse(ctx, db, req.Query)
	default:
		err = prepare(ctx, db, req.Query)
	}

	if err != nil && ctx.Err() == nil && !blamesStatement(err) {
		return accepted, nil
	}

	return accepted, err
}

// prepare sends the statement to be parsed and never executes it.
func prepare(ctx context.Context, db *gorm.DB, query string) error {
	statement, err := db.Statement.ConnPool.PrepareContext(ctx, query)
	if err != nil {
		return err
	}

	return statement.Close()
}

// explainClickHouse checks the names of a SELECT and only the syntax of the rest: ClickHouse cannot plan those.
func explainClickHouse(ctx context.Context, db *gorm.DB, query string) error {
	prefix := "EXPLAIN AST "
	if sqlguard.ClassifySQL(sqlguard.SyntaxClickHouse, query).Class == sqlguard.ClassRead {
		prefix = "EXPLAIN PLAN "
	}

	// Planning evaluates scalar subqueries, so what it may read is bounded.
	settings := clickhouse.Settings{"readonly": 2, "max_execution_time": 2, "max_rows_to_read": 100_000}

	rows, err := db.Statement.ConnPool.QueryContext(clickhouse.Context(ctx, clickhouse.WithSettings(settings)), prefix+query)
	if err != nil {
		return &explainError{prefix: prefix, err: err}
	}
	defer rows.Close()

	for rows.Next() {
	}

	if err := rows.Err(); err != nil {
		return &explainError{prefix: prefix, err: err}
	}

	return nil
}

// blamesStatement tells a mistake in the statement from the server not being able to check it.
func blamesStatement(err error) bool {
	var (
		pg *pgconn.PgError
		my *mysql.MySQLError
		ms mssql.Error
		ch *clickhouse.Exception
	)

	switch {
	case errors.As(err, &pg):
		// 42: syntax and names, 22: a literal of the wrong type, 0A: not supported.
		return pg.Code != "42501" && slices.Contains([]string{"42", "22", "0A"}, pg.Code[:2])
	case errors.As(err, &my):
		// Not preparable, locks, interruptions and server limits.
		return !slices.Contains([]uint16{1040, 1203, 1205, 1213, 1295, 1317, 1390, 1461, 1615, 3024}, my.Number)
	case errors.As(err, &ms):
		// No SHOWPLAN permission, deadlock, lock timeout, a MERGE sent without its closing semicolon.
		return !slices.Contains([]int32{262, 1205, 1222, 10713}, ms.Number)
	case errors.As(err, &ch):
		// Limits (rows, time, memory), read-only and access refusals.
		return !slices.Contains([]int32{158, 159, 160, 164, 241, 307, 394, 396, 497}, ch.Code)
	default:
		return true
	}
}
