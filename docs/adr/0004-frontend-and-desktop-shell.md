# ADR 0004: Shared frontend and desktop shell

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

ARCHITECTURE.md asks for one React and TypeScript frontend for desktop and
web, a Tauri 2 desktop shell that runs the Go sidecar, a Tiptap editor, and
formatting rules applied identically by the client and the Go engine. It
says not to build separate desktop and web applications.

## Decision

1. **One frontend, in `web/`.** The desktop shell (`desktop/`) loads the
   same build. Platform differences sit behind the `Platform` interface in
   `web/src/platform/`: how to reach the backend, and how to open and save
   files. No other code checks which platform it runs on. The desktop
   adapter is loaded only inside Tauri, so the web bundle does not include
   it.

2. **The API client uses types generated from `api/openapi.yaml`**
   (`pnpm api:types`, committed as `web/src/api/schema.d.ts`). The client
   code adds only transport and error handling.

3. **The client engine is a port of the Go engine** (`web/src/engine/`),
   not a separate design. It reads the same spec JSON and must reproduce
   `spec/conformance/v1/` exactly. Its string helpers follow Go's
   whitespace and case rules (spec/README.md).

4. **Generated corpus.** Mutation testing showed that the four hand-written
   scripts did not catch three of six deliberate pagination bugs. A Go test
   now writes 25 screenplays generated from fixed seeds, with their pages,
   to `generated.corpus.json` (about 1.1 MB). With it, all six are caught.
   The remaining uncaught mutations change nothing observable under the v1
   rules.

5. **Editor model.** Each Tiptap block is one screenplay element, and its
   type is an attribute (ADR 0002, decision 1). The title page is stored in
   a Y.Map beside the editor's fragment. `web/src/editor/model.ts` converts
   between the editor document and `Screenplay`. Every conformance
   screenplay is round-tripped through a Y.Doc in the tests. Enter, Tab and
   scene-heading detection read the spec's `onEnter`, `onTab` and
   `sceneHeadingPrefixes`. Element styles are generated from the rules, in
   `ch` units, so the screen matches the page.

6. **Sync client.** `web/src/sync/documentSync.ts` sends local Yjs updates
   in batches, keeps them until the server confirms, and retries with
   backoff. Compaction pulls first, so a snapshot never claims updates it
   lacks. It saves the projection after typing pauses.

7. **Desktop shell.** Rust starts the sidecar with `std::process`, not the
   shell plugin, so it controls stdin (the sidecar exits when stdin closes)
   and the webview needs no permission to run processes. The shell checks
   that the handshake URL is loopback HTTP before handing the URL and token
   to the webview. File dialogs run in Rust, so the webview never names a
   file system path, and the webview gets only `core:default`. The CSP
   allows connections only to the app itself, Tauri IPC and
   `127.0.0.1`.

8. **Browser development.** Until the hosted service exists,
   `pnpm --dir web dev:sidecar` runs the frontend in a browser against a
   local sidecar. Vite proxies `/api` and adds the token itself, so the page
   never holds it.

## Consequences

- A pagination change has to be made in both engines, and both test suites
  fail until the two agree with the regenerated fixtures.
- The desktop build depends on Go, Node and Rust being installed.
  `desktop/scripts/build-sidecar.mjs` compiles the sidecar for the host
  target.
- Not done yet: signed and notarized builds, installer size and cold-start
  measurements (the prototype criteria in ARCHITECTURE.md), the hosted web
  backend, and live collaboration over WebSocket.
- The main JavaScript bundle is about 210 KB gzipped. That is acceptable
  for an app loaded from disk. The web deployment may want code splitting.
