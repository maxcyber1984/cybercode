// Cyber Code · W5.13 Gap analysis panel (CYB-1156 · VISION §4 L3 + §1)
//
// "我要训 X · 还缺什么数据" → 60s actionable next steps.
//
// Trigger:
//   terminal `gap <target-spec>` e.g.
//     gap openvla bimanual reaching with tactile
//     gap pi-zero dexterous manipulation
//
// Output: right-side panel with:
//   1. Parsed target requirements (modalities / jurisdictions / collectors)
//   2. Coverage vs threshold per requirement (bar list with magenta gaps)
//   3. Suggested sources to fill gaps (mock catalog) with one-click add
//
// v0.1: catalog is bundled mock data; thresholds are heuristics. v0.2
// will hit a real `cybercode sniff catalog` MCP tool.

import { PANEL_CLOSE_MS } from "./dataset-utils.js";

const COLORS = {
  cyan:     "#46d8ff",
  cyan_hot: "#66e0ff",
  magenta:  "#ff2cdc",
  green:    "#2eff8a",
  amber:    "#ffd700",
  red:      "#ff5577",
  gray_mid: "#8a8aaa",
};

// ─── Heuristic target parser ────────────────────────────────────────────────
// Recognized phrases mapped to required modalities + suggested thresholds.

const TARGET_PROFILES = {
  // Family → { modalities: {name: minCoverage}, jurisdictions: [...], notes }
  vla: {
    name: "VLA (Vision-Language-Action)",
    modalities: { rgb: 0.95, joint_state: 0.95, language: 0.60 },
    min_jurisdictions: 2,
    min_collectors: 8,
  },
  bimanual: {
    name: "Bimanual manipulation",
    modalities: { rgb: 0.95, joint_state: 0.95, tactile: 0.60, depth: 0.40 },
    min_jurisdictions: 2,
    min_collectors: 12,
  },
  dexterous: {
    name: "Dexterous manipulation",
    modalities: { rgb: 0.95, joint_state: 0.95, tactile: 0.70 },
    min_jurisdictions: 2,
    min_collectors: 10,
  },
  navigation: {
    name: "Navigation / mobile",
    modalities: { rgb: 0.95, depth: 0.70, lidar: 0.50 },
    min_jurisdictions: 2,
    min_collectors: 6,
  },
  "world-model": {
    name: "World-model pretraining",
    modalities: { rgb: 1.00 },
    min_jurisdictions: 3,
    min_collectors: 20,
  },
};

const MODALITY_KEYWORDS = {
  tactile:     ["tactile", "touch", "contact"],
  depth:       ["depth", "rgbd", "3d"],
  rgb:         ["rgb", "vision", "camera"],
  language:    ["language", "instruction", "natural-language"],
  joint_state: ["joint", "proprioception", "pose"],
  gaze:        ["gaze", "eye-tracking"],
  audio:       ["audio", "sound"],
};

const FAMILY_KEYWORDS = {
  vla:         ["vla", "openvla", "pi-zero", "pi-0"],
  bimanual:    ["bimanual", "two-hand", "two-arm", "dual-arm"],
  dexterous:   ["dexterous", "fine-grain", "in-hand"],
  navigation:  ["navigation", "mobile", "navigate", "go-to"],
  "world-model": ["world-model", "world model", "wm", "v-jepa", "dreamdojo"],
};

/**
 * Parse a natural-language target like "openvla bimanual reaching with
 * tactile" into a structured requirements object.
 *
 * Returns { family, family_profile, hinted_modalities, raw } or null if
 * nothing recognized.
 */
export function parseTarget(text) {
  const lower = String(text || "").toLowerCase();
  let family = null;
  for (const [fam, keywords] of Object.entries(FAMILY_KEYWORDS)) {
    if (keywords.some((k) => lower.includes(k))) {
      family = fam;
      break;
    }
  }
  if (!family) return null;

  const profile = TARGET_PROFILES[family];
  const hinted = new Set();
  for (const [mod, keywords] of Object.entries(MODALITY_KEYWORDS)) {
    if (keywords.some((k) => lower.includes(k))) hinted.add(mod);
  }
  // Merge profile modalities + hinted ones (hinted get a slight boost)
  const merged = { ...profile.modalities };
  for (const m of hinted) {
    if (merged[m] === undefined) merged[m] = 0.60;
    else merged[m] = Math.max(merged[m], 0.60);
  }
  return {
    family,
    family_name: profile.name,
    raw: text,
    requirements: {
      modalities: merged,
      min_jurisdictions: profile.min_jurisdictions,
      min_collectors: profile.min_collectors,
    },
  };
}

// ─── Coverage analysis ──────────────────────────────────────────────────────

