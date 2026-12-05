# ADR 0001: Repository layout and the shared screenplay format specification

- **Status:** Accepted
- **Date:** 2026-12-05

## Context

[ARCHITECTURE.md](../ARCHITECTURE.md) requires one React frontend for desktop
and web, a Go backend that runs as a local sidecar and as a hosted service,
and formatting and pagination rules defined once in a versioned, declarative
specification that both the client editor and the Go domain engine apply
(Section 2.4). It also says to establish shared architecture and domain
boundaries before building either application (Section 5).

## Decision

1. **One repository, one Go module at the root.** Go packages live under
   `internal/` so nothing outside this repository can import them. The React
   frontend and Tauri shell will live in their own top-level directories when
   they are added, with no second copy of the frontend per platform.

2. **The format specification lives in `spec/` at the repository root.** It
   is a JSON file per version (`screenplay-format.v1.json`). The Go engine
   embeds it with `go:embed` through the `spec` package. The TypeScript
   editor will import the same file. No rule value is restated in code on
   either side.

3. **The domain engine is `internal/screenplay`.** It depends only on the
   standard library and the `spec` package: no HTTP, storage, Tauri or
   frontend code. Interchange formats are separate packages under
   `internal/interchange/` (Fountain now; FDX next) that convert to and from
   the domain model.

4. **Layout is measured in Unicode code points.** Both engines must count
   width the same way, and code points are the unit available to both Go
   (`utf8.RuneCountInString`) and TypeScript (`[...str].length`) without
   extra libraries.

5. **Pagination golden files double as conformance fixtures.** Each script
   in `internal/screenplay/testdata/` has a `.pages.golden` rendering. The
   client engine's tests must reproduce the same files.

6. **Standard library only, for now.** chi or Echo, sqlc, goose and the
   SQLite driver will be added, after review, when the API and storage
   layers are built.

## Consequences

- A rule change is a data change in `spec/`, versioned, and is caught by the
  golden-file tests on both sides.
- Rules that cannot be expressed declaratively (the pagination algorithm
  itself) are specified in `spec/README.md` and pinned by the golden files.
  The client implementation must follow that description, not the Go source.
- The golden files are SCENARA's own output. They do not yet prove the
  "matches industry-standard output" requirement in Section 3. That needs
  reference PDFs from established software and a defined tolerance.

## Amendments

- **2026-12-06, routing.** The HTTP API uses `net/http`'s `ServeMux`, whose
  method and path-wildcard patterns (Go 1.22 and later) cover everything the
  API needs. chi was approved, but adding it would bring no capability the
  standard library lacks. Revisit if routing needs outgrow `ServeMux`.

- **2026-12-06, fixtures.** The conformance fixtures moved from
  `internal/screenplay/testdata/` to `spec/conformance/v1/`, next to the
  rules they test, with JSON input and output so the TypeScript engine can
  read them. A generated corpus was added because the hand-written scripts
  let real pagination bugs through (ADR 0004).

## Open decisions

- **Sync and collaboration model (Section 2.8).** Decided in
  [ADR 0002](0002-sync-and-collaboration-model.md).
- **Project file format.** Container (single file or directory), versioning
  and upgrade path.
