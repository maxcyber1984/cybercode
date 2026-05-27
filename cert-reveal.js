// Cyber Code · W5.7 cinematic cert reveal (VISION §5 Wow W3)
//
// Triggered on:
//   - dev/demo: terminal command `cert` (mock data)
//   - W6.x: validate_mix MCP tool returns → real cert data piped here
//
// Sequence (~5s total):
//   T+0.0  backdrop fades in (0.3s)
//   T+0.0  matrix rain canvas runs ~500ms over backdrop, fades out
//   T+0.5  ✓ CERTIFICATE ISSUED label fades in
//   T+0.7  Big cert hash scales in with cyan glow
//   T+1.2  Meta line (frames · collectors · arch) fades in
//   T+1.5  Ed25519 signature line fades in (magenta)
//   T+1.9  Ablation rows fall in left-to-right, 300ms apart
//   T+3.5  Bottom verify command line fades in
//   T+4.5  Dismiss hint appears
//   any key OR 6s → fade out

import { startRain } from "./rain.js";
import { showLineage, MOCK_LINEAGE } from "./lineage.js";

// W5.11 (CYB-1165) helper: build a <span> whose text is set via
// textContent so user-controlled strings can't smuggle markup.
function spanText(text, className) {
  const el = document.createElement("span");
  if (className) el.className = className;
  el.textContent = text;
  return el;
}

export function showCertReveal(cert, opts = {}) {
  // CYB-1171: fromMock surfaces the "mock fallback" badge when the real
  // validate_mix call failed and we fell back to MOCK_CERT. Visually
  // identical otherwise — so a successful real call looks the same as
  // the v0.1 demo, and an MCP failure is obvious without crashing the
  // reveal.
  const { autoCloseMs = 6000, sampleFrames = [], fromMock = false } = opts;

  let overlay = document.getElementById("cert-reveal");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "cert-reveal";
    document.body.appendChild(overlay);
  }

  // W5.11 (CYB-1165): only static chrome goes through innerHTML; every
  // cert.* field flows through textContent so a hostile validate_mix
  // response can't inject script tags. Resolves Gemini PR #7:78.
  overlay.innerHTML = `
    <canvas class="cert-rain"></canvas>
    <div class="cert-content">
      <div class="cert-status">
        <span class="cert-mark">✓</span>
        <span class="cert-label">CERTIFICATE ISSUED</span>
        <span class="cert-mock-badge" hidden>[mock fallback]</span>
      </div>
      <div class="cert-hash"></div>
      <div class="cert-meta"></div>
      <div class="cert-signed"></div>
      <div class="cert-ablation" hidden>
        <div class="cert-ablation-title">ABLATION CONTRIBUTIONS</div>
        <div class="cert-ablation-rows"></div>
      </div>
      <div class="cert-verify">
        verify offline: <code></code>
      </div>
      <div class="cert-investigate" hidden>
        <span class="cert-investigate-label">DRILL INTO LINEAGE →</span>
        <span class="cert-investigate-chips"></span>
      </div>
      <div class="cert-dismiss">[any key to dismiss · click ▰ to drill]</div>
    </div>
  `;

  if (fromMock) {
    const badge = overlay.querySelector(".cert-mock-badge");
    if (badge) badge.hidden = false;
  }

  const certId = String(cert.certificate_id ?? "—");
  overlay.querySelector(".cert-hash").textContent = certId;

  const meta = overlay.querySelector(".cert-meta");
  meta.append(
    spanText(`${(cert.frames_total ?? 0).toLocaleString()} frames`),
    spanText(" · ", "cert-sep"),
    spanText(`${cert.collectors_total ?? 0} collectors`),
    spanText(" · ", "cert-sep"),
    spanText(`arch ${cert.architecture ?? "openvla"}`),
  );

  overlay.querySelector(".cert-signed").textContent =
    `SIGNED · Ed25519 · ${cert.signature ?? "ed25519:pending"}`;

  const ablEntries = Object.entries(cert.ablation_summary || {});
  if (ablEntries.length) {
    const wrap = overlay.querySelector(".cert-ablation");
    wrap.hidden = false;
    const rows = wrap.querySelector(".cert-ablation-rows");
    for (const [axis, pp] of ablEntries) {
      const ppNum = Number(pp);
      const sign = Number.isFinite(ppNum) && ppNum >= 0 ? "+" : "";
      const row = document.createElement("div");
      row.className = "cert-row";
      row.append(
        spanText("▰", "cert-bullet"),
        spanText(String(axis).padEnd(12, " "), "cert-axis"),
        spanText(
          Number.isFinite(ppNum) ? `${sign}${ppNum.toFixed(1)}pp` : String(pp),
          "cert-value",
        ),
      );
      rows.appendChild(row);
    }
  }

  overlay.querySelector(".cert-verify code").textContent =
    `cybercode verify ${certId}.json --public-key key.pem`;

  if (sampleFrames.length) {
    const wrap = overlay.querySelector(".cert-investigate");
    wrap.hidden = false;
    const chips = wrap.querySelector(".cert-investigate-chips");
    sampleFrames.forEach((f, i) => {
      const btn = document.createElement("button");
      btn.className = "cert-frame-chip";
      btn.dataset.frameIdx = String(i);
      btn.textContent = `▰ ${f && f.frame_id ? String(f.frame_id) : "?"}`;
      chips.appendChild(btn);
    });
  }

  overlay.style.display = "block";

  // Run rain on the cert canvas (short burst — 500ms then fade)
  const rainCanvas = overlay.querySelector(".cert-rain");
  let cancelRain = null;
  if (rainCanvas) {
    cancelRain = startRain(rainCanvas, {
      duration: 500,
      fadeOutMs: 300,
    });
  }

  // Trigger the .active class in next frame so CSS transitions fire
  requestAnimationFrame(() => overlay.classList.add("active"));

  let dismissed = false;
  function dismiss() {
    if (dismissed) return;
    dismissed = true;
    overlay.classList.remove("active");
    if (cancelRain) cancelRain();
    document.removeEventListener("keydown", onKey);
    overlay.removeEventListener("click", dismiss);
    if (autoCloseTimer) clearTimeout(autoCloseTimer);
    setTimeout(() => {
      overlay.style.display = "none";
      overlay.innerHTML = "";
    }, 400);
  }
  function onKey() { dismiss(); }
  document.addEventListener("keydown", onKey);
  overlay.addEventListener("click", dismiss);

  // Investigate buttons → dismiss cert, open lineage panel for that frame.
  // stopPropagation so the overlay-click handler doesn't ALSO fire and
  // double-dismiss.
  overlay.querySelectorAll(".cert-frame-chip").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const idx = parseInt(btn.dataset.frameIdx, 10);
      const frame = sampleFrames[idx] || MOCK_LINEAGE;
      dismiss();
      // Wait for cert dismiss fadeout before mounting lineage so the slide-in
      // isn't competing with the cert backdrop fade visually.
      setTimeout(() => showLineage(frame), 420);
    });
  });

  const autoCloseTimer = setTimeout(dismiss, autoCloseMs);

  return dismiss;
}

// Mock cert for demo command. Mirrors what validate_mix MCP tool returns.
export const MOCK_CERT = {
  certificate_id: "cert_a3f9e2c14d8b7902",
  signature: "ed25519:7a3f...e2c1",
  passed: true,
  is_usable: true,
  frames_total: 6000,
  collectors_total: 24,
  architecture: "openvla",
  ablation_summary: {
    modality:   12.4,
    volume:      8.7,
    user_level:  4.2,
  },
};
