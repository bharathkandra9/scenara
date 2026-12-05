-- +goose Up

-- People who have signed in through the identity provider. A user is
-- identified by the provider's (issuer, subject); the email is how project
-- owners find them when sharing, so it is unique regardless of case.
CREATE TABLE users (
    id         uuid        PRIMARY KEY,
    issuer     text        NOT NULL,
    subject    text        NOT NULL,
    email      text        NOT NULL,
    name       text        NOT NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    UNIQUE (issuer, subject)
);

CREATE UNIQUE INDEX users_by_email ON users (lower(email));

-- Signed-in browser sessions. Only a SHA-256 hash of the cookie's token is
-- stored, so a copy of the database cannot be used to sign in.
CREATE TABLE sessions (
    token_hash bytea       PRIMARY KEY,
    user_id    uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL
);

CREATE INDEX sessions_by_expiry ON sessions (expires_at);

-- Sign-ins in progress: what the callback needs to finish one. Keyed by a
-- hash of the OAuth state, and used once.
CREATE TABLE logins (
    state_hash bytea       PRIMARY KEY,
    verifier   text        NOT NULL,
    nonce      text        NOT NULL,
    return_to  text        NOT NULL,
    expires_at timestamptz NOT NULL
);

CREATE INDEX logins_by_expiry ON logins (expires_at);

CREATE TABLE projects (
    id         uuid        PRIMARY KEY,
    title      text        NOT NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL
);

CREATE TABLE project_members (
    project_id uuid        NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    user_id    uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    role       text        NOT NULL CHECK (role IN ('viewer', 'editor', 'owner')),
    created_at timestamptz NOT NULL,
    PRIMARY KEY (project_id, user_id)
);

CREATE INDEX project_members_by_user ON project_members (user_id);

CREATE TABLE documents (
    id         uuid        PRIMARY KEY,
    project_id uuid        NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    kind       text        NOT NULL CHECK (kind IN ('screenplay')),
    title      text        NOT NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL
);

CREATE INDEX documents_by_project ON documents (project_id, created_at);

-- The append-only log of binary Yjs updates (ADR 0002). Appends to one
-- document are serialized by a lock on its row, so within a document seqs
-- commit in increasing order and a client's cursor never skips one.
CREATE TABLE document_updates (
    seq         bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    document_id uuid        NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
    data        bytea       NOT NULL CHECK (length(data) > 0),
    created_at  timestamptz NOT NULL
);

CREATE INDEX document_updates_by_document ON document_updates (document_id, seq);

CREATE TABLE document_snapshots (
    document_id uuid        PRIMARY KEY REFERENCES documents (id) ON DELETE CASCADE,
    seq_through bigint      NOT NULL,
    state       bytea       NOT NULL CHECK (length(state) > 0),
    created_at  timestamptz NOT NULL
);

CREATE TABLE document_projections (
    document_id    uuid        PRIMARY KEY REFERENCES documents (id) ON DELETE CASCADE,
    seq_through    bigint      NOT NULL,
    state_vector   bytea       NOT NULL,
    format_version integer     NOT NULL,
    screenplay     jsonb       NOT NULL,
    created_at     timestamptz NOT NULL
);

-- +goose Down
DROP TABLE document_projections;
DROP TABLE document_snapshots;
DROP TABLE document_updates;
DROP TABLE documents;
DROP TABLE project_members;
DROP TABLE projects;
DROP TABLE logins;
DROP TABLE sessions;
DROP TABLE users;
