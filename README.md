<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/scenara-lockup-stacked-dark.svg">
    <img src="brand/scenara-lockup-stacked.svg" alt="SCENARA" width="200">
  </picture>
</p>

# SCENARA

A creative production studio for screenwriters, filmmakers and production
teams. *From the first idea to the final frame.*

- Product vision and modules: [docs/SPEC.md](docs/SPEC.md)
- Technology architecture: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Decisions: [docs/adr/](docs/adr/)

## Status

Foundation stage. What exists:

| Path | What it is |
|---|---|
| `spec/` | Versioned, declarative screenplay format rules shared by the Go engine and the future editor. |
| `internal/screenplay` | The screenplay domain engine: element model, rules, wrapping, pagination, scene numbering, search and replace, statistics. |
| `internal/interchange/fountain` | Fountain import and export. |
| `api/openapi.yaml` | The API contract (v1). A test keeps it in step with the routes. |
| `internal/httpapi` | The HTTP API shared by the desktop sidecar and the hosted service. |
| `internal/workspace` | Projects, documents and document sync: the application layer (ADR 0002). |
| `internal/storage/sqlite` | The SQLite store for the desktop: goose migrations and sqlc queries (ADR 0003). |
| `internal/storage/postgres` | The PostgreSQL store for the hosted service: workspace, members, accounts, update announcements (ADR 0005). |
| `internal/workspace/storetest` | The test suite both stores must pass. |
| `internal/auth` | Sign-in through an OpenID Connect provider, sessions, and desktop sign-in (ADR 0005, ADR 0006). |
| `internal/live` | Fans update announcements out to clients watching a document. |
| `internal/server`, `cmd/scenara-server` | The hosted service: web app, API, sign-in and live updates. |
| `cmd/scenara-dev-idp` | A sign-in provider for local development only. |
| `internal/sidecar`, `cmd/scenara-sidecar` | The desktop sidecar: loopback only, per-launch token, Origin and Host checks, exits when the shell does. |
| `internal/sidecar/remote`, `api/desktop-sync.yaml` | Signing the desktop in to a server, and syncing chosen projects with the account (ADR 0006). |
| `web/` | The React frontend for desktop and web: app shell, editor workspace, TypeScript formatting engine, sync client, platform adapters (ADR 0004). Design system: [docs/design-system.md](docs/design-system.md). |
| `desktop/` | The Tauri 2 shell: starts the sidecar and hosts the frontend. |
| `brand/` | The logo, its variants and the app icon source, with where each is used. |

Signing in is optional (ADR 0006). On the web, "Start without an account"
keeps work in the browser, and signing in later moves it into the account.
The desktop works on its own, and can sign in to a server to sync chosen
projects and share them.

Not started: signed release builds, deployment, and live presence (who else
is in a document).

## Running the app

Needs Go, Node 24 with pnpm, and Rust. The hosted mode also needs Docker,
for its development database.

```sh
pnpm install
pnpm dev:desktop                 # the desktop app (builds the sidecar first)
pnpm --dir web dev:sidecar       # the frontend in a browser, against a local sidecar
pnpm --dir web dev:server        # the hosted service locally: sign-in, sharing, live editing
```

`dev:server` starts PostgreSQL from `compose.yaml` with Docker, then the
server and the web app at http://localhost:1420, signing in with Google. It
needs a Google OAuth client:

1. In the Google Cloud console, under APIs & Services > Credentials, create
   an OAuth client ID of type "Web application".
2. Add `http://localhost:1420/auth/callback` as an authorised redirect URI.
3. Put its credentials in `.env.local` at the repository root. The file is
   git-ignored.

```sh
SCENARA_DEV_GOOGLE_CLIENT_ID=....apps.googleusercontent.com
SCENARA_DEV_GOOGLE_CLIENT_SECRET=...
SCENARA_DEV_ALLOWED_EMAIL_DOMAINS=your-company.com   # optional: Workspace domains allowed to sign in
```

