-- +goose Up

-- Story documents (logline, synopsis and the like) sit beside screenplays.
-- SQLite cannot change a CHECK constraint, so the table is rebuilt as its
-- documentation describes. Migrations run with foreign keys off (store.go),
-- so dropping the old table does not cascade to the documents' updates,
-- snapshots and projections; they refer to the new table once it takes the
-- old name.
CREATE TABLE documents_new (
    id         TEXT    PRIMARY KEY,
    project_id TEXT    NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    kind       TEXT    NOT NULL CHECK (kind IN ('screenplay', 'story')),
    title      TEXT    NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
) STRICT;
INSERT INTO documents_new (id, project_id, kind, title, created_at, updated_at)
    SELECT id, project_id, kind, title, created_at, updated_at FROM documents;
DROP TABLE documents;
ALTER TABLE documents_new RENAME TO documents;
CREATE INDEX documents_by_project ON documents (project_id, created_at);

-- +goose Down
DELETE FROM document_projections WHERE document_id IN (SELECT id FROM documents WHERE kind <> 'screenplay');
DELETE FROM document_snapshots WHERE document_id IN (SELECT id FROM documents WHERE kind <> 'screenplay');
DELETE FROM document_updates WHERE document_id IN (SELECT id FROM documents WHERE kind <> 'screenplay');
CREATE TABLE documents_old (
    id         TEXT    PRIMARY KEY,
    project_id TEXT    NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    kind       TEXT    NOT NULL CHECK (kind IN ('screenplay')),
    title      TEXT    NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
) STRICT;
INSERT INTO documents_old (id, project_id, kind, title, created_at, updated_at)
    SELECT id, project_id, kind, title, created_at, updated_at FROM documents WHERE kind = 'screenplay';
DROP TABLE documents;
ALTER TABLE documents_old RENAME TO documents;
CREATE INDEX documents_by_project ON documents (project_id, created_at);
