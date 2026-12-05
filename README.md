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

Not started: the hosted service and its PostgreSQL store, the WebSocket
relay for live collaboration, the React frontend and the Tauri shell.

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
go test ./internal/screenplay -update   # regenerate pagination golden files after an intended layout change
go test ./internal/interchange/fountain -run '^$' -fuzz FuzzParseFormat -fuzztime 60s
sqlc generate                    # after changing a migration or a query in internal/storage/sqlite
```

Tools: `go install golang.org/x/vuln/cmd/govulncheck@latest`,
`go install honnef.co/go/tools/cmd/staticcheck@latest` and
`go install github.com/sqlc-dev/sqlc/cmd/sqlc@v1.31.1`.
