# Flowgo

A cross-platform desktop flowchart application built for **zero manual alignment**, **strict uniform node sizing**, and a **fast keyboard-first workflow**, dressed in the custom **Everblack** dark theme.

## Run Flowgo

```bash
npm start
```

## Run Engine Tests

```bash
npm test
```

## Keyboard-First Workflow

| Shortcut | Action |
| --- | --- |
| `Enter` | Open quick-add popup on the selected block |
| `C` (on a Decision) | Convert Decision into an N-case Match / Case chain (`Yes` → right, `No` → down, end → `Default`) |
| `1` – `6` (in popup) | Add Process (`1`), Decision (`2`), Input/Output (`3`), Subroutine (`4`), End/Return (`5`), or Loop (`6`) |
| `Enter` / `Ctrl+Enter` | Confirm inline label edit |
| `F2` / `Space` / Double-click | Edit selected block label |
| `↑` `↓` `←` `→` | Navigate connected nodes, branches, and side-by-side lanes |
| `Alt+↑` / `Alt+↓` | Reorder linear blocks cleanly |
| `Alt+←` / `Alt+→` | Swap `Yes` / `No` branches on a Decision |
| `G` | Jump between a Subroutine call block and its side-by-side Subroutine lane |
| `Delete` / `Backspace` | Delete selected block or loop edge (auto-splices or restores Decision slots) |
| `Ctrl+Z` / `Ctrl+Y` | Undo / Redo |
| `Ctrl+0` | Zoom to Fit |
| `Ctrl+N` / `Ctrl+O` / `Ctrl+S` | New / Open / Save `.flow` project |
| `Ctrl+E` | Open High-Res PNG Export (`2x`/`3x`, Everblack or Transparent) |

## Sample Project

Drag and drop [`examples/order-fulfillment.flow`](./examples/order-fulfillment.flow) directly onto the Flowgo window to inspect a full diagram featuring nested Decisions, side-by-side Subroutines, and orthogonal Loop routing.
