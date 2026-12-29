package databaseCore

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"

	"github.com/ClickHouse/clickhouse-go/v2"
	"github.com/dbo-studio/dbo/internal/app/dto"
	databaseContract "github.com/dbo-studio/dbo/internal/database/contract"
	"gorm.io/gorm"
)

var errReadDone = errors.New("roll back the read")

// runReadOnly runs one statement where the engine itself refuses writes. SQL Server has no such session: there the
// statement's words are checked before (sqlguard.SyntaxSQLServer) and the transaction is always rolled back.
func runReadOnly(ctx context.Context, r *BaseRepository, db *gorm.DB, req *dto.RawQueryRequest) (result *dto.RawQueryResponse, err error) {
	engine := r.connection.ConnectionType

	switch engine {
	case databaseContract.ClickHouse:
		// 2 forbids writes but still lets the driver send its own settings.
		return runRawQuery(clickhouse.Context(ctx, clickhouse.WithSettings(clickhouse.Settings{"readonly": 2})), r, db, req)

	case databaseContract.Sqlite:
		scopeErr := db.WithContext(ctx).Connection(func(conn *gorm.DB) error {
			if err := conn.Exec("PRAGMA query_only = ON").Error; err != nil {
				return err
			}

			defer func() {
				off := conn.Session(&gorm.Session{Context: context.WithoutCancel(ctx)}).Exec("PRAGMA query_only = OFF").Error
				if pinned, ok := conn.Statement.ConnPool.(*sql.Conn); ok && off != nil {
					// The user's own writes must not land on a connection stuck in read-only.
					_ = pinned.Raw(func(any) error { return driver.ErrBadConn })
				}
			}()

			result, err = runRawQuery(ctx, r, conn, req)

			return nil
		})

		return emptyResult(result, req), errors.Join(err, scopeErr)

	default:
		opts := &sql.TxOptions{ReadOnly: engine != databaseContract.SQLServer}

		scopeErr := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			result, err = runRawQuery(ctx, r, tx, req)

			return errReadDone
		}, opts)
		if errors.Is(scopeErr, errReadDone) {
			scopeErr = nil
		}

		return emptyResult(result, req), errors.Join(err, scopeErr)
	}
}

func emptyResult(result *dto.RawQueryResponse, req *dto.RawQueryRequest) *dto.RawQueryResponse {
	if result == nil {
		return &dto.RawQueryResponse{Query: req.Query, Data: []map[string]any{}}
	}

	return result
}
