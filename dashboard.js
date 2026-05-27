// Cyber Code · W5.18 L4 Global Dashboard (CYB-1161 · VISION §4 L4 + §5 C3)
//
// "客户/投资人扫 5 秒能说出'现在状态'健康/告警."
//
// 6-cell grid on a third main tab (not a side panel — this is the L4 view):
//   1. Data health summary (total frames + 7-day delta)
//   2. Active training runs (top 3 by recency)
//   3. Cert status counts (valid / expiring / failed-trace)
//   4. Jurisdiction arc viz (SG ↔ US ↔ JP curved neon arcs — substitute for
//      the full Wow#C3 globe)
//   5. 7/30-day trends (cert pass rate + training success rate)
//   6. Quick actions (composer / gap / runs deep-links)
//
// v0.1: mock numbers wired to MOCK_RUNS + MOCK_ROLLOUTS_FULL + a sprinkle
// of constants. v0.2 will hit a real `cybercode dashboard` MCP tool.

import { MOCK_RUNS } from "./runs.js";
import { MOCK_ROLLOUTS_FULL } from "./rollout.js";

const COLORS = {
  cyan: "#46d8ff", cyan_hot: "#66e0ff", magenta: "#ff2cdc", pink: "#ff5cf0",
  green: "#2eff8a", amber: "#ffd700", red: "#ff5577",
  gray_mid: "#8a8aaa", gray_deep: "#2a2f3d",
  bg_panel: "#050810",
};

// ─── Mock aggregates (v0.2 swaps for real MCP tool) ─────────────────────────

function mockDataHealth(dataset) {
  const total = dataset?.total_frames || 6000;
  // Synthesize a 7-day delta (last value − 7-day-ago value)
  return {
    total_frames: total,
    delta_7d: Math.round(total * 0.08),  // ~8% growth in last week
    sources: dataset?.sources?.length || 3,
  };
}

function mockCertStatus() {
  // Synthesize cert counts from MOCK_RUNS + add a few extras
  const valid = MOCK_RUNS.length + 3;     // 3 mock + 3 historical
  const expiring = 2;                      // 2 certs ≤7d to expiry
  const failed_trace = MOCK_ROLLOUTS_FULL.filter((r) => r.status === "bad").length;
  return { valid, expiring, failed_trace };
}

function mockTrends() {
  // Synthetic 7/30-day rates. Each entry: 7-day series of pass-pcts.
  return {
    cert_pass_7d:    [0.91, 0.88, 0.93, 0.85, 0.90, 0.94, 0.92],
    cert_pass_30d:   0.89,
    training_succ_7d: [0.78, 0.82, 0.75, 0.81, 0.85, 0.79, 0.83],
    training_succ_30d: 0.80,
  };
}

// Jurisdictions for the arc viz. Coordinates are normalized (0-1) for
// the SVG canvas; not geographic.
const JUR_NODES = [
  { code: "SG", x: 0.78, y: 0.62, label: "Singapore" },
  { code: "US", x: 0.20, y: 0.40, label: "USA" },
  { code: "JP", x: 0.82, y: 0.35, label: "Japan" },
  { code: "DE", x: 0.48, y: 0.32, label: "Germany" },
  { code: "KR", x: 0.74, y: 0.42, label: "Korea" },
];

// Arcs (cross-zone moves). Width = traffic volume relative.
const JUR_ARCS = [
  { from: "SG", to: "US", weight: 1.0,  kind: "primary" },
  { from: "SG", to: "JP", weight: 0.8,  kind: "primary" },
  { from: "US", to: "DE", weight: 0.6,  kind: "secondary" },
  { from: "JP", to: "KR", weight: 0.5,  kind: "secondary" },
  { from: "SG", to: "KR", weight: 0.4,  kind: "secondary" },
];

// ─── Renderer (mounts into #dashboard-host) ─────────────────────────────────

let charts = {};   // ECharts instances keyed by cell id
let svgArc = null;