To work offline, `pnpm --dir web dev:server --local-sign-in` uses a local
test provider instead of Google. To use your own PostgreSQL, set
`SCENARA_DEV_DATABASE_URL`. `docker compose down` stops the database;
`docker compose down -v` also deletes its data.

## Running the hosted service

```sh
SCENARA_SERVER_PUBLIC_URL=https://scenara.example.com \
SCENARA_SERVER_DATABASE_URL=postgres://... \
SCENARA_SERVER_OIDC_ISSUER=https://accounts.google.com \
SCENARA_SERVER_OIDC_CLIENT_ID=....apps.googleusercontent.com \
SCENARA_SERVER_OIDC_CLIENT_SECRET_FILE=/run/secrets/oidc \
SCENARA_SERVER_ALLOWED_EMAIL_DOMAINS=your-company.com \
SCENARA_SERVER_WEB_DIR="$PWD/web/dist" \
go run ./cmd/scenara-server
```

Register `<public URL>/auth/callback` as the redirect URI with the
provider. With Google as the issuer, the sign-in page offers "Sign in with
Google", and `SCENARA_SERVER_ALLOWED_EMAIL_DOMAINS` lists the Google Workspace
domains whose accounts may sign in. Accounts are checked against Google's `hd`
(hosted domain) claim, so a personal Google account that uses a work email
address is refused. Without the setting, any Google account can sign in. Any
other OpenID Connect provider works too; there the setting matches email
domains, and `SCENARA_SERVER_OIDC_PROVIDER_NAME` names the provider on the
button. A sign-in that does not complete returns to the web app's `/signin`
page, which explains why. Migrations run at start-up unless `SCENARA_SERVER_MIGRATE=false`.
Put TLS in front of it. Every variable and its default is in
`internal/server/config.go`.

## Running the sidecar

The desktop shell normally launches it. To run it by hand:

```sh
SCENARA_SIDECAR_ALLOWED_ORIGINS=tauri://localhost \
SCENARA_SIDECAR_DATA_DIR="$PWD/.data" \
go run ./cmd/scenara-sidecar
```

To offer a server when the desktop signs in to sync, set
`SCENARA_SIDECAR_SYNC_SERVER=https://scenara.example.com`. The server must
be reachable over https (or http on this computer).

It prints one line, `{"protocol":1,"url":"http://127.0.0.1:<port>","token":"<token>"}`,
and serves until stdin closes (Ctrl-D) or it gets SIGINT/SIGTERM. Send
`Authorization: Bearer <token>` with every request. Configuration variables
are listed in `internal/sidecar/config.go`.

## Development

Requires Go 1.27 or later. `go.mod` pins toolchain 1.27.4, which has the
standard-library security fixes; the `go` command fetches it automatically.

```sh
gofmt -l .                       # must print nothing
go vet ./...
go build ./...
go test -race ./...
docker compose up -d --wait      # the development database, which includes scenara_test
SCENARA_TEST_DATABASE_URL="postgres://scenara:scenara@127.0.0.1:54320/scenara_test?sslmode=disable" \
  go test -race ./internal/storage/postgres ./internal/server
govulncheck ./...
staticcheck ./...
go test ./internal/screenplay -update   # regenerate spec/conformance after an intended layout change
go test ./internal/interchange/fountain -run '^$' -fuzz FuzzParseFormat -fuzztime 60s
sqlc generate                    # after changing a migration or a query in either store
```

Frontend and shell:

```sh
pnpm check                       # TypeScript and cargo check
pnpm test                        # vitest (including conformance with the Go engine) and cargo test
pnpm --dir web api:types         # after changing api/openapi.yaml
```

Tools: `go install golang.org/x/vuln/cmd/govulncheck@latest`,
`go install honnef.co/go/tools/cmd/staticcheck@latest` and
`go install github.com/sqlc-dev/sqlc/cmd/sqlc@v1.31.1`.
