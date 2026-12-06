-- +goose Up

-- A sign-in the desktop app started (RFC 8252): where the app listens on
-- loopback, its state and its PKCE challenge. Empty for web sign-ins.
ALTER TABLE logins
    ADD COLUMN desktop_redirect  text NOT NULL DEFAULT '',
    ADD COLUMN desktop_state     text NOT NULL DEFAULT '',
    ADD COLUMN desktop_challenge text NOT NULL DEFAULT '';

-- One-time codes the desktop app exchanges, with its PKCE verifier, for a
-- session. Keyed by a hash of the code, and used once.
CREATE TABLE desktop_grants (
    code_hash  bytea       PRIMARY KEY,
    user_id    uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    challenge  text        NOT NULL,
    expires_at timestamptz NOT NULL
);

CREATE INDEX desktop_grants_by_expiry ON desktop_grants (expires_at);

-- +goose Down
DROP TABLE desktop_grants;
ALTER TABLE logins DROP COLUMN desktop_redirect, DROP COLUMN desktop_state, DROP COLUMN desktop_challenge;
