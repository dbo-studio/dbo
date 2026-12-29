-- +goose Up
CREATE TABLE report_collections (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 owner_id TEXT NOT NULL,
 connection_id INTEGER NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
 parent_id INTEGER NOT NULL DEFAULT 0,
 name TEXT NOT NULL,
 grants TEXT NOT NULL DEFAULT '{}',
 UNIQUE(owner_id,connection_id,parent_id,name)
);
ALTER TABLE questions ADD COLUMN collection_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE dashboards ADD COLUMN collection_id INTEGER NOT NULL DEFAULT 0;

-- +goose Down
ALTER TABLE dashboards DROP COLUMN collection_id;
ALTER TABLE questions DROP COLUMN collection_id;
DROP TABLE report_collections;
