# ADR 0002: Sync and collaboration model

- **Status:** Accepted (scope and document model). The server's way of
  reading document content is provisional until the prototype measures it;
  see Decision 5.
- **Date:** 2026-12-06

## Context

[ARCHITECTURE.md](../ARCHITECTURE.md) Section 2.8 requires the following to
be decided before the editor's data model is finalised:

- whether desktop projects sync with web, and how;
- whether real-time co-editing is in scope;
- how conflicts and offline edits merge;
- how the project file format relates to synced state.

On 2026-12-06 the product owner confirmed two things. Desktop projects sync
with web, and real-time co-editing is in scope. Section 2.8 says that if
co-editing is in scope, the document model is a CRDT. Tiptap supports Yjs
directly.

## Decision

1. **The screenplay document is a Yjs document.** The editor binds Tiptap to
   it with Tiptap's collaboration extension. Each screenplay element is one
   block node, and its element type (`scene_heading`, `action`, ...) is a
   node attribute. Scene numbers and the dual-dialogue flag are attributes
   too. The title page is a separate Yjs map in the same document.

2. **Local first.** A project works fully offline on desktop. Sync is
   optional and starts when the user signs in and links the project to the
   hosted service. On the web, the hosted service is the store once signed
   in; before that, the browser is (ADR 0006).

3. **Merging comes from the CRDT.** Concurrent and offline edits to screenplay
   text and structure merge automatically under Yjs rules. There is no
   manual conflict resolution for document content. Project metadata that
   lives outside the Yjs document (settings, membership) uses
   last-writer-wins per field, with server timestamps.

4. **The server stores and relays Yjs updates without interpreting them.**
   For each document the hosted service keeps an append-only log of binary
   Yjs updates, plus periodic compacted snapshots, in PostgreSQL. It relays
   updates between connected clients using the y-protocols sync and
   awareness messages over WebSocket. The local sidecar persists the same
   update log in SQLite, so linking a project to the hosted service is a
   matter of exchanging updates.

   *Amended by ADR 0005:* the hosted service announces new updates over
   WebSocket and clients fetch them over HTTP, instead of relaying
   y-protocols messages.

5. **Server-side features read a derived snapshot (provisional).** The Go
   domain engine works on `screenplay.Screenplay`, not on Yjs data, and there
   is no mature Go Yjs implementation. So the client derives a
   `screenplay.Screenplay` from the Yjs document and sends it with the Yjs
   state vector it was derived from. The server uses the newest snapshot for
   pagination, export and statistics. The prototype must decide whether this
   is enough, or whether the server needs its own Yjs decoder (a Go port of
   the Yjs update format, read-only). The criteria are:

   - Can a malicious collaborator send a snapshot that does not match the
     document, and does it matter for the features that read it?
   - Can the server serve exports for documents no client has open?

6. **The project file holds the CRDT state.** The Yjs update log (or a
   compacted snapshot) is the source of truth in a project file. A derived
   `screenplay.Screenplay` JSON copy is stored alongside it, for recovery and
   for tools that cannot read Yjs data. The file's container format is still
   open (ADR 0001).

## Consequences

- The domain engine and the interchange formats in `internal/` need no
  rework. `screenplay.Screenplay` becomes the derived projection of the Yjs
  document that the domain engine reads.
- The API has two kinds of endpoint:
  - **Stateless domain operations** (paginate, statistics, Fountain import
    and export). These take a `screenplay.Screenplay` and are in
    `api/openapi.yaml` now.
  - **Document sync** (update log, snapshot, WebSocket relay). This comes
    with storage.
- Undo is per user (Yjs `UndoManager`), not global.
- The client and server must agree on how a Yjs document maps to
  `screenplay.Screenplay`. That mapping gets its own conformance fixtures,
  in the same way the pagination golden files work.
- Authorization lives at the document level. The relay accepts updates only
  from members with edit rights, because a CRDT update cannot be rejected
  once peers have merged it.

## Rejected alternatives

- **Operational transformation with a central server.** It does not support
  offline desktop editing with later merging without a server round trip.
- **Last-writer-wins on the whole document.** It loses work whenever two
  people edit the same document.
- **Automerge.** Tiptap's first-class collaboration support is for Yjs, and
  Automerge's Go binding needs cgo, which conflicts with a pure-Go sidecar
  (Section 2.7).
