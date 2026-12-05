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
| `internal/sidecar`, `cmd/scenara-sidecar` | The desktop sidecar: loopback only, per-launch token, Origin and Host checks, exits when the shell does. |
| `web/` | The React frontend for desktop and web: editor, TypeScript formatting engine, sync client, platform adapters (ADR 0004). |
| `desktop/` | The Tauri 2 shell: starts the sidecar and hosts the frontend. |

Not started: the hosted service and its PostgreSQL store, live
collaboration over WebSocket, and signed release builds.

## Running the app

Needs Go, Node 24 with pnpm, and Rust.

```sh
pnpm install
pnpm dev:desktop                 # the desktop app (builds the sidecar first)
pnpm --dir web dev:sidecar       # the frontend in a browser, against a local sidecar
```

## Running the sidecar

The desktop shell normally launches it. To run it by hand:

```sh
SCENARA_SIDECAR_ALLOWED_ORIGINS=tauri://localhost \
SCENARA_SIDECAR_DATA_DIR="$PWD/.data" \
go run ./cmd/scenara-sidecar
```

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
govulncheck ./...
staticcheck ./...
go test ./internal/screenplay -update   # regenerate spec/conformance after an intended layout change
go test ./internal/interchange/fountain -run '^$' -fuzz FuzzParseFormat -fuzztime 60s
sqlc generate                    # after changing a migration or a query in internal/storage/sqlite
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
