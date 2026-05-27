// Cyber Code · W5.15 Deploy card (CYB-1158 · VISION §5 Wow W6)
//
// "give me an OpenVLA trained on this" → deploy card with cost/ETA/duration
// → [Deploy] → progress bar + matrix-rain decoration → notification on done
//
// v0.1: mock training trajectory (fake ~10s progress for demo). v0.2 will
// wire to W&B / MLflow / cybercode trainer API.

import { startRain } from "./rain.js";

const COLORS = {
  cyan: "#46d8ff", cyan_hot: "#66e0ff", magenta: "#ff2cdc",
  green: "#2eff8a", amber: "#ffd700", red: "#ff5577",
  gray_mid: "#8a8aaa", gray_deep: "#2a2f3d",
};

// ─── Model catalog (mock) ───────────────────────────────────────────────────

const MODEL_CATALOG = {
  openvla: {
    name: "OpenVLA",
    hardware: "8×H100",
    cost_per_hour: 12,        // USD
    base_duration_h: 4,       // hours for ~6,000 frames
    frames_per_hour: 1500,    // scales duration
  },
  "pi-zero": {
    name: "π-zero",
    hardware: "4×A100",
    cost_per_hour: 6,
    base_duration_h: 3,
    frames_per_hour: 2000,
  },
  rt2: {
    name: "RT-2",
    hardware: "8×H100",
    cost_per_hour: 12,
    base_duration_h: 5,
    frames_per_hour: 1200,
  },
  octo: {
    name: "Octo",
    hardware: "4×A100",
    cost_per_hour: 6,
    base_duration_h: 6,
    frames_per_hour: 1000,
  },
};

const MODEL_KEYWORDS = {
  openvla:  ["openvla", "open-vla", "open vla"],
  "pi-zero":["pi-zero", "pi zero", "pi-0", "physical-intelligence"],
  rt2:      ["rt-2", "rt2", "robotics transformer"],
  octo:     ["octo"],
};

/**
 * Parse "give me an OpenVLA trained on this" → { model, model_profile }.
 */
export function parseModel(text) {
  const lower = String(text || "").toLowerCase();
  for (const [model, keywords] of Object.entries(MODEL_KEYWORDS)) {
    if (keywords.some((k) => lower.includes(k))) {
      return { model, profile: MODEL_CATALOG[model] };
    }
  }
  return null;
}

// ─── Cost / duration estimate ────────────────────────────────────────────────

export function estimateDeploy(profile, dataset) {
  const frames = dataset && dataset.total_frames ? dataset.total_frames : 6000;
  // Per Gemini PR #18:76 — use profile.frames_per_hour so per-model
  // throughput differences actually show up. Min duration = base / 2.
  const fph = profile.frames_per_hour || 1500;
  const duration_h = Math.max(profile.base_duration_h / 2, frames / fph);
  const cost_usd = duration_h * profile.cost_per_hour;
  // ETA = now + duration. Render local time.
  const eta = new Date(Date.now() + duration_h * 3600 * 1000);
  return { duration_h, cost_usd, eta, frames };
}

// ─── Deploy card UI ──────────────────────────────────────────────────────────

let activeOverlay = null;
let onKeyHandler = null;

