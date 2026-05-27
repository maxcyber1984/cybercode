// Cyber Code · W5.17 Rollout playback (CYB-1160 · VISION §4 L3)
//
// Eval rollout playback with scrub timeline + per-frame failure markers
// (red box overlay at the failure timestamps) + predicted-vs-ground-truth
// action overlay.
//
// Triggers:
//   - terminal `rollouts` → list view (sortable by eval / time)
//   - terminal `rollout <id>` → playback view with timeline + overlays
//   - terminal `worst 5` → top-5 worst rollouts in list view
//
// v0.1: video is a CSS-driven gradient placeholder cycling through
// "frames"; failure markers come from MOCK_ROLLOUTS. v0.2 will swap
// to <video> with real eval recording + Tauri file URL.

import { PANEL_CLOSE_MS } from "./dataset-utils.js";

const COLORS = {
  cyan: "#46d8ff", magenta: "#ff2cdc", pink: "#ff5cf0", green: "#2eff8a",
  amber: "#ffd700", red: "#ff5577", gray_mid: "#8a8aaa", gray_deep: "#2a2f3d",
};

// ─── Mock rollouts ──────────────────────────────────────────────────────────
//
// Each rollout has 120 frames; failures are tagged at specific t indices.
// action_delta = max |predicted - gt| across joints at that frame.

export const MOCK_ROLLOUTS_FULL = [
  {
    id: "rlo_38b2",
    run_id: "run_2026-05-18_pi-zero_dexterous_v1",
    arch: "pi-zero",
    eval: 0.62,
    status: "bad",
    duration_s: 12.0,
    frames: 120,
    failures: [
      { t: 24, kind: "slip", note: "tactile sensor lost contact" },
      { t: 47, kind: "drift", note: "predicted joint 4 deviated 18°" },
      { t: 89, kind: "drop", note: "object dropped" },
    ],
    action_delta: makeSinDelta(120, 0.4, 3),  // baseline noise + spikes at failures
  },
  {
    id: "rlo_a1cd",
    run_id: "run_2026-05-19_openvla_bimanual_v0",
    arch: "openvla",
    eval: 0.78,
    status: "ok",
    duration_s: 14.5,
    frames: 145,
    failures: [
      { t: 102, kind: "drift", note: "left-arm overshoot" },
    ],
    action_delta: makeSinDelta(145, 0.2, 1),
  },
  {
    id: "rlo_5f7e",
    run_id: "run_2026-05-20_openvla_bimanual_v1",
    arch: "openvla",
    eval: 0.91,
    status: "good",
    duration_s: 11.8,
    frames: 118,
    failures: [],  // no failures — clean rollout
    action_delta: makeSinDelta(118, 0.12, 0),
  },
  {
    id: "rlo_22ab",
    run_id: "run_2026-05-15_octo_navigation_v2",
    arch: "octo",
    eval: 0.71,
    status: "ok",
    duration_s: 18.0,
    frames: 180,
    failures: [
      { t: 63, kind: "drift", note: "navigation off-path" },
      { t: 144, kind: "drift", note: "second drift event" },
    ],
    action_delta: makeSinDelta(180, 0.25, 2),
  },
];

function makeSinDelta(n, baseline, spikes) {
  // Sin-noise baseline + N random spikes
  const out = [];
  for (let i = 0; i < n; i++) {
    const sinNoise = baseline + 0.15 * Math.sin(i / 7) + 0.05 * Math.random();
    out.push(sinNoise);
  }
  // Add spikes at evenly-ish spaced positions
  for (let s = 0; s < spikes; s++) {
    const idx = Math.floor((n / (spikes + 1)) * (s + 1) + Math.random() * 10);
    if (idx < n) out[idx] = Math.min(1.0, out[idx] + 0.4 + Math.random() * 0.3);
  }
  return out;
}

// ─── Panel ──────────────────────────────────────────────────────────────────

let activePanel = null;
let onKeyHandler = null;
let actionChart = null;
let playbackTimer = null;

/** HTML-escape — applied to every dynamic string before template
 *  interpolation since the template chrome is so dense here.
 *  Belt-and-suspenders for Gemini PR #20:180 XSS. */
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[ch]);
}

/** Module-level view mode so the Backspace handler reflects the actual
 *  current state across list ↔ playback transitions (Gemini PR #20:136). */
let currentMode = "list";

