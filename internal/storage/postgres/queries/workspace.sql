-- name: CreateProject :one
INSERT INTO projects (id, title, created_at, updated_at)
VALUES ($1, $2, $3, $4)
RETURNING *;

-- name: GetProject :one
SELECT * FROM projects WHERE id = $1;

-- name: LockProject :one
SELECT id FROM projects WHERE id = $1 FOR UPDATE;

-- name: ListProjects :many
SELECT * FROM projects ORDER BY updated_at DESC, id;

-- name: RenameProject :one
UPDATE projects SET title = $1, updated_at = $2 WHERE id = $3
RETURNING *;

-- name: DeleteProject :execrows
DELETE FROM projects WHERE id = $1;

-- name: TouchProject :exec
UPDATE projects SET updated_at = $1 WHERE id = $2;

-- name: CreateDocument :one
INSERT INTO documents (id, project_id, kind, title, created_at, updated_at)
VALUES ($1, $2, $3, $4, $5, $6)
RETURNING *;

-- name: GetDocument :one
SELECT * FROM documents WHERE id = $1;

-- name: LockDocument :one
SELECT project_id FROM documents WHERE id = $1 FOR UPDATE;

-- name: ListDocuments :many
SELECT * FROM documents WHERE project_id = $1 ORDER BY created_at, id;

-- name: RenameDocument :one
UPDATE documents SET title = $1, updated_at = $2 WHERE id = $3
RETURNING *;

-- name: DeleteDocument :execrows
DELETE FROM documents WHERE id = $1;

-- name: TouchDocument :exec
UPDATE documents SET updated_at = $1 WHERE id = $2;

-- name: AppendUpdate :one
INSERT INTO document_updates (document_id, data, created_at)
VALUES ($1, $2, $3)
RETURNING seq;

-- name: NotifyUpdate :exec
SELECT pg_notify(sqlc.arg(channel)::text, sqlc.arg(payload)::text);

-- name: ListUpdatesAfter :many
SELECT seq, data FROM document_updates
WHERE document_id = $1 AND seq > $2
ORDER BY seq;

-- name: UpdateLogBytes :one
SELECT COALESCE(SUM(octet_length(data)), 0)::bigint AS bytes
FROM document_updates WHERE document_id = $1;

-- name: LatestSeq :one
SELECT COALESCE(MAX(seq), 0)::bigint AS latest
FROM document_updates WHERE document_id = $1;

-- name: DeleteUpdatesThrough :exec
DELETE FROM document_updates WHERE document_id = $1 AND seq <= $2;

-- name: GetSnapshot :one
SELECT * FROM document_snapshots WHERE document_id = $1;

-- name: UpsertSnapshot :execrows
INSERT INTO document_snapshots (document_id, seq_through, state, created_at)
VALUES ($1, $2, $3, $4)
ON CONFLICT (document_id) DO UPDATE
SET seq_through = excluded.seq_through, state = excluded.state, created_at = excluded.created_at
WHERE excluded.seq_through > document_snapshots.seq_through;

-- name: GetProjection :one
SELECT * FROM document_projections WHERE document_id = $1;

-- name: UpsertProjection :execrows
INSERT INTO document_projections (document_id, seq_through, state_vector, format_version, screenplay, created_at)
VALUES ($1, $2, $3, $4, $5, $6)
ON CONFLICT (document_id) DO UPDATE
SET seq_through = excluded.seq_through, state_vector = excluded.state_vector,
    format_version = excluded.format_version, screenplay = excluded.screenplay,
    created_at = excluded.created_at
WHERE excluded.seq_through >= document_projections.seq_through;
