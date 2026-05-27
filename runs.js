// Cyber Code · W5.14 Training runs UI (CYB-1157 · VISION §4 L3 + Wow W5)
//
// "为什么这个 run 比上个差" → 30s frame-level answer.
//
// Trigger:
//   terminal `runs` → opens runs panel listing all training runs
//   click a run → opens detail with loss curve + top-5 influential frames
//
// Mock data v0.1; v0.2 will hit a real `cybercode runs list` + `cybercode
// runs trace <id>` MCP tool chain.

import { PANEL_CLOSE_MS } from "./dataset-utils.js";

const COLORS = {
  cyan: "#46d8ff", magenta: "#ff2cdc", pink: "#ff5cf0", green: "#2eff8a",
  amber: "#ffd700", red: "#ff5577", gray_mid: "#8a8aaa", gray_deep: "#2a2f3d",
  bg_panel: "#050810",
};

// ─── Mock training-run catalog ─────────────────────────────────────────────
// Each run includes a 20-point loss trajectory + final eval score.
// star = manually flagged good; auto = computed from eval ≥ 0.85.

export const MOCK_RUNS = [
  {
    id: "run_2026-05-20_openvla_bimanual_v1",
    arch: "openvla",
    cert_id: "cert_a3f9e2c1",
    started_at: "2026-05-20T03:12:00Z",
    duration_h: 4.2,
    eval: 0.91,
    star: true, status: "good",
    loss: [2.41, 1.83, 1.42, 1.18, 0.95, 0.82, 0.71, 0.63, 0.57, 0.52,
           0.47, 0.43, 0.40, 0.37, 0.35, 0.33, 0.31, 0.30, 0.29, 0.28],
    top_frames: [
      { frame_id: "frm_a3f9e2c1_0001", influence: 0.94, modality: "rgb+tactile" },
      { frame_id: "frm_a3f9e2c1_0420", influence: 0.91, modality: "rgb+depth" },
      { frame_id: "frm_a3f9e2c1_2117", influence: 0.88, modality: "rgb+tactile+joint" },
      { frame_id: "frm_a3f9e2c1_3001", influence: 0.85, modality: "rgb+joint" },
      { frame_id: "frm_a3f9e2c1_4502", influence: 0.81, modality: "rgb+joint" },
    ],
  },
  {
    id: "run_2026-05-19_openvla_bimanual_v0",
    arch: "openvla",
    cert_id: "cert_7d2e9a14",
    started_at: "2026-05-19T22:00:00Z",
    duration_h: 4.1,
    eval: 0.78,
    star: false, status: "ok",
    loss: [2.46, 1.91, 1.53, 1.28, 1.05, 0.94, 0.85, 0.78, 0.73, 0.70,
           0.67, 0.65, 0.63, 0.62, 0.61, 0.60, 0.60, 0.59, 0.59, 0.58],
    top_frames: [
      { frame_id: "frm_7d2e9a14_0044", influence: 0.86, modality: "rgb" },
      { frame_id: "frm_7d2e9a14_0512", influence: 0.78, modality: "rgb+depth" },
      { frame_id: "frm_7d2e9a14_1108", influence: 0.71, modality: "rgb" },
    ],
  },
  {
    id: "run_2026-05-18_pi-zero_dexterous_v1",
    arch: "pi-zero",
    cert_id: "cert_1f08b3a2",
    started_at: "2026-05-18T11:00:00Z",
    duration_h: 6.0,
    eval: 0.62,
    star: false, status: "bad",
    loss: [2.50, 2.10, 1.85, 1.68, 1.53, 1.41, 1.32, 1.25, 1.20, 1.16,
           1.14, 1.13, 1.13, 1.13, 1.14, 1.15, 1.16, 1.17, 1.18, 1.19],
    top_frames: [
      // Bad-run frames are highly correlated with one collector
      { frame_id: "frm_1f08b3a2_0007", influence: 0.92, modality: "rgb+tactile", collector_warn: "collector_max_2026_04" },
      { frame_id: "frm_1f08b3a2_0011", influence: 0.89, modality: "rgb+tactile", collector_warn: "collector_max_2026_04" },
      { frame_id: "frm_1f08b3a2_0033", influence: 0.85, modality: "rgb+tactile", collector_warn: "collector_max_2026_04" },
      { frame_id: "frm_1f08b3a2_0078", influence: 0.78, modality: "rgb", collector_warn: "collector_max_2026_04" },
    ],
  },
];

// ─── Panel ──────────────────────────────────────────────────────────────────

let activePanel = null;
let onKeyHandler = null;
let lossChart = null;

