// Cyber Code · W5.8 lineage drill-down side panel (VISION §5 Wow W4)
//
// Triggered by:
//   - terminal command `lineage frm_xxx` or `trace frm_xxx`
//   - [investigate] button on cert reveal ablation rows
//   - W6.x: trace_frame MCP tool returns → real lineage piped here
//
// Sequence (~1.4s build-in):
//   T+0.0  panel slides in from right (320ms transform)
//   T+0.3  source → frame nodes fade in left→right (60ms apart)
//   T+0.7  edges draw with stroke-dashoffset keyframe (left→right)
//   T+1.0  cross-zone edges magenta-pulse if jurisdiction changes mid-graph
//   T+1.2  bottom Merkle proof verifies → green ✓
//
// Stays vendor-free (pure SVG, no D3 / Cytoscape) per VISION §3 LIGHTWEIGHT.

const COLORS = {
  cyan:        "#46d8ff",
  cyan_hot:    "#66e0ff",
  magenta:     "#ff2cdc",
  green:       "#2eff8a",
  amber:       "#ffd700",
  pink:        "#ff5cf0",
  gray_mid:    "#8a8aaa",
  gray_deep:   "#2a2f3d",
  bg_panel:    "#050810",
};

// Map lineage node type → fill color (cyberpunk classification).
const TYPE_COLOR = {
  source:           COLORS.cyan,
  pii_scanner:      COLORS.amber,
  cross_zone:       COLORS.magenta,
  skill_signature:  COLORS.pink,
  retargeter:       COLORS.cyan_hot,
  frame:            COLORS.green,
};

// Human-readable label for type chip under each node.
const TYPE_LABEL = {
  source:           "SOURCE",
  pii_scanner:      "PII SCAN",
  cross_zone:       "GATEWAY",
  skill_signature:  "SKILL SIG",
  retargeter:       "RETARGET",
  frame:            "FRAME",
};

let activePanel = null;
let onKeyHandler = null;

export function showLineage(frameData, opts = {}) {
  // Replace any open panel — only one lineage panel at a time.
  if (activePanel) closeLineage();

  // CYB-1171: fromMock surfaces the "mock fallback" badge when the
  // trace_frame MCP call failed (or wasn't attempted, e.g. `lineage demo`).
  const { fromMock = true } = opts;

  const panel = document.createElement("aside");
  panel.className = "lineage-panel";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", `Lineage for ${frameData.frame_id}`);

  // ── Header ──────────────────────────────────────────────────────────────
  const header = document.createElement("div");
  header.className = "lineage-header";
  const mockBadge = fromMock
    ? `<span class="lineage-mock-badge">[mock fallback]</span>`
    : "";
  header.innerHTML = `
    <div class="lineage-eyebrow">▰ LINEAGE TRACE · ${(frameData.source?.jurisdiction || "?").toUpperCase()} ORIGIN${mockBadge}</div>
    <div class="lineage-title">${frameData.frame_id}</div>
    <div class="lineage-subtitle">
      <span>${frameData.modality || "—"}</span>
      <span class="lineage-sep">·</span>
      <span>collector ${frameData.source?.collector || "—"}</span>
    </div>
    <button class="lineage-close" aria-label="Close">✕</button>
  `;
  panel.appendChild(header);

  // ── SVG graph ───────────────────────────────────────────────────────────
  const graphHost = document.createElement("div");
  graphHost.className = "lineage-graph-host";
  panel.appendChild(graphHost);

  // ── Merkle proof footer ─────────────────────────────────────────────────
  const footer = document.createElement("div");
  footer.className = "lineage-footer";
  const proofTail = (frameData.merkle_proof || "—").slice(-12);
  footer.innerHTML = `
    <div class="lineage-merkle">
      <span class="lineage-merkle-mark">${frameData.merkle_verified ? "✓" : "…"}</span>
      <div class="lineage-merkle-text">
        <span class="lineage-merkle-label">MERKLE PROOF</span>
        <code class="lineage-merkle-hash">${proofTail}</code>
      </div>
    </div>
    <div class="lineage-hint">[Esc] or click ✕ to close</div>
  `;
  panel.appendChild(footer);

  document.body.appendChild(panel);
  activePanel = panel;

  // Render graph after panel is in DOM (need measured dimensions).
  requestAnimationFrame(() => {
    panel.classList.add("visible");
    renderGraph(graphHost, frameData.lineage || []);
  });

  // ── Wire close handlers ─────────────────────────────────────────────────
  header.querySelector(".lineage-close").addEventListener("click", closeLineage);
  onKeyHandler = (e) => { if (e.key === "Escape") closeLineage(); };
  document.addEventListener("keydown", onKeyHandler);

  return closeLineage;
}

