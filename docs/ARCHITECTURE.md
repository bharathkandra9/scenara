# SCENARA — Desktop & Web Application Technology Architecture

Final draft — revised

> This document supersedes Sections 4 (Technology Stack) and 5 (Architecture
> Requirements) of [SPEC.md](SPEC.md). The product vision and modules in SPEC.md
> still apply.

## 1. Project Overview

SCENARA is a professional, modern creative production studio for screenwriters, filmmakers, directors, and production teams.

The application must support both desktop and web platforms, sharing as much code and functionality as possible while delivering a native-feeling desktop experience and a responsive browser-based experience.

The architecture must be enterprise-ready from the beginning, with a strong focus on maintainability, extensibility, security, performance, reliability, and scalability.

## 2. Recommended Technology Stack

### 2.1 Frontend — React + TypeScript

- React for the application UI.
- TypeScript for type safety.
- Vite as the build tool.
- Tailwind CSS for styling.
- shadcn/ui for reusable UI components.
- Zustand for client-side state management.
- TanStack Query for server-state management.
- React Router for navigation.

The frontend must be modular and reusable across desktop and web. Do not duplicate the frontend for each platform. Maintain one shared codebase with platform-specific adapters only where necessary.

### 2.2 Desktop Application — Tauri 2

Use Tauri 2 to package the React application as a native desktop application.

Target platforms: macOS, Windows, Linux.

Desktop capabilities:

- Native filesystem access.
- Local project management.
- Offline operation.
- Native menus and keyboard shortcuts.
- File import and export.
- Application updates.
- Secure communication with the local backend.
- Native dialogs and notifications.

The desktop application must not depend on an internet connection for its core functionality.

### 2.3 Backend — Go

Use Go as the primary backend and business-logic language, with a lightweight HTTP router (chi or Echo) and an OpenAPI specification as the API contract between frontend and backend.

The backend contains independent, reusable domain modules for:

- Project management.
- Screenplay management.
- Scene management.
- Character management.
- Story development.
- Storyboarding.
- Production planning.
- Script breakdown.
- Document generation.
- Import and export.
- Collaboration.
- AI-assisted functionality.

The screenplay engine and core domain logic must remain independent of the HTTP framework, React, Tauri, and database implementations, so the same core functionality serves both desktop and web.

**AI services.** AI-assisted features are optional and isolated behind an interface in the application layer. They may run as a separate Python service where SDK or tooling maturity warrants it, so the offline desktop core carries no Python runtime.

### 2.4 Rich Text and Screenplay Editor

Use Tiptap (built on ProseMirror) with custom screenplay node types as the editor foundation. Do not treat SCENARA as a generic document editor.

The editor must support:

- Scene headings.
- Action descriptions.
- Character cues.
- Dialogue.
- Parentheticals.
- Transitions.
- Screenplay pagination.
- Page and scene numbering.
- Keyboard-driven formatting.
- Undo and redo.
- Autosave.
- Version history.
- PDF export.
- Fountain import and export.
- Final Draft FDX import and export.

**Formatting and pagination rules.** Screenplay formatting and pagination rules are defined in a single versioned, declarative rule specification. The editor applies the specification client-side for live feedback. The domain engine applies the same specification for authoritative pagination, export, and validation. Conformance tests must assert identical output from both implementations. Business rules are never embedded in frontend components.

### 2.5 Database and Storage

Desktop:

- SQLite for local application metadata.
- Local project files for screenplay and project data.
- Configurable storage locations.
- Automatic backups and recovery.

Web:

- PostgreSQL for persistent application data.
- Object storage for uploaded assets, documents, and storyboard images.

Use sqlc for type-safe database access and goose (or Atlas) for schema migrations. Use a pure-Go SQLite driver (such as modernc.org/sqlite) to keep cross-compilation simple.

Repository interfaces live in the domain layer, with SQLite and PostgreSQL implementations in the infrastructure layer. Migrations are tested against both databases.

**Project format.** The project file format has a written specification and a version field. Backward compatibility is guaranteed through tested upgrade paths, with fixtures from every prior format version.

### 2.6 Application Architecture

Use a modular monolith, not microservices.

Separate the application into clearly defined layers:

- Presentation layer.
- API layer.
- Application/service layer.
- Domain layer.
- Infrastructure layer.

