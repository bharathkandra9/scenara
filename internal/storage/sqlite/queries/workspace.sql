-- name: CreateProject :one
INSERT INTO projects (id, title, created_at, updated_at)
VALUES (?, ?, ?, ?)
RETURNING *;

-- name: GetProject :one
SELECT * FROM projects WHERE id = ?;

-- name: ListProjects :many
SELECT * FROM projects ORDER BY updated_at DESC, id;

-- name: RenameProject :one
UPDATE projects SET title = ?, updated_at = ? WHERE id = ?
RETURNING *;

-- name: DeleteProject :execrows
DELETE FROM projects WHERE id = ?;

-- name: TouchProject :exec
UPDATE projects SET updated_at = ? WHERE id = ?;

-- name: CreateDocument :one
INSERT INTO documents (id, project_id, kind, title, created_at, updated_at)
VALUES (?, ?, ?, ?, ?, ?)
RETURNING *;

-- name: GetDocument :one
SELECT * FROM documents WHERE id = ?;

-- name: ListDocuments :many
SELECT * FROM documents WHERE project_id = ? ORDER BY created_at, id;

-- name: RenameDocument :one
UPDATE documents SET title = ?, updated_at = ? WHERE id = ?
RETURNING *;

-- name: DeleteDocument :execrows
DELETE FROM documents WHERE id = ?;

-- name: TouchDocument :exec
UPDATE documents SET updated_at = ? WHERE id = ?;

-- name: AppendUpdate :one
INSERT INTO document_updates (document_id, data, created_at)
VALUES (?, ?, ?)
RETURNING seq;

-- name: ListUpdatesAfter :many
SELECT seq, data FROM document_updates
WHERE document_id = ? AND seq > ?
ORDER BY seq;

-- name: UpdateLogBytes :one
SELECT CAST(COALESCE(SUM(length(data)), 0) AS INTEGER) AS bytes
FROM document_updates WHERE document_id = ?;

-- name: LatestSeq :one
SELECT CAST(COALESCE(MAX(seq), 0) AS INTEGER) AS latest
FROM document_updates WHERE document_id = ?;

-- name: DeleteUpdatesThrough :exec
DELETE FROM document_updates WHERE document_id = ? AND seq <= ?;

-- name: GetSnapshot :one
SELECT * FROM document_snapshots WHERE document_id = ?;

-- name: UpsertSnapshot :execrows
INSERT INTO document_snapshots (document_id, seq_through, state, created_at)
VALUES (?, ?, ?, ?)
ON CONFLICT (document_id) DO UPDATE
SET seq_through = excluded.seq_through, state = excluded.state, created_at = excluded.created_at
WHERE excluded.seq_through > document_snapshots.seq_through;

-- name: GetProjection :one
SELECT * FROM document_projections WHERE document_id = ?;

-- name: UpsertProjection :execrows
INSERT INTO document_projections (document_id, seq_through, state_vector, format_version, screenplay, created_at)
VALUES (?, ?, ?, ?, ?, ?)
ON CONFLICT (document_id) DO UPDATE
SET seq_through = excluded.seq_through, state_vector = excluded.state_vector,
    format_version = excluded.format_version, screenplay = excluded.screenplay,
    created_at = excluded.created_at
WHERE excluded.seq_through >= document_projections.seq_through;
