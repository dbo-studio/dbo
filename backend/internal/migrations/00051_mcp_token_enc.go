package migrations

import (
	"context"
	"database/sql"

	"github.com/pressly/goose/v3"
)

func init() {
	goose.AddMigrationContext(upMcpTokenEnc, downMcpTokenEnc)
}

func upMcpTokenEnc(ctx context.Context, tx *sql.Tx) error {
	has, err := sqliteHasColumn(ctx, tx, "mcp_settings", "token_enc")
	if err != nil || has {
		return err
	}

	_, err = tx.ExecContext(ctx, "ALTER TABLE mcp_settings ADD COLUMN token_enc TEXT")

	return err
}

func downMcpTokenEnc(_ context.Context, _ *sql.Tx) error {
	return nil
}
