// CYB-1176 · Panel three-state foundation: loading / empty / error / filled
//
// Reusable wrapper around an async fetch so any panel can render four
// consistent states with one helper call. Companion CSS lives in
// app/src/panel-state.css (must be linked in index.html).
//
// Usage (per panel):
//
//   import { attachPanelState } from "./panel-state.js";
//
//   const host = document.querySelector(".composer-panel");
//   await attachPanelState(host, async () => invoke("list_catalog"), {
//     isEmpty: (rows) => !rows || rows.length === 0,
//     emptyText: "no datasets yet",
//     emptyHint: "drop a .parquet / .mcap file into the App window",
//     onRender: (rows) => renderComposer(host, rows),
//     onRetry:  () => attachPanelState(host, fetch, opts),  // recursive
//     errorFormat: (e) => `composer: ${e.message}`,
//   });
//
// QA / demo injection (dev console):
//
//   window.__cybercodeDebug.forceError("composer")        // .composer-panel → error
//   window.__cybercodeDebug.forceEmpty("composer")        // → empty state
//   window.__cybercodeDebug.forceLoading("composer")      // → skeleton
//   window.__cybercodeDebug.reset("composer")             // → filled (content visible)
//   window.__cybercodeDebug.forceSlow(3000)               // next fetch sleeps 3s

export const PANEL_STATE = Object.freeze({
  LOADING: "loading",
  EMPTY: "empty",
  ERROR: "error",
  FILLED: "filled",
});

const TERMINAL_LOG_GLOBAL = "__cybercodeLogToTerminal";

/**
 * Wrap an async fetch with three-state UI plumbing.
 *
 * @param {HTMLElement} hostEl
 *   the panel element; will have `.panel-state-host` added and
 *   `[data-panel-state]` toggled. Inject three scaffold children
 *   (.panel-state-skeleton / .panel-state-empty / .panel-state-error)
 *   on first call (idempotent on subsequent calls).
 * @param {() => Promise<unknown>} fetchFn
 *   async fetch returning data (or rejecting on failure)
 * @param {object} [opts]
 * @param {(data: unknown) => boolean} [opts.isEmpty]
 *   return true if data should show empty state (default: nullish / [] / {})
 * @param {string} [opts.emptyText="no data yet"]
 * @param {string} [opts.emptyHint=""]   short action suggestion
 * @param {(data: unknown) => void} [opts.onRender]
 *   called with data when state transitions to filled
 * @param {() => void} [opts.onRetry]
 *   called when user clicks Retry; common pattern is to re-invoke
 *   attachPanelState with the same args
 * @param {(err: unknown) => string} [opts.errorFormat]
 *   format error for display; default: err.message ?? String(err)
 * @returns {Promise<{state: string, data?: unknown, error?: unknown}>}
 */
export async function attachPanelState(hostEl, fetchFn, opts = {}) {
  if (!(hostEl instanceof HTMLElement)) {
    throw new TypeError("attachPanelState: hostEl must be an HTMLElement");
  }
  hostEl.classList.add("panel-state-host");
  ensureScaffold(hostEl, opts);

  hostEl.dataset.panelState = PANEL_STATE.LOADING;
  try {
    // Honor __cybercodeDebug.forceSlow() one-shot delay (consumed on use).
    if (typeof window !== "undefined" && window.__cybercodeDebug?._slowMs) {
      const ms = window.__cybercodeDebug._slowMs;
      delete window.__cybercodeDebug._slowMs;
      await new Promise((r) => setTimeout(r, ms));
    }

    const data = await fetchFn();
    const isEmpty = opts.isEmpty ?? defaultIsEmpty;
    if (isEmpty(data)) {
      hostEl.dataset.panelState = PANEL_STATE.EMPTY;
      return { state: PANEL_STATE.EMPTY, data };
    }
    hostEl.dataset.panelState = PANEL_STATE.FILLED;
    opts.onRender?.(data);
    return { state: PANEL_STATE.FILLED, data };
  } catch (err) {
    hostEl.dataset.panelState = PANEL_STATE.ERROR;
    const msg = (opts.errorFormat ?? defaultErrorFormat)(err);
    const lineEl = hostEl.querySelector(":scope > .panel-state-error .panel-state-error-line");
    if (lineEl) lineEl.textContent = msg;
    // Also surface to the terminal (red) if a logger is registered.
    if (typeof window !== "undefined" && typeof window[TERMINAL_LOG_GLOBAL] === "function") {
      try {
        window[TERMINAL_LOG_GLOBAL](`ERROR: ${msg}`, "red");
      } catch (logErr) {
        // Logger itself failing must never break the panel rendering.
        console.warn("panel-state: terminal logger threw", logErr);
      }
    }
    return { state: PANEL_STATE.ERROR, error: err };
  }
}

