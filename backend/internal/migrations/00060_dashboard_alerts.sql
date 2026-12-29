-- +goose Up
ALTER TABLE dashboard_subscriptions ADD COLUMN alert TEXT;
ALTER TABLE dashboard_subscriptions ADD COLUMN last_fired_at DATETIME;
-- +goose Down
ALTER TABLE dashboard_subscriptions DROP COLUMN last_fired_at;
ALTER TABLE dashboard_subscriptions DROP COLUMN alert;
