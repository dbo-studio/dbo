-- +goose Up
CREATE TABLE collection_teams (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 connection_id INTEGER NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
 owner_id TEXT NOT NULL,
 name TEXT COLLATE NOCASE NOT NULL,
 UNIQUE(connection_id, owner_id, name)
);
CREATE TABLE collection_team_members (
 team_id INTEGER NOT NULL REFERENCES collection_teams(id) ON DELETE CASCADE,
 connection_id INTEGER NOT NULL,
 user_id TEXT NOT NULL,
 PRIMARY KEY (team_id, user_id),
 FOREIGN KEY (connection_id, user_id) REFERENCES connection_shares(connection_id, user_id) ON DELETE CASCADE
);
CREATE INDEX idx_collection_team_members_user ON collection_team_members(connection_id, user_id);

-- +goose Down
DROP TABLE collection_team_members;
DROP TABLE collection_teams;