/**
 * Default emptiness check. Override via opts.isEmpty when the data type
 * is something more specific (e.g. {sources: [], holdout: 0} where you
 * want to check sources only).
 */
function defaultIsEmpty(data) {
  if (data == null) return true;
  if (Array.isArray(data)) return data.length === 0;
  if (typeof data === "object") return Object.keys(data).length === 0;
  // primitives are never "empty" — string "" / 0 / false are valid data
  return false;
}

function defaultErrorFormat(err) {
  if (err && typeof err === "object" && "message" in err) return String(err.message);
  return String(err);
}

/**
 * Idempotently insert the three scaffold children. Safe to call repeatedly.
 *
 * On subsequent calls (when scaffold already exists), dynamically refresh
 * empty-text / empty-hint / onRetry from the new opts. Without this,
 * `__cybercodeDebug.forceEmpty(panel, "custom hint")` and recursive
 * `onRetry` re-invocations would silently drop the new options.
 */
function ensureScaffold(hostEl, opts) {
  if (hostEl.querySelector(":scope > .panel-state-skeleton")) {
    updateScaffold(hostEl, opts);
    return;
  }

  const skeleton = document.createElement("div");
  skeleton.className = "panel-state-skeleton";
  skeleton.setAttribute("aria-hidden", "true");

  const empty = document.createElement("div");
  empty.className = "panel-state-empty";
  empty.innerHTML = `
    <div class="panel-state-empty-icon" aria-hidden="true"></div>
    <div class="panel-state-empty-text">${escapeHtml(opts.emptyText ?? "no data yet")}</div>
    ${opts.emptyHint ? `<div class="panel-state-empty-hint">${escapeHtml(opts.emptyHint)}</div>` : ""}
  `;

  const error = document.createElement("div");
  error.className = "panel-state-error";
  error.setAttribute("role", "alert");
  error.innerHTML = `
    <div class="panel-state-error-line"></div>
    <div class="panel-state-error-actions">
      <button class="panel-state-error-btn" data-panel-action="retry" type="button">▰ Retry</button>
      <button class="panel-state-error-logs" data-panel-action="open-logs" type="button">open logs</button>
    </div>
  `;

  if (typeof opts.onRetry === "function") {
    error.querySelector('[data-panel-action="retry"]').addEventListener("click", opts.onRetry);
  } else {
    // No retry handler — hide the button rather than leave a no-op.
    error.querySelector('[data-panel-action="retry"]').style.display = "none";
  }
  error.querySelector('[data-panel-action="open-logs"]').addEventListener("click", openLogs);

  hostEl.prepend(skeleton, empty, error);
}

/**
 * Refresh an existing scaffold's text / hint / retry handler from new opts.
 */
function updateScaffold(hostEl, opts) {
  if (opts.emptyText) {
    const textEl = hostEl.querySelector(":scope > .panel-state-empty .panel-state-empty-text");
    if (textEl) textEl.textContent = opts.emptyText;
  }
  if (opts.emptyHint !== undefined) {
    const emptyEl = hostEl.querySelector(":scope > .panel-state-empty");
    if (emptyEl) {
      let hintEl = emptyEl.querySelector(".panel-state-empty-hint");
      if (opts.emptyHint) {
        if (!hintEl) {
          hintEl = document.createElement("div");
          hintEl.className = "panel-state-empty-hint";
          emptyEl.appendChild(hintEl);
        }
        hintEl.textContent = opts.emptyHint;
      } else if (hintEl) {
        // Empty string clears the hint
        hintEl.remove();
      }
    }
  }
  if (typeof opts.onRetry === "function") {
    const retryBtn = hostEl.querySelector(":scope > .panel-state-error [data-panel-action='retry']");
    if (retryBtn) {
      // Clone to drop old listeners, then rebind.
      const fresh = retryBtn.cloneNode(true);
      retryBtn.parentNode.replaceChild(fresh, retryBtn);
      fresh.style.display = "";
      fresh.addEventListener("click", opts.onRetry);
    }
  }
}

