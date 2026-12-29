-- +goose Up
ALTER TABLE dashboards ADD COLUMN filters TEXT;

-- +goose Down
ALTER TABLE dashboards DROP COLUMN filters;
