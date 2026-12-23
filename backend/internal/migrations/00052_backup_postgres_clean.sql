-- +goose Up
ALTER TABLE backup_artifacts ADD COLUMN postgres_clean BOOLEAN NOT NULL DEFAULT FALSE;

-- +goose Down
ALTER TABLE backup_artifacts DROP COLUMN postgres_clean;
