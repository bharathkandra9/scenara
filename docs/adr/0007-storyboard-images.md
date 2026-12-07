# ADR 0007: Storyboard images

- **Status:** Accepted
- **Date:** 2026-12-08

## Context

Storyboards need pictures: drawings made in the app and photos or scans
people already have. Pictures are much bigger than screenplay text and
can't sensibly live inside the Yjs document, which every collaborator loads
in full and which keeps its history forever. They need to work in all three
places SCENARA runs: the desktop app, the hosted server, and the browser
without an account.

## Decision

1. **Pictures are stored outside the document, named by their content.**
   A picture's name is the SHA-256 of its bytes. The document only holds
   frames (`board.frames`), each naming the shot it belongs to, its picture
   and a caption. The same picture uploaded twice is stored once, and
   copying a picture between two stores can't change it.

2. **Each place has its own store behind one interface.** `ImageStore` in
   `internal/workspace` has a file implementation for the desktop sidecar
   (`internal/storage/imagefiles`) and an S3 one for the hosted server
   (`internal/storage/s3images`, using minio-go, so any S3-compatible
   service works). The browser keeps pictures in IndexedDB. All of them
   pass the same tests.

3. **Only PNG and JPEG, checked by the server.** The type comes from the
   file's first bytes, not from what the client says, and the size from
   the image header (at most 8192 pixels a side). The browser scales
   pictures down to 1920 pixels before uploading.

4. **The hosted server has limits; the desktop doesn't.** By default a
   picture can be 5 MB and a project 1 GB. The server answers 404 on the
   image endpoints and `/me` says `images: false` when no S3 is set up, and
   the app says so rather than failing on upload.

5. **Sync copies pictures alongside documents.** Desktop sync and moving
   browser work into an account copy whichever pictures each side is
   missing. Moving browser work into an account stops, keeping the browser
   copy, if the server can't store pictures.

6. **Pictures are only removed with their project.** The server can't read
   Yjs documents, so it can't tell which pictures are still used. A picture
   removed from a storyboard stays stored, and counts towards the limit,
   until the project is deleted.

## Consequences

- Hosted deployments need an S3 bucket to offer storyboard pictures.
  Development uses SeaweedFS in Docker.
- Storage can grow with pictures nobody uses any more. Clearing them would
  need the server, or a client, to read every document in a project.
- Pictures are served with long-lived caching, since a name always means
  the same bytes.