export function showRuns({ runs = MOCK_RUNS, onTraceFrame, onClose, fromMock = true } = {}) {
  if (activePanel) closeRuns();

  const panel = document.createElement("aside");
  panel.className = "runs-panel";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");

  const starIcon = (r) => r.star ? "★" : (r.eval ?? 0) >= 0.85 ? "★" : r.status === "bad" ? "✗" : "·";
  const statusColor = (r) =>
    r.status === "good" ? COLORS.green
    : r.status === "bad" ? COLORS.red
    : COLORS.amber;

  panel.innerHTML = `
    <div class="runs-header">
      <div class="runs-eyebrow">▰ TRAINING RUNS · RUN-LEVEL LINEAGE${fromMock ? ' <span class="lineage-mock-badge">[mock fallback]</span>' : ""}</div>
      <div class="runs-title">${runs.length} training runs · sorted by recency</div>
      <button class="runs-close" aria-label="Close">✕</button>
    </div>

    <div class="runs-body">
      <div class="runs-list">
        ${runs.map((r, i) => `
          <button class="runs-row" data-idx="${i}">
            <span class="runs-row-mark" style="color:${statusColor(r)}">${starIcon(r)}</span>
            <span class="runs-row-meta">
              <span class="runs-row-id">${r.id}</span>
              <span class="runs-row-sub">${r.arch} · ${r.duration_h}h · eval <b style="color:${statusColor(r)}">${(r.eval ?? 0).toFixed(2)}</b></span>
            </span>
            <span class="runs-row-cert">${r.cert_id}</span>
          </button>
        `).join("")}
      </div>

      <div class="runs-detail" data-state="empty">
        <div class="runs-detail-placeholder">click a run → loss curve + top influential frames</div>
      </div>
    </div>

    <div class="runs-footer">
      <span class="runs-hint">★ = good (auto eval≥0.85 or manual) · ✗ = bad · click row to expand · click any frm_xxx to drill lineage</span>
    </div>
  `;

  document.body.appendChild(panel);
  activePanel = panel;

  const detailHost = panel.querySelector(".runs-detail");

  // Wire row clicks
  panel.querySelectorAll(".runs-row").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = parseInt(btn.dataset.idx, 10);
      panel.querySelectorAll(".runs-row").forEach((b) => b.classList.toggle("selected", b === btn));
      renderDetail(runs[idx]);
    });
  });

  function renderDetail(run) {
    detailHost.dataset.state = "filled";
    detailHost.innerHTML = `
      <div class="runs-detail-head">
        <div class="runs-detail-id">${run.id}</div>
        <div class="runs-detail-sub">cert ${run.cert_id} · ${run.arch} · ${run.duration_h}h · eval ${(run.eval ?? 0).toFixed(2)}</div>
      </div>
      <div class="runs-loss-host"></div>
      <div class="runs-detail-section-title">TOP INFLUENTIAL FRAMES</div>
      <div class="runs-frames">
        ${(run.top_frames || []).map((f) => `
          <button class="runs-frame" data-frame-id="${f.frame_id}">
            <span class="runs-frame-influence">${(f.influence * 100).toFixed(0)}%</span>
            <span class="runs-frame-id">${f.frame_id}</span>
            <span class="runs-frame-modality">${f.modality}</span>
            ${f.collector_warn ? `<span class="runs-frame-warn">⚠ ${f.collector_warn}</span>` : ""}
          </button>
        `).join("")}
      </div>
    `;

    // Loss chart
    const lossHost = detailHost.querySelector(".runs-loss-host");
    if (lossChart) { lossChart.dispose(); lossChart = null; }
    if (lossHost && typeof echarts !== "undefined") {
      lossChart = echarts.init(lossHost, "cyberpunk", { renderer: "canvas" });
      lossChart.setOption({
        title: { text: "TRAINING LOSS", left: 14, top: 4, textStyle: { fontSize: 11 } },
        grid: { left: 40, right: 14, top: 32, bottom: 24 },
        xAxis: { type: "category", data: (run.loss || []).map((_, i) => `${i + 1}`), axisLabel: { fontSize: 9 } },
        yAxis: { type: "value", axisLabel: { fontSize: 9 } },
        tooltip: { trigger: "axis" },
        series: [{
          type: "line",
          data: run.loss || [],
          smooth: true,
          lineStyle: { color: COLORS.magenta, width: 2 },
          itemStyle: { color: COLORS.magenta },
          areaStyle: { color: COLORS.magenta + "22" },
        }],
      });
    }

    // Wire frame buttons → trace lineage
    detailHost.querySelectorAll(".runs-frame").forEach((btn) => {
      btn.addEventListener("click", () => {
        const fid = btn.dataset.frameId;
        if (onTraceFrame) onTraceFrame(fid);
      });
    });
  }

  panel.querySelector(".runs-close").addEventListener("click", () => closeRuns());
  onKeyHandler = (e) => { if (e.key === "Escape") closeRuns(); };
  document.addEventListener("keydown", onKeyHandler);

  if (onClose) panel.__onClose = onClose;
  requestAnimationFrame(() => panel.classList.add("visible"));

  return closeRuns;
}

export function closeRuns() {
  if (!activePanel) return;
  activePanel.classList.remove("visible");
  if (onKeyHandler) {
    document.removeEventListener("keydown", onKeyHandler);
    onKeyHandler = null;
  }
  if (lossChart) { lossChart.dispose(); lossChart = null; }
  const cb = activePanel.__onClose;
  const panel = activePanel;
  activePanel = null;
  setTimeout(() => panel.remove(), PANEL_CLOSE_MS);
  if (cb) cb();
}
