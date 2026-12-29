-- +goose Up
CREATE TABLE dashboard_cards_next (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dashboard_id INTEGER NOT NULL,
  question_id INTEGER,
  kind TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL,
  width INTEGER NOT NULL DEFAULT 1,
  x INTEGER NOT NULL DEFAULT 0,
  y INTEGER NOT NULL DEFAULT 0,
  w INTEGER NOT NULL DEFAULT 6,
  h INTEGER NOT NULL DEFAULT 4,
  CHECK ((question_id IS NOT NULL AND kind = '' AND content = '') OR
    (question_id IS NULL AND kind IN ('heading','markdown') AND length(trim(content)) > 0)),
  FOREIGN KEY(dashboard_id) REFERENCES dashboards(id) ON DELETE CASCADE,
  FOREIGN KEY(question_id) REFERENCES questions(id) ON DELETE CASCADE
);
INSERT INTO dashboard_cards_next (id,dashboard_id,question_id,position,width,x,y,w,h) SELECT id,dashboard_id,question_id,position,width,x,y,w,h FROM dashboard_cards;
DROP TABLE dashboard_cards;
ALTER TABLE dashboard_cards_next RENAME TO dashboard_cards;
CREATE INDEX idx_dashboard_cards_dashboard_id ON dashboard_cards(dashboard_id);
CREATE INDEX idx_dashboard_cards_question_id ON dashboard_cards(question_id);

-- +goose Down
CREATE TABLE dashboard_cards_next (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dashboard_id INTEGER NOT NULL,
  question_id INTEGER NOT NULL,
  position INTEGER NOT NULL,
  width INTEGER NOT NULL DEFAULT 1,
  x INTEGER NOT NULL DEFAULT 0,
  y INTEGER NOT NULL DEFAULT 0,
  w INTEGER NOT NULL DEFAULT 6,
  h INTEGER NOT NULL DEFAULT 4,
  FOREIGN KEY(dashboard_id) REFERENCES dashboards(id) ON DELETE CASCADE,
  FOREIGN KEY(question_id) REFERENCES questions(id) ON DELETE CASCADE
);
INSERT INTO dashboard_cards_next (id,dashboard_id,question_id,position,width,x,y,w,h) SELECT id,dashboard_id,question_id,position,width,x,y,w,h FROM dashboard_cards WHERE question_id IS NOT NULL;
DROP TABLE dashboard_cards;
ALTER TABLE dashboard_cards_next RENAME TO dashboard_cards;
CREATE INDEX idx_dashboard_cards_dashboard_id ON dashboard_cards(dashboard_id);
CREATE INDEX idx_dashboard_cards_question_id ON dashboard_cards(question_id);