export function closeLineage() {
  if (!activePanel) return;
  activePanel.classList.remove("visible");
  if (onKeyHandler) {
    document.removeEventListener("keydown", onKeyHandler);
    onKeyHandler = null;
  }
  const panel = activePanel;
  activePanel = null;
  setTimeout(() => panel.remove(), 320);
}

// ─── SVG rendering ──────────────────────────────────────────────────────────
// Vertical lineage graph — fits the narrow side panel better than horizontal
// (which gets cramped past ~5 nodes). Each node = circle + label chip +
// timestamp; each edge = vertical line with arrow head, magenta if the
// jurisdiction changes between the two nodes (= cross-zone gateway).

function renderGraph(host, nodes) {
  if (!nodes.length) {
    host.innerHTML = `<div class="lineage-empty">no lineage available</div>`;
    return;
  }

  const NODE_R = 7;
  const ROW_H = 64;
  const PAD_TOP = 12;
  const PAD_LEFT = 96;       // room for chip labels on the left
  const PAD_RIGHT = 24;
  const W = Math.max(host.clientWidth || 320, 280);
  const H = PAD_TOP * 2 + ROW_H * (nodes.length - 1) + 12;

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "lineage-svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("width", W);
  svg.setAttribute("height", H);
  svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");

  // ── Edges (drawn first so nodes paint on top) ──
  // W5.11 (CYB-1165): defensive accessors on each node — a malformed
  // trace response missing jurisdiction/type/node won't crash the
  // renderer. Resolves Gemini PR #9:180/199/231.
  for (let i = 0; i < nodes.length - 1; i++) {
    const y1 = PAD_TOP + ROW_H * i;
    const y2 = PAD_TOP + ROW_H * (i + 1);
    const x = PAD_LEFT;
    const j1 = nodes[i].jurisdiction || "?";
    const j2 = nodes[i + 1].jurisdiction || "?";
    const crossZone = j1 !== j2;
    const stroke = crossZone ? COLORS.magenta : COLORS.cyan;
    const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
    line.setAttribute("x1", x);
    line.setAttribute("y1", y1 + NODE_R + 1);
    line.setAttribute("x2", x);
    line.setAttribute("y2", y2 - NODE_R - 1);
    line.setAttribute("stroke", stroke);
    line.setAttribute("stroke-width", crossZone ? 2 : 1);
    line.setAttribute("class", "lineage-edge" + (crossZone ? " lineage-edge-crosszone" : ""));
    // Stagger draw animation by index so edges draw left→right.
    line.style.animationDelay = `${0.7 + i * 0.12}s`;
    svg.appendChild(line);

    if (crossZone) {
      // Cross-zone label between the two nodes
      const labelY = (y1 + y2) / 2;
      const tag = document.createElementNS("http://www.w3.org/2000/svg", "text");
      tag.setAttribute("x", x + 14);
      tag.setAttribute("y", labelY + 4);
      tag.setAttribute("fill", COLORS.magenta);
      tag.setAttribute("class", "lineage-crosszone-label");
      tag.textContent = `${String(j1).toUpperCase()} → ${String(j2).toUpperCase()}`;
      tag.style.animationDelay = `${1.0 + i * 0.12}s`;
      svg.appendChild(tag);
    }
  }

  // ── Nodes ──
  nodes.forEach((node, i) => {
    const y = PAD_TOP + ROW_H * i;
    const x = PAD_LEFT;
    const type = node.type || "unknown";
    const color = TYPE_COLOR[type] || COLORS.cyan;

    // Type chip (left of node)
    const chip = document.createElementNS("http://www.w3.org/2000/svg", "text");
    chip.setAttribute("x", x - 22);
    chip.setAttribute("y", y + 4);
    chip.setAttribute("text-anchor", "end");
    chip.setAttribute("fill", color);
    chip.setAttribute("class", "lineage-chip");
    chip.textContent = TYPE_LABEL[type] || String(type).toUpperCase();
    chip.style.animationDelay = `${0.3 + i * 0.06}s`;
    svg.appendChild(chip);

    // Node circle (filled + glow ring)
    const ring = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    ring.setAttribute("cx", x);
    ring.setAttribute("cy", y);
    ring.setAttribute("r", NODE_R + 4);
    ring.setAttribute("fill", "none");
    ring.setAttribute("stroke", color);
    ring.setAttribute("stroke-width", "1");
    ring.setAttribute("opacity", "0.35");
    ring.setAttribute("class", "lineage-node-ring");
    ring.style.animationDelay = `${0.3 + i * 0.06}s`;
    svg.appendChild(ring);

    const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    dot.setAttribute("cx", x);
    dot.setAttribute("cy", y);
    dot.setAttribute("r", NODE_R);
    dot.setAttribute("fill", color);
    dot.setAttribute("class", "lineage-node-dot");
    dot.style.animationDelay = `${0.3 + i * 0.06}s`;
    svg.appendChild(dot);

    // Node id (right of node)
    const idLabel = document.createElementNS("http://www.w3.org/2000/svg", "text");
    idLabel.setAttribute("x", x + 18);
    idLabel.setAttribute("y", y + 2);
    idLabel.setAttribute("fill", COLORS.cyan);
    idLabel.setAttribute("class", "lineage-node-id");
    idLabel.textContent = truncateMid(
      String(node.node || "?"),
      Math.max(8, Math.floor((W - PAD_LEFT - PAD_RIGHT - 16) / 7)),
    );
    idLabel.style.animationDelay = `${0.3 + i * 0.06}s`;
    svg.appendChild(idLabel);

    // Jurisdiction + timestamp (below id label)
    const meta = document.createElementNS("http://www.w3.org/2000/svg", "text");
    meta.setAttribute("x", x + 18);
    meta.setAttribute("y", y + 16);
    meta.setAttribute("fill", COLORS.gray_mid);
    meta.setAttribute("class", "lineage-node-meta");
    const tsShort = (node.ts || "").replace("T", " ").slice(5, 16);
    meta.textContent = `${String(node.jurisdiction || "?").toUpperCase()} · ${tsShort}`;
    meta.style.animationDelay = `${0.3 + i * 0.06}s`;
    svg.appendChild(meta);
  });

  host.innerHTML = "";
  host.appendChild(svg);
}

