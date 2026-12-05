-- +goose Up

-- Times are Unix milliseconds, UTC. IDs are UUIDs as text.

CREATE TABLE projects (
    id         TEXT    PRIMARY KEY,
    title      TEXT    NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
) STRICT;

CREATE TABLE documents (
    id         TEXT    PRIMARY KEY,
    project_id TEXT    NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    kind       TEXT    NOT NULL CHECK (kind IN ('screenplay')),
    title      TEXT    NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
) STRICT;

CREATE INDEX documents_by_project ON documents (project_id, created_at);

-- The append-only log of binary Yjs updates (ADR 0002). seq is global and
-- increasing, so it orders updates within a document and serves as a cursor.
CREATE TABLE document_updates (
    seq         INTEGER PRIMARY KEY AUTOINCREMENT,
    document_id TEXT    NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
    data        BLOB    NOT NULL CHECK (length(data) > 0),
    created_at  INTEGER NOT NULL
) STRICT;

CREATE INDEX document_updates_by_document ON document_updates (document_id, seq);

-- The latest compacted Yjs state, which includes every update up to seq_through.
CREATE TABLE document_snapshots (
    document_id TEXT    PRIMARY KEY REFERENCES documents (id) ON DELETE CASCADE,
    seq_through INTEGER NOT NULL,
    state       BLOB    NOT NULL CHECK (length(state) > 0),
    created_at  INTEGER NOT NULL
) STRICT;

-- The latest screenplay derived from the Yjs document by a client, which
-- server-side features read (ADR 0002, decision 5).
CREATE TABLE document_projections (
    document_id    TEXT    PRIMARY KEY REFERENCES documents (id) ON DELETE CASCADE,
    seq_through    INTEGER NOT NULL,
    state_vector   BLOB    NOT NULL,
    format_version INTEGER NOT NULL,
    screenplay     TEXT    NOT NULL,
    created_at     INTEGER NOT NULL
) STRICT;

-- +goose Down
DROP TABLE document_projections;
DROP TABLE document_snapshots;
DROP TABLE document_updates;
DROP TABLE documents;
DROP TABLE projects;
