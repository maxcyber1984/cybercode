// Cyber Code · Data Layers view (CYB-1240 / GH #45 · 尹永松视角)
//
// "层次感视图" — 让李赛一眼看到数据趋势 + 相关变化, 不下钻 / 不点击.
// 对标 Datadog 那种纵深分层 + 颜色编码 + sparkline.
//
// 4 层结构 (视觉权重梯度 L1 > L2 > L3 > L4):
//   L1 · 顶层 KPI        — 3 大数字 + 趋势箭头 + sparkline
//   L2 · 中层分布        — 3 轴占比 (任务/SOP · 场景 · 动作幅度) 横向条
//   L3 · 底层时序变化    — 每 repo 一条 sparkline + 周/月对比
//   L4 · 异常高亮        — top-5 outlier (拒收率 / eval 最差 frame / 采集陡变 SOP)
//
// v0.1: mock 数据 (与 dataviz.js / dashboard.js 同源风格). 上游维度来自 #17.
// W6.x: 接 FastCycle pipeline + #17/#18 的 filter API 后, swap MOCK_LAYERS
//        为真 MCP 事件; 渲染层 (mountDataLayers) 不变, 只换 data。
//
// 设计原则 (issue §设计原则):
//   1. 一屏看完 (无下钻 · 无点击)
//   2. 颜色立刻表意 (绿好 / 黄注意 / 红异常)
//   3. 趋势用 sparkline / 箭头 (不靠脑算)
//   4. 层次降级 L1 最大 L4 最小
//   投屏友好: SVG viewBox + rem-free 大字, TV mode 直接放大不糊。

const COLORS = {
  cyan: "#46d8ff", cyan_hot: "#66e0ff", magenta: "#ff2cdc", pink: "#ff5cf0",
  green: "#2eff8a", amber: "#ffd700", red: "#ff5577",
  gray_mid: "#8a8aaa", gray_deep: "#2a2f3d",
};

// ─── Mock data (W6.x swaps for real FastCycle pipeline + #17/#18 filter API) ─
//
// Numbers mirror the issue's worked example so the panel reads the same as the
// spec李赛 reviewed. `series` are 7-day windows (D-6 … today).

export const MOCK_LAYERS = {
  kpis: [
    {
      key: "volume", label: "数据总量", color: "cyan", deltaMode: "pct",
      fmt: "wan_h",
      series: [128000, 131000, 135000, 139000, 144000, 149000, 152000],
    },
    {
      key: "utilization", label: "利用率", color: "magenta", deltaMode: "pp",
      fmt: "pct",
      // 1% → 30% target (6/5 W22 复盘). Currently climbing through 8%.
      series: [0.04, 0.05, 0.05, 0.06, 0.07, 0.075, 0.08],
    },
    {
      key: "model_gain", label: "模型增益 (eval)", color: "green", deltaMode: "pp",
      fmt: "signed_pct",
      series: [0.021, 0.025, 0.028, 0.031, 0.036, 0.039, 0.042],
    },
  ],

  distributions: [
    {
      key: "task", axis: "任务 / SOP",
      items: [
        { name: "工厂工序", value: 45 },
        { name: "仓库分拣", value: 28 },
        { name: "家庭场景", value: 18 },
        { name: "其他", value: 9 },
      ],
    },
    {
      key: "scene", axis: "场景",
      items: [
        { name: "factory", value: 60 },
        { name: "warehouse", value: 22 },
        { name: "home", value: 12 },
        { name: "customer", value: 6 },
      ],
    },
    {
      key: "action", axis: "动作幅度",
      items: [
        { name: "small", value: 40 },
        { name: "large", value: 35 },
        { name: "static", value: 18 },
        { name: "abnormal", value: 7 },
      ],
    },
  ],

  // L3 · 每 repo 一行: 7-day frame 采集 series + 月对比 (vs 上月同周).
  timeseries: [
    { repo: "sg/manip_v3", series: [820, 910, 880, 1020, 1180, 1240, 1310], monthDelta: 0.18 },
    { repo: "openx/bridge_v2", series: [640, 600, 660, 700, 690, 720, 760], monthDelta: 0.06 },
    { repo: "jp/dexterous_v1", series: [410, 430, 400, 380, 360, 340, 300], monthDelta: -0.14 },
    { repo: "home/teleop_v1", series: [120, 180, 260, 340, 420, 520, 640], monthDelta: 0.42 },
  ],

  // L4 · 异常: 每组 top-5 outlier. severity 越高越红.
  anomalies: [
    {
      key: "reject", title: "拒收率最高 · reporter / 设备",
      items: [
        { name: "webcap-0427 (李工厂)", metric: "拒收 38%", severity: 0.92 },
        { name: "webcap-0193 (仓库B)", metric: "拒收 29%", severity: 0.74 },
        { name: "reporter 阿杰", metric: "拒收 24%", severity: 0.61 },
        { name: "webcap-0588 (家庭)", metric: "拒收 17%", severity: 0.43 },
        { name: "reporter 小林", metric: "拒收 12%", severity: 0.30 },
      ],
    },
    {
      key: "eval", title: "模型 eval 最差 · frame 类型",
      items: [
        { name: "abnormal 姿态", metric: "eval -2.1%", severity: 0.88 },
        { name: "low-light 仓库", metric: "eval -0.9%", severity: 0.55 },
        { name: "遮挡 (occluded)", metric: "eval -0.6%", severity: 0.41 },
        { name: "static 长尾", metric: "eval +0.1%", severity: 0.22 },
        { name: "home 杂乱背景", metric: "eval +0.2%", severity: 0.15 },
      ],
    },
    {
      key: "drift", title: "采集量陡变 · SOP",
      items: [
        { name: "home/teleop 装配", metric: "↑ +42% 周", severity: 0.70 },
        { name: "jp/dexterous 抓取", metric: "↓ -14% 周", severity: 0.66 },
        { name: "仓库逆向分拣", metric: "↓ -9% 周", severity: 0.38 },
        { name: "工厂 QA 巡检", metric: "↑ +6% 周", severity: 0.20 },
        { name: "客户现场调试", metric: "↑ +4% 周", severity: 0.12 },
      ],
    },
  ],
};

