-- Internal comments of a survey (docs/surveys.md): added and deleted by administrators, never edited. A deleted row stays, marked. It only adds a table.
CREATE TABLE survey_comments (
  id INTEGER PRIMARY KEY,
  survey_id INTEGER NOT NULL REFERENCES surveys (id),
  text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 500),
  created_by INTEGER NOT NULL REFERENCES users (id),
  created_at INTEGER NOT NULL,
  deleted_at INTEGER,
  deleted_by INTEGER REFERENCES users (id),
  CHECK ((deleted_at IS NULL) = (deleted_by IS NULL))
);
CREATE INDEX survey_comments_survey ON survey_comments (survey_id);
