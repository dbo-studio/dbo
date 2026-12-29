-- +goose NO TRANSACTION
-- +goose Up
PRAGMA foreign_keys = OFF;
BEGIN IMMEDIATE;
CREATE TABLE dashboards_next (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 owner_id TEXT NOT NULL DEFAULT '',
 connection_id INTEGER REFERENCES connections(id) ON DELETE CASCADE,
 name TEXT NOT NULL,
 created_at DATETIME,
 updated_at DATETIME,
 filters TEXT,
 tabs TEXT,
 collection_id INTEGER NOT NULL DEFAULT 0
);
INSERT INTO dashboards_next SELECT id,owner_id,connection_id,name,created_at,updated_at,filters,tabs,collection_id FROM dashboards;
DROP TABLE dashboards;
ALTER TABLE dashboards_next RENAME TO dashboards;
CREATE INDEX idx_dashboards_owner_id ON dashboards(owner_id);
CREATE INDEX idx_dashboards_connection_id ON dashboards(connection_id);
COMMIT;
PRAGMA foreign_keys = ON;

-- +goose Down
-- Assign unscoped boards a home before rollback.
PRAGMA foreign_keys = OFF;
BEGIN IMMEDIATE;
CREATE TABLE dashboards_next (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 owner_id TEXT NOT NULL DEFAULT '',
 connection_id INTEGER NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
 name TEXT NOT NULL,
 created_at DATETIME,
 updated_at DATETIME,
 filters TEXT,
 tabs TEXT,
 collection_id INTEGER NOT NULL DEFAULT 0
);
INSERT INTO dashboards_next SELECT id,owner_id,connection_id,name,created_at,updated_at,filters,tabs,collection_id FROM dashboards;
DROP TABLE dashboards;
ALTER TABLE dashboards_next RENAME TO dashboards;
CREATE INDEX idx_dashboards_owner_id ON dashboards(owner_id);
CREATE INDEX idx_dashboards_connection_id ON dashboards(connection_id);
COMMIT;
PRAGMA foreign_keys = ON;
