package migrations

import (
	"context"
	"database/sql"

	"github.com/pressly/goose/v3"
)

func init() {
	goose.AddMigrationContext(upAiProviderDropGroq, downAiProviderDropGroq)
}

// 00023 already deleted Groq, then a later seed inserted it again at api.x.ai.
// That row has no name or logo in the app, so it shows up as a blank "Needs API key" card.
func upAiProviderDropGroq(ctx context.Context, tx *sql.Tx) error {
	_, err := tx.ExecContext(ctx, "DELETE FROM ai_providers WHERE type = 'groq'")

	return err
}

func downAiProviderDropGroq(_ context.Context, _ *sql.Tx) error {
	return nil
}