export function showDeployCard({ model, profile, estimate, dataset, onLaunch, onClose } = {}) {
  if (activeOverlay) closeDeployCard();

  const overlay = document.createElement("div");
  overlay.className = "deploy-overlay";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-labelledby", "deploy-title");

  const certId = (dataset && dataset.lineage_root)
    ? `cert_${(dataset.lineage_root.split(":")[1] || "pending").slice(0, 12)}`
    : "cert_pending";

  overlay.innerHTML = `
    <canvas class="deploy-rain"></canvas>
    <div class="deploy-card">
      <span class="deploy-corner deploy-corner-tl"></span>
      <span class="deploy-corner deploy-corner-tr"></span>
      <span class="deploy-corner deploy-corner-bl"></span>
      <span class="deploy-corner deploy-corner-br"></span>

      <div class="deploy-eyebrow">▰ DEPLOY · ${profile.name.toUpperCase()}</div>
      <div id="deploy-title" class="deploy-title">Deploy ${profile.name}</div>
      <div class="deploy-subtitle">on ${estimate.frames.toLocaleString()} frames · cert ${certId}</div>

      <div class="deploy-grid">
        <div class="deploy-cell">
          <span class="deploy-cell-label">MODEL</span>
          <span class="deploy-cell-val">${profile.name}</span>
        </div>
        <div class="deploy-cell">
          <span class="deploy-cell-label">DATA</span>
          <span class="deploy-cell-val">${certId}</span>
        </div>
        <div class="deploy-cell">
          <span class="deploy-cell-label">HARDWARE</span>
          <span class="deploy-cell-val">${profile.hardware}</span>
        </div>
        <div class="deploy-cell">
          <span class="deploy-cell-label">DURATION</span>
          <span class="deploy-cell-val">${estimate.duration_h.toFixed(1)} h</span>
        </div>
        <div class="deploy-cell">
          <span class="deploy-cell-label">EST COST</span>
          <span class="deploy-cell-val deploy-cell-cost">$${estimate.cost_usd.toFixed(0)}</span>
        </div>
        <div class="deploy-cell">
          <span class="deploy-cell-label">ETA (local)</span>
          <span class="deploy-cell-val">${estimate.eta.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} ${estimate.eta.getDate() !== new Date().getDate() ? "+1d" : ""}</span>
        </div>
      </div>

      <div class="deploy-progress" hidden>
        <div class="deploy-progress-track">
          <div class="deploy-progress-fill"></div>
        </div>
        <div class="deploy-progress-text">▰ initializing ...</div>
      </div>

      <div class="deploy-footer">
        <button class="deploy-btn deploy-btn-ghost" data-action="cancel">Cancel</button>
        <span class="deploy-spacer"></span>
        <button class="deploy-btn deploy-btn-primary" data-action="launch">▰ Deploy</button>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);
  activeOverlay = overlay;

  // ── Optional matrix-rain decoration during deploy phase ────────────────
  const rainCanvas = overlay.querySelector(".deploy-rain");

  function launch() {
    overlay.querySelector('[data-action="cancel"]').disabled = true;
    overlay.querySelector('[data-action="launch"]').disabled = true;
    const progBox = overlay.querySelector(".deploy-progress");
    const progFill = overlay.querySelector(".deploy-progress-fill");
    const progText = overlay.querySelector(".deploy-progress-text");
    progBox.hidden = false;

    // Start the rain as decoration behind the progress. Store the cancel
    // handle on the overlay so closeDeployCard can call it even on Esc
    // exit (Gemini PR #18:171).
    if (rainCanvas) {
      overlay.__cancelRain = startRain(rainCanvas, { duration: 0, fadeOutMs: 0 });
      rainCanvas.classList.add("visible");
    }

    // Fake progress over ~6 seconds. Real impl will tail W&B / MLflow.
    const stages = [
      { pct: 0.10, text: "▰ allocating " + profile.hardware },
      { pct: 0.25, text: "▰ loading dataset (" + estimate.frames.toLocaleString() + " frames)" },
      { pct: 0.45, text: "▰ epoch 1/3 · loss 1.42" },
      { pct: 0.65, text: "▰ epoch 2/3 · loss 0.81" },
      { pct: 0.85, text: "▰ epoch 3/3 · loss 0.32" },
      { pct: 1.00, text: "▰ writing cert · eval 0.89 ★" },
    ];
    let stageIdx = 0;
    const tick = () => {
      // Bail if the user closed the modal mid-progress (Gemini PR #18:185).
      // Don't fire onLaunch + don't auto-close; the close path already
      // cancels rain + emits a "cancelled" terminal line via onClose.
      if (activeOverlay !== overlay) return;
      if (stageIdx >= stages.length) {
        // Done
        if (overlay.__cancelRain) { overlay.__cancelRain(); overlay.__cancelRain = null; }
        if (rainCanvas) rainCanvas.classList.remove("visible");
        progText.textContent = "✓ deployment complete · cert issued";
        progText.style.color = COLORS.green;
        if (onLaunch) {
          try {
            onLaunch({
              model: profile.name,
              estimate,
              cert_id: certId,
              final_eval: 0.89,
            });
          } catch (e) { console.warn(e); }
        }
        setTimeout(() => closeDeployCard(), 1500);
        return;
      }
      const s = stages[stageIdx++];
      progFill.style.width = `${s.pct * 100}%`;
      progText.textContent = s.text;
      setTimeout(tick, 1000);
    };
    tick();
  }

  overlay.querySelector('[data-action="cancel"]').addEventListener("click", () => closeDeployCard());
  overlay.querySelector('[data-action="launch"]').addEventListener("click", launch);

  onKeyHandler = (e) => { if (e.key === "Escape") closeDeployCard(); };
  document.addEventListener("keydown", onKeyHandler);

  if (onClose) overlay.__onClose = onClose;
  requestAnimationFrame(() => overlay.classList.add("visible"));

  return closeDeployCard;
}

export function closeDeployCard() {
  if (!activeOverlay) return;
  // Cancel rain decoration immediately (Gemini PR #18:226) — otherwise the
  // canvas rAF loop in rain.js keeps running after the overlay is removed.
  if (activeOverlay.__cancelRain) {
    try { activeOverlay.__cancelRain(); } catch {}
    activeOverlay.__cancelRain = null;
  }
  activeOverlay.classList.remove("visible");
  if (onKeyHandler) {
    document.removeEventListener("keydown", onKeyHandler);
    onKeyHandler = null;
  }
  const cb = activeOverlay.__onClose;
  const overlay = activeOverlay;
  activeOverlay = null;
  setTimeout(() => overlay.remove(), 300);
  if (cb) cb();
}
