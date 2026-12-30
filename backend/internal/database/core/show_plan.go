package databaseCore

import (
	"context"
	"database/sql/driver"
	"errors"
	"strings"
	"time"

	"gorm.io/gorm"
)

// ShowPlan returns the plan SQL Server makes for the statement, which does not run.
func ShowPlan(ctx context.Context, db *gorm.DB, statement string) (string, error) {
	return planSession(ctx, db, "SHOWPLAN_XML", statement)
}

// ActualPlan runs the statement and returns the plan it ran with. Its rows are read and dropped.
func ActualPlan(ctx context.Context, db *gorm.DB, statement string) (string, error) {
	return planSession(ctx, db, "STATISTICS XML", statement)
}

// planSession uses a single session so the option cannot affect regular queries in the pool.
func planSession(ctx context.Context, db *gorm.DB, option, statement string) (plan string, err error) {
	pool, err := db.DB()
	if err != nil {
		return "", err
	}

	session, err := pool.Conn(ctx)
	if err != nil {
		return "", err
	}
	defer session.Close()

	if _, err := session.ExecContext(ctx, "SET "+option+" ON"); err != nil {
		_ = session.Raw(func(any) error { return driver.ErrBadConn })

		return "", err
	}

	defer func() {
		cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
		defer cancel()

		if _, resetErr := session.ExecContext(cleanup, "SET "+option+" OFF"); resetErr != nil {
			_ = session.Raw(func(any) error { return driver.ErrBadConn })
			err = errors.Join(err, resetErr)
		}
	}()

	rows, err := session.QueryContext(ctx, statement)
	if err != nil {
		return "", err
	}
	defer rows.Close()

	// The plan is the last result set, after the statement's own.
	for {
		columns, _ := rows.Columns()

		for rows.Next() {
			if len(columns) == 1 && strings.HasSuffix(columns[0], "XML Showplan") {
				if err := rows.Scan(&plan); err != nil {
					return "", err
				}
			}
		}

		if !rows.NextResultSet() {
			return plan, rows.Err()
		}
	}
}
