// Cyber Code · W5.9 data distribution viz (4 cyberpunk ECharts)
//
// 4 charts for the "Data Health" tab:
//   1. Source distribution     — horizontal bar with weight pct
//   2. Modality coverage       — vertical bar with cyan→magenta gradient
//   3. Jurisdiction split      — donut (pie with center hole)
//   4. Quality flags           — horizontal stacked bar (passed/borderline/risk)
//
// v0.1 uses mock data (consistent with cyberorigin SDK examples 01-05).
// W6.x will wire to real data from compose_dataset MCP tool events.

const COLORS = {
  cyan:        "#46d8ff",
  cyan_hot:    "#66e0ff",
  cyan_dim:    "#1a4a6e",
  magenta:     "#ff2cdc",
  magenta_dim: "#aa1c8c",
  pink:        "#ff5cf0",
  green:       "#2eff8a",
  amber:       "#ffd700",
  red:         "#ff5577",
  gray_deep:   "#2a2f3d",
  gray_dim:    "#4a5582",
  gray_mid:    "#8a8aaa",
  bg_panel:    "#050810",
};

// Register cyberpunk theme — ECharts will use these defaults if no override.
function registerCyberpunkTheme() {
  echarts.registerTheme("cyberpunk", {
    color: [COLORS.cyan, COLORS.magenta, COLORS.green, COLORS.amber, COLORS.pink, COLORS.cyan_hot],
    backgroundColor: "transparent",
    textStyle: {
      fontFamily: '"JetBrains Mono", monospace',
      color: COLORS.cyan,
    },
    title: {
      textStyle: {
        color: COLORS.cyan,
        fontFamily: '"Inter", sans-serif',
        fontWeight: 700,
        fontSize: 13,
      },
      subtextStyle: { color: COLORS.gray_mid, fontSize: 11 },
    },
    grid: { left: 60, right: 30, top: 50, bottom: 30 },
    categoryAxis: {
      axisLine:  { lineStyle: { color: COLORS.gray_deep } },
      axisTick:  { lineStyle: { color: COLORS.gray_deep } },
      axisLabel: { color: COLORS.gray_mid, fontSize: 10 },
      splitLine: { show: false },
    },
    valueAxis: {
      axisLine:  { show: false },
      axisTick:  { show: false },
      axisLabel: { color: COLORS.gray_mid, fontSize: 10 },
      splitLine: { lineStyle: { color: COLORS.gray_deep, type: "dashed", opacity: 0.3 } },
    },
    tooltip: {
      backgroundColor: COLORS.bg_panel,
      borderColor: COLORS.magenta,
      borderWidth: 1,
      textStyle: { color: COLORS.cyan, fontSize: 11 },
      extraCssText: `box-shadow: 0 0 12px ${COLORS.magenta}66;`,
    },
  });
}

// ─── Default mock data (used when no sample loaded) ────────────────────────
// W5.10: sample dataset overrides this via mountDataviz(panel, data).
// W6.x: compose_dataset MCP events will stream live.
export const MOCK = {
  sources: [
    { name: "sg/manip_demos_v3", weight: 0.50, frames: 3000 },
    { name: "openx/bridge_v2",   weight: 0.30, frames: 1800 },
    { name: "jp/dexterous_v1",   weight: 0.20, frames: 1200 },
  ],
  modalities: [
    { name: "rgb",         coverage: 1.00 },
    { name: "joint_state", coverage: 1.00 },
    { name: "depth",       coverage: 0.80 },
    { name: "tactile",     coverage: 0.60 },
    { name: "gaze",        coverage: 0.40 },
  ],
  jurisdictions: [
    { name: "sg", pct: 0.60 },
    { name: "us", pct: 0.25 },
    { name: "jp", pct: 0.15 },
  ],
  quality: [
    { name: "passed",       count: 4680, pct: 0.78 },
    { name: "borderline",   count: 1080, pct: 0.18 },
    { name: "leakage_risk", count:  240, pct: 0.04 },
  ],
};

// ─── Chart configs ─────────────────────────────────────────────────────────
//
// W5.11 (CYB-1165): every accessor falls back to [] / 0 / "" so a stub
// dataset (missing sources, missing modalities) renders an empty chart
// instead of throwing. Resolves Gemini PR #8:100.

