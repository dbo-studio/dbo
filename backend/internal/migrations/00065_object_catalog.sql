-- +goose Up
-- Object names of each connection, per owner. One row holds one tree level, so a level is replaced in one write.
CREATE TABLE IF NOT EXISTS catalog_levels (
  owner_id TEXT NOT NULL,
  connection_id INTEGER NOT NULL,
  parent_id TEXT NOT NULL,
  payload BLOB NOT NULL,
  read_at DATETIME NOT NULL,
  PRIMARY KEY (owner_id, connection_id, parent_id)
);
CREATE INDEX IF NOT EXISTS idx_catalog_levels_connection ON catalog_levels(connection_id);

CREATE TABLE IF NOT EXISTS catalog_states (
  owner_id TEXT NOT NULL,
  connection_id INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 0,
  opted_in BOOLEAN NOT NULL DEFAULT FALSE,
  too_large BOOLEAN NOT NULL DEFAULT FALSE,
  units TEXT NOT NULL DEFAULT '{}',
  failed TEXT NOT NULL DEFAULT '[]',
  completed_at DATETIME,
  PRIMARY KEY (owner_id, connection_id)
);
CREATE INDEX IF NOT EXISTS idx_catalog_states_connection ON catalog_states(connection_id);

-- +goose Down
DROP TABLE IF EXISTS catalog_states;
DROP TABLE IF EXISTS catalog_levels;