/** Parse `worst 5` → 5; `worst` → undefined; otherwise null (Gemini #20:263). */
function parseWorstLimit(text) {
  if (text === "worst") return undefined;
  const m = String(text || "").match(/^worst\s+(\d+)/);
  if (m) return Math.max(1, parseInt(m[1], 10));
  return null;
}

export function showRollout({ rolloutId, limit, onClose } = {}) {
  if (activePanel) closeRollout();

  let rollout = null;

  if (rolloutId === "worst" || rolloutId === "best") {
    currentMode = "list";
  } else if (rolloutId) {
    rollout = MOCK_ROLLOUTS_FULL.find((r) => r.id === rolloutId);
    if (rollout) currentMode = "playback";
    else currentMode = "list";
  } else {
    currentMode = "list";
  }

  const panel = document.createElement("aside");
  panel.className = "rollout-panel";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");

  document.body.appendChild(panel);
  activePanel = panel;

  if (currentMode === "list") {
    renderList(panel, rolloutId === "worst" ? "worst" : "recent", limit);
  } else {
    renderPlayback(panel, rollout);
  }

  onKeyHandler = (e) => {
    if (e.key === "Escape") closeRollout();
    if (e.key === "Backspace" && currentMode === "playback") {
      currentMode = "list";
      renderList(panel, "recent");
    }
  };
  document.addEventListener("keydown", onKeyHandler);

  if (onClose) panel.__onClose = onClose;
  requestAnimationFrame(() => panel.classList.add("visible"));

  return closeRollout;
}

function renderList(panel, sortMode, limit) {
  currentMode = "list";
  let sorted = [...MOCK_ROLLOUTS_FULL];
  if (sortMode === "worst") {
    sorted.sort((a, b) => (a.eval ?? 0) - (b.eval ?? 0));
  } else {
    sorted.sort((a, b) => a.id < b.id ? 1 : -1);
  }
  // Apply top-N limit for `worst N` (Gemini PR #20:263)
  if (typeof limit === "number" && limit > 0) sorted = sorted.slice(0, limit);

  const statusColor = (s) =>
    s === "good" ? COLORS.green : s === "bad" ? COLORS.red : COLORS.amber;
  const statusIcon = (s) => s === "good" ? "★" : s === "bad" ? "✗" : "·";

  // esc() applied to every dynamic field to neutralize XSS even though
  // mock data is currently trusted (Gemini PR #20:180).
  panel.innerHTML = `
    <div class="rollout-header">
      <div class="rollout-eyebrow">▰ ROLLOUTS · ${esc(sortMode === "worst" ? "WORST FIRST" : "RECENT")}</div>
      <div class="rollout-title">${sorted.length} rollouts${limit ? ` · top ${limit}` : ""}</div>
      <button class="rollout-close" aria-label="Close">✕</button>
    </div>

    <div class="rollout-list">
      ${sorted.map((r) => `
        <button class="rollout-row" data-id="${esc(r.id)}">
          <span class="rollout-row-mark" style="color:${statusColor(r.status)}">${statusIcon(r.status)}</span>
          <span class="rollout-row-meta">
            <span class="rollout-row-id">${esc(r.id)}</span>
            <span class="rollout-row-sub">${esc(r.arch)} · ${Number(r.frames || 0)} frames · ${Number(r.duration_s || 0).toFixed(1)}s · eval <b style="color:${statusColor(r.status)}">${Number(r.eval ?? 0).toFixed(2)}</b></span>
          </span>
          <span class="rollout-row-failures">${r.failures.length === 0 ? "✓ clean" : `${r.failures.length} failure${r.failures.length === 1 ? "" : "s"}`}</span>
        </button>
      `).join("")}
    </div>

    <div class="rollout-footer">
      <span class="rollout-hint">click row → playback view with timeline · failure markers · action delta</span>
    </div>
  `;

  panel.querySelectorAll(".rollout-row").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.id;
      const r = MOCK_ROLLOUTS_FULL.find((x) => x.id === id);
      if (r) renderPlayback(panel, r);
    });
  });
  panel.querySelector(".rollout-close").addEventListener("click", () => closeRollout());
}