function sourceConfig(data) {
  const sources = data.sources || [];
  const totalFrames = sources.reduce((sum, s) => sum + (s.frames || 0), 0);
  return {
    title: {
      text: "SOURCE DISTRIBUTION",
      subtext: `weighted composition · ${totalFrames.toLocaleString()} frames total`,
      left: 14, top: 8,
    },
    grid: { left: 130, right: 60, top: 60, bottom: 24 },
    tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
    xAxis: {
      type: "value",
      max: 1.0,
      axisLabel: { formatter: (v) => `${(v * 100) | 0}%` },
    },
    yAxis: {
      type: "category",
      data: sources.map((s) => s.name).reverse(),
    },
    series: [{
      type: "bar",
      data: sources.map((s) => s.weight || 0).reverse(),
      itemStyle: {
        color: {
          type: "linear", x: 0, y: 0, x2: 1, y2: 0,
          colorStops: [
            { offset: 0, color: COLORS.cyan_dim },
            { offset: 1, color: COLORS.cyan_hot },
          ],
        },
        borderColor: COLORS.cyan,
        borderWidth: 1,
        shadowBlur: 8,
        shadowColor: COLORS.cyan + "66",
      },
      barWidth: 16,
      label: {
        show: true, position: "right",
        formatter: (p) => `${(p.value * 100).toFixed(0)}%`,
        color: COLORS.amber, fontSize: 10,
      },
    }],
  };
}

function modalityConfig(data) {
  const modalities = data.modalities || [];
  return {
    title: {
      text: "MODALITY COVERAGE",
      subtext: "% frames carrying each modality",
      left: 14, top: 8,
    },
    grid: { left: 50, right: 30, top: 60, bottom: 50 },
    tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
    xAxis: {
      type: "category",
      data: modalities.map((m) => m.name),
      axisLabel: { rotate: 0, fontSize: 11 },
    },
    yAxis: { type: "value", max: 1.0, axisLabel: { formatter: (v) => `${(v * 100) | 0}%` } },
    series: [{
      type: "bar",
      data: modalities.map((m, i) => ({
        value: m.coverage,
        itemStyle: {
          color: {
            type: "linear", x: 0, y: 0, x2: 0, y2: 1,
            colorStops: [
              { offset: 0, color: i % 2 === 0 ? COLORS.magenta : COLORS.cyan },
              { offset: 1, color: COLORS.magenta_dim },
            ],
          },
          borderColor: i % 2 === 0 ? COLORS.magenta : COLORS.cyan,
          borderWidth: 1,
          shadowBlur: 6,
          shadowColor: (i % 2 === 0 ? COLORS.magenta : COLORS.cyan) + "55",
        },
      })),
      barWidth: 28,
      label: {
        show: true, position: "top",
        formatter: (p) => `${(p.value * 100).toFixed(0)}%`,
        color: COLORS.amber, fontSize: 10,
      },
    }],
  };
}

function jurisdictionConfig(data) {
  const jurisdictions = data.jurisdictions || [];
  return {
    title: {
      text: "JURISDICTION SPLIT",
      subtext: "cross-zone moves require gateway",
      left: 14, top: 8,
    },
    tooltip: { trigger: "item", formatter: "{b}: {d}%" },
    series: [{
      type: "pie",
      radius: ["48%", "75%"],
      center: ["50%", "58%"],
      avoidLabelOverlap: false,
      itemStyle: {
        borderColor: COLORS.bg_panel,
        borderWidth: 2,
      },
      label: {
        show: true,
        color: COLORS.cyan,
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: 11,
        formatter: "{b}\n{d}%",
      },
      labelLine: { lineStyle: { color: COLORS.gray_deep } },
      data: jurisdictions.map((j, i) => ({
        name: String(j.name || "?").toUpperCase(),
        value: j.pct || 0,
        itemStyle: {
          color: [COLORS.cyan, COLORS.magenta, COLORS.amber][i % 3],
          shadowBlur: 12,
          shadowColor: [COLORS.cyan, COLORS.magenta, COLORS.amber][i % 3] + "66",
        },
      })),
    }],
  };
}

// Map quality bucket name → color so additional buckets (e.g. "unverified"
// from W5.10b drag-drop ingest, per Gemini v0.1.x sweep PR #12:437) get a
// sensible color instead of falling off the 3-element array.
const QUALITY_COLOR = {
  passed:       COLORS.green,
  borderline:   COLORS.amber,
  leakage_risk: COLORS.red,
  unverified:   COLORS.gray_mid,
};

