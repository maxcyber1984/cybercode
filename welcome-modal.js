// Cyber Code · W5.10 welcome modal (W1 wow moment from VISION.md)
//
// Renders after the matrix-rain boot when isFirstRun() returns true.
// Two CTAs:
//   [Load sample]  → fetch samples/sg-manip-v3.json, fire onLoad(data)
//   [Skip]         → fire onSkip(), modal closes
//
// Style lives in style.css under `.welcome-overlay` / `.welcome-card`. The
// markup here is built imperatively (no template literal soup) so we can
// hold typed refs to the two buttons without re-querying the DOM.

export async function showWelcomeModal({ onLoad, onSkip } = {}) {
  const overlay = document.createElement("div");
  overlay.className = "welcome-overlay";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-labelledby", "welcome-title");

  const card = document.createElement("div");
  card.className = "welcome-card";
  overlay.appendChild(card);

  const corners = ["tl", "tr", "bl", "br"].map((side) => {
    const c = document.createElement("span");
    c.className = `welcome-corner welcome-corner-${side}`;
    card.appendChild(c);
    return c;
  });

  const eyebrow = document.createElement("div");
  eyebrow.className = "welcome-eyebrow";
  eyebrow.textContent = "▰ FIRST BOOT · NEURAL HANDSHAKE";
  card.appendChild(eyebrow);

  const title = document.createElement("h1");
  title.id = "welcome-title";
  title.className = "welcome-title";
  title.textContent = "Welcome to Cyber Code";
  card.appendChild(title);

  const subtitle = document.createElement("p");
  subtitle.className = "welcome-subtitle";
  subtitle.textContent = "world-model / robotics data ops · v0.1.0";
  card.appendChild(subtitle);

  const desc = document.createElement("p");
  desc.className = "welcome-desc";
  desc.innerHTML = `Load a sample dataset to see the system end-to-end.<br/>
    <span class="welcome-desc-meta">sg/manip_demos_v3 · 6,000 frames · 5 modalities · ~12 KB</span>`;
  card.appendChild(desc);

  const buttons = document.createElement("div");
  buttons.className = "welcome-buttons";
  card.appendChild(buttons);

  const loadBtn = document.createElement("button");
  loadBtn.className = "welcome-btn welcome-btn-primary";
  loadBtn.innerHTML = `
    <span class="welcome-btn-key">▰</span>
    <span class="welcome-btn-text">Load sample</span>
    <span class="welcome-btn-hint">sg/manip v3</span>
  `;
  buttons.appendChild(loadBtn);

  const skipBtn = document.createElement("button");
  skipBtn.className = "welcome-btn welcome-btn-ghost";
  skipBtn.textContent = "skip · enter empty";
  buttons.appendChild(skipBtn);

  const footer = document.createElement("div");
  footer.className = "welcome-footer";
  footer.innerHTML = `<span class="dim">DEC-031 + DEC-032</span> · <span class="dim">VISION §5 W1</span> · <span class="dim">[Esc]</span> skip`;
  card.appendChild(footer);

  document.body.appendChild(overlay);

  // Trigger CSS entry animation by adding class on next frame.
  requestAnimationFrame(() => overlay.classList.add("visible"));

  // W5.11 (CYB-1165): keydown listener detached from inside close() so
  // both keyboard AND mouse exit paths drop it. Previously only Esc /
  // Enter cleaned up — clicking Load/skip left a dangling listener.
  // Resolves Gemini PR #8:86.
  function close(after) {
    document.removeEventListener("keydown", onKey);
    overlay.classList.remove("visible");
    setTimeout(() => {
      overlay.remove();
      if (after) after();
    }, 280);
  }

  loadBtn.addEventListener("click", async () => {
    loadBtn.disabled = true;
    loadBtn.classList.add("loading");
    try {
      const resp = await fetch("samples/sg-manip-v3.json");
      if (!resp.ok) throw new Error(`fetch failed: ${resp.status}`);
      const data = await resp.json();
      close(() => onLoad && onLoad(data));
    } catch (err) {
      loadBtn.classList.remove("loading");
      loadBtn.disabled = false;
      const errEl = document.createElement("div");
      errEl.className = "welcome-error";
      errEl.textContent = `[load failed] ${err.message}`;
      card.appendChild(errEl);
    }
  });

  skipBtn.addEventListener("click", () => close(() => onSkip && onSkip()));

  function onKey(e) {
    if (e.key === "Escape") {
      close(() => onSkip && onSkip());
    } else if (e.key === "Enter") {
      loadBtn.click();
    }
  }
  document.addEventListener("keydown", onKey);
}
