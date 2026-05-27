// Cyber Code · W5.5 first-launch wizard (CYB-1147)
//
// Multi-step modal that runs on first .app launch when ~/.cybercode/state/
// config.toml doesn't exist. Replaces the stdin-based wizard/first-run.py
// for users who came in via .dmg (didn't pip-install via install.sh).
//
// Phases:
//   1. probe          → invoke check_environment (Rust)
//   2. claude-install → if claude missing: show install dialog, [Recheck] or [Quit]
//   3. config-form    → 4 fields (api_key / region / backend / scaffold)
//   4. register       → write config + claude mcp add
//   5. done           → 'all set' → caller's onComplete fires
//
// Cancel semantics: top-right ✕ only available on step 2 (claude-install)
// and step 5 (done) — you can't bail mid-form. Esc is disabled. We don't
// want a half-configured state.
//
// Triggered by:
//   - boot (config missing) → blocks welcome modal until done
//   - terminal 'wizard' command → re-runs, overwrites config

const REGIONS = [
  { id: "sg", label: "SG", note: "Singapore (default · CO origin)" },
  { id: "us", label: "US", note: "United States (openx mirror)" },
  { id: "jp", label: "JP", note: "Japan (dexterous data)" },
  { id: "cn", label: "CN", note: "China (mainland egress)" },
];

const BACKENDS = [
  { id: "demo",    label: "demo",    note: "in-memory · zero-config" },
  { id: "iceberg", label: "iceberg", note: "lakehouse · prod (W6.x)" },
  { id: "lance",   label: "lance",   note: "vector + frames · v0.2" },
  { id: "local",   label: "local",   note: "SQLite + filesystem" },
];

const SCAFFOLD = [
  { id: "no",          label: "no",          note: "skip · I'll do it later" },
  { id: "vla-training",label: "vla-training",note: "VLA training boilerplate" },
];

let activeOverlay = null;

