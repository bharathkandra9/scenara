# SCENARA design system

The web and desktop apps share one interface, built from the pieces below.
The screenplay page is the centre of the product; everything around it stays
quiet so long writing sessions are comfortable.

## Tokens

All colours, type sizes, spacing, radii, shadows and motion live as CSS
variables in `web/src/styles/tokens.css`. Components use the variables, never
raw values.

- **Themes:** light and dark, chosen in Preferences (Light, Dark or Match
  system) and remembered per device. `data-theme` on `<html>` selects one; it
  is set before the first paint so the page never flashes.
- **Type:** Inter for the interface, Courier Prime for the screenplay. Both
  are bundled with the app (no font requests to third parties). Courier Prime
  keeps Courier's metrics, so 12pt is still 10 characters per inch and the
  page matches the pagination engine.
- **Space:** a 4px grid (`--space-1` … `--space-12`).
- **Accent:** one deep indigo, used for primary actions, focus and selection.
  Red is reserved for destructive actions and errors.

## Components

`web/src/ui/components/` holds the building blocks. Dialogs, menus, selects,
tooltips and toasts are built on Radix UI primitives, which handle focus
management, keyboard navigation and screen-reader semantics. Their look
comes from our own CSS in `web/src/styles/components.css`.

| Component | Use it for |
|---|---|
| `Button`, `IconButton` | Actions. One primary button per view. Icon-only buttons always have a label, shown as a tooltip. |
| `Dialog` | Focused tasks such as naming or sharing. Enter submits. |
| `ConfirmDialog` | Before anything destructive or hard to undo. Says what will be lost; the safe choice is the default. |
| `Menu` | Secondary actions on an item (the `…` button). |
| `Select` | Choosing one of a few options (roles, element types). |
| `useToast` | Confirming a completed action, or reporting one that failed. Never for errors the user must act on in place. |
| `Callout`, `LoadError` | Persistent notices in the page; a failed load always offers Try again. |
| `EmptyState` | A list with nothing in it: says why, and offers the next step. |
| `Skeleton` | Loading placeholders shaped like the content, instead of spinners. |

## Layout

- **Shell:** a sidebar (all projects, recent projects, account and
  preferences) beside the page. It can be hidden (`⌘.`/`Ctrl+.`), and on
  narrow windows it becomes an overlay.
- **Top bar:** breadcrumbs for where you are, the page's main actions on
  the right.
- **Writing workspace:** a scene navigator, the element-type picker,
  Write/Pages views and a status bar with scenes, pages, words and estimated
  runtime.
- **URLs:** every project and screenplay has its own address, so the back
  button, reloads and shared links work. The desktop keeps the route in the
  URL hash, because it serves files from the app bundle.

## Writing UI copy

- Say what happened and what to do next: "No one with that email has signed
  in to SCENARA yet. Ask them to sign in once, then try again."
- Use the user's words (project, screenplay, scene), not the system's
  (document, entity, record).
- Sentence case for every label and button.

## Accessibility

- Everything works from the keyboard, and focus is always visible.
- Interactive elements have accessible names; icons are decorative unless
  they carry meaning.
- Save and connection status are announced politely to screen readers.
- Motion is reduced when the system asks for it.
