-- +goose Up
ALTER TABLE dashboard_shares ADD COLUMN allow_values BOOLEAN NOT NULL DEFAULT FALSE;
-- +goose Down
ALTER TABLE dashboard_shares DROP COLUMN allow_values;