// ─── Pure helpers (unit-tested in data-layers.test.js) ──────────────────────

// Trend of a numeric series. `prev` = first value of the window (vs 上周),
// `current` = last. Returns relative pct delta and absolute (pp) delta so the
// renderer can show whichever the KPI wants.
//   dir:  "up" | "down" | "flat"
//   deltaPct: (current - prev) / prev   (relative; NaN-safe → 0)
//   deltaAbs: current - prev            (raw; for rate KPIs this is pp once *100)
export function kpiTrend(series) {
  const s = Array.isArray(series) ? series.filter((v) => Number.isFinite(v)) : [];
  if (s.length === 0) return { current: 0, prev: 0, deltaAbs: 0, deltaPct: 0, dir: "flat" };
  const current = s[s.length - 1];
  const prev = s[0];
  const deltaAbs = current - prev;
  const deltaPct = prev !== 0 ? deltaAbs / prev : 0;
  const dir = deltaAbs > 1e-9 ? "up" : deltaAbs < -1e-9 ? "down" : "flat";
  return { current, prev, deltaAbs, deltaPct, dir };
}

// Normalize distribution items to percentages that sum to 100, sorted desc.
// Accepts raw `value` (already pct or raw counts — both work, we re-normalize).
// Returns a NEW array; input untouched.
export function normalizeDist(items) {
  const list = Array.isArray(items) ? items.filter((it) => it && Number.isFinite(it.value)) : [];
  const total = list.reduce((sum, it) => sum + (it.value || 0), 0);
  return list
    .map((it) => ({ ...it, pct: total > 0 ? it.value / total : 0 }))
    .sort((a, b) => b.pct - a.pct);
}

// Top-N outliers by severity (desc). Stable for ties (preserves input order).
export function rankOutliers(items, n = 5) {
  const list = Array.isArray(items) ? items.filter((it) => it && Number.isFinite(it.severity)) : [];
  return list
    .map((it, i) => ({ it, i }))
    .sort((a, b) => b.it.severity - a.it.severity || a.i - b.i)
    .slice(0, Math.max(0, n))
    .map(({ it }) => it);
}

// severity (0-1) → semantic color name. red >=0.7, amber >=0.4, else gray.
export function severityColor(severity) {
  const s = typeof severity === "number" ? severity : 0;
  if (s >= 0.7) return "red";
  if (s >= 0.4) return "amber";
  return "gray";
}

