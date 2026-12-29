-- +goose Up
ALTER TABLE dashboard_cards ADD COLUMN x INTEGER NOT NULL DEFAULT 0;
ALTER TABLE dashboard_cards ADD COLUMN y INTEGER NOT NULL DEFAULT 0;
ALTER TABLE dashboard_cards ADD COLUMN w INTEGER NOT NULL DEFAULT 6;
ALTER TABLE dashboard_cards ADD COLUMN h INTEGER NOT NULL DEFAULT 4;

-- Each pair of consecutive half-width cards shares a row. Full cards break a pair.
WITH grouped AS (
  SELECT id, dashboard_id, position, width,
    SUM(CASE WHEN width = 2 THEN 1 ELSE 0 END) OVER (
      PARTITION BY dashboard_id ORDER BY position, id ROWS UNBOUNDED PRECEDING
    ) AS section
  FROM dashboard_cards
), slots AS (
  SELECT id, dashboard_id, position, width,
    ROW_NUMBER() OVER (PARTITION BY dashboard_id, section, width ORDER BY position, id) AS slot
  FROM grouped
), layout AS (
  SELECT id, CASE WHEN width = 1 THEN ((slot - 1) % 2) * 6 ELSE 0 END AS col,
    (SUM(CASE WHEN width = 2 OR slot % 2 = 1 THEN 1 ELSE 0 END) OVER (
      PARTITION BY dashboard_id ORDER BY position, id ROWS UNBOUNDED PRECEDING
    ) - 1) * 4 AS top, width * 6 AS span
  FROM slots
)
UPDATE dashboard_cards SET x = layout.col, y = layout.top, w = layout.span
FROM layout WHERE dashboard_cards.id = layout.id;

-- +goose Down
ALTER TABLE dashboard_cards DROP COLUMN h;
ALTER TABLE dashboard_cards DROP COLUMN w;
ALTER TABLE dashboard_cards DROP COLUMN y;
ALTER TABLE dashboard_cards DROP COLUMN x;