/**
 * Given a target spec + the current dataset, return the gaps list:
 *   [{ kind, name, current, target, severity }]
 * severity: "critical" (current < 50% of target) / "warn" / "ok"
 */
export function analyzeGaps(target, dataset) {
  const gaps = [];
  if (!dataset || !Array.isArray(dataset.sources)) return gaps;

  const totalFrames = dataset.sources.reduce((s, x) => s + (x.frames || 0), 0) || 1;

  // Modality coverage
  const modCoverage = {};
  for (const s of dataset.sources) {
    for (const m of (s.modalities || [])) {
      modCoverage[m] = (modCoverage[m] || 0) + (s.frames || 0);
    }
  }
  for (const [mod, threshold] of Object.entries(target.requirements.modalities)) {
    const current = (modCoverage[mod] || 0) / totalFrames;
    gaps.push({
      kind: "modality",
      name: mod,
      current,
      target: threshold,
      delta: threshold - current,
      severity: current >= threshold ? "ok" : current >= threshold * 0.5 ? "warn" : "critical",
    });
  }

  // Jurisdiction count
  const jurs = new Set(dataset.sources.map((s) => s.jurisdiction).filter(Boolean));
  const jurCount = jurs.size;
  gaps.push({
    kind: "jurisdictions",
    name: `count (${Array.from(jurs).join(", ")})`,
    current: jurCount,
    target: target.requirements.min_jurisdictions,
    delta: target.requirements.min_jurisdictions - jurCount,
    severity:
      jurCount >= target.requirements.min_jurisdictions ? "ok"
      : jurCount >= Math.ceil(target.requirements.min_jurisdictions * 0.5) ? "warn"
      : "critical",
  });

  // Collector count
  const collectors = dataset.sources.reduce((s, x) => s + (x.collectors || 1), 0);
  gaps.push({
    kind: "collectors",
    name: "count",
    current: collectors,
    target: target.requirements.min_collectors,
    delta: target.requirements.min_collectors - collectors,
    severity:
      collectors >= target.requirements.min_collectors ? "ok"
      : collectors >= target.requirements.min_collectors * 0.5 ? "warn"
      : "critical",
  });

  return gaps;
}

// ─── Catalog of fillable sources (mock for v0.1) ────────────────────────────
//
// v0.2 will hit `cybercode sniff catalog` MCP tool to read available
// CyberOrigin / OpenX / partner sources.

const MOCK_CATALOG = [
  { name: "sg/tactile-bimanual-v2", frames: 4500, jurisdiction: "sg",
    modalities: ["rgb", "joint_state", "tactile"], collectors: 8 },
  { name: "us/openx-dexterous-v3",  frames: 2800, jurisdiction: "us",
    modalities: ["rgb", "joint_state", "tactile", "depth"], collectors: 14 },
  { name: "jp/dexterous-tactile-v2", frames: 1900, jurisdiction: "jp",
    modalities: ["rgb", "joint_state", "tactile", "gaze"], collectors: 6 },
  { name: "de/depth-mobile-v1",     frames: 3200, jurisdiction: "de",
    modalities: ["rgb", "depth", "lidar"], collectors: 9 },
  { name: "kr/lang-instruction-v1", frames: 2100, jurisdiction: "kr",
    modalities: ["rgb", "joint_state", "language"], collectors: 11 },
];

// CYB-1171: re-export MOCK_CATALOG so main.js can hand it back as the
// fallback path when the real `cybercode catalog list` SDK call
// returns empty or errors.
export { MOCK_CATALOG };

/**
 * Suggest catalog entries that would fill the critical/warn gaps.
 * Returns up to N suggestions ranked by how many gaps each fills.
 * CYB-1171: catalog defaults to MOCK_CATALOG; main.js passes the
 * real array pulled via list_catalog when available.
 */
export function suggestSources(gaps, n = 3, catalog = MOCK_CATALOG) {
  const need = new Set(
    gaps.filter((g) => g.severity !== "ok" && g.kind === "modality")
        .map((g) => g.name),
  );
  const needJurisdictions = gaps.find((g) => g.kind === "jurisdictions" && g.severity !== "ok");
  const needCollectors = gaps.find((g) => g.kind === "collectors" && g.severity !== "ok");

  const scored = catalog.map((src) => {
    let score = 0;
    for (const m of src.modalities) if (need.has(m)) score += 2;
    if (needJurisdictions) score += 1;          // any new jur helps count
    if (needCollectors) score += src.collectors / 10;
    return { src, score };
  });

  return scored
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, n)
    .map((x) => x.src);
}

// ─── Side panel UI ──────────────────────────────────────────────────────────

