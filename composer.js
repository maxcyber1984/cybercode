// Cyber Code · W5.12 Visual Composer (CYB-1155 · VISION §5 Wow W2 + §3 USABLE U3)
//
// Right-side panel: pie of source weights + sliders + holdout slider +
// "▰ Issue cert" button. Bidirectional sync with the active dataset and
// the terminal chat.
//
// Trigger paths:
//   - terminal cmd `composer` opens with current activeDataset
//   - terminal cmd `train <text>` parses NL spec → applies presets → opens
//   - close: panel × button OR Esc
//
// State model:
//   activeDataset (from state.js localStorage) is the source of truth.
//   Composer mutates a *staged clone*; commits via `apply` button OR
//   "Issue cert" (which finalizes + opens cert reveal). Cancel = restore.
//
// v0.1 scope (this PR): sliders for source weights (3 sources max for
// the UI; more would need a different layout) + holdout slider + cert
// trigger. v0.2 will add chat-driven parser for arbitrary mix specs.

import { PANEL_CLOSE_MS } from "./dataset-utils.js";

const SIDES_ECHARTS_THEME = "cyberpunk";   // pre-registered in dataviz.js

const COLORS = {
  cyan:        "#46d8ff",
  cyan_hot:    "#66e0ff",
  magenta:     "#ff2cdc",
  pink:        "#ff5cf0",
  green:       "#2eff8a",
  amber:       "#ffd700",
  gray_mid:    "#8a8aaa",
  gray_dim:    "#4a5582",
  gray_deep:   "#2a2f3d",
  bg_panel:    "#050810",
};

let activePanel = null;
let onKeyHandler = null;
let pieChart = null;

/**
 * Open the composer. `dataset` is the working state (sources + holdout
 * etc.); `onCommit(newDataset)` fires when the user clicks "Issue cert"
 * with the staged state baked in; `onChange(staged)` fires on every
 * slider drag (throttled) for the terminal status line.
 *
 * Returns a close() callback.
 */
