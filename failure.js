// Cyber Code · W5.16 Failure storying (CYB-1159 · VISION §5 Wow W5)
//
// "rollout failed eval" → investigate mode → top-10 frames + pattern
// detection → one-click [Exclude collector + re-validate]
//
// Trigger:
//   terminal `failure <rollout-id>` or `failure` (uses last bad run)
//
// Mock data v0.1: reuses MOCK_RUNS bad-run's top_frames + collector_warn
// hints to drive the pattern detection text. v0.2 will swap to real
// co.failure.trace MCP tool.

import { MOCK_RUNS } from "./runs.js";
import { PANEL_CLOSE_MS } from "./dataset-utils.js";

const COLORS = {
  cyan: "#46d8ff", magenta: "#ff2cdc", pink: "#ff5cf0", green: "#2eff8a",
  amber: "#ffd700", red: "#ff5577", gray_mid: "#8a8aaa",
};

// ─── Mock failure rollouts ──────────────────────────────────────────────────

const MOCK_ROLLOUTS = {
  rlo_38b2: {
    id: "rlo_38b2",
    run_id: "run_2026-05-18_pi-zero_dexterous_v1",
    eval: 0.62,
    failure_summary: "pi-zero dexterous · eval dropped below target 0.85",
  },
  rlo_a1cd: {
    id: "rlo_a1cd",
    run_id: "run_2026-05-19_openvla_bimanual_v0",
    eval: 0.78,
    failure_summary: "openvla bimanual · eval marginal, holdout drift suspected",
  },
};

/**
 * Detect a pattern across top_frames. Counts collector_warn hits,
 * then returns the most-frequent collector and its frequency.
 */
function detectPattern(topFrames) {
  if (!Array.isArray(topFrames) || topFrames.length === 0) {
    return null;
  }
  const counts = {};
  for (const f of topFrames) {
    if (f.collector_warn) {
      counts[f.collector_warn] = (counts[f.collector_warn] || 0) + 1;
    }
  }
  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  if (entries.length === 0) return null;
  const [collector, hits] = entries[0];
  return {
    collector,
    hits,
    total: topFrames.length,
    confidence: hits / topFrames.length,
  };
}

// ─── Panel ──────────────────────────────────────────────────────────────────

let activePanel = null;
let onKeyHandler = null;

