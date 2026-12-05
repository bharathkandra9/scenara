# ADR 0003: Local storage for the desktop sidecar

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

ADR 0002 makes each document a Yjs update log with compacted snapshots and
a derived screenplay projection. The desktop sidecar needs to store these
offline, and ARCHITECTURE.md Section 2.5 names SQLite, sqlc and goose.

## Decision

1. **One SQLite database per user**, `scenara.db` in the data directory
   the shell passes in `SCENARA_SIDECAR_DATA_DIR`. It holds every project.
   The directory is created owner-only (0700).
2. **Pure-Go driver** (`modernc.org/sqlite`), so the sidecar still
   cross-compiles without cgo (Section 2.7).
3. **Schema in goose migrations**, embedded in the binary and applied on
   start-up. Migrations only move forward once released; a change is a new
   file.
4. **Queries written in SQL and compiled by sqlc** into
   `internal/storage/sqlite/sqlcgen`. The generated code is committed, so
   building needs no sqlc; regenerate with `sqlc generate`.
5. **Connection settings:** WAL, foreign keys on, `synchronous=NORMAL`,
   and `BEGIN IMMEDIATE` for write transactions so concurrent writers queue
   on the busy timeout instead of failing.
6. **The application layer owns the rules.** `internal/workspace` validates
   input and defines the `Store` interface. `internal/storage/sqlite`
   implements it, and a PostgreSQL store for the hosted service will
   implement the same interface.
7. **Update seq is a global autoincrement**, not per document. It orders
   each document's log and serves as the sync cursor without needing a
   read-then-write per append. Compaction keeps the highest seq on the
   snapshot, so cursors stay valid after the updates are deleted.

## Consequences

- Compaction deletes updates, and the server cannot check that a snapshot
  matches them (it does not decode Yjs). That is acceptable for the
  single-user sidecar. The hosted service must restrict compaction to
  trusted clients or keep the log, as ADR 0002 notes.
- `synchronous=NORMAL` with WAL can lose the last transactions on power
  loss, though never corrupts the database. The editor keeps unsent updates
  until the sidecar confirms them, so they are resent.
- A portable single-project file (for sharing or backup) is still open.
  It can be produced by exporting a project's rows, without changing this
  layout.