export function showComposer({ dataset, onCommit, onChange, onClose } = {}) {
  if (activePanel) closeComposer();
  if (!dataset || !Array.isArray(dataset.sources) || dataset.sources.length === 0) {
    console.warn("composer: empty dataset; nothing to compose");
    return () => {};
  }

  // Clone for staging — composer mutations don't touch caller's ref.
  const staged = JSON.parse(JSON.stringify(dataset));
  if (typeof staged.holdout_pct !== "number") staged.holdout_pct = 0.20;
  if (typeof staged.holdout_kind !== "string") staged.holdout_kind = "user-level";

  const panel = document.createElement("aside");
  panel.className = "composer-panel";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-label", "Dataset composer");

  panel.innerHTML = `
    <div class="composer-header">
      <div class="composer-eyebrow">▰ COMPOSER · STAGE A MIX</div>
      <div class="composer-title">Active dataset</div>
      <div class="composer-subtitle">drag sliders or pie → status logs to terminal</div>
      <button class="composer-close" aria-label="Close">✕</button>
    </div>

    <div class="composer-body">
      <div class="composer-section">
        <div class="composer-section-title">SOURCE WEIGHTS</div>
        <div class="composer-pie-host"></div>
        <div class="composer-sliders" data-section="sources"></div>
      </div>

      <div class="composer-section">
        <div class="composer-section-title">HOLDOUT</div>
        <div class="composer-holdout">
          <div class="composer-holdout-row">
            <span class="composer-holdout-label">pct</span>
            <input type="range" min="0" max="50" step="1"
                   value="${Math.round(staged.holdout_pct * 100)}"
                   class="composer-slider" data-bind="holdout-pct" />
            <span class="composer-slider-value" data-bind="holdout-pct-out">${Math.round(staged.holdout_pct * 100)}%</span>
          </div>
          <div class="composer-holdout-row">
            <span class="composer-holdout-label">kind</span>
            <div class="composer-pill-row" data-bind="holdout-kind">
              <button class="composer-pill ${staged.holdout_kind === "user-level" ? "active" : ""}" data-val="user-level">user-level</button>
              <button class="composer-pill ${staged.holdout_kind === "record-level" ? "active" : ""}" data-val="record-level">record-level</button>
              <button class="composer-pill ${staged.holdout_kind === "time-based" ? "active" : ""}" data-val="time-based">time-based</button>
            </div>
          </div>
          <div class="composer-cohort">
            estimated cohort: <span class="composer-cohort-num" data-bind="cohort">—</span> collectors
          </div>
        </div>
      </div>

      <div class="composer-section">
        <div class="composer-section-title">SUMMARY</div>
        <div class="composer-summary">
          <div><span class="composer-summary-key">total frames</span><span class="composer-summary-val" data-bind="total">—</span></div>
          <div><span class="composer-summary-key">sources</span><span class="composer-summary-val" data-bind="src-count">—</span></div>
          <div><span class="composer-summary-key">jurisdictions</span><span class="composer-summary-val" data-bind="jur">—</span></div>
        </div>
      </div>
    </div>

    <div class="composer-footer">
      <button class="composer-btn composer-btn-ghost" data-action="cancel">Cancel</button>
      <span class="composer-spacer"></span>
      <button class="composer-btn composer-btn-primary" data-action="issue">▰ Issue cert</button>
    </div>
  `;

  document.body.appendChild(panel);
  activePanel = panel;

  // ── Helpers ─────────────────────────────────────────────────────────────
  function recompute() {
    // Number() cast guards against JSON sources that arrived as strings;
    // string + 0 = string concat would break weight math (Gemini PR #15:126).
    staged.total_frames = staged.sources.reduce((s, x) => s + Number(x.frames || 0), 0);
    // Renormalize source weights to sum=1
    if (staged.total_frames > 0) {
      staged.sources = staged.sources.map((s) => ({
        ...s, weight: Number(s.frames || 0) / staged.total_frames,
      }));
    }
  }

  function paint() {
    recompute();
    const totalEl = panel.querySelector('[data-bind="total"]');
    const srcEl = panel.querySelector('[data-bind="src-count"]');
    const jurEl = panel.querySelector('[data-bind="jur"]');
    const cohortEl = panel.querySelector('[data-bind="cohort"]');
    if (totalEl) totalEl.textContent = staged.total_frames.toLocaleString();
    if (srcEl) srcEl.textContent = String(staged.sources.length);
    if (jurEl) {
      const jurs = new Set(staged.sources.map((s) => s.jurisdiction || "?"));
      jurEl.textContent = Array.from(jurs).join(" · ").toUpperCase();
    }
    if (cohortEl) {
      // Rough estimate: holdout_pct × total_collectors (sum of source collectors)
      const totalCollectors = staged.sources.reduce((s, x) => s + (x.collectors || 1), 0);
      cohortEl.textContent = Math.max(1, Math.round(totalCollectors * staged.holdout_pct));
    }

    // Paint pie
    if (pieChart) {
      pieChart.setOption({
        series: [{
          data: staged.sources.map((s) => ({
            name: s.name,
            value: s.weight,
          })),
        }],
      });
    }
  }

  function emitChange(reason) {
    if (onChange) {
      try { onChange(staged, reason); } catch (e) { console.warn(e); }
    }
  }

  // ── Build pie ───────────────────────────────────────────────────────────
  const pieHost = panel.querySelector(".composer-pie-host");
  if (pieHost && typeof echarts !== "undefined") {
    pieChart = echarts.init(pieHost, SIDES_ECHARTS_THEME, { renderer: "canvas" });
    pieChart.setOption({
      tooltip: { trigger: "item", formatter: "{b}<br/>{d}%" },
      series: [{
        type: "pie",
        radius: ["42%", "70%"],
        center: ["50%", "55%"],
        avoidLabelOverlap: false,
        itemStyle: {
          borderColor: COLORS.bg_panel,
          borderWidth: 2,
        },
        label: {
          color: COLORS.cyan,
          fontFamily: '"JetBrains Mono", monospace',
          fontSize: 10,
          formatter: "{b}\n{d}%",
        },
        labelLine: { lineStyle: { color: COLORS.gray_deep } },
        data: staged.sources.map((s, i) => ({
          name: s.name,
          value: s.weight,
          itemStyle: {
            color: [COLORS.cyan, COLORS.magenta, COLORS.amber, COLORS.green, COLORS.pink][i % 5],
            shadowBlur: 10,
            shadowColor: [COLORS.cyan, COLORS.magenta, COLORS.amber, COLORS.green, COLORS.pink][i % 5] + "66",
          },
        })),
      }],
    });
  }

  // ── Build source sliders ────────────────────────────────────────────────
  const sliderHost = panel.querySelector('[data-section="sources"]');
  staged.sources.forEach((src, idx) => {
    const row = document.createElement("div");
    row.className = "composer-source-row";
    const shortName = (src.name || "?").split("/").pop().slice(0, 18);
    // Static chrome only — per-source dynamic strings go through
    // setAttribute / textContent to avoid HTML injection (Gemini PR
    // #15:219). The range value/idx are numeric so safe to interpolate.
    row.innerHTML = `
      <span class="composer-source-name"></span>
      <input type="range" min="50" max="10000" step="50"
             value="${Number(src.frames || 500)}"
             class="composer-slider" data-source-idx="${idx}" />
      <span class="composer-source-frames" data-source-frames="${idx}"></span>
    `;
    const nameEl = row.querySelector(".composer-source-name");
    nameEl.setAttribute("title", String(src.name || ""));
    nameEl.textContent = shortName;
    const framesEl = row.querySelector(`[data-source-frames="${idx}"]`);
    framesEl.textContent = (Number(src.frames || 0)).toLocaleString();
    sliderHost.appendChild(row);

    const range = row.querySelector("input[type=range]");
    const out = row.querySelector(`[data-source-frames="${idx}"]`);
    range.addEventListener("input", () => {
      const v = parseInt(range.value, 10);
      staged.sources[idx].frames = v;
      out.textContent = v.toLocaleString();
      paint();
      emitChange(`${src.name} → ${v.toLocaleString()} frames`);
    });
  });

  // ── Holdout pct slider ──────────────────────────────────────────────────
  const holdRange = panel.querySelector('[data-bind="holdout-pct"]');
  const holdOut = panel.querySelector('[data-bind="holdout-pct-out"]');
  holdRange.addEventListener("input", () => {
    const v = parseInt(holdRange.value, 10);
    staged.holdout_pct = v / 100;
    holdOut.textContent = `${v}%`;
    paint();
    emitChange(`holdout ${v}%`);
  });

  // ── Holdout kind pills ──────────────────────────────────────────────────
  panel.querySelectorAll('[data-bind="holdout-kind"] .composer-pill').forEach((btn) => {
    btn.addEventListener("click", () => {
      const v = btn.dataset.val;
      staged.holdout_kind = v;
      panel.querySelectorAll('[data-bind="holdout-kind"] .composer-pill').forEach((b) => {
        b.classList.toggle("active", b === btn);
      });
      paint();
      emitChange(`holdout kind → ${v}`);
    });
  });

  // ── Footer buttons ──────────────────────────────────────────────────────
  panel.querySelector('[data-action="cancel"]').addEventListener("click", () => closeComposer());
  panel.querySelector('[data-action="issue"]').addEventListener("click", () => {
    recompute();
    if (onCommit) {
      try { onCommit(staged); } catch (e) { console.warn(e); }
    }
    closeComposer();
  });
  panel.querySelector(".composer-close").addEventListener("click", () => closeComposer());

  // ── Esc to close ────────────────────────────────────────────────────────
  onKeyHandler = (e) => { if (e.key === "Escape") closeComposer(); };
  document.addEventListener("keydown", onKeyHandler);

  // ── Initial paint ───────────────────────────────────────────────────────
  requestAnimationFrame(() => {
    panel.classList.add("visible");
    paint();
  });

  // expose helper for chat-parser to programmatically apply a state preset
  panel.__applyPreset = (preset) => {
    if (typeof preset.holdout_pct === "number") {
      staged.holdout_pct = preset.holdout_pct;
      holdRange.value = String(Math.round(preset.holdout_pct * 100));
      holdOut.textContent = `${Math.round(preset.holdout_pct * 100)}%`;
    }
    if (typeof preset.holdout_kind === "string") {
      staged.holdout_kind = preset.holdout_kind;
      panel.querySelectorAll('[data-bind="holdout-kind"] .composer-pill').forEach((b) => {
        b.classList.toggle("active", b.dataset.val === preset.holdout_kind);
      });
    }
    if (preset.source_overrides) {
      // { sourceName: framesValue }
      staged.sources = staged.sources.map((s) => {
        const newFrames = preset.source_overrides[s.name];
        if (typeof newFrames === "number") return { ...s, frames: newFrames };
        return s;
      });
      // Refresh range values + outputs
      panel.querySelectorAll(".composer-source-row").forEach((row, i) => {
        const range = row.querySelector("input[type=range]");
        const out = row.querySelector("[data-source-frames]");
        if (range && out) {
          range.value = String(staged.sources[i].frames);
          out.textContent = staged.sources[i].frames.toLocaleString();
        }
      });
    }
    paint();
    if (preset._reason) emitChange(`(from chat) ${preset._reason}`);
  };

  if (onClose) panel.__onClose = onClose;
  return closeComposer;
}