let activePanel = null;
let onKeyHandler = null;

export function showGapAnalysis({ target, dataset, onAddSource, onClose, catalog = null, fromMock = true } = {}) {
  if (activePanel) closeGapAnalysis();

  const gaps = analyzeGaps(target, dataset);
  // CYB-1171: prefer real catalog if main.js fetched one; suggestSources
  // walks whichever list we pass.
  const suggestions = suggestSources(gaps, 3, catalog || MOCK_CATALOG);

  const panel = document.createElement("aside");
  panel.className = "gap-panel";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-labelledby", "gap-title");
  panel.setAttribute("aria-modal", "true");

  const sevIcon = (s) => s === "ok" ? "✓" : s === "warn" ? "▰" : "✗";
  const sevColor = (s) => s === "ok" ? COLORS.green : s === "warn" ? COLORS.amber : COLORS.red;

  // Static chrome via innerHTML; target.family_name + target.raw flow
  // through textContent / setAttribute below so user terminal input
  // can't smuggle HTML (Gemini PR #16:255).
  panel.innerHTML = `
    <div class="gap-header">
      <div class="gap-eyebrow">▰ GAP ANALYSIS · TARGET → COVERAGE${fromMock ? ' <span class="lineage-mock-badge">[mock fallback]</span>' : ""}</div>
      <div id="gap-title" class="gap-title"></div>
      <div class="gap-subtitle">parsed from: <code class="gap-raw"></code></div>
      <button class="gap-close" aria-label="Close">✕</button>
    </div>

    <div class="gap-body">
      <div class="gap-section">
        <div class="gap-section-title">REQUIREMENTS · COVERAGE</div>
        <div class="gap-list">
          ${gaps.map((g) => `
            <div class="gap-row gap-row-${g.severity}">
              <span class="gap-mark" style="color:${sevColor(g.severity)}">${sevIcon(g.severity)}</span>
              <span class="gap-name">${g.kind === "modality" ? "modality." + g.name : g.kind}: ${g.kind === "jurisdictions" ? g.name : ""}</span>
              <span class="gap-bar">
                <span class="gap-bar-fill" style="width:${Math.min(100, (g.kind === "modality" ? g.current * 100 : (g.current / g.target) * 100))}%; background:${sevColor(g.severity)}"></span>
              </span>
              <span class="gap-num">
                ${g.kind === "modality"
                  ? `${(g.current * 100).toFixed(0)}% / ${(g.target * 100).toFixed(0)}%`
                  : `${g.current} / ${g.target}`}
              </span>
            </div>
          `).join("")}
        </div>
      </div>

      <div class="gap-section">
        <div class="gap-section-title">SUGGESTED SOURCES TO FILL</div>
        ${suggestions.length === 0
          ? `<div class="gap-empty">All requirements met — no action needed.</div>`
          : `<div class="gap-suggestions">
              ${suggestions.map((s, i) => `
                <div class="gap-suggestion" data-idx="${i}">
                  <div class="gap-sugg-header">
                    <span class="gap-sugg-name">${s.name}</span>
                    <span class="gap-sugg-meta">${s.frames.toLocaleString()} frames · ${s.jurisdiction} · ${s.collectors} collectors</span>
                  </div>
                  <div class="gap-sugg-modalities">${s.modalities.join(" · ")}</div>
                  <button class="gap-sugg-add" data-action="add" data-idx="${i}">▰ Add to mix</button>
                </div>
              `).join("")}
            </div>`
        }
      </div>
    </div>

    <div class="gap-footer">
      <span class="gap-hint">${suggestions.length} suggestion(s) · click ▰ Add to push into the active mix</span>
    </div>
  `;

  document.body.appendChild(panel);
  activePanel = panel;

  // Inject user-controlled strings via textContent (Gemini PR #16:255).
  panel.querySelector("#gap-title").textContent = String(target.family_name || "?");
  panel.querySelector(".gap-raw").textContent = String(target.raw || "");

  // Wire Add buttons
  panel.querySelectorAll(".gap-sugg-add").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = parseInt(btn.dataset.idx, 10);
      const src = suggestions[idx];
      btn.disabled = true;
      btn.textContent = "✓ added";
      btn.classList.add("added");
      if (onAddSource) onAddSource(src);
    });
  });

  panel.querySelector(".gap-close").addEventListener("click", () => closeGapAnalysis());
  onKeyHandler = (e) => { if (e.key === "Escape") closeGapAnalysis(); };
  document.addEventListener("keydown", onKeyHandler);

  if (onClose) panel.__onClose = onClose;
  requestAnimationFrame(() => panel.classList.add("visible"));

  return closeGapAnalysis;
}

export function closeGapAnalysis() {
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
