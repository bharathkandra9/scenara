# SCENARA — Product Vision, Engineering Specification & Implementation Brief

> **Note:** Sections 4 (Technology Stack) and 5 (Architecture Requirements) are
> superseded by [ARCHITECTURE.md](ARCHITECTURE.md): SCENARA is built with React,
> TypeScript, Tauri 2 and Go, not Python. The product vision and modules below still
> apply. This copy of the original brief stops partway through Section 5.

## 1. Project Overview

Build **SCENARA**, a premium, cross-platform creative production studio designed for screenwriters, storytellers, filmmakers, directors and production teams.

SCENARA is inspired by the functionality and screenplay-writing capabilities of the open-source Trelby project (https://trelby.org/), but it must have its own product identity, architecture, user experience, implementation and long-term roadmap.

The objective is not simply to rename or reskin Trelby. The objective is to build a modern, extensible, professional-grade creative production application using Python.

**Product name:** SCENARA  
**Product category:** Creative Production Studio  
**Brand positioning:** Premium, professional, cinematic and modern.  
**Tagline:** From the first idea to the final frame.  
**Primary platform:** Desktop  
**Target operating systems:** macOS, Windows and Linux.  
**Primary language:** Python.

## 2. Product Vision

SCENARA should eventually provide a unified workspace covering the complete creative filmmaking lifecycle:

1. Idea development.
2. Story development.
3. Character development.
4. Screenplay writing.
5. Storyboarding.
6. Shot planning.
7. Script breakdown.
8. Pre-production management.
9. Production scheduling.
10. Team collaboration.
11. AI-assisted creative workflows.

The application must initially operate as a local-first desktop application without requiring cloud infrastructure, accounts or external services.

Cloud capabilities and collaboration can be introduced as optional future extensions.

## 3. Product Modules

Design SCENARA around independently maintainable functional modules.

### A. SCENARA Write

The core screenplay-writing environment.

Features:
- Professional screenplay editor.
- Automatic screenplay formatting.
- Scene headings.
- Action descriptions.
- Character cues.
- Dialogue.
- Parentheticals.
- Transitions.
- Dual dialogue.
- Automatic pagination.
- Page numbering.
- Scene numbering.
- Character management.
- Scene navigation.
- Search and replace.
- Undo and redo.
- Autosave.
- Crash recovery.
- Distraction-free writing mode.
- Keyboard shortcuts.
- Script statistics.
- PDF export.
- Fountain import/export.
- Final Draft FDX import/export.

Screenplay formatting and pagination must be implemented in a dedicated domain engine independent of the GUI.

### B. SCENARA Story

A dedicated story development workspace.

Features:
- Story concepts.
- Loglines.
- Synopses.
- Story outlines.
- Three-act structures.
- Sequences.
- Character biographies.
- Character relationships.
- Character arcs.
- Plot development.
- Story timelines.
- Locations.
- Research materials.
- Notes and references.

### C. SCENARA Board

Visual storytelling and storyboard development.

Features:
- Storyboard creation.
- Storyboard panels.
- Scene-to-storyboard mapping.
- Shot lists.
- Camera angles.
- Camera movements.
- Visual references.
- Shot descriptions.
- Sequence planning.
- Storyboard export.

### D. SCENARA Production

A pre-production and production management workspace.

Features:
- Script breakdown.
- Scene breakdown.
- Cast management.
- Crew management.
- Props and costume tracking.
- Equipment tracking.
- Location management.
- Shooting schedules.
- Stripboard planning.
- Production reports.
- Call sheets.
- Budget management.

### E. SCENARA Collaborate

An optional collaboration layer.

Features:
- Shared projects.
- Comments.
- Annotations.
- Script revisions.
- Change tracking.
- Version history.
- Review and approval workflows.
- Conflict resolution.
- Optional synchronization.

### F. SCENARA Intelligence

An optional AI-assisted creative layer.

Features:
- Story analysis.
- Character consistency analysis.
- Plot-hole detection.
- Continuity checking.
- Dialogue suggestions.
- Scene summarization.
- Screenplay analysis.
- Production breakdown assistance.
- Script-to-storyboard assistance.

AI must never silently modify or overwrite a writer's original creative work. All AI-generated modifications must require explicit user approval.

## 4. Technology Stack

Use the following technology direction:

| Component | Technology |
|---|---|
| Programming language | Python |
| Desktop UI | PySide6 |
| UI architecture | Qt Model/View and reusable components |
| Data validation | Pydantic |
| Domain models | Python dataclasses |
| Database | SQLite |
| Database access | SQLAlchemy where appropriate |
| Migrations | Alembic or a controlled migration system |
| PDF generation | ReportLab or evaluated Qt PDF capabilities |
| XML processing | lxml |
| Testing | pytest |
| UI testing | pytest-qt |
| Code formatting | Ruff |
| Type checking | Pyright |
| Dependency management | uv |
| Packaging | Evaluate Briefcase and PyInstaller |
| CI/CD | GitHub Actions |

Use Python 3.14 or the latest stable version that is fully compatible with the selected production dependencies. Do not force a Python upgrade if critical dependencies are incompatible.

Do not introduce unnecessary frameworks or dependencies.

## 5. Architecture Requirements

Use a **modular monolith with clean architectural boundaries**.

Do not introduce microservices for the initial desktop application.

The architecture must have clearly separated layers:

### Presentation Layer
- Application shell.
- Navigation.
- Workspace management.
- Screenplay editor UI.
- Story development UI.
- Storyboard UI.
- Production UI.
- Settings and preferences.

### Application Layer
- Application services.
- Commands and queries.
- Use cases.
- Validation workflows.

<!-- The brief ends here. -->