function qualityConfig(data) {
  const quality = data.quality || [];
  const hasUnverified = quality.some((q) => q.name === "unverified");
  // Horizontal stacked bar
  return {
    title: {
      text: "QUALITY FLAGS",
      subtext: hasUnverified
        ? "passed / borderline / leakage_risk / unverified"
        : "passed / borderline / leakage_risk",
      left: 14, top: 8,
    },
    grid: { left: 14, right: 14, top: 90, bottom: 60 },
    tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
    xAxis: { type: "value", show: false, max: 1.0 },
    yAxis: { type: "category", data: [""], show: false },
    legend: {
      bottom: 8, left: "center",
      textStyle: { color: COLORS.gray_mid, fontSize: 10 },
      itemWidth: 14, itemHeight: 8,
    },
    series: quality.map((q) => {
      const color = QUALITY_COLOR[q.name] || COLORS.gray_mid;
      return {
        name: q.name,
        type: "bar",
        stack: "total",
        data: [q.pct],
        itemStyle: {
          color,
          borderColor: COLORS.bg_panel,
          borderWidth: 1,
          shadowBlur: 10,
          shadowColor: color + "55",
        },
        label: {
          show: true, position: "inside",
          formatter: (p) => `${(p.value * 100).toFixed(0)}%`,
          color: COLORS.bg_panel, fontWeight: 700, fontSize: 11,
        },
        barWidth: 60,
      };
    }),
  };
}

// Build a zero-state version of a dataset — same shape but all numeric
// fields collapsed to 0. ECharts will animate from this to the real data
// when setOption() runs again with full numbers.
//
// W5.11 (CYB-1165): exported so main.js's runFirstLaunchSequence can
// reuse this logic instead of hand-reconstructing the zero shape.
// Resolves Gemini PR #8:267 + #8:388.
export function zeroState(data) {
  return {
    sources:       (data.sources       || []).map((s) => ({ ...s, weight: 0, frames: 0 })),
    modalities:    (data.modalities    || []).map((m) => ({ ...m, coverage: 0 })),
    jurisdictions: (data.jurisdictions || []).map((j) => ({ ...j, pct: 0 })),
    quality:       (data.quality       || []).map((q) => ({ ...q, count: 0, pct: 0 })),
  };
}

// ─── Mount + return cleanup ───────────────────────────────────────────────
//
// mountDataviz(container, opts)
//   opts.data        — dataset (defaults to MOCK)
//   opts.animateIn   — if true, paint zeros first then setOption real data
//                       after 80ms (lets ECharts run its built-in tween)
//
// Returns { cleanup, setData(newData) } — setData replaces all 4 charts'
// options live, used for W5.10 "Load sample" path where modal load lives
// asynchronously after initial mount.
export function mountDataviz(container, opts = {}) {
  const { data = MOCK, animateIn = false } = opts;
  registerCyberpunkTheme();

  const slots = container.querySelectorAll(".chart-slot");
  if (slots.length < 4) {
    console.error("dataviz: expected 4 .chart-slot elements, got", slots.length);
    return { cleanup: () => {}, setData: () => {} };
  }

  const charts = [
    echarts.init(slots[0], "cyberpunk", { renderer: "canvas" }),
    echarts.init(slots[1], "cyberpunk", { renderer: "canvas" }),
    echarts.init(slots[2], "cyberpunk", { renderer: "canvas" }),
    echarts.init(slots[3], "cyberpunk", { renderer: "canvas" }),
  ];

  function paint(d) {
    charts[0].setOption(sourceConfig(d), true);
    charts[1].setOption(modalityConfig(d), true);
    charts[2].setOption(jurisdictionConfig(d), true);
    charts[3].setOption(qualityConfig(d), true);
  }

  if (animateIn) {
    paint(zeroState(data));
    setTimeout(() => paint(data), 80);
  } else {
    paint(data);
  }

  function fitAll() { charts.forEach((c) => c.resize()); }
  window.addEventListener("resize", fitAll);

  return {
    cleanup: () => {
      window.removeEventListener("resize", fitAll);
      charts.forEach((c) => c.dispose());
    },
    setData: (newData) => paint(newData),
  };
}