// Unicode block sparkline for compact rows (L3). 8 levels ▁..█.
const BLOCKS = "▁▂▃▄▅▆▇█";
export function sparkBlocks(series) {
  const s = Array.isArray(series) ? series.filter((v) => Number.isFinite(v)) : [];
  if (s.length === 0) return "";
  const min = Math.min(...s);
  const max = Math.max(...s);
  const span = max - min;
  return s
    .map((v) => {
      if (span === 0) return BLOCKS[3]; // flat → mid block
      const idx = Math.round(((v - min) / span) * (BLOCKS.length - 1));
      return BLOCKS[idx];
    })
    .join("");
}

// SVG polyline points for a crisp sparkline (L1). Maps series into a w×h box
// with `pad` inset. Returns "x,y x,y …" string for <polyline points>.
export function sparkPoints(series, w = 120, h = 32, pad = 2) {
  const s = Array.isArray(series) ? series.filter((v) => Number.isFinite(v)) : [];
  if (s.length === 0) return "";
  if (s.length === 1) {
    const y = h / 2;
    return `${pad},${y} ${w - pad},${y}`;
  }
  const min = Math.min(...s);
  const max = Math.max(...s);
  const span = max - min || 1;
  const innerW = w - pad * 2;
  const innerH = h - pad * 2;
  return s
    .map((v, i) => {
      const x = pad + (i / (s.length - 1)) * innerW;
      const y = pad + (1 - (v - min) / span) * innerH; // invert: high = top
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

// ─── Formatters ─────────────────────────────────────────────────────────────

function fmtValue(fmt, v) {
  switch (fmt) {
    case "wan_h":      return `${(v / 10000).toFixed(1)}`;        // 152000 → "15.2"
    case "pct":        return `${(v * 100).toFixed(0)}%`;         // 0.08 → "8%"
    case "signed_pct": return `${v >= 0 ? "+" : ""}${(v * 100).toFixed(1)}%`; // 0.042 → "+4.2%"
    default:           return String(v);
  }
}
function fmtValueUnit(fmt) {
  return fmt === "wan_h" ? "万h" : "";
}

// Trend label (the "vs 上周" chip). deltaMode pct → relative %; pp → 百分点.
function fmtDelta(kpi, trend) {
  if (kpi.deltaMode === "pp") {
    const pp = trend.deltaAbs * 100;
    return `${pp >= 0 ? "+" : ""}${pp.toFixed(1)}pp`;
  }
  const pct = trend.deltaPct * 100;
  return `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%`;
}

const ARROW = { up: "▲", down: "▼", flat: "▬" };
// "up" is good for volume/utilization/gain; here all 3 KPIs treat up = good.
function dirColor(dir) {
  return dir === "up" ? COLORS.green : dir === "down" ? COLORS.red : COLORS.gray_mid;
}

const DIST_PALETTE = [COLORS.cyan, COLORS.magenta, COLORS.amber, COLORS.gray_mid];

function esc(str) {
  return String(str).replace(/[&<>"]/g, (ch) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]
  ));
}

// ─── Renderer ────────────────────────────────────────────────────────────────

export function mountDataLayers(host, opts = {}) {
  if (!host) return { dispose: () => {} };
  // `data: null` must fall back to MOCK_LAYERS too (destructure default only
  // catches undefined) — guards against an explicit null from a caller.
  const data = (opts && opts.data) || MOCK_LAYERS;

  // ── L1 · KPI cards ─────────────────────────────────────────────────────────
  const l1 = (data.kpis || []).filter(Boolean).map((kpi) => {
    const trend = kpiTrend(kpi.series);
    const big = fmtValue(kpi.fmt, trend.current);
    const unit = fmtValueUnit(kpi.fmt);
    const deltaTxt = fmtDelta(kpi, trend);
    const dColor = dirColor(trend.dir);
    const points = sparkPoints(kpi.series);
    return `
      <div class="dl-kpi dl-kpi-${esc(kpi.color)}">
        <div class="dl-kpi-eyebrow">▰ ${esc(kpi.label)}</div>
        <div class="dl-kpi-big">${esc(big)}<span class="dl-kpi-unit">${esc(unit)}</span></div>
        <div class="dl-kpi-foot">
          <span class="dl-kpi-delta" style="color:${dColor}">
            <span class="dl-kpi-arrow">${ARROW[trend.dir]}</span> ${esc(deltaTxt)}
            <span class="dl-kpi-delta-label">vs 上周</span>
          </span>
          <svg class="dl-spark" viewBox="0 0 120 32" preserveAspectRatio="none" aria-hidden="true">
            <polyline points="${points}" fill="none" stroke="${dColor}" stroke-width="1.5"
              vector-effect="non-scaling-stroke" />
          </svg>
        </div>
      </div>`;
  }).join("");

  // ── L2 · distribution columns ───────────────────────────────────────────────
  const l2 = (data.distributions || []).filter(Boolean).map((dist) => {
    const rows = normalizeDist(dist.items).map((it, i) => {
      const pct = (it.pct * 100);
      const color = DIST_PALETTE[i % DIST_PALETTE.length];
      return `
        <div class="dl-bar-row">
          <span class="dl-bar-name">${esc(it.name)}</span>
          <span class="dl-bar-track">
            <span class="dl-bar-fill" style="width:${pct.toFixed(0)}%;background:${color};box-shadow:0 0 6px ${color}88"></span>
          </span>
          <span class="dl-bar-pct">${pct.toFixed(0)}%</span>
        </div>`;
    }).join("");
    return `
      <div class="dl-dist">
        <div class="dl-dist-axis">${esc(dist.axis)}</div>
        ${rows}
      </div>`;
  }).join("");

  // ── L3 · per-repo timeseries sparklines ──────────────────────────────────────
  const l3 = (data.timeseries || []).filter(Boolean).map((row) => {
    const trend = kpiTrend(row.series);
    const wkColor = dirColor(trend.dir);
    const wkPct = `${trend.deltaPct >= 0 ? "+" : ""}${(trend.deltaPct * 100).toFixed(0)}%`;
    const moColor = dirColor(row.monthDelta > 0 ? "up" : row.monthDelta < 0 ? "down" : "flat");
    const moPct = `${row.monthDelta >= 0 ? "+" : ""}${(row.monthDelta * 100).toFixed(0)}%`;
    return `
      <div class="dl-ts-row">
        <span class="dl-ts-repo">${esc(row.repo)}</span>
        <span class="dl-ts-spark">${sparkBlocks(row.series)}</span>
        <span class="dl-ts-delta" style="color:${wkColor}">${ARROW[trend.dir]} ${wkPct} 周</span>
        <span class="dl-ts-delta" style="color:${moColor}">${moPct} 月</span>
      </div>`;
  }).join("");

  // ── L4 · anomaly outliers ─────────────────────────────────────────────────────
  const l4 = (data.anomalies || []).filter(Boolean).map((group) => {
    const rows = rankOutliers(group.items, 5).map((it) => {
      const sev = severityColor(it.severity);
      return `
        <div class="dl-out-row dl-out-${sev}">
          <span class="dl-out-dot"></span>
          <span class="dl-out-name">${esc(it.name)}</span>
          <span class="dl-out-metric">${esc(it.metric)}</span>
        </div>`;
    }).join("");
    return `
      <div class="dl-out-group">
        <div class="dl-out-title">${esc(group.title)}</div>
        ${rows}
      </div>`;
  }).join("");

  host.innerHTML = `
    <div class="dl-root">
      <div class="dl-layer dl-layer-l1">
        <div class="dl-layer-tag">L1 · KPI</div>
        <div class="dl-l1-grid">${l1}</div>
      </div>
      <div class="dl-layer dl-layer-l2">
        <div class="dl-layer-tag">L2 · 分布</div>
        <div class="dl-l2-grid">${l2}</div>
      </div>
      <div class="dl-row-l3l4">
        <div class="dl-layer dl-layer-l3">
          <div class="dl-layer-tag">L3 · 时序变化 (7d · 月对比)</div>
          <div class="dl-l3-list">${l3}</div>
        </div>
        <div class="dl-layer dl-layer-l4">
          <div class="dl-layer-tag">L4 · 异常 top-5</div>
          <div class="dl-l4-grid">${l4}</div>
        </div>
      </div>
    </div>
  `;

  return {
    dispose: () => { host.innerHTML = ""; },
  };
}