export function mountDashboard(host, { dataset } = {}) {
  unmountDashboard();   // clear prior charts if remounting

  const health = mockDataHealth(dataset);
  const certs = mockCertStatus();
  const trends = mockTrends();

  host.innerHTML = `
    <div class="dashboard-grid">
      <!-- 1. Data Health Summary -->
      <div class="dashboard-cell dashboard-cell-cyan">
        <div class="dashboard-cell-eyebrow">▰ DATA HEALTH</div>
        <div class="dashboard-cell-big">${health.total_frames.toLocaleString()}</div>
        <div class="dashboard-cell-sub">total frames · across ${health.sources} sources</div>
        <div class="dashboard-cell-delta">
          <span class="dashboard-cell-delta-arrow">▲</span>
          <span class="dashboard-cell-delta-num">+${health.delta_7d.toLocaleString()}</span>
          <span class="dashboard-cell-delta-label">last 7d</span>
        </div>
      </div>

      <!-- 2. Active Runs -->
      <div class="dashboard-cell dashboard-cell-green">
        <div class="dashboard-cell-eyebrow">▰ ACTIVE RUNS</div>
        <div class="dashboard-runs-list">
          ${MOCK_RUNS.slice(0, 3).map((r) => {
            const color = r.status === "good" ? COLORS.green
                        : r.status === "bad"  ? COLORS.red
                        : COLORS.amber;
            const icon = r.status === "good" ? "★" : r.status === "bad" ? "✗" : "·";
            return `
              <div class="dashboard-run">
                <span class="dashboard-run-mark" style="color:${color}">${icon}</span>
                <span class="dashboard-run-id">${r.id.split("_").slice(-2).join("_")}</span>
                <span class="dashboard-run-eval" style="color:${color}">${r.eval.toFixed(2)}</span>
              </div>
            `;
          }).join("")}
        </div>
      </div>

      <!-- 3. Cert Status -->
      <div class="dashboard-cell dashboard-cell-magenta">
        <div class="dashboard-cell-eyebrow">▰ CERT STATUS</div>
        <div class="dashboard-cert-grid">
          <div class="dashboard-cert-stat">
            <span class="dashboard-cert-num dashboard-cert-num-green">${certs.valid}</span>
            <span class="dashboard-cert-label">valid</span>
          </div>
          <div class="dashboard-cert-stat">
            <span class="dashboard-cert-num dashboard-cert-num-amber">${certs.expiring}</span>
            <span class="dashboard-cert-label">expiring ≤7d</span>
          </div>
          <div class="dashboard-cert-stat">
            <span class="dashboard-cert-num dashboard-cert-num-red">${certs.failed_trace}</span>
            <span class="dashboard-cert-label">failed trace</span>
          </div>
        </div>
      </div>

      <!-- 4. Jurisdiction Arcs (Wow#C3 substitute) -->
      <div class="dashboard-cell dashboard-cell-pink dashboard-cell-wide">
        <div class="dashboard-cell-eyebrow">▰ JURISDICTION FLOWS · C3 ARCS</div>
        <div class="dashboard-arc-host"></div>
      </div>

      <!-- 5. Trends (cert pass rate + training success) -->
      <div class="dashboard-cell dashboard-cell-amber dashboard-cell-wide">
        <div class="dashboard-cell-eyebrow">▰ TRENDS · 7/30d</div>
        <div class="dashboard-trend-host"></div>
      </div>

      <!-- 6. Quick actions -->
      <div class="dashboard-cell dashboard-cell-cyan-hot">
        <div class="dashboard-cell-eyebrow">▰ QUICK ACTIONS</div>
        <div class="dashboard-actions">
          <button class="dashboard-action" data-cmd="composer">composer</button>
          <button class="dashboard-action" data-cmd="gap openvla bimanual">gap analysis</button>
          <button class="dashboard-action" data-cmd="runs">training runs</button>
          <button class="dashboard-action" data-cmd="rollouts">rollouts</button>
          <button class="dashboard-action" data-cmd="failure">failure mode</button>
          <button class="dashboard-action" data-cmd="deploy openvla">deploy</button>
        </div>
      </div>
    </div>
  `;

  // ── 4. Render jurisdiction arc SVG ────────────────────────────────────────
  const arcHost = host.querySelector(".dashboard-arc-host");
  if (arcHost) renderJurisdictionArcs(arcHost);

  // ── 5. Render trend chart (ECharts) ───────────────────────────────────────
  const trendHost = host.querySelector(".dashboard-trend-host");
  if (trendHost && typeof echarts !== "undefined") {
    charts.trend = echarts.init(trendHost, "cyberpunk", { renderer: "canvas" });
    charts.trend.setOption({
      grid: { left: 30, right: 16, top: 30, bottom: 24 },
      legend: { textStyle: { fontSize: 10, color: COLORS.gray_mid }, top: 4 },
      xAxis: { type: "category", data: ["D-6", "D-5", "D-4", "D-3", "D-2", "D-1", "today"], axisLabel: { fontSize: 9 } },
      yAxis: { type: "value", min: 0.5, max: 1.0, axisLabel: { fontSize: 9 } },
      tooltip: { trigger: "axis" },
      series: [
        {
          name: `cert pass (30d: ${(trends.cert_pass_30d * 100).toFixed(0)}%)`,
          type: "line",
          data: trends.cert_pass_7d,
          smooth: true,
          symbol: "circle",
          symbolSize: 6,
          lineStyle: { color: COLORS.green, width: 2 },
          itemStyle: { color: COLORS.green },
        },
        {
          name: `train success (30d: ${(trends.training_succ_30d * 100).toFixed(0)}%)`,
          type: "line",
          data: trends.training_succ_7d,
          smooth: true,
          symbol: "circle",
          symbolSize: 6,
          lineStyle: { color: COLORS.magenta, width: 2 },
          itemStyle: { color: COLORS.magenta },
        },
      ],
    });
  }

  // ── 6. Wire quick actions ────────────────────────────────────────────────
  host.querySelectorAll(".dashboard-action").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cmd = btn.dataset.cmd;
      // Caller can subscribe via the returned api object, but we also
      // dispatch a custom event for the cleanest decoupling.
      host.dispatchEvent(new CustomEvent("dashboard-action", { detail: { cmd } }));
    });
  });

  // resize handler — re-fit charts + svg. Skip when host is hidden
  // (other tab active) so we don't pay the SVG-rebuild cost or trigger
  // ECharts resize on an invisible div (Gemini PR #21:221).
  function fitAll() {
    if (!host.offsetParent) return;
    if (charts.trend) charts.trend.resize();
    if (arcHost) renderJurisdictionArcs(arcHost);
  }
  window.addEventListener("resize", fitAll);

  return {
    fitAll,
    dispose: () => {
      window.removeEventListener("resize", fitAll);
      unmountDashboard();
    },
  };
}