function openLogs() {
  // CYB-1177 wires `~/.cybercode/log/` open. Until then surface a console
  // hint so QA can grab the path manually. Path is singular `log` per install.sh:253.
  console.log("CYB-1177 (logs): open ~/.cybercode/log/cybercode-<YYYY-MM-DD>.log");
  if (typeof window !== "undefined" && typeof window[TERMINAL_LOG_GLOBAL] === "function") {
    try {
      window[TERMINAL_LOG_GLOBAL](
        "logs: ~/.cybercode/log/cybercode-<YYYY-MM-DD>.log (CYB-1177 in-flight)",
        "dim"
      );
    } catch (logErr) {
      // Never break the click handler — fallback to console.
      console.warn("panel-state: openLogs terminal logger threw", logErr);
    }
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));
}

// ────────────────────────────────────────────────────────────────────────
// Debug injection helper (CYB-1176 §How.4) — exposed on window for QA &
// demo recording. Skipped under SSR / non-browser environments.
// ────────────────────────────────────────────────────────────────────────
if (typeof window !== "undefined") {
  window.__cybercodeDebug = window.__cybercodeDebug ?? {};

  /**
   * Force a panel into a state (loading / empty / error / filled).
   * @param {string | HTMLElement} panelOrSelector  CSS selector, panel name,
   *   or a direct HTMLElement reference
   * @param {string} state  one of PANEL_STATE values
   * @param {object} [opts]
   * @param {string} [opts.message]  error message to render
   * @param {string} [opts.emptyText]
   * @param {string} [opts.emptyHint]
   */
  window.__cybercodeDebug.forceState = function forceState(panelOrSelector, state, opts = {}) {
    const el = resolvePanelEl(panelOrSelector);
    if (!el) {
      console.warn(`__cybercodeDebug: no panel matched ${String(panelOrSelector)}`);
      return null;
    }
    el.classList.add("panel-state-host");
    ensureScaffold(el, opts);
    el.dataset.panelState = state;
    if (state === PANEL_STATE.ERROR && opts.message) {
      const lineEl = el.querySelector(":scope > .panel-state-error .panel-state-error-line");
      if (lineEl) lineEl.textContent = opts.message;
    }
    console.log(`__cybercodeDebug: ${String(panelOrSelector)} → ${state}`);
    return el;
  };

  window.__cybercodeDebug.forceError = (panel, message = "Forced error · CYB-1176 debug") =>
    window.__cybercodeDebug.forceState(panel, PANEL_STATE.ERROR, { message });
  window.__cybercodeDebug.forceEmpty = (panel, emptyHint = "Forced empty · CYB-1176 debug") =>
    window.__cybercodeDebug.forceState(panel, PANEL_STATE.EMPTY, { emptyHint });
  window.__cybercodeDebug.forceLoading = (panel) =>
    window.__cybercodeDebug.forceState(panel, PANEL_STATE.LOADING);
  window.__cybercodeDebug.reset = (panel) =>
    window.__cybercodeDebug.forceState(panel, PANEL_STATE.FILLED);

  /** Slow-mode: next attachPanelState fetch sleeps `ms` before resolving.
   * Consumed once. Useful to verify skeleton renders without faking a
   * slow backend. */
  window.__cybercodeDebug.forceSlow = function forceSlow(ms = 3000) {
    window.__cybercodeDebug._slowMs = ms;
    console.log(`__cybercodeDebug: next fetch will sleep ${ms}ms`);
  };
}

/**
 * Resolve a panel reference. Accepts:
 *   - an HTMLElement (returned as-is)
 *   - a CSS selector starting with . # or [
 *   - a panel name like "composer" → tries `.composer-panel`,
 *     then `[data-panel="composer"]`, then `#composer`
 */
function resolvePanelEl(panelOrSelector) {
  if (panelOrSelector instanceof HTMLElement) return panelOrSelector;
  if (typeof panelOrSelector !== "string") return null;
  // Wrap every querySelector — invalid CSS syntax (e.g. unclosed bracket
  // `[data-panel=`) throws DOMException, which would crash a debug
  // helper run from the dev console.
  try {
    if (/^[.#[]/.test(panelOrSelector)) {
      return document.querySelector(panelOrSelector);
    }
    return (
      document.querySelector(`.${panelOrSelector}-panel`) ??
      document.querySelector(`[data-panel="${panelOrSelector}"]`) ??
      document.querySelector(`#${panelOrSelector}`)
    );
  } catch (selectorErr) {
    console.warn(`__cybercodeDebug: invalid panel selector "${panelOrSelector}"`, selectorErr);
    return null;
  }
}
