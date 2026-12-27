-- +goose Up
ALTER TABLE histories ADD COLUMN source_file TEXT NOT NULL DEFAULT '';

-- +goose Down
ALTER TABLE histories DROP COLUMN source_file;
