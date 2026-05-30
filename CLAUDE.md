# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

CyberCode is a browser-based, terminal-driven dashboard for inspecting and curating robotics / VLA (Vision-Language-Action) training datasets and runs. It ships two ways:

- **Desktop app** — a Tauri shell whose Rust backend exposes commands over `window.__TAURI__`. That Rust codebase lives elsewhere (CyberOrigin); it is *not* in this repo.
- **Web demo** — this repo, deployed as a static site to GitHub Pages (`.nojekyll` present). `web-shim.js` mocks the Tauri bridge and every panel falls back to bundled `MOCK_*` data, so the whole UI runs with no backend.

There is **no build step, no bundler, and no npm dependencies**. It is hand-written ES modules plus two vendored libraries.

## Running it

Serve the directory with any static file server (ES modules require HTTP, not `file://`):

```bash
python3 -m http.server 8080      # then open http://localhost:8080
# or: npx http-server
```

There are no tests, no linter, and no build/CI config. Deployment is just pushing the static files (GitHub Pages serves them directly).

## Architecture

`index.html` loads `web-shim.js` (classic script, must run first to install the Tauri mock) then `main.js` (`<script type="module">`). `main.js` (~1200 lines) is the orchestrator: it boots the xterm terminal, owns the command dispatcher, manages tab switching, and is the only place that talks to the Tauri bridge via `invoke()` / `listen()`.

**The terminal is the entry point to everything.** The dispatcher in `main.js` is a flat `else if (cmd === "...")` chain (no router abstraction). Each command opens a panel module by calling its exported `showX({ dataset, onCommit, onChange, onClose })` function. Type `help` in the running app to see the full command list.

**Two UI surfaces:**
- **Tabs** (one visible at a time): `panel-terminal` (xterm), `panel-data-health` (`dataviz.js`, 4 ECharts), `panel-data-layers` (`data-layers.js`), `panel-dashboard` (`dashboard.js`).
- **Side panels** (exclusive overlays — opening one closes the last): composer, lineage, runs, rollout, gap-analysis, failure, deploy. Each module follows the same lifecycle: `showX()` builds DOM imperatively into a panel element, wires listeners, and returns a close function; `closeX()` removes the node after `PANEL_CLOSE_MS` (from `dataset-utils.js`) to match the CSS slide animation.

**State flow.** `state.js` is the single source of truth, backed by `localStorage` (a future version mirrors to `~/.cybercode/state.json` via Tauri). The "active dataset" object — shape defined by `samples/sg-manip-v3.json` (`sources[]`, `modalities[]`, `jurisdictions[]`, `quality[]`, `frames[]`, `total_frames`) — flows through the app like this:

```
welcome-modal "Load sample" / load-sample cmd
  → fetch samples/sg-manip-v3.json → setActiveDataset()
  → composer/gap/dashboard/lineage all read getActiveDataset()
  → composer slider edits → onChange() logs to terminal → [Apply] → setActiveDataset()
  → dataviz.js / dashboard.js re-read active dataset and redraw their ECharts
```

When a dataset's `sources[]` change, call `recomputeAggregates()` / `renormalizeWeights()` from `dataset-utils.js` rather than mutating `modalities`/`jurisdictions`/weights by hand — those are derived.

**Vendored libs** live in `vendor/`: `xterm/` (terminal + fit addon) and `echarts/` (all charts). No CDN, no package manager.

## Conventions

- **ES modules, named exports, no classes.** Modules keep their own state in file-scope closures (e.g. `let activePanel = null`).
- **Mock-first.** Every panel exports `MOCK_*` constants and renders from them so the web demo works with no backend. New panels should keep working in this mode.
- **XSS discipline (important).** Dynamic/data-derived values go through `textContent`; only static chrome uses `innerHTML`. This is deliberate hardening against hostile tool/MCP responses (see notes in `cert-reveal.js`) — preserve it.
- **Terminal logging.** Panels surface async progress/errors via the global `window.__cybercodeLogToTerminal(msg, color)` rather than `console`. ANSI color helpers (`ANSI`, `c()`) live in `main.js`.
- **Shared theme.** A `COLORS` neon-palette object is redeclared at the head of each module; keep it consistent across files. All layout/animation lives in `style.css`; async panel states (loading/empty/error/filled) use `panel-state.css` + `panel-state.js` (`PANEL_STATE` enum).
- **File headers as docs.** Each module starts with a `// Cyber Code · <feature> · <issue ref>` header and a comment block describing triggers, current vs. future scope, and issue references. Issue refs follow `CYB-XXXX` (internal tracker) and `W5.x`/`W6.x` (release cycles); match this style when adding files.
