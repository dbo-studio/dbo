-- +goose Up
ALTER TABLE dashboards ADD COLUMN tabs TEXT;
ALTER TABLE dashboard_cards ADD COLUMN tab_id TEXT NOT NULL DEFAULT 'main';

-- +goose Down
ALTER TABLE dashboard_cards DROP COLUMN tab_id;
ALTER TABLE dashboards DROP COLUMN tabs;
