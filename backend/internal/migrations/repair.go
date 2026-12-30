package migrations

import (
	"context"
	"database/sql"
)

// schemaMarkers finds the newest SQL migration a schema already has, newest first. Migrations up to 51 check the
// schema themselves; these fail when they run twice.
var schemaMarkers = []struct {
	version int
	query   string
}{
	{62, `SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='collection_teams'`},
	{61, `SELECT COUNT(*) FROM pragma_table_info('dashboard_shares') WHERE name='allow_values'`},
	{60, `SELECT COUNT(*) FROM pragma_table_info('dashboard_subscriptions') WHERE name='alert'`},
	{59, `SELECT COUNT(*) FROM pragma_table_info('dashboards') WHERE name='connection_id' AND "notnull"=0
		AND EXISTS (SELECT 1 FROM pragma_table_info('dashboards') WHERE name='collection_id')`},
	{58, `SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='report_collections'`},
	{57, `SELECT COUNT(*) FROM pragma_table_info('dashboard_cards') WHERE name='click_action'`},
	{56, `SELECT COUNT(*) FROM pragma_table_info('dashboards') WHERE name='tabs'`},
	{55, `SELECT COUNT(*) FROM pragma_table_info('dashboard_cards') WHERE name='kind'`},
	{54, `SELECT COUNT(*) FROM pragma_table_info('dashboards') WHERE name='filters'`},
	{53, `SELECT COUNT(*) FROM pragma_table_info('dashboard_cards') WHERE name='x'`},
	{52, `SELECT COUNT(*) FROM pragma_table_info('backup_artifacts') WHERE name='postgres_clean'`},
}

// repairLostHistory records the migrations a schema already has when goose_db_version says otherwise. "Reset all data"
// used to empty that table, and the next start then stopped on "duplicate column name".
func repairLostHistory(ctx context.Context, db *sql.DB) error {
	var recorded int
	if err := db.QueryRowContext(ctx,
		`SELECT COALESCE(MAX(version_id), 0) FROM goose_db_version WHERE is_applied = 1`).Scan(&recorded); err != nil {
		return err
	}

	for _, marker := range schemaMarkers {
		if marker.version <= recorded {
			return nil
		}

		var found int
		if err := db.QueryRowContext(ctx, marker.query).Scan(&found); err != nil {
			return err
		}

		if found == 0 {
			continue
		}

		// Ascending, because goose reads the current version from the last row.
		_, err := db.ExecContext(ctx, `
			WITH RECURSIVE v(n) AS (SELECT ? UNION ALL SELECT n + 1 FROM v WHERE n < ?)
			INSERT INTO goose_db_version (version_id, is_applied) SELECT n, 1 FROM v ORDER BY n
		`, recorded+1, marker.version)

		return err
	}

	return nil
}

// repairGooseVersionTable fixes a broken goose state where goose_db_version exists but
// has no applied rows. Goose then returns ErrNoNextVersion and skips all migrations.
func repairGooseVersionTable(ctx context.Context, db *sql.DB) error {
	var tableExists int
	if err := db.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='goose_db_version'
	`).Scan(&tableExists); err != nil {
		return err
	}

	if tableExists == 0 {
		return nil
	}

	if err := repairLostHistory(ctx, db); err != nil {
		return err
	}

	var applied int
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM goose_db_version WHERE is_applied = 1`).Scan(&applied); err != nil {
		return err
	}

	if applied > 0 {
		return nil
	}

	var rowCount int
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM goose_db_version`).Scan(&rowCount); err != nil {
		return err
	}

	if rowCount > 0 {
		return nil
	}

	var hasConnections int
	if err := db.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='connections'
	`).Scan(&hasConnections); err != nil {
		return err
	}

	if hasConnections > 0 {
		for v := 1; v <= 4; v++ {
			if _, err := db.ExecContext(ctx, `
				INSERT INTO goose_db_version (version_id, is_applied) VALUES (?, 1)
			`, v); err != nil {
				return err
			}
		}

		return nil
	}

	_, err := db.ExecContext(ctx, `INSERT INTO goose_db_version (version_id, is_applied) VALUES (0, 1)`)

	return err
}
