# ADR 0005: Hosted service, accounts and live updates

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

The web app needs a server: people sign in, keep their projects there,
share them, and see each other's changes while they write. ADR 0002 set
out the sync model (a Yjs update log per document) and ADR 0003 the
desktop's SQLite store. This ADR covers the hosted side.

## Decision

1. **One service, `cmd/scenara-server`**, serving the built web app, the
   same versioned API as the sidecar (`internal/httpapi`), sign-in under
   `/auth/`, and `/readyz` for orchestrators. The web app and API share an
   origin, so the browser needs no CORS and the session cookie is
   first-party. Configuration is `SCENARA_SERVER_*` environment variables
   (`internal/server/config.go`); the client secret may come from a file.

2. **PostgreSQL store** (`internal/storage/postgres`, pgx with sqlc and
   goose, like the SQLite store). The schema mirrors SQLite's and adds
   users, sessions, sign-ins in progress and project members. Appends to a
   document lock its row, so within a document seqs commit in order and a
   client's cursor never skips an update that commits late. Snapshot reads
   use one repeatable-read transaction. Both stores pass the same suite,
   `internal/workspace/storetest`.

3. **Sign-in is OpenID Connect** (`internal/auth`, go-oidc and
   x/oauth2): the authorization code flow with PKCE, ID tokens verified
   against the provider's keys, and the nonce, the state and a cookie in
   the browser that started the sign-in checked on the callback. People are
   identified by the provider's issuer and subject, and email addresses
   must be verified by default, because sharing is by email. SCENARA stores
   no passwords.

4. **Sessions are opaque random tokens** in an HttpOnly, SameSite=Lax
   cookie (`__Host-` prefixed over HTTPS). Only their SHA-256 hashes are
   stored, with an absolute expiry; expired rows are cleaned up hourly.
   Requests that change data, and WebSocket upgrades, must carry this
   site's Origin (or `Sec-Fetch-Site: same-origin`); others get 403.
   Without a session, every endpoint except `/health`, `/me` and
   `/format-specs` answers 401.

5. **Roles per project, enforced in the workspace service.** A member is a
   viewer, editor or owner (`internal/workspace/access.go`). The service
   checks every call against the caller's role, so the HTTP layer cannot
   forget a check. Non-members get 404, not 403, so project IDs reveal
   nothing. A project always keeps an owner; the store enforces this in
   the same transaction as the change. The desktop sidecar acts as a
   single local actor with no memberships, so the desktop behaves as
   before.

6. **Live updates are announcements, not a relay.** This changes ADR 0002,
   decision 4. Instead of relaying y-protocols messages, the server tells
   clients watching a document (`GET /documents/{id}/live`, a WebSocket)
   that new updates exist, and clients fetch them with the existing
   `GET /updates`. Writes still go through `POST /updates`. So:
   - the update log stays the only path data takes, and the server still
     never decodes Yjs;
   - a missed announcement only delays catching up, and every reconnect
     catches up;
   - it works across several server instances: the store announces each
     append with PostgreSQL `NOTIFY` when the append commits, every
     instance `LISTEN`s, and a lost listening connection makes every
     client catch up.

   Connections re-check access every ping and close after a maximum
   duration (an hour by default), so revoked access and expired sessions
   take effect without a reconnect storm.

7. **Local development uses a built-in test provider**
   (`cmd/scenara-dev-idp`, `internal/auth/oidctest`). Anyone may sign in as
   anyone, so it only binds to loopback. `pnpm --dir web dev:server` runs
   it with the server and Vite.

## Consequences

- An edit reaches other people after one announcement and one fetch,
  usually well under a second. Typing presence and remote cursors
  (awareness) are not built; adding them later means a message type on the
  same WebSocket.
- Every announcement makes each watching client fetch, including the one
  that wrote the update. The fetch returns little, and Yjs ignores updates
  it already has.
- The hosted service needs PostgreSQL, an OpenID Connect provider and TLS
  in front of it. Signed release builds, deployment manifests and syncing a
  desktop project to the hosted service are separate work.
- New dependencies: pgx (with puddle, its pool), coder/websocket, go-oidc
  (with go-jose) and x/oauth2.