export function closeComposer() {
  if (!activePanel) return;
  activePanel.classList.remove("visible");
  if (onKeyHandler) {
    document.removeEventListener("keydown", onKeyHandler);
    onKeyHandler = null;
  }
  if (pieChart) {
    pieChart.dispose();
    pieChart = null;
  }
  const cb = activePanel.__onClose;
  const panel = activePanel;
  activePanel = null;
  setTimeout(() => panel.remove(), PANEL_CLOSE_MS);
  if (cb) cb();
}

/**
 * Apply a chat-parsed preset to the currently-open composer (or noop if
 * closed). Used by main.js's `train <text>` parser.
 */
export function applyPresetToComposer(preset) {
  if (!activePanel || typeof activePanel.__applyPreset !== "function") return false;
  activePanel.__applyPreset(preset);
  return true;
}

// ─── Chat parser ────────────────────────────────────────────────────────────
//
// Parse a natural-language training spec like:
//   "train a bimanual VLA on tactile-heavy data, holdout 20% user-level"
// into a preset object: { holdout_pct, holdout_kind, source_overrides, _reason }
//
// v0.1: regex-based. Conservative — unrecognized phrases just don't bind.
// v0.2: swap for a real cybercode-sniff chat parser.

const HOLDOUT_KIND_KEYWORDS = {
  "user-level":   ["user-level", "user level", "by user", "per user"],
  "record-level": ["record-level", "record level", "by record", "per record"],
  "time-based":   ["time-based", "time based", "by time", "temporal"],
};