export function unmountDashboard() {
  for (const k of Object.keys(charts)) {
    try { charts[k].dispose(); } catch {}
  }
  charts = {};
  if (svgArc) {
    try { svgArc.remove(); } catch {}
    svgArc = null;
  }
}

// ─── Jurisdiction arc renderer ──────────────────────────────────────────────

function renderJurisdictionArcs(host) {
  // Clear prior
  while (host.firstChild) host.firstChild.remove();

  const W = host.clientWidth || 320;
  const H = host.clientHeight || 180;

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("width", W);
  svg.setAttribute("height", H);
  svg.setAttribute("class", "dashboard-arc-svg");

  const nodeMap = {};
  for (const n of JUR_NODES) {
    nodeMap[n.code] = { x: n.x * W, y: n.y * H, code: n.code, label: n.label };
  }

  // Draw arcs first (so nodes layer on top)
  JUR_ARCS.forEach((arc, i) => {
    const a = nodeMap[arc.from];
    const b = nodeMap[arc.to];
    if (!a || !b) return;
    // Quadratic bezier curve with control point above the midpoint
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 1) return;       // Skip self-loops / overlapping nodes (Gemini PR #21:274)
    const liftMag = Math.min(60, dist * 0.35);
    // Lift perpendicular (rotate dx,dy by 90° → -dy, dx); normalize
    const nx = -dy / dist;
    const ny = dx / dist;
    const cx = mx + nx * liftMag;
    const cy = my + ny * liftMag - 12;  // Bias upward

    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", `M ${a.x} ${a.y} Q ${cx} ${cy} ${b.x} ${b.y}`);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", arc.kind === "primary" ? COLORS.magenta : COLORS.pink);
    path.setAttribute("stroke-width", String(1 + arc.weight * 2));
    path.setAttribute("opacity", String(0.6 + arc.weight * 0.3));
    path.setAttribute("class", `dashboard-arc dashboard-arc-${arc.kind}`);
    path.style.animationDelay = `${0.2 + i * 0.12}s`;
    svg.appendChild(path);
  });

  // Nodes
  for (const n of Object.values(nodeMap)) {
    const ring = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    ring.setAttribute("cx", n.x);
    ring.setAttribute("cy", n.y);
    ring.setAttribute("r", 8);
    ring.setAttribute("fill", "none");
    ring.setAttribute("stroke", COLORS.cyan);
    ring.setAttribute("stroke-width", "1");
    ring.setAttribute("opacity", "0.4");
    svg.appendChild(ring);

    const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    dot.setAttribute("cx", n.x);
    dot.setAttribute("cy", n.y);
    dot.setAttribute("r", 4);
    dot.setAttribute("fill", COLORS.cyan_hot);
    dot.setAttribute("class", "dashboard-arc-node");
    svg.appendChild(dot);

    const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
    text.setAttribute("x", n.x);
    text.setAttribute("y", n.y - 14);
    text.setAttribute("text-anchor", "middle");
    text.setAttribute("fill", COLORS.cyan);
    text.setAttribute("class", "dashboard-arc-label");
    text.textContent = n.code;
    svg.appendChild(text);
  }

  host.appendChild(svg);
  // Set dynamic dash array per arc so the draw animation always covers
  // the full path even at non-default canvas widths (Gemini PR #21:324).
  // CSS no longer specifies stroke-dasharray; only the animation keyframe.
  svg.querySelectorAll(".dashboard-arc").forEach((path) => {
    const length = path.getTotalLength();
    path.style.strokeDasharray = String(length);
    path.style.strokeDashoffset = String(length);
  });
  svgArc = svg;
}
