# SolarOpt — Roof Solar Panel Optimizer

A zero-build, client-side CAD web app for designing roof planes and optimizing solar panel layouts using vanilla HTML, CSS, and ES modules.

**Live Demo:** https://kcsoft.github.io/solar-panels/

## Features

- **Interactive Roof Editor**: Start from a triangle (min. 3 segments) and drag nodes with grid snapping, hover any edge midpoint to split (`+`), click rotated segment length labels (`m`) to set exact lengths, and view live triangle height (altitude) while dragging a 3-node roof.
- **Solar Panel Auto-Fill Optimizer**: Packs 0° (Portrait), 90° (Landscape), Auto Best, or Mixed P+L layouts using exact strip packing, 1D dynamic programming, and branch-and-bound backtracking while respecting roof edge setbacks and inter-panel gaps.
- **Manual Editing & Validation**: Add, drag (with snap-to-panel spacing), rotate 90°, or delete panels; out-of-bounds and overlapping placements highlight in red in real time.
- **Module Presets & Live Metrics**: 9 standard PV module sizes (395–750 W, with weight) plus custom dimensions, live panel count, kWp, roof coverage %, and total weight (kg).
- **Studio Tools**: Light/Dark theme, 50-step Undo/Redo, `localStorage` auto-save, SVG/JSON export & import, and clean wireframe black-on-white printing.

## Running

No build step or dependencies required — serve the directory with any static web server (e.g. Nginx, Apache, or `python3 -m http.server 8080`) and open `index.html`.

## Shortcuts

- `Backspace` / `Delete` — Delete selected node (min. 3) or panel
- `R` — Rotate selected panel 90°
- `F` — Fit roof to viewport
- `Ctrl/Cmd + Z` / `Ctrl/Cmd + Shift + Z` — Undo / Redo
- `Mouse Wheel` / `Drag Canvas` — Zoom / Pan

## Structure

- `index.html` — App layout and SVG definitions (tile pattern, PV module gradients)
- `styles.css` — Dark/Light themes and wireframe print stylesheet
- `js/geometry.js` — 2D polygon math, concave containment, exact setback & SAT overlap checks
- `js/optimizer.js` — Strip packing, mixed-orientation DP, and backtracking residual packer
- `js/state.js` — Reactive store, Undo/Redo history, and `localStorage` persistence
- `js/canvas.js` — Interactive SVG viewport, snapping, altitude guide, and SVG export
- `js/app.js` — UI bindings, presets, stats, theme toggle, and shortcuts
