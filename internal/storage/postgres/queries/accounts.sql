-- name: GetUser :one
SELECT * FROM users WHERE id = $1;

-- name: GetUserByEmail :one
SELECT * FROM users WHERE lower(email) = lower(sqlc.arg(email));

-- name: GetUserBySubject :one
SELECT * FROM users WHERE issuer = $1 AND subject = $2;

-- name: CreateUser :one
INSERT INTO users (id, issuer, subject, email, name, created_at, updated_at)
VALUES ($1, $2, $3, $4, $5, $6, $6)
RETURNING *;

-- name: UpdateUserProfile :one
UPDATE users SET email = $1, name = $2, updated_at = $3 WHERE id = $4
RETURNING *;

-- name: CreateSession :exec
INSERT INTO sessions (token_hash, user_id, created_at, expires_at)
VALUES ($1, $2, $3, $4);

-- name: SessionUser :one
SELECT u.* FROM sessions s
JOIN users u ON u.id = s.user_id
WHERE s.token_hash = $1 AND s.expires_at > $2;

-- name: DeleteSession :exec
DELETE FROM sessions WHERE token_hash = $1;

-- name: DeleteExpiredSessions :execrows
DELETE FROM sessions WHERE expires_at <= $1;

-- name: CreateLogin :exec
INSERT INTO logins (state_hash, verifier, nonce, return_to, expires_at, desktop_redirect, desktop_state, desktop_challenge)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8);

-- name: TakeLogin :one
DELETE FROM logins WHERE state_hash = $1 AND expires_at > $2
RETURNING *;

-- name: DeleteExpiredLogins :execrows
DELETE FROM logins WHERE expires_at <= $1;

-- name: CreateDesktopGrant :exec
INSERT INTO desktop_grants (code_hash, user_id, challenge, expires_at)
VALUES ($1, $2, $3, $4);

-- name: TakeDesktopGrant :one
DELETE FROM desktop_grants WHERE code_hash = $1 AND expires_at > $2
RETURNING *;

-- name: DeleteExpiredDesktopGrants :execrows
DELETE FROM desktop_grants WHERE expires_at <= $1;