function truncateMid(s, maxLen) {
  if (s.length <= maxLen) return s;
  const half = Math.floor((maxLen - 1) / 2);
  return s.slice(0, half) + "…" + s.slice(-half);
}

// ─── Mock lineage for `lineage` command without loaded sample ───────────────
// Mirrors what trace_frame MCP tool returns. v0.1 uses this so the demo works
// even before W5.10 sample is loaded.
export const MOCK_LINEAGE = {
  frame_id: "frm_a3f9e2c1_0042",
  source: { id: "rec_demo_2026_05", jurisdiction: "sg", collector: "demo_collector" },
  modality: "rgb+tactile",
  lineage: [
    { node: "rec_demo_2026_05",     type: "source",          jurisdiction: "sg", ts: "2026-05-20T10:00:00Z" },
    { node: "pii_scanner_v2",       type: "pii_scanner",     jurisdiction: "sg", ts: "2026-05-20T10:02:11Z" },
    { node: "skill_sig_demo_v1",    type: "skill_signature", jurisdiction: "sg", ts: "2026-05-20T10:04:33Z" },
    { node: "retargeter_arx5_v3",   type: "retargeter",      jurisdiction: "sg", ts: "2026-05-20T10:06:08Z" },
    { node: "frm_a3f9e2c1_0042",    type: "frame",           jurisdiction: "sg", ts: "2026-05-20T10:06:08Z" },
  ],
  merkle_proof: "sha256:demo01...e2c1",
  merkle_verified: true,
};
