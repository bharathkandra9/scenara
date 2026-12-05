-- name: MemberRole :one
SELECT role FROM project_members WHERE project_id = $1 AND user_id = $2;

-- name: ListProjectsFor :many
SELECT p.*, m.role FROM projects p
JOIN project_members m ON m.project_id = p.id
WHERE m.user_id = $1
ORDER BY p.updated_at DESC, p.id;

-- name: ListMembers :many
SELECT u.id, u.email, u.name, m.role FROM project_members m
JOIN users u ON u.id = m.user_id
WHERE m.project_id = $1
ORDER BY lower(u.email);

-- name: UpsertMember :exec
INSERT INTO project_members (project_id, user_id, role, created_at)
VALUES ($1, $2, $3, $4)
ON CONFLICT (project_id, user_id) DO UPDATE SET role = excluded.role;

-- name: DeleteMember :execrows
DELETE FROM project_members WHERE project_id = $1 AND user_id = $2;

-- name: CountOwners :one
SELECT count(*) FROM project_members WHERE project_id = $1 AND role = 'owner';