export async function runWizard({ onComplete, onCancel, force = false } = {}) {
  if (activeOverlay) closeWizard();

  // Probe Rust backend first (so we can branch to claude-install if needed).
  if (!window.__TAURI__) {
    console.error("wizard: Tauri bridge not available");
    if (onCancel) onCancel(new Error("Tauri unavailable"));
    return;
  }
  const { invoke } = window.__TAURI__.core;

  let env;
  try {
    env = await invoke("check_environment");
  } catch (err) {
    console.error("wizard: check_environment failed", err);
    if (onCancel) onCancel(err);
    return;
  }

  // If config already exists and not forced, skip wizard entirely.
  if (env.config_exists && !force) {
    if (onComplete) onComplete(env);
    return;
  }

  const overlay = document.createElement("div");
  overlay.className = "wizard-overlay";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  document.body.appendChild(overlay);
  activeOverlay = overlay;

  const card = document.createElement("div");
  card.className = "wizard-card";
  overlay.appendChild(card);

  ["tl","tr","bl","br"].forEach((side) => {
    const c = document.createElement("span");
    c.className = `wizard-corner wizard-corner-${side}`;
    card.appendChild(c);
  });

  // Stepper bar — 4 dots representing form steps; phases (probe, register,
  // done) are transitional and don't get their own dot.
  const stepper = document.createElement("div");
  stepper.className = "wizard-stepper";
  stepper.innerHTML = `
    <div class="wizard-stepper-dots">
      ${[1,2,3,4].map((n) => `<span class="wizard-step-dot" data-step="${n}">${n}</span>`).join("")}
    </div>
    <div class="wizard-stepper-label" id="wizard-step-label">SETUP</div>
  `;
  card.appendChild(stepper);

  const body = document.createElement("div");
  body.className = "wizard-body";
  card.appendChild(body);

  const footer = document.createElement("div");
  footer.className = "wizard-footer";
  card.appendChild(footer);

  requestAnimationFrame(() => overlay.classList.add("visible"));

  // ── State ────────────────────────────────────────────────────────────────
  const state = {
    apiKey: "",
    region: "sg",
    backend: "demo",
    scaffold: "no",
  };

  function setStep(n, label) {
    card.querySelectorAll(".wizard-step-dot").forEach((d) => {
      const v = parseInt(d.dataset.step, 10);
      d.classList.toggle("active", v === n);
      d.classList.toggle("done", v < n);
    });
    const lbl = document.getElementById("wizard-step-label");
    if (lbl) lbl.textContent = label;
  }

  // W5.11 (CYB-1165): delegate teardown to closeWizard() so only one
  // place owns the fade-out + DOM cleanup. Resolves Gemini PR #10:142.
  function done() {
    closeWizard();
    if (onComplete) onComplete(env);
  }

  function bail(err) {
    closeWizard();
    if (onCancel) onCancel(err);
  }

  // ── Phase: claude-install (if claude missing) ───────────────────────────
  if (!env.claude_installed) {
    showClaudeInstall();
    return;
  }

  showStep1();

  function showClaudeInstall() {
    setStep(1, "INSTALL CLAUDE CODE");
    body.innerHTML = `
      <h2 class="wizard-title">Claude Code not detected</h2>
      <p class="wizard-desc">
        Cyber Code v0.1 runs on top of Claude Code (the CLI). Install it, then
        come back — Cyber Code auto-registers itself as an MCP server when you
        complete this wizard.
      </p>
      <div class="wizard-install-options">
        <div class="wizard-install-option">
          <div class="wizard-install-opt-label">▰ NPM (recommended)</div>
          <code class="wizard-install-cmd">npm install -g @anthropic-ai/claude-code</code>
        </div>
        <div class="wizard-install-option">
          <div class="wizard-install-opt-label">▰ BROWSER</div>
          <button class="wizard-link-btn" data-action="open-install">claude.ai/install →</button>
        </div>
      </div>
    `;
    footer.innerHTML = `
      <button class="wizard-btn wizard-btn-ghost" data-action="quit">Quit</button>
      <span class="wizard-spacer"></span>
      <button class="wizard-btn wizard-btn-primary" data-action="recheck">▰ Recheck</button>
    `;

    body.querySelector('[data-action="open-install"]').addEventListener("click", () => {
      invoke("open_external_url", { url: "https://claude.ai/install" }).catch(() => {});
    });
    footer.querySelector('[data-action="quit"]').addEventListener("click", () => bail(new Error("user quit at claude-install")));
    footer.querySelector('[data-action="recheck"]').addEventListener("click", async () => {
      try {
        env = await invoke("check_environment");
      } catch (err) { console.error(err); }
      if (env.claude_installed) {
        showStep1();
      } else {
        const opt = body.querySelector(".wizard-install-options");
        if (opt && !opt.querySelector(".wizard-recheck-still")) {
          const msg = document.createElement("div");
          msg.className = "wizard-recheck-still";
          msg.textContent = "still not detected — open a new shell after install";
          opt.appendChild(msg);
        }
      }
    });
  }

  // ── Step 1: API key ──────────────────────────────────────────────────────
  function showStep1() {
    setStep(1, "API KEY");
    body.innerHTML = `
      <h2 class="wizard-title">Anthropic API key</h2>
      <p class="wizard-desc">
        Optional — leave empty for local/demo mode. The key is stored at
        <code>~/.cybercode/state/keys.toml</code> with chmod 600, never sent
        anywhere besides Anthropic.
      </p>
      <input type="password"
             id="wizard-api-key"
             class="wizard-input"
             placeholder="sk-ant-api03-..."
             autocomplete="off"
             spellcheck="false" />
      <div class="wizard-hint">
        <span class="dim">Skip for now → cybercode runs in local-only mode</span>
      </div>
    `;
    footer.innerHTML = `
      <span class="wizard-step-counter">step 1 / 4</span>
      <span class="wizard-spacer"></span>
      <button class="wizard-btn wizard-btn-ghost" data-action="skip">Skip</button>
      <button class="wizard-btn wizard-btn-primary" data-action="next">Next ▰</button>
    `;
    const input = document.getElementById("wizard-api-key");
    input.focus();
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") footer.querySelector('[data-action="next"]').click();
    });
    footer.querySelector('[data-action="skip"]').addEventListener("click", () => {
      state.apiKey = ""; showStep2();
    });
    footer.querySelector('[data-action="next"]').addEventListener("click", () => {
      state.apiKey = input.value.trim();
      showStep2();
    });
  }

  // ── Step 2: region ───────────────────────────────────────────────────────
  function showStep2() {
    setStep(2, "REGION");
    body.innerHTML = `
      <h2 class="wizard-title">Default region</h2>
      <p class="wizard-desc">
        Where your data <em>originates</em>. Cross-zone moves trigger the
        gateway + extra cert checks; pick the jurisdiction where most of
        your collectors live.
      </p>
      <div class="wizard-choice-grid">
        ${REGIONS.map((r) => `
          <button class="wizard-choice ${state.region === r.id ? "active" : ""}" data-val="${r.id}">
            <span class="wizard-choice-label">${r.label}</span>
            <span class="wizard-choice-note">${r.note}</span>
          </button>
        `).join("")}
      </div>
    `;
    footer.innerHTML = `
      <span class="wizard-step-counter">step 2 / 4</span>
      <span class="wizard-spacer"></span>
      <button class="wizard-btn wizard-btn-ghost" data-action="back">◂ Back</button>
      <button class="wizard-btn wizard-btn-primary" data-action="next">Next ▰</button>
    `;
    bindChoices(body, "region");
    footer.querySelector('[data-action="back"]').addEventListener("click", showStep1);
    footer.querySelector('[data-action="next"]').addEventListener("click", showStep3);
  }

  // ── Step 3: backend ──────────────────────────────────────────────────────
  function showStep3() {
    setStep(3, "BACKEND");
    body.innerHTML = `
      <h2 class="wizard-title">Storage backend</h2>
      <p class="wizard-desc">
        How your dataset frames are stored. <code>demo</code> needs zero
        infra; production typically runs <code>iceberg</code> on S3/GCS.
      </p>
      <div class="wizard-choice-grid">
        ${BACKENDS.map((b) => `
          <button class="wizard-choice ${state.backend === b.id ? "active" : ""}" data-val="${b.id}">
            <span class="wizard-choice-label">${b.label}</span>
            <span class="wizard-choice-note">${b.note}</span>
          </button>
        `).join("")}
      </div>
    `;
    footer.innerHTML = `
      <span class="wizard-step-counter">step 3 / 4</span>
      <span class="wizard-spacer"></span>
      <button class="wizard-btn wizard-btn-ghost" data-action="back">◂ Back</button>
      <button class="wizard-btn wizard-btn-primary" data-action="next">Next ▰</button>
    `;
    bindChoices(body, "backend");
    footer.querySelector('[data-action="back"]').addEventListener("click", showStep2);
    footer.querySelector('[data-action="next"]').addEventListener("click", showStep4);
  }

  // ── Step 4: scaffold ─────────────────────────────────────────────────────
  function showStep4() {
    setStep(4, "SCAFFOLD");
    body.innerHTML = `
      <h2 class="wizard-title">Scaffold a project?</h2>
      <p class="wizard-desc">
        Drop a project template under <code>~/cybercode-projects/</code> so
        you can <code>cybercode chat</code> against it immediately. You can
        always scaffold later via <code>cybercode init &lt;template&gt;</code>.
      </p>
      <div class="wizard-choice-grid wizard-choice-grid-2">
        ${SCAFFOLD.map((s) => `
          <button class="wizard-choice ${state.scaffold === s.id ? "active" : ""}" data-val="${s.id}">
            <span class="wizard-choice-label">${s.label}</span>
            <span class="wizard-choice-note">${s.note}</span>
          </button>
        `).join("")}
      </div>
    `;
    footer.innerHTML = `
      <span class="wizard-step-counter">step 4 / 4</span>
      <span class="wizard-spacer"></span>
      <button class="wizard-btn wizard-btn-ghost" data-action="back">◂ Back</button>
      <button class="wizard-btn wizard-btn-primary" data-action="finish">▰ Finish setup</button>
    `;
    bindChoices(body, "scaffold");
    footer.querySelector('[data-action="back"]').addEventListener("click", showStep3);
    footer.querySelector('[data-action="finish"]').addEventListener("click", finalize);
  }

  function bindChoices(scope, field) {
    scope.querySelectorAll(".wizard-choice").forEach((btn) => {
      btn.addEventListener("click", () => {
        state[field] = btn.dataset.val;
        scope.querySelectorAll(".wizard-choice").forEach((b) => b.classList.toggle("active", b === btn));
      });
    });
  }

  // ── Phase: register (write files + claude mcp add) ──────────────────────
  async function finalize() {
    setStep(4, "REGISTERING");
    body.innerHTML = `
      <h2 class="wizard-title">Writing config…</h2>
      <div class="wizard-progress-list" id="wizard-progress"></div>
    `;
    footer.innerHTML = `
      <span class="dim">do not close — should take <2s</span>
    `;
    const log = document.getElementById("wizard-progress");

    // W5.11 (CYB-1165): build the row with createElement + textContent
    // so `msg` (which embeds configPath / Rust error strings) can't be
    // interpreted as HTML. Resolves Gemini PR #10:356.
    function step(msg, ok) {
      const row = document.createElement("div");
      row.className = "wizard-progress-row " + (ok ? "ok" : ok === false ? "err" : "pending");
      const mark = document.createElement("span");
      mark.className = "wizard-progress-mark";
      mark.textContent = ok ? "✓" : ok === false ? "✗" : "▰";
      const text = document.createElement("span");
      text.textContent = String(msg);
      row.append(mark, text);
      log.appendChild(row);
      return row;
    }

    let configPath = "";
    try {
      configPath = await invoke("write_wizard_config", {
        region: state.region,
        backend: state.backend,
        apiKey: state.apiKey,
      });
      step(`config.toml written → ${configPath}`, true);
      if (state.apiKey) step("keys.toml written (chmod 600)", true);
    } catch (err) {
      step(`config write failed: ${err}`, false);
      footer.innerHTML = `<button class="wizard-btn wizard-btn-ghost" data-action="bail">Close</button>`;
      footer.querySelector('[data-action="bail"]').addEventListener("click", () => bail(err));
      return;
    }

    // Best-effort MCP registration. If cybercode binary isn't installed yet
    // (.app launched before install.sh ran), surface a warning but don't
    // hard-fail the whole wizard — the user can retry via `wizard` cmd.
    try {
      if (env.cybercode_installed) {
        const r = await invoke("register_mcp_server");
        step(`claude mcp add cyberorigin (${r})`, true);
      } else {
        step("cybercode binary not found — skipping MCP register", null);
      }
    } catch (err) {
      step(`mcp register skipped: ${err}`, null);
    }

    if (state.scaffold === "vla-training") {
      step("(next) cybercode init vla-training <name>", null);
    }

    setTimeout(showDone, 600);
  }

  // ── Phase: done ─────────────────────────────────────────────────────────
  function showDone() {
    setStep(4, "READY");
    body.innerHTML = `
      <h2 class="wizard-title">▰ Setup complete</h2>
      <p class="wizard-desc">
        Cyber Code is configured. Closing this dialog drops you back to the
        terminal where you can type <code>help</code> to see commands or
        <code>welcome</code> to load a sample dataset.
      </p>
      <div class="wizard-summary">
        <div><span class="wizard-summary-key">region</span>  ${state.region.toUpperCase()}</div>
        <div><span class="wizard-summary-key">backend</span> ${state.backend}</div>
        <div><span class="wizard-summary-key">api key</span> ${state.apiKey ? "set (keys.toml)" : "—"}</div>
        <div><span class="wizard-summary-key">scaffold</span> ${state.scaffold}</div>
      </div>
    `;
    footer.innerHTML = `
      <span class="wizard-spacer"></span>
      <button class="wizard-btn wizard-btn-primary" data-action="done">▰ Enter Cyber Code</button>
    `;
    footer.querySelector('[data-action="done"]').addEventListener("click", done);
    footer.querySelector('[data-action="done"]').focus();
  }
}

export function closeWizard() {
  if (!activeOverlay) return;
  activeOverlay.classList.remove("visible");
  const o = activeOverlay;
  activeOverlay = null;
  setTimeout(() => o.remove(), 320);
}
