# ADR 0006: Optional accounts, browser workspace and desktop sync

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

SCENARA is open source. Anyone should be able to open it and start writing
without creating an account. An account is what brings sync across devices
and writing together with others. Until now the web app required signing
in before anything else, and the desktop app could not reach a server at
all.

## Decision

1. **Signing in is optional on the web.** The sign-in page offers "Start
   without an account". Work started that way is kept in the browser, in
   IndexedDB, behind the same `WorkspaceApi` the rest of the frontend uses
   (`web/src/local`). Documents are Yjs documents there too, kept as one
   merged update each. The choice is remembered in the browser, so the page
   does not ask on every visit. The browser asks for persistent storage, and
   the app says plainly that clearing site data deletes the work.

2. **Conversions still come from the server.** Fountain import and export
   and statistics run in the Go engine. Those three endpoints accept
   requests without a session; they read and write nothing.

3. **Signing in moves the browser's work into the account.** After signing
   in, projects and documents in the browser are created in the account and
   their content copied across, then removed from the browser. Each step is
   marked as done, so a move that is interrupted resumes without making
   duplicates. Until the move finishes, nothing is lost.

4. **The desktop signs in through the system browser.** It follows OAuth 2.0
   for Native Apps (RFC 8252): the sidecar listens on a loopback port,
   opens the server's `/auth/login?client=desktop` with a PKCE challenge,
   and exchanges the one-time code at `POST /auth/token` for a session
   token. The token stays in the sidecar's data directory and is never
   given to the webview. The server accepts it as `Authorization: Bearer`.
   Desktop sessions last longer than browser ones (90 days by default).

5. **The sidecar is the desktop's way to the server.** It proxies
   `/sync/v1/remote/api/v1/*` to the server, adding the token, and keeps the
   links between local and server projects and documents. Its own endpoints
   are described in `api/desktop-sync.yaml`, separate from the shared API
   contract, because only the sidecar serves them.

6. **Desktop projects sync when the user chooses.** Projects stay on the
   computer first. "Sync to account" copies a project to the account and
   links the two; projects in the account can be added to the computer.
   A synced document syncs with both the sidecar and the server through one
   Yjs document, so edits merge under the CRDT whichever side they come
   from, including edits made offline. Documents created, renamed or deleted
   on either side are brought into step when the project is opened.
   Removing a synced project from the computer stops syncing and leaves the
   account's copy.

## Consequences

- People can try SCENARA with nothing to set up, and keep what they wrote
  when they decide to sign in.
- Work in a browser is only as durable as the browser's storage. The app
  tells people so, and signing in is always one click away.
- The server has a second kind of session (bearer tokens) and a second
  sign-in flow. Both go through the same identity provider, domain checks
  and session table.
- Sync on the desktop is per project, so a person decides what leaves their
  computer.

## Rejected alternatives

- **Anonymous accounts on the server.** They would store data for people
  who never come back, and need abuse handling, for little gain over the
  browser's own storage.
- **Giving the webview the server token.** The sidecar already guards the
  desktop's data; keeping the token there keeps it out of the web context.
- **Syncing every desktop project automatically.** People write things they
  do not want on a server. Choosing per project is clearer.