export function showFailure({ rollout, onExcludeCollector, onClose, fromMock = true } = {}) {
  if (activePanel) closeFailure();

  // Resolve rollout
  let r = null;
  let run = null;
  if (typeof rollout === "string") {
    r = MOCK_ROLLOUTS[rollout] || null;
  } else {
    r = rollout || null;
  }
  if (!r) {
    // Default to first bad run we can find
    const badRun = MOCK_RUNS.find((x) => x.status === "bad");
    if (!badRun) {
      console.warn("failure: no rollout + no bad run available");
      return () => {};
    }
    r = {
      id: "rlo_" + badRun.id.split("_")[1] + "_synth",
      run_id: badRun.id,
      eval: badRun.eval,
      failure_summary: `${badRun.arch} · eval ${badRun.eval.toFixed(2)} below target 0.85`,
    };
    run = badRun;
  } else {
    run = MOCK_RUNS.find((x) => x.id === r.run_id);
  }

  // CYB-1171: if main.js pre-fetched trace_failure samples, prefer them
  // over the MOCK_RUNS top_frames lookup. The MCP shape already maps
  // similarity → influence and collector_id → collector_warn, so the
  // pattern detector behaves the same.
  const topFrames = Array.isArray(r && r.mcp_samples) && r.mcp_samples.length > 0
    ? r.mcp_samples
    : (run ? run.top_frames || [] : []);
  const pattern = detectPattern(topFrames);

  const panel = document.createElement("aside");
  panel.className = "failure-panel";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-labelledby", "failure-title");

  // Static chrome only via innerHTML. All user-controlled strings
  // (id / failure_summary / frame_id / note / collector) flow through
  // textContent below (Gemini PR #19:168 XSS).
  panel.innerHTML = `
    <div class="failure-header">
      <div class="failure-eyebrow">▰ INVESTIGATE · ROLLOUT FAILED${fromMock ? ' <span class="lineage-mock-badge">[mock fallback]</span>' : ""}</div>
      <div id="failure-title" class="failure-title"></div>
      <div class="failure-subtitle">
        <span class="failure-summary"></span>
        · source run <code class="failure-run-id"></code>
      </div>
      <button class="failure-close" aria-label="Close">✕</button>
    </div>

    <div class="failure-body">
      <div class="failure-section">
        <div class="failure-section-title failure-frames-title"></div>
        <div class="failure-frame-grid"></div>
      </div>

      <div class="failure-section failure-pattern-section" hidden>
        <div class="failure-section-title">PATTERN DETECTED</div>
        <div class="failure-pattern">
          <div class="failure-pattern-stat">
            <span class="failure-pattern-num"></span>
            <span class="failure-pattern-label"></span>
            <span class="failure-pattern-collector"></span>
          </div>
          <div class="failure-pattern-text">
            <strong class="failure-pattern-confidence"></strong> the failure correlates
            with this collector's data. Holdout drift across the affected
            subset is the likely cause (collector cohort overlap not
            detected at validation time).
          </div>
          <div class="failure-pattern-suggest">
            <strong>Suggest:</strong> exclude <code class="failure-pattern-suggest-collector"></code>
            from the active mix, re-validate, and reissue cert.
            Expected eval recovery: <span class="failure-recovery">+0.18 to +0.22</span>.
          </div>
        </div>
      </div>

      <div class="failure-section failure-empty-section" hidden>
        <div class="failure-section-title">PATTERN DETECTED</div>
        <div class="failure-empty">No collector pattern detected · v0.2 will run clustering across additional signals (modality / source / time).</div>
      </div>
    </div>

    <div class="failure-footer">
      <button class="failure-btn failure-btn-primary" data-action="exclude" hidden>
        ▰ Exclude <code class="failure-btn-collector"></code> + re-validate
      </button>
      <button class="failure-btn failure-btn-ghost failure-btn-disabled" disabled hidden>No actionable pattern</button>
    </div>
  `;

  document.body.appendChild(panel);
  activePanel = panel;

  // Header
  panel.querySelector("#failure-title").textContent =
    `${String(r.id || "?")} · eval ${Number(r.eval ?? 0).toFixed(2)} ✗`;
  panel.querySelector(".failure-summary").textContent = String(r.failure_summary || "");
  panel.querySelector(".failure-run-id").textContent = String(r.run_id || "?");

  // Frames title + grid
  panel.querySelector(".failure-frames-title").textContent =
    `TOP-${topFrames.length} INFLUENTIAL FRAMES`;
  const grid = panel.querySelector(".failure-frame-grid");
  topFrames.forEach((f, i) => {
    const card = document.createElement("div");
    card.className = "failure-frame";
    card.innerHTML = `
      <div class="failure-frame-thumb"></div>
      <div class="failure-frame-meta">
        <span class="failure-frame-rank"></span>
        <span class="failure-frame-influence"></span>
      </div>
      <div class="failure-frame-id"></div>
      <div class="failure-frame-modality"></div>
    `;
    card.querySelector(".failure-frame-rank").textContent = `#${i + 1}`;
    card.querySelector(".failure-frame-influence").textContent =
      `${(Number(f.influence ?? 0) * 100).toFixed(0)}%`;
    card.querySelector(".failure-frame-id").textContent = String(f.frame_id || "?");
    card.querySelector(".failure-frame-modality").textContent = String(f.modality || "?");
    if (f.collector_warn) {
      const warn = document.createElement("div");
      warn.className = "failure-frame-warn";
      warn.textContent = `⚠ ${String(f.collector_warn)}`;
      card.appendChild(warn);
    }
    grid.appendChild(card);
  });

  // Pattern or empty
  if (pattern) {
    panel.querySelector(".failure-pattern-section").hidden = false;
    panel.querySelector(".failure-pattern-num").textContent = `${pattern.hits}/${pattern.total}`;
    panel.querySelector(".failure-pattern-label").textContent = `top-${pattern.total} frames from`;
    panel.querySelector(".failure-pattern-collector").textContent = String(pattern.collector);
    panel.querySelector(".failure-pattern-confidence").textContent =
      `${(pattern.confidence * 100).toFixed(0)}% confidence`;
    panel.querySelector(".failure-pattern-suggest-collector").textContent = String(pattern.collector);
    // Footer button
    const btn = panel.querySelector('[data-action="exclude"]');
    btn.hidden = false;
    btn.querySelector(".failure-btn-collector").textContent = String(pattern.collector);
  } else {
    panel.querySelector(".failure-empty-section").hidden = false;
    panel.querySelector(".failure-btn-disabled").hidden = false;
  }

  // Wire exclude button
  const excludeBtn = panel.querySelector('[data-action="exclude"]');
  if (excludeBtn && pattern) {
    excludeBtn.addEventListener("click", () => {
      excludeBtn.disabled = true;
      excludeBtn.textContent = "✓ excluded · re-validating ...";
      excludeBtn.classList.add("loading");
      if (onExcludeCollector) onExcludeCollector(pattern.collector);
      setTimeout(() => closeFailure(), 800);
    });
  }

  panel.querySelector(".failure-close").addEventListener("click", () => closeFailure());
  onKeyHandler = (e) => { if (e.key === "Escape") closeFailure(); };
  document.addEventListener("keydown", onKeyHandler);

  if (onClose) panel.__onClose = onClose;
  requestAnimationFrame(() => panel.classList.add("visible"));

  return closeFailure;
}

export function closeFailure() {
  if (!activePanel) return;
  activePanel.classList.remove("visible");
  if (onKeyHandler) {
    document.removeEventListener("keydown", onKeyHandler);
    onKeyHandler = null;
  }
  const cb = activePanel.__onClose;
  const panel = activePanel;
  activePanel = null;
  setTimeout(() => panel.remove(), PANEL_CLOSE_MS);
  if (cb) cb();
}