function renderPlayback(panel, rollout) {
  currentMode = "playback";
  // Cancel any prior playback
  if (playbackTimer) { clearInterval(playbackTimer); playbackTimer = null; }
  if (actionChart) { actionChart.dispose(); actionChart = null; }

  // esc() applied to every dynamic field; overlays positioned dynamically
  // (top + i × 56px) so multiple close-spaced failures don't stack on top
  // of one another (Gemini PR #20:180/215).
  panel.innerHTML = `
    <div class="rollout-header">
      <div class="rollout-eyebrow">▰ ROLLOUT · ${rollout.status === "bad" ? "FAILED" : rollout.status === "good" ? "CLEAN" : "MARGINAL"}</div>
      <div class="rollout-title">${esc(rollout.id)} · eval ${Number(rollout.eval ?? 0).toFixed(2)}</div>
      <div class="rollout-subtitle">${esc(rollout.arch)} · ${Number(rollout.frames || 0)} frames · ${Number(rollout.duration_s || 0).toFixed(1)}s · from <code>${esc(rollout.run_id)}</code></div>
      <button class="rollout-back" aria-label="Back">◂</button>
      <button class="rollout-close" aria-label="Close">✕</button>
    </div>

    <div class="rollout-body">
      <div class="rollout-video">
        <div class="rollout-video-canvas" id="rollout-video-canvas">
          <div class="rollout-video-frame"></div>
          ${rollout.failures.map((f, i) => `
            <div class="rollout-overlay" data-t="${Number(f.t)}" style="top:${12 + i * 56}px" hidden>
              <span class="rollout-overlay-kind">${esc(String(f.kind || "").toUpperCase())}</span>
              <span class="rollout-overlay-note">${esc(f.note)}</span>
            </div>
          `).join("")}
        </div>
        <div class="rollout-video-meta">
          <span class="rollout-frame-counter">frame <b id="rollout-frame-num">0</b> / ${Number(rollout.frames || 0)}</span>
          <span class="rollout-frame-time" id="rollout-frame-time">0.00s</span>
        </div>
      </div>

      <div class="rollout-timeline">
        <div class="rollout-timeline-track" id="rollout-timeline-track">
          ${rollout.failures.map((f) => `
            <div class="rollout-timeline-marker" style="left:${(Number(f.t) / Number(rollout.frames || 1)) * 100}%" title="${esc(f.kind)} @ ${Number(f.t)}: ${esc(f.note)}"></div>
          `).join("")}
          <div class="rollout-timeline-playhead" id="rollout-timeline-playhead" style="left:0%"></div>
        </div>
        <input type="range" min="0" max="${Math.max(0, Number(rollout.frames || 1) - 1)}" value="0"
               class="rollout-scrub" id="rollout-scrub" />
      </div>

      <div class="rollout-section">
        <div class="rollout-section-title">ACTION DELTA · |predicted − ground truth|</div>
        <div class="rollout-action-host"></div>
      </div>

      ${rollout.failures.length > 0 ? `
        <div class="rollout-section">
          <div class="rollout-section-title">FAILURE LOG</div>
          <div class="rollout-failure-list">
            ${rollout.failures.map((f) => `
              <div class="rollout-failure-row" data-t="${Number(f.t)}">
                <span class="rollout-failure-kind">${esc(f.kind)}</span>
                <span class="rollout-failure-t">@ frame ${Number(f.t)} (${(Number(f.t) / Number(rollout.frames || 1) * Number(rollout.duration_s || 0)).toFixed(2)}s)</span>
                <span class="rollout-failure-note">${esc(f.note)}</span>
              </div>
            `).join("")}
          </div>
        </div>
      ` : `
        <div class="rollout-section">
          <div class="rollout-empty">✓ Clean rollout · no failures detected</div>
        </div>
      `}
    </div>

    <div class="rollout-footer">
      <button class="rollout-btn" id="rollout-play">▶ play</button>
      <button class="rollout-btn" id="rollout-pause" hidden>❚❚ pause</button>
      <span class="rollout-spacer"></span>
      <span class="rollout-hint">Backspace ◂ back · Esc close · scrub or click failure to jump</span>
    </div>
  `;

  // ── Render action delta chart ───────────────────────────────────────────
  const actionHost = panel.querySelector(".rollout-action-host");
  if (actionHost && typeof echarts !== "undefined") {
    actionChart = echarts.init(actionHost, "cyberpunk", { renderer: "canvas" });
    actionChart.setOption({
      grid: { left: 35, right: 14, top: 8, bottom: 22 },
      xAxis: {
        type: "category",
        data: rollout.action_delta.map((_, i) => `${i}`),
        axisLabel: { fontSize: 9, interval: Math.floor(rollout.frames / 6) },
      },
      yAxis: { type: "value", max: 1.0, axisLabel: { fontSize: 9 } },
      tooltip: { trigger: "axis" },
      series: [{
        type: "line",
        data: rollout.action_delta,
        smooth: false,
        symbol: "none",
        lineStyle: { color: COLORS.cyan, width: 1.5 },
        areaStyle: { color: COLORS.cyan + "33" },
        markPoint: rollout.failures.length === 0 ? undefined : {
          symbol: "circle",
          symbolSize: 10,
          itemStyle: { color: COLORS.red, borderColor: COLORS.red },
          data: rollout.failures.map((f) => ({
            xAxis: String(f.t),
            yAxis: rollout.action_delta[f.t],
          })),
        },
      }],
    });
  }

  // ── Wire playback controls ─────────────────────────────────────────────
  const playBtn = panel.querySelector("#rollout-play");
  const pauseBtn = panel.querySelector("#rollout-pause");
  const scrub = panel.querySelector("#rollout-scrub");
  const playhead = panel.querySelector("#rollout-timeline-playhead");
  const frameNumEl = panel.querySelector("#rollout-frame-num");
  const frameTimeEl = panel.querySelector("#rollout-frame-time");
  const videoCanvas = panel.querySelector("#rollout-video-canvas");
  const overlays = panel.querySelectorAll(".rollout-overlay");

  function setFrame(t) {
    const clamped = Math.max(0, Math.min(rollout.frames - 1, t));
    scrub.value = String(clamped);
    playhead.style.left = `${(clamped / rollout.frames) * 100}%`;
    frameNumEl.textContent = String(clamped);
    frameTimeEl.textContent = `${(clamped / rollout.frames * rollout.duration_s).toFixed(2)}s`;
    // Animate video gradient based on frame index
    const hue = (clamped / rollout.frames) * 60 + 180;   // cyan→magenta-ish
    videoCanvas.style.setProperty("--rollout-hue", String(hue));
    // Show/hide failure overlays within ±2 frames of any failure t
    overlays.forEach((el) => {
      const failT = parseInt(el.dataset.t, 10);
      if (Math.abs(clamped - failT) <= 2) {
        el.hidden = false;
      } else {
        el.hidden = true;
      }
    });
  }

  scrub.addEventListener("input", () => setFrame(parseInt(scrub.value, 10)));

  playBtn.addEventListener("click", () => {
    playBtn.hidden = true; pauseBtn.hidden = false;
    let t = parseInt(scrub.value, 10);
    playbackTimer = setInterval(() => {
      t += 1;
      if (t >= rollout.frames) {
        clearInterval(playbackTimer);
        playbackTimer = null;
        playBtn.hidden = false; pauseBtn.hidden = true;
        return;
      }
      setFrame(t);
    }, (rollout.duration_s / rollout.frames) * 1000);
  });
  pauseBtn.addEventListener("click", () => {
    if (playbackTimer) { clearInterval(playbackTimer); playbackTimer = null; }
    playBtn.hidden = false; pauseBtn.hidden = true;
  });

  // Click any failure row to jump to that frame
  panel.querySelectorAll(".rollout-failure-row").forEach((row) => {
    row.addEventListener("click", () => {
      const t = parseInt(row.dataset.t, 10);
      setFrame(t);
    });
  });

  // Back button → list
  panel.querySelector(".rollout-back").addEventListener("click", () => {
    if (playbackTimer) { clearInterval(playbackTimer); playbackTimer = null; }
    if (actionChart) { actionChart.dispose(); actionChart = null; }
    renderList(panel, "recent");
  });

  panel.querySelector(".rollout-close").addEventListener("click", () => closeRollout());

  setFrame(0);
}

export function closeRollout() {
  if (!activePanel) return;
  activePanel.classList.remove("visible");
  if (onKeyHandler) {
    document.removeEventListener("keydown", onKeyHandler);
    onKeyHandler = null;
  }
  if (playbackTimer) { clearInterval(playbackTimer); playbackTimer = null; }
  if (actionChart) { actionChart.dispose(); actionChart = null; }
  const cb = activePanel.__onClose;
  const panel = activePanel;
  activePanel = null;
  setTimeout(() => panel.remove(), PANEL_CLOSE_MS);
  if (cb) cb();
}
