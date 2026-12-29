-- +goose Up
ALTER TABLE dashboard_cards ADD COLUMN click_action TEXT;

-- +goose Down
ALTER TABLE dashboard_cards DROP COLUMN click_action;