Each module has clear responsibilities and well-defined interfaces. Avoid circular dependencies and unnecessary coupling. The domain layer must not depend on the frontend, the HTTP framework, Tauri, or any database implementation.

### 2.7 Desktop and Web Runtime

The desktop application uses the shared React frontend and communicates with a locally packaged Go sidecar. The web application uses the same React frontend and communicates with the hosted Go backend. Platform-specific adapters handle differences in filesystem access, storage, authentication, and application lifecycle.

**Local communication security.** The desktop shell launches the Go sidecar and communicates with it over a Unix domain socket or named pipe, or over loopback on a random port with a per-launch secret token. Requests without a valid token, or with an unexpected Origin, are rejected. The sidecar exits when the shell exits. Never expose an unauthenticated local backend to arbitrary local or network clients.

**Packaging.** The Go backend is compiled to a single static sidecar binary per OS and architecture, using a pure-Go dependency set where possible to keep cross-compilation simple. Each binary is signed, and notarized on macOS. The prototype must include signed and notarized builds for macOS, Windows, and Linux, with measured installer size and cold-start time.

### 2.8 Sync and Collaboration Model

Collaboration and offline operation must be designed together. Before implementation, define:

- Whether desktop projects sync with web, and if so how.
- Whether real-time co-editing is in scope. If it is, use a CRDT (for example Yjs, which Tiptap supports) as the document model.
- Conflict resolution and offline edit merging.
- The relationship between the project file format and synced state.

This decision is recorded as an architecture decision record before the editor data model is finalized.

## 3. Testing and Quality

Tooling:

- Go's built-in testing package (with testify as needed) for backend tests.
- Vitest for frontend unit tests.
- Playwright for end-to-end tests.
- golangci-lint and gofmt for Go linting and formatting.
- go vet and staticcheck for static analysis.
- ESLint and Prettier for frontend quality.

Test categories: unit, integration, security, performance, and end-to-end.

Required additional coverage:

- Fountain and FDX round-trip tests against a corpus of real scripts.
- Pagination golden-file tests compared against industry-standard output.
- Performance budgets, for example typing latency on a 120-page script.
- Crash-recovery tests for autosave and backups.
- Rule-specification conformance tests between the client and domain engines.
- Migration tests on both SQLite and PostgreSQL.

## 4. Engineering Standards

- No hardcoded configuration, paths, formatting rules, or environment-specific values.
- Environment-based configuration with validated settings.
- Dependency injection where appropriate.
- Business logic separate from UI logic.
- Structured logging and error handling.
- Observability and diagnostic capabilities.
- Secure authentication and authorization for web deployments.
- Web security: tenant isolation and encryption at rest for scripts, since unreleased screenplays are sensitive intellectual property.
- Database migrations and project-format versioning.
- Offline operation and reliable data recovery.
- Clear documentation and architecture decision records.
- CI/CD pipelines and cross-platform build validation.
- Licensing and dependency policy covering the Go and JavaScript ecosystems (and Python, if an AI service is added), including license review and vulnerability scanning.
- AI feature boundary: define what data leaves the device, what requires consent, and which AI features work offline.

## 5. Final Architectural Direction

The preferred architecture is:

React + TypeScript + Vite + Tauri 2 + Go + SQLite + PostgreSQL.

The same React frontend powers both desktop and web. Go provides the shared business logic, with a local runtime for desktop and a hosted backend for web.

Do not begin by creating separate desktop and web applications. First establish the shared architecture, domain boundaries, API contracts, and platform adapters.

## 6. Prototype and Exit Criteria

Before implementing the complete application, validate the architecture with a working prototype covering screenplay editing, pagination, local project storage, and desktop/web runtime integration.

The prototype passes only if all of the following are met:

- **Pagination accuracy:** output matches the reference within a defined tolerance, and client and domain engines produce identical results.
- **Typing latency:** stays under the stated budget on a 120-page script.
- **Packaging:** a signed (and, where applicable, notarized) build runs on macOS, Windows, and Linux, with installer size and cold-start time recorded.
- **Local security:** the sidecar rejects unauthenticated and wrong-Origin requests.
- **Portability:** a project saved on desktop opens on web, or an explicit decision is recorded that it does not.
- **Recovery:** autosave and crash recovery restore a script after a forced termination with no data loss beyond the defined window.
- **Interchange:** Fountain and FDX round-trips preserve content and structure on the test corpus.