const MODALITY_BIAS_HINTS = {
  // Phrase → boost-this-modality (informational; not yet used in v0.1)
  "tactile-heavy": "tactile",
  "tactile heavy": "tactile",
  "rgb-only":      "rgb",
  "vision-only":   "rgb",
  "depth-heavy":   "depth",
  "depth heavy":   "depth",
};

export function parseTrainSpec(text) {
  const lower = String(text || "").toLowerCase();
  const preset = {};
  const reasons = [];

  // holdout pct: "holdout 20%" or "holdout 20 percent"
  const pctMatch = lower.match(/holdout\s+(\d{1,3})\s*%?/);
  if (pctMatch) {
    const pct = Math.max(0, Math.min(50, parseInt(pctMatch[1], 10))) / 100;
    preset.holdout_pct = pct;
    reasons.push(`holdout ${Math.round(pct * 100)}%`);
  }

  // holdout kind
  for (const [kind, keywords] of Object.entries(HOLDOUT_KIND_KEYWORDS)) {
    if (keywords.some((k) => lower.includes(k))) {
      preset.holdout_kind = kind;
      reasons.push(`kind=${kind}`);
      break;
    }
  }

  // modality hint (just track in reasons for now; v0.2 maps to source bias)
  for (const [phrase, modality] of Object.entries(MODALITY_BIAS_HINTS)) {
    if (lower.includes(phrase)) {
      reasons.push(`bias=${modality}`);
      preset.modality_bias = modality;
      break;
    }
  }

  if (reasons.length === 0) return null;
  preset._reason = reasons.join(" · ");
  return preset;
}
