// Cyber Code · W5.2 frontend
//
// Wires xterm.js to the Tauri Rust backend:
//   - subprocess stdout/stderr → term.write() (color-coded)
//   - terminal keystrokes → invoke('send_input') (line-buffered)
//   - Enter on empty line → invoke('start_cybercode', { args: ['version'] })
//
// PTY support (so `cybercode chat` works interactively with Claude Code) lands
// in W5.2.5 — portable-pty crate swap on the Rust side. For now: line-buffered
// stdio works fine for `cybercode version` and any one-shot subcommand.

import { startRain } from "./rain.js";
import { mountDataviz, MOCK as DATAVIZ_MOCK, zeroState } from "./dataviz.js";
import { showCertReveal, MOCK_CERT } from "./cert-reveal.js";
import { showWelcomeModal } from "./welcome-modal.js";
import { showLineage, MOCK_LINEAGE } from "./lineage.js";
import { runWizard } from "./wizard.js";
import { setupDropZone, sniffFile } from "./drop-zone.js";
import { recomputeAggregates } from "./dataset-utils.js";
import { showComposer, applyPresetToComposer, parseTrainSpec } from "./composer.js";
import { parseTarget, showGapAnalysis } from "./gap-analysis.js";
import { showRuns, MOCK_RUNS } from "./runs.js";
import { parseModel, estimateDeploy, showDeployCard } from "./deploy.js";
import { showFailure } from "./failure.js";
import { showRollout, MOCK_ROLLOUTS_FULL } from "./rollout.js";
import { mountDashboard, unmountDashboard } from "./dashboard.js";
import { mountDataLayers } from "./data-layers.js";
import {
  isFirstRun,
  markFirstRunDone,
  getActiveDataset,
  setActiveDataset,
} from "./state.js";

// Visible error guard — if anything below throws (Tauri bridge missing, xterm
// not loaded, etc.) main.js used to die silently and the user saw blank UI.
// Now we paint the error into the terminal mount so we can see what broke.
window.addEventListener("error", (e) => {
  const mount = document.getElementById("terminal");
  if (mount) {
    mount.innerHTML = `<pre style="color:#ff5577;font-family:'JetBrains Mono',monospace;padding:1rem;white-space:pre-wrap;">
[boot error] ${e.message}
  at ${e.filename}:${e.lineno}:${e.colno}
${e.error && e.error.stack ? e.error.stack : ""}
</pre>`;
  }
});
window.addEventListener("unhandledrejection", (e) => {
  const mount = document.getElementById("terminal");
  if (mount) {
    mount.innerHTML = `<pre style="color:#ff5577;font-family:'JetBrains Mono',monospace;padding:1rem;white-space:pre-wrap;">
[boot promise reject] ${e.reason && e.reason.message ? e.reason.message : e.reason}
${e.reason && e.reason.stack ? e.reason.stack : ""}
</pre>`;
  }
});

if (!window.__TAURI__) {
  throw new Error("Tauri global bridge not injected — check tauri.conf.json app.withGlobalTauri:true");
}
const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;

const statusEl = document.getElementById("status");

// ─── Terminal ──────────────────────────────────────────────────────────────
const term = new Terminal({
  fontFamily: '"JetBrains Mono", "SF Mono", Menlo, monospace',
  fontSize: 14,
  lineHeight: 1.25,
  letterSpacing: 0.5,
  cursorBlink: true,
  cursorStyle: "bar",
  scrollback: 10000,
  allowProposedApi: true,
  theme: {
    background: "#0a0e1a",
    foreground: "#46d8ff",
    cursor: "#ff2cdc",
    cursorAccent: "#0a0e1a",
    selectionBackground: "#ff2cdc55",
    black: "#0a0e1a",
    red: "#ff5577",
    green: "#2eff8a",
    yellow: "#ffd700",
    blue: "#46d8ff",
    magenta: "#ff2cdc",
    cyan: "#46d8ff",
    white: "#e0e0f0",
    brightBlack: "#5060a0",
    brightRed: "#ff7799",
    brightGreen: "#5eff9a",
    brightYellow: "#ffe066",
    brightBlue: "#66e0ff",
    brightMagenta: "#ff5cf0",
    brightCyan: "#66e0ff",
    brightWhite: "#ffffff",
  },
});

const fitAddon = new FitAddon.FitAddon();
term.loadAddon(fitAddon);
term.open(document.getElementById("terminal"));
fitAddon.fit();
window.addEventListener("resize", () => fitAddon.fit());

// ─── ANSI helpers ─────────────────────────────────────────────────────────
const ANSI = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  magenta: "\x1b[38;5;201m",
  pink: "\x1b[38;5;213m",
  cyan: "\x1b[38;5;51m",
  green: "\x1b[38;5;46m",
  yellow: "\x1b[38;5;226m",
  red: "\x1b[38;5;196m",
  gray: "\x1b[38;5;240m",
};
const c = (color, text) => `${ANSI[color]}${text}${ANSI.reset}`;

// CYB-1176 panel-state.js bridge — expose a globally callable
// terminal logger so panel-state.js (and other UI modules) can surface
// ERROR / dim / info lines into the xterm session without importing main.js.
//
// Color falls back to "gray" for unknown labels. Bracket-wraps the
// message in `▰ <COLOR-TAG>` style consistent with the boot banner /
// wizard log lines.
//
// Async-safe wrt active prompt: when an async caller fires while the
// user has the `▰ cyber> ` prompt active (no subprocess running),
// writeln would otherwise append inline to the prompt line, corrupting
// the display. To avoid that we:
//   1. `\r\x1b[K` → move cursor to col 0 + erase any active prompt
//   2. writeln the log on the freshly cleared line
//   3. re-issue prompt() so the user sees `▰ cyber> ` again at bottom
// During an active subprocess (cybercode chat etc.) the subprocess owns
// the input stream, no prompt to corrupt — skip the prompt redraw.
if (typeof window !== "undefined") {
  window.__cybercodeLogToTerminal = function (message, color = "gray") {
    if (typeof message !== "string") {
      try {
        message = String(message);
      } catch (_) {
        return;
      }
    }
    const tag = Object.prototype.hasOwnProperty.call(ANSI, color) ? color : "gray";
    // \r → cursor to col 0; \x1b[K → erase from cursor to end of line.
    // Together this wipes any half-typed prompt before we writeln.
    term.write("\r\x1b[K");
    term.writeln(`  ${c(tag, "▰")} ${c(tag, message)}`);
    // Re-issue prompt only when subprocess isn't active (subprocess
    // owns stdin and would treat prompt bytes as input). Guard against
    // boot ordering — prompt() / subprocessActive are declared below
    // but hoisted via function declaration / var; ReferenceError on
    // pre-init access is handled by the typeof check.
    if (typeof subprocessActive !== "undefined" && !subprocessActive
        && typeof prompt === "function") {
      try {
        prompt();
      } catch (_) {
        // Boot race or future refactor; logging must never crash.
      }
    }
  };
}

// ─── Boot sequence ─────────────────────────────────────────────────────────
function writeBanner() {
  term.writeln("");
  term.writeln(c("magenta", "  ▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰"));
  term.writeln("");
  term.writeln(`  ${ANSI.bold}${ANSI.cyan}CYBER CODE${ANSI.reset}  ${c("pink", "//")}  ${c("yellow", "v0.1.0")}  ${c("pink", "//")}  ${c("gray", "neural interface · DEC-032")}`);
  term.writeln("");
  term.writeln(c("magenta", "  ▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰"));
  term.writeln("");
  term.writeln(`  ${c("gray", ">>")} ${c("pink", "press")} ${c("magenta", "[Enter]")} ${c("pink", "to verify the stdio bridge with")} ${ANSI.bold}${ANSI.cyan}cybercode version${ANSI.reset}`);
  term.writeln(`  ${c("gray", ">>")} ${c("dim", "type any text and Enter to send_input to the subprocess")}`);
  term.writeln(`  ${c("gray", ">>")} ${c("dim", "W5.2.5 will swap to PTY so claude code interactive runs here")}`);
  term.writeln("");
  prompt();
}

function prompt() {
  term.write(`${ANSI.magenta}▰${ANSI.reset} ${ANSI.dim}${ANSI.cyan}cyber>${ANSI.reset} `);
}

function setStatus(text, kind) {
  statusEl.textContent = text;
  statusEl.className = "status" + (kind ? ` ${kind}` : "");
}

// ─── Subprocess event subscriptions ────────────────────────────────────────
// W5.11 (CYB-1165): listen for cybercode-exit so subprocessActive
// actually resets when the child completes; previously a successful
// `cybercode version` run would leave the flag pinned to true forever
// and block all subsequent spawns. Resolves Gemini PR #3:110.
let subprocessActive = false;

// W5.11 (CYB-1165): each stdout/stderr line just writes its line — the
// prompt is reissued ONCE on cybercode-exit, not after every line.
// Previously multi-line subprocess output produced "line\nprompt\n
// line\nprompt\n..." interleaved spam. Resolves Gemini PR #3:110 (UX).
await listen("cybercode-out", (e) => {
  term.write(`\r\n${c("green", e.payload)}`);
});

await listen("cybercode-err", (e) => {
  term.write(`\r\n${c("red", "[err] ")}${c("red", e.payload)}`);
});

await listen("cybercode-exit", async (e) => {
  subprocessActive = false;
  const code = typeof e.payload === "number" ? e.payload : -1;
  const color = code === 0 ? "dim" : "yellow";
  term.write(`\r\n${c(color, `[cybercode exited code=${code}]`)}\r\n`);
  setStatus("offline");
  try { await invoke("cybercode_reset_state"); } catch {}
  prompt();
});

// ─── CYB-1172 PTY mode (interactive chat) ─────────────────────────────────
// When `chat` is entered, we spawn cybercode under a real pseudo-terminal
// so Claude Code's interactive prompt (cursor, completions, colors) works.
// In PTY mode every keystroke bypasses the line-buffered cmd dispatcher and
// flows straight to the PTY master; output flows straight back to xterm.
let ptyActive = false;

await listen("pty-out", (e) => {
  // Raw passthrough — Claude Code emits its own ANSI; do NOT prepend \r\n
  // or color (that would corrupt cursor positioning).
  term.write(e.payload);
});

await listen("pty-err", (e) => {
  term.write(`\r\n${c("red", "[pty] ")}${c("red", e.payload)}\r\n`);
});

await listen("pty-exit", async (e) => {
  ptyActive = false;
  const code = typeof e.payload === "number" ? e.payload : -1;
  const color = code === 0 ? "dim" : "yellow";
  term.write(`\r\n${c(color, `[pty exited code=${code}]`)}\r\n`);
  setStatus("offline");
  try { await invoke("pty_kill"); } catch {}
  prompt();
});

// xterm fires onResize whenever the FitAddon recomputes cols/rows.
// Forward to PTY so Claude Code's TUI doesn't get stuck on a stale size.
term.onResize(({ cols, rows }) => {
  if (ptyActive) {
    invoke("pty_resize", { cols, rows }).catch(() => {
      /* best-effort; resize failure isn't fatal */
    });
  }
});

// ─── Local input handling ─────────────────────────────────────────────────
let lineBuffer = "";

async function spawnVersion() {
  if (subprocessActive) {
    term.write(`\r\n${c("yellow", "subprocess already running; let it finish")}\r\n`);
    prompt();
    return;
  }
  subprocessActive = true;
  setStatus("spawning", "ok");
  term.write(`\r\n${c("dim", "$ cybercode version")}\r\n`);
  try {
    await invoke("start_cybercode", { args: ["version"] });
    setStatus("online", "ok");
  } catch (err) {
    term.write(`\r\n${c("red", `[spawn err] ${err}`)}\r\n`);
    setStatus("error", "err");
    subprocessActive = false;
    prompt();
  }
}

term.onData(async (data) => {
  // CYB-1172: in PTY mode every keystroke streams straight to the PTY
  // master — bypass line-buffered command dispatching so arrow keys,
  // completions, signals, and multi-char escape sequences reach Claude
  // Code intact.
  if (ptyActive) {
    try {
      await invoke("pty_write", { data });
    } catch (err) {
      term.write(`\r\n${c("red", `[pty write err] ${err}`)}\r\n`);
    }
    return;
  }
  for (const ch of data) {
    if (ch === "\r") {
      // Enter
      const cmd = lineBuffer.trim();
      lineBuffer = "";
      if (cmd === "") {
        await spawnVersion();
      } else if (cmd === "clear") {
        term.clear();
        prompt();
      } else if (cmd === "help" || cmd === "?") {
        term.write(`\r\n${c("cyan", "  commands:")}\r\n`);
        term.write(`  ${c("magenta", "<empty>")}${c("gray", "       spawn cybercode version (verify stdio)")}\r\n`);
        term.write(`  ${c("magenta", "clear")}${c("gray", "         clear screen")}\r\n`);
        term.write(`  ${c("magenta", "help")}${c("gray", "          this message")}\r\n`);
        term.write(`  ${c("magenta", "cert")}${c("gray", "          trigger cinematic cert reveal (demo, mock data)")}\r\n`);
        term.write(`  ${c("magenta", "welcome")}${c("gray", "       re-open first-launch modal (no localStorage reset)")}\r\n`);
        term.write(`  ${c("magenta", "wizard")}${c("gray", "        re-run setup wizard (overwrites ~/.cybercode/state)")}\r\n`);
        term.write(`  ${c("magenta", "load-sample")}${c("gray", "   load sg/manip_demos_v3 sample (6,000 frames)")}\r\n`);
        term.write(`  ${c("magenta", "lineage <id>")}${c("gray", "  drill into a frame's lineage (try: lineage demo)")}\r\n`);
        term.write(`  ${c("magenta", "composer")}${c("gray", "      open the visual composer (W5.12 Wow#2)")}\r\n`);
        term.write(`  ${c("magenta", "train <text>")}${c("gray", "  parse NL spec into composer presets (e.g. 'train tactile-heavy holdout 20% user-level')")}\r\n`);
        term.write(`  ${c("magenta", "gap <target>")}${c("gray", "  gap analysis: 'gap openvla bimanual reaching with tactile' → 缺口面板")}\r\n`);
        term.write(`  ${c("magenta", "runs")}${c("gray", "          training runs list + multi-run loss compare + reverse lineage")}\r\n`);
        term.write(`  ${c("magenta", "deploy <model>")}${c("gray", "deploy card · 'deploy openvla' → cost/ETA + Issue → progress bar + cert")}\r\n`);
        term.write(`  ${c("magenta", "failure [id]")}${c("gray", "  investigate a failed rollout · top-10 frames + collector pattern + one-click fix")}\r\n`);
        term.write(`  ${c("magenta", "rollouts")}${c("gray", "      list rollouts · click row → playback view with timeline + failure markers")}\r\n`);
        term.write(`  ${c("magenta", "rollout <id>")}${c("gray", "  playback a specific rollout (e.g. 'rollout rlo_38b2')")}\r\n`);
        term.write(`  ${c("magenta", "worst")}${c("gray", "         list rollouts sorted worst-eval first (W5.17 'show me worst 5')")}\r\n`);
        term.write(`  ${c("magenta", "dashboard")}${c("gray", "     switch to L4 global dashboard tab (CYB-1161)")}\r\n`);
        term.write(`  ${c("magenta", "logs")}${c("gray", "          open ~/.cybercode/logs/YYYY-MM-DD.log in Console.app (CYB-1177)")}\r\n`);
        term.write(`  ${c("magenta", "chat")}${c("gray", "          spawn cybercode chat under PTY · interactive Claude Code (CYB-1172)")}\r\n`);
        term.write(`  ${c("magenta", "<text>")}${c("gray", "        send to running subprocess stdin (one-shot mode)")}\r\n`);
        prompt();
      } else if (cmd === "chat") {
        // CYB-1172: spawn cybercode chat under a real PTY so Claude Code's
        // interactive prompt works. Once spawned, every keystroke goes
        // straight to the PTY (see ptyActive branch in term.onData).
        if (ptyActive) {
          term.write(`\r\n${c("yellow", "chat already running; Ctrl+D to exit first")}\r\n`);
          prompt();
        } else if (subprocessActive) {
          term.write(`\r\n${c("yellow", "another subprocess is running; let it finish")}\r\n`);
          prompt();
        } else {
          setStatus("chat", "ok");
          term.write(`\r\n${c("dim", "$ cybercode chat")}\r\n`);
          // Set ptyActive BEFORE the await so any keystroke arriving
          // mid-spawn diverts to pty_write instead of falling into the
          // line-buffered branch (which would queue the char and replay
          // it after spawn — visibly weird at best, race-y at worst).
          ptyActive = true;
          try {
            // xterm exposes its current viewport via term.cols / term.rows.
            // Falls back to a sane default if the FitAddon hasn't run yet.
            const cols = term.cols || 80;
            const rows = term.rows || 24;
            await invoke("pty_spawn", { args: ["chat"], cols, rows });
            // No prompt() here — Claude Code now owns the screen.
          } catch (err) {
            ptyActive = false;
            term.write(`\r\n${c("red", `[pty spawn err] ${err}`)}\r\n`);
            setStatus("error", "err");
            prompt();
          }
        }
      } else if (cmd === "logs") {
        // CYB-1177: pop Console.app at today's log file.
        try {
          const path = await invoke("open_logs");
          term.write(`\r\n${c("cyan", "  ▰ logs")} ${c("gray", path)}\r\n`);
          term.write(`  ${c("gray", "Console.app opened. Search/filter via [⌘F].")}\r\n`);
        } catch (e) {
          term.write(`\r\n${c("red", "  ERROR")} ${c("gray", String(e))}\r\n`);
        }
        prompt();
      } else if (cmd === "composer") {
        // W5.12 (CYB-1155) — open the visual composer with current dataset.
        const ds = getActiveDataset() || DATAVIZ_MOCK;
        showComposer({
          dataset: ds,
          onChange: (_staged, reason) => {
            // Throttled status line. Composer fires per-drag; we just
            // print a dim line so the user sees the wiring.
            term.write(`\r\n${c("dim", `▰ composer · ${reason}`)}\r\n`);
            prompt();
          },
          onCommit: (staged) => {
            // Save staged dataset + animate Data Health to new mix.
            setActiveDataset(staged);
            activeDataset = staged;
            if (datavizHandle) datavizHandle.setData(staged);
            term.write(`\r\n${c("green", "▰ committed →")} ${c("cyan", `${staged.sources.length} sources · ${staged.total_frames.toLocaleString()} frames · holdout ${Math.round(staged.holdout_pct * 100)}% ${staged.holdout_kind}`)}\r\n`);
            // Auto-trigger cert reveal so committing the mix → certificate is a single gesture.
            const frames = Array.isArray(staged.frames) ? staged.frames : [];
            showCertReveal({
              ...MOCK_CERT,
              frames_total: staged.total_frames,
              collectors_total: staged.sources.reduce((s, x) => s + (x.collectors || 1), 0),
            }, { sampleFrames: frames });
            prompt();
          },
          onClose: () => {
            term.write(`\r\n${c("dim", "[composer closed]")}\r\n`);
            prompt();
          },
        });
      } else if (cmd === "dashboard" || cmd === "d") {
        // W5.18 (CYB-1161) — switch to L4 dashboard tab.
        activateTab("dashboard");
        term.write(`\r\n${c("dim", "[L4 dashboard activated · click cell action or 'terminal' to return]")}\r\n`);
        prompt();
      } else if (cmd === "terminal" || cmd === "t") {
        activateTab("terminal");
        prompt();
      } else if (cmd === "data-health" || cmd === "data" || cmd === "viz") {
        activateTab("data-health");
        prompt();
      } else if (cmd === "rollouts" || cmd === "rollout" || cmd.startsWith("rollout ") || cmd === "worst" || cmd.startsWith("worst ")) {
        // W5.17 (CYB-1160) — rollout playback.
        let arg = null;
        let limit;
        if (cmd.startsWith("rollout ")) arg = cmd.slice("rollout ".length).trim();
        else if (cmd === "worst" || cmd.startsWith("worst ")) {
          arg = "worst";
          // Parse numeric limit: `worst 5` → 5. Per Gemini PR #20:263.
          const m = cmd.match(/^worst\s+(\d+)/);
          if (m) limit = Math.max(1, parseInt(m[1], 10));
        }
        showRollout({
          rolloutId: arg,
          limit,
          onClose: () => {
            term.write(`\r\n${c("dim", "[rollout closed]")}\r\n`);
            prompt();
          },
        });
      } else if (cmd === "failure" || cmd.startsWith("failure ")) {
        // W5.16 (CYB-1159) + CYB-1171: failure storying with real trace_failure
        // MCP call. Pre-fetch samples from the SDK, transform into the
        // top_frames shape failure.js expects, then construct a rollout
        // object with the real samples. On MCP failure, fall back to
        // MOCK_ROLLOUTS lookup (which uses the bad-run mock).
        const text = cmd.replace(/^failure\s*/, "").trim();
        const rolloutId = text || null;
        let mcpRollout = null;
        if (rolloutId) {
          term.write(`\r\n${c("dim", `[trace_failure] calling MCP for ${rolloutId}…`)}\r\n`);
          try {
            const result = await invoke("invoke_mcp_tool", {
              tool: "trace_failure",
              args: { rollout_id: rolloutId, k: 10 },
            });
            const samples = Array.isArray(result.samples) ? result.samples : [];
            term.write(`${c("green", "  ▰ traced")} ${c("gray", `${samples.length} similar samples`)}\r\n`);
            // trace_failure returns {frame_id, similarity, collector_id}.
            // failure.js expects {frame_id, influence, modality, collector_warn}.
            // Map similarity → influence; collector_id → collector_warn (so
            // the same-collector pattern detector still fires).
            mcpRollout = {
              id: rolloutId,
              run_id: "run_mcp_synth",
              eval: 0,
              failure_summary: result.note
                ? `trace_failure: ${samples.length} samples · ${result.note}`
                : `trace_failure: ${samples.length} similar training samples`,
              mcp_samples: samples.map((s) => ({
                frame_id: s.frame_id,
                influence: typeof s.similarity === "number" ? s.similarity : 0,
                modality: "rgb",
                collector_warn: s.collector_id || null,
              })),
            };
          } catch (err) {
            term.write(`${c("red", `  [mcp err] ${err}`)}\r\n`);
            term.write(`${c("dim", "  falling back to MOCK_ROLLOUTS")}\r\n`);
          }
        }
        showFailure({
          rollout: mcpRollout || rolloutId,
          fromMock: !mcpRollout,
          onExcludeCollector: (collector) => {
            // Filter sources + frames[] whose collector matches; recompute
            // aggregates via shared helper (per Gemini PR #19:270 + :291).
            // newDs.frames was previously left stale — fixed here.
            const ds = getActiveDataset() || DATAVIZ_MOCK;
            const newDs = JSON.parse(JSON.stringify(ds));
            const before = newDs.sources.length;
            newDs.sources = newDs.sources.filter((s) => s.collector !== collector);
            const removed = before - newDs.sources.length;
            // Also drop frames whose source's collector matched (or whose
            // direct collector field matches). Keeps lineage chips honest.
            if (Array.isArray(newDs.frames)) {
              newDs.frames = newDs.frames.filter((f) => {
                if (!f) return false;
                const direct = f.collector === collector;
                const viaSource = f.source && f.source.collector === collector;
                return !direct && !viaSource;
              });
            }
            recomputeAggregates(newDs);

            setActiveDataset(newDs);
            activeDataset = newDs;
            if (datavizHandle) datavizHandle.setData(newDs);
            term.write(`\r\n${c("green", "▰ excluded")} ${c("amber", collector)} ${c("gray", `· removed ${removed} source(s) · ${newDs.sources.length} remaining · ${newDs.total_frames.toLocaleString()} frames`)}\r\n`);
            term.write(`  ${c("dim", "▰ re-validating ...")}\r\n`);
            // Trigger cert reveal with the freshly-staged dataset
            setTimeout(() => {
              showCertReveal({
                ...MOCK_CERT,
                certificate_id: "cert_" + Math.random().toString(16).slice(2, 18),
                frames_total: newDs.total_frames,
                collectors_total: newDs.sources.reduce((s, x) => s + (x.collectors || 1), 0),
                ablation_summary: {
                  modality:   8.2,
                  volume:     5.6,
                  user_level: 3.1,
                  recovery:  19.4,           // synthetic eval recovery metric
                },
              });
            }, 600);
          },
          onClose: () => {
            term.write(`\r\n${c("dim", "[failure closed]")}\r\n`);
            prompt();
          },
        });
      } else if (cmd === "deploy" || cmd.startsWith("deploy ")) {
        // W5.15 (CYB-1158) — deploy card.
        const text = cmd.replace(/^deploy\s*/, "").trim();
        const parsed = parseModel(text);
        if (!parsed) {
          term.write(`\r\n${c("yellow", "[deploy]")} ${c("gray", "no model recognized — try 'deploy openvla' / 'deploy pi-zero' / 'deploy rt-2' / 'deploy octo'")}\r\n`);
          prompt();
        } else {
          const ds = getActiveDataset() || DATAVIZ_MOCK;
          const estimate = estimateDeploy(parsed.profile, ds);
          term.write(`\r\n${c("magenta", "▰ deploy card →")} ${c("cyan", parsed.profile.name)} ${c("gray", `· $${estimate.cost_usd.toFixed(0)} · ${estimate.duration_h.toFixed(1)}h on ${parsed.profile.hardware}`)}\r\n`);
          showDeployCard({
            model: parsed.model,
            profile: parsed.profile,
            estimate,
            dataset: ds,
            onLaunch: (result) => {
              term.write(`\r\n${c("green", "✓ deployed")} ${c("cyan", result.model)} ${c("gray", `· final eval ${result.final_eval.toFixed(2)} · cert ${result.cert_id}`)}\r\n`);
            },
            onClose: () => {
              term.write(`\r\n${c("dim", "[deploy card closed]")}\r\n`);
              prompt();
            },
          });
        }
      } else if (cmd === "runs") {
        // W5.14 (CYB-1157) + CYB-1171: scan ~/.cybercode/runs/*.json
        // for real training-run records; fall back to MOCK_RUNS when
        // the directory is empty (v0.1 users haven't trained yet) or
        // when the Rust scan errors.
        let realRuns = null;
        try {
          const arr = await invoke("list_runs");
          if (Array.isArray(arr) && arr.length > 0) {
            realRuns = arr;
            term.write(`\r\n${c("green", "▰ runs")} ${c("gray", `· ${arr.length} loaded from ~/.cybercode/runs/`)}\r\n`);
          }
        } catch (err) {
          term.write(`\r\n${c("red", `[runs scan err] ${err}`)}\r\n`);
        }
        showRuns({
          runs: realRuns || MOCK_RUNS,
          fromMock: !realRuns,
          onTraceFrame: (frameId) => {
            // Build a synthetic lineage for the clicked frame. Look in the
            // active dataset first; fall back to MOCK_LINEAGE.
            const ds = getActiveDataset();
            let frameData = null;
            if (ds && Array.isArray(ds.frames)) {
              frameData = ds.frames.find((f) => f && f.frame_id === frameId);
            }
            if (!frameData) frameData = { ...MOCK_LINEAGE, frame_id: frameId };
            showLineage(frameData);
          },
          onClose: () => {
            term.write(`\r\n${c("dim", "[runs closed]")}\r\n`);
            prompt();
          },
        });
      } else if (cmd === "gap" || cmd.startsWith("gap ")) {
        // W5.13 (CYB-1156) + CYB-1171: gap analysis. `gap <target spec>`.
        const text = cmd.replace(/^gap\s*/, "").trim();
        const target = parseTarget(text);
        if (!target) {
          term.write(`\r\n${c("yellow", "[gap]")} ${c("gray", "no recognizable target — try 'gap openvla bimanual reaching with tactile'")}\r\n`);
          prompt();
        } else {
          const ds = getActiveDataset() || DATAVIZ_MOCK;
          term.write(`\r\n${c("magenta", "▰ target →")} ${c("cyan", target.family_name)} ${c("gray", `(parsed: ${target.raw})`)}\r\n`);
          // CYB-1171: try the real catalog from `cybercode catalog list`
          // first; fall back to MOCK_CATALOG when the SDK has no
          // ~/.cybercode/catalog/*.json files yet (which is the v0.1
          // default — fresh installs ship with zero catalog).
          let realCatalog = null;
          try {
            const arr = await invoke("list_catalog");
            if (Array.isArray(arr) && arr.length > 0) {
              realCatalog = arr;
              term.write(`${c("green", "▰ catalog")} ${c("gray", `· ${arr.length} entries from ~/.cybercode/catalog/`)}\r\n`);
            }
          } catch (err) {
            term.write(`${c("red", `  [catalog err] ${err}`)}\r\n`);
            term.write(`${c("dim", "  falling back to MOCK_CATALOG")}\r\n`);
          }
          showGapAnalysis({
            target,
            dataset: ds,
            catalog: realCatalog,
            fromMock: !realCatalog,
            onAddSource: (src) => {
              // Append + recompute via shared helper (per Gemini PR #16:295).
              const newDs = JSON.parse(JSON.stringify(ds));
              newDs.sources.push({
                name: src.name,
                weight: 0,
                frames: src.frames,
                jurisdiction: src.jurisdiction,
                collectors: src.collectors,
                modalities: src.modalities,
                format: "catalog",
              });
              recomputeAggregates(newDs);
              setActiveDataset(newDs);
              activeDataset = newDs;
              if (datavizHandle) datavizHandle.setData(newDs);
              term.write(`\r\n${c("green", "▰ added")} ${c("cyan", src.name)} ${c("gray", `· ${src.frames.toLocaleString()} frames · now ${newDs.sources.length} sources`)}\r\n`);
            },
            onClose: () => {
              term.write(`\r\n${c("dim", "[gap closed]")}\r\n`);
              prompt();
            },
          });
        }
      } else if (cmd === "train" || cmd.startsWith("train ")) {
        // W5.12 chat parser. Opens composer if not already open, then
        // applies the parsed preset.
        const text = cmd.replace(/^train\s*/, "");
        const preset = parseTrainSpec(text);
        if (!preset) {
          term.write(`\r\n${c("yellow", "[train]")} ${c("gray", "no recognizable spec — try 'train tactile-heavy holdout 20% user-level'")}\r\n`);
          prompt();
        } else {
          // Open composer first (no-op if already open via applyPresetToComposer)
          const ds = getActiveDataset() || DATAVIZ_MOCK;
          if (!applyPresetToComposer(preset)) {
            showComposer({
              dataset: ds,
              onChange: (_s, reason) => {
                term.write(`\r\n${c("dim", `▰ composer · ${reason}`)}\r\n`);
                prompt();
              },
              onCommit: (staged) => {
                setActiveDataset(staged);
                activeDataset = staged;
                if (datavizHandle) datavizHandle.setData(staged);
                term.write(`\r\n${c("green", "▰ committed →")} ${c("cyan", `${staged.sources.length} sources · ${staged.total_frames.toLocaleString()} frames`)}\r\n`);
                prompt();
              },
              onClose: () => prompt(),
            });
            // Apply preset after the panel renders
            setTimeout(() => applyPresetToComposer(preset), 320);
          }
          term.write(`\r\n${c("magenta", "▰ parsed →")} ${c("cyan", preset._reason)}\r\n`);
          prompt();
        }
      } else if (cmd === "wizard" || cmd === "setup") {
        // Manual re-run with force=true so it shows even if config exists.
        runWizard({
          force: true,
          onComplete: () => {
            term.write(`\r\n${c("green", "▰ setup updated")}\r\n`);
            prompt();
          },
          onCancel: (err) => {
            term.write(`\r\n${c("yellow", `[wizard cancelled] ${err && err.message || err || ""}`)}\r\n`);
            prompt();
          },
        });
      } else if (cmd === "lineage" || cmd === "trace" || cmd.startsWith("lineage ") || cmd.startsWith("trace ")) {
        // W5.8 + CYB-1171 lineage drill-down. Args:
        //   lineage          → MOCK_LINEAGE demo (no MCP call, instant)
        //   lineage demo     → MOCK_LINEAGE demo
        //   lineage <id>     → call MCP trace_frame(frame_id); fall back
        //                       to active-dataset frames[]; else mock.
        const parts = cmd.split(/\s+/);
        const arg = parts[1] || "demo";
        let frameData = null;
        let fromMock = true;

        if (arg !== "demo") {
          // Try the real SDK call first. Fall back through dataset
          // frames[], then mock — tiered fallback so a slow MCP call
          // never breaks the UX (terminal logs the failure).
          term.write(`\r\n${c("dim", `[trace_frame] calling MCP for ${arg}…`)}\r\n`);
          try {
            const result = await invoke("invoke_mcp_tool", {
              tool: "trace_frame",
              args: { frame_id: arg },
            });
            // trace_frame returns a flat dict; merge with MOCK_LINEAGE
            // shape so the renderer's expected fields (worker chain,
            // jurisdictions, etc) are populated.
            frameData = { ...MOCK_LINEAGE, ...result, frame_id: arg };
            fromMock = false;
            term.write(`${c("green", "  ▰ traced")} ${c("gray", `${result.processed_by ? result.processed_by.length : 0} worker steps`)}\r\n`);
          } catch (err) {
            term.write(`${c("red", `  [mcp err] ${err}`)}\r\n`);
            term.write(`${c("dim", "  falling back to active-dataset frames[] then MOCK")}\r\n`);
          }
        }

        if (!frameData) {
          const ds = getActiveDataset();
          if (ds && Array.isArray(ds.frames) && arg !== "demo") {
            // W5.11 (CYB-1165): null-safe optional chain — a malformed
            // frame entry without frame_id won't crash the find loop.
            // Resolves Gemini PR #9:207.
            frameData = ds.frames.find((f) => {
              const id = f && f.frame_id;
              return typeof id === "string" && (id === arg || id.endsWith(arg));
            }) || null;
          }
          if (!frameData) {
            if (arg !== "demo") {
              term.write(`${c("yellow", `[lineage] no frame matching '${arg}' — showing demo`)}\r\n`);
            }
            frameData = MOCK_LINEAGE;
          }
        }
        showLineage(frameData, { fromMock });
        prompt();
      } else if (cmd === "welcome") {
        // W5.10 — manually re-open the welcome modal for demo/replay. We
        // don't clear localStorage here; first-run flag stays "done". On
        // [skip] inside this re-shown modal we just close, no banner re-print.
        showWelcomeModal({
          onLoad: async (sampleData) => {
            await runFirstLaunchSequence(sampleData);
            prompt();
          },
          onSkip: () => {
            term.write(`\r\n${c("dim", "[skip] welcome modal closed")}\r\n`);
            prompt();
          },
        });
      } else if (cmd === "load-sample" || cmd === "load") {
        // W5.10 manual trigger — also runs the welcome-flow streaming log
        // + chart animation, just without the modal.
        try {
          const resp = await fetch("samples/sg-manip-v3.json");
          if (!resp.ok) throw new Error(`fetch failed: ${resp.status}`);
          const data = await resp.json();
          markFirstRunDone();
          await runFirstLaunchSequence(data);
        } catch (err) {
          term.write(`\r\n${c("red", `[load-sample err] ${err.message}`)}\r\n`);
        }
        prompt();
      } else if (cmd === "cert" || cmd === "issue-cert") {
        // CYB-1171 W5.7+: real validate_mix MCP call with mock fallback.
        // - Active dataset provides sample frames for the post-reveal
        //   lineage drill chips (W5.8 wiring).
        // - Manifest skeleton uses the loaded sample's source so the real
        //   SDK call gets non-trivial input. Composer (W5.12) will replace
        //   this with the user's actual mix once that panel writes back.
        const ds2 = getActiveDataset();
        const frames = ds2 && Array.isArray(ds2.frames) ? ds2.frames : [];
        const manifest = {
          sources: [{ path: "sg/manip_demos_v3", weight: 1.0 }],
          alpha: 0.43,
          holdout_ratio: 0.2,
          holdout_seed: 42,
        };
        term.write(`\r\n${c("dim", "[validate_mix] calling MCP tool…")}\r\n`);
        let realCert = null;
        try {
          realCert = await invoke("invoke_mcp_tool", {
            tool: "validate_mix",
            args: { manifest, architecture: "openvla" },
          });
        } catch (err) {
          term.write(`${c("red", `  [mcp err] ${err}`)}\r\n`);
          term.write(`${c("dim", "  falling back to MOCK_CERT (UI still demos cleanly)")}\r\n`);
        }
        const certToShow = realCert
          ? { ...realCert, architecture: realCert.architecture || "openvla" }
          : { ...MOCK_CERT };
        if (realCert) {
          term.write(`${c("green", "  ▰ cert issued")} ${c("gray", realCert.certificate_id || "(no id)")}\r\n`);
        }
        showCertReveal(certToShow, { sampleFrames: frames, fromMock: !realCert });
        prompt();
      } else {
        // Send to subprocess stdin
        term.write("\r\n");
        try {
          await invoke("send_input", { text: cmd });
        } catch (err) {
          term.write(`${c("red", `[send err] ${err}`)}\r\n`);
        }
        prompt();
      }
    } else if (ch === "\x7f") {
      // Backspace
      if (lineBuffer.length > 0) {
        lineBuffer = lineBuffer.slice(0, -1);
        term.write("\b \b");
      }
    } else if (ch >= " " && ch <= "~") {
      // Printable ASCII
      lineBuffer += ch;
      term.write(ch);
    } else if (ch.charCodeAt(0) > 127) {
      // Pass through utf-8 characters (CJK, etc.)
      lineBuffer += ch;
      term.write(ch);
    }
    // Ignore other control chars for v0.1
  }
});

// ─── Tabs (Terminal ↔ Data Health) ────────────────────────────────────────
const tabs = document.querySelectorAll(".tab");
const panels = {
  "terminal":    document.getElementById("panel-terminal"),
  "data-health": document.getElementById("panel-data-health"),
  "data-layers": document.getElementById("panel-data-layers"),
  "dashboard":   document.getElementById("panel-dashboard"),
};

// W5.18 dashboard lifecycle — mounts on first activation of L4 tab. Re-
// mounts on subsequent visits so numbers reflect current state.
let dashboardHandle = null;
let dashboardWired = false;   // event listener attached once per host element
function ensureDashboardMounted() {
  const host = document.getElementById("dashboard-host");
  if (!host) return null;
  // Always remount so the cells reflect the latest activeDataset / runs.
  if (dashboardHandle && dashboardHandle.dispose) dashboardHandle.dispose();
  dashboardHandle = mountDashboard(host, { dataset: activeDataset });
  // Wire once — host element persists across remounts; listener should NOT
  // accumulate. mountDashboard re-renders children, listener on host stays.
  if (!dashboardWired) {
    host.addEventListener("dashboard-action", (e) => {
      const cmd = e.detail && e.detail.cmd;
      if (cmd) handleDashboardAction(cmd);
    });
    dashboardWired = true;
  }
  return dashboardHandle;
}

// Direct dispatch from L4 dashboard quick-action cells. Switches to the
// terminal tab + opens the appropriate side panel without going through
// the onData parser (xterm has no public "type these chars" API).
function handleDashboardAction(cmd) {
  activateTab("terminal");
  term.write(`\r\n${c("dim", "[from L4 dashboard]")} ${c("magenta", cmd)}\r\n`);
  const ds = getActiveDataset() || DATAVIZ_MOCK;
  if (cmd === "composer") {
    showComposer({
      dataset: ds,
      onChange: (_s, reason) => { term.write(`\r\n${c("dim", `▰ composer · ${reason}`)}\r\n`); prompt(); },
      onCommit: (staged) => {
        setActiveDataset(staged); activeDataset = staged;
        if (datavizHandle) datavizHandle.setData(staged);
        term.write(`\r\n${c("green", "▰ committed")}\r\n`);
        showCertReveal({ ...MOCK_CERT, frames_total: staged.total_frames }, { sampleFrames: staged.frames || [] });
        prompt();
      },
      onClose: () => prompt(),
    });
  } else if (cmd.startsWith("gap ")) {
    const target = parseTarget(cmd.slice(4));
    if (target) {
      showGapAnalysis({ target, dataset: ds, onAddSource: () => {}, onClose: () => prompt() });
    } else { prompt(); }
  } else if (cmd === "runs") {
    showRuns({ runs: MOCK_RUNS, onTraceFrame: (id) => showLineage({ ...MOCK_LINEAGE, frame_id: id }), onClose: () => prompt() });
  } else if (cmd === "rollouts") {
    showRollout({ onClose: () => prompt() });
  } else if (cmd === "failure") {
    showFailure({ onExcludeCollector: () => {}, onClose: () => prompt() });
  } else if (cmd.startsWith("deploy ")) {
    const parsed = parseModel(cmd.slice(7));
    if (parsed) {
      const est = estimateDeploy(parsed.profile, ds);
      showDeployCard({ model: parsed.model, profile: parsed.profile, estimate: est, dataset: ds,
        onLaunch: () => {}, onClose: () => prompt() });
    } else { prompt(); }
  } else {
    prompt();
  }
}

// dataviz lifecycle: mounted once on first activation of data-health (or
// when the welcome modal force-mounts it for the W1 animate-in). Subsequent
// data swaps go through datavizHandle.setData() — no remount, ECharts
// tween animations stay smooth.
//
// W5.11 (CYB-1165) note: datavizHandle.cleanup is intentionally NEVER
// called in v0.1 — the Data Health tab lives for the whole app lifetime
// and there is no tear-down path. cleanup() is exported anyway so future
// tab-close / window-close paths can use it. Resolves Gemini PR #6:205.
let datavizHandle = null;
let activeDataset = getActiveDataset() || DATAVIZ_MOCK;

function ensureDatavizMounted({ animateIn = false } = {}) {
  if (datavizHandle) return datavizHandle;
  datavizHandle = mountDataviz(panels["data-health"], {
    data: activeDataset,
    animateIn,
  });
  return datavizHandle;
}

// data-layers lifecycle (CYB-1240 · 层次感视图). Pure HTML/SVG render — no
// ECharts instances or resize listeners to track. Remount on each visit so
// the 4 layers reflect current state once W6.x wires live FastCycle data.
let dataLayersHandle = null;
function ensureDataLayersMounted() {
  const host = document.getElementById("data-layers-host");
  if (!host) return null;
  if (dataLayersHandle && dataLayersHandle.dispose) dataLayersHandle.dispose();
  dataLayersHandle = mountDataLayers(host);
  return dataLayersHandle;
}

function activateTab(name, mountOpts = {}) {
  tabs.forEach((t) => {
    const active = t.dataset.panel === name;
    t.classList.toggle("active", active);
    t.setAttribute("aria-selected", active ? "true" : "false");
  });
  Object.entries(panels).forEach(([key, el]) => {
    el.hidden = key !== name;
    el.classList.toggle("active", key === name);
  });
  if (name === "data-health") {
    ensureDatavizMounted(mountOpts);
  }
  if (name === "data-layers") {
    ensureDataLayersMounted();
  }
  if (name === "dashboard") {
    ensureDashboardMounted();
  }
  if (name === "terminal") {
    term.focus();
  }
}

tabs.forEach((t) => {
  t.addEventListener("click", () => activateTab(t.dataset.panel));
});

// ─── W5.10b drag-drop ingest (CYB-1154 · VISION §3 USABLE U1) ──────────────
//
// Drop .parquet / .mcap / .jsonl onto the window → sniff → append to the
// active dataset's sources[] → live-refresh the Data Health charts +
// stream confirmation to terminal. Bypasses the welcome modal entirely
// for power users who already have data on disk.
//
// First drop auto-loads MOCK as the base mix (so weights have something
// to renormalize against); subsequent drops just append + renormalize.
async function handleDroppedFiles(paths) {
  const now = new Date().toISOString().slice(0, 10);
  let ds = getActiveDataset();
  if (!ds || !Array.isArray(ds.sources)) {
    ds = JSON.parse(JSON.stringify(DATAVIZ_MOCK));
    ds.id = `local:dragdrop-${now}`;
    ds.name = "local mix";
    ds.jurisdiction_origin = "local";
    ds.frames = [];
  }

  term.write(`\r\n`);
  term.writeln(`  ${c("dim", "$")} ${c("cyan", "cybercode import")} ${c("magenta", `${paths.length} file${paths.length === 1 ? "" : "s"}`)}`);

  let added = 0;
  let localFramesAdded = 0;
  for (const p of paths) {
    // v0.1.x sweep · PR #12:393 — call Rust file_size for real bytes
    // instead of falling through to per-format defaults. Sniff still
    // works if stat fails (e.g. transient permissions); we just lose
    // size-accuracy and the format default kicks in.
    let sizeBytes = null;
    try {
      sizeBytes = await invoke("file_size", { path: p });
    } catch (err) {
      // non-fatal — sniffFile falls back to per-format defaults
      term.writeln(`  ${c("dim", "▰ stat skipped")} ${c("gray", `(${err})`)}`);
    }
    const sniffed = sniffFile(p, sizeBytes);
    if (!sniffed) {
      term.writeln(`  ${c("yellow", "▰ skip")} ${c("gray", p)} ${c("dim", "(unsupported ext · need .parquet/.mcap/.jsonl)")}`);
      continue;
    }
    ds.sources.push(sniffed);
    added++;
    localFramesAdded += sniffed.frames;
    term.writeln(
      `  ${c("magenta", "▰")} ${c("cyan", sniffed.name.padEnd(40).slice(0, 40))} ` +
      `${c("yellow", String(sniffed.frames).padStart(5))} frames  ` +
      `${c("gray", `· ${sniffed.format} · ${sniffed.modalities.join("+")}`)}`,
    );
  }

  if (!added) {
    prompt();
    return;
  }

  // Renormalize + recompute via shared helper (per Gemini sweep · DRY).
  recomputeAggregates(ds);

  // v0.1.x sweep · PR #12:437 — quality aggregate must reflect that the
  // newly-ingested local files are NOT yet validated. We add their frame
  // count to a new "unverified" bucket and renormalize all pcts so the
  // Data Health donut adds to 100%. Existing pre-validated buckets keep
  // their absolute counts.
  if (localFramesAdded > 0) {
    const existing = (ds.quality || []).filter((q) => q.name !== "unverified");
    let unverifiedRow = (ds.quality || []).find((q) => q.name === "unverified");
    const prevUnverifiedCount = unverifiedRow ? unverifiedRow.count : 0;
    ds.quality = [
      ...existing,
      { name: "unverified", count: prevUnverifiedCount + localFramesAdded, pct: 0 },
    ].map((q) => ({ ...q, pct: q.count / ds.total_frames }));
  }

  setActiveDataset(ds);
  activeDataset = ds;

  term.writeln("");
  term.writeln(
    `  ${c("green", "▰ ingested")} ${c("cyan", String(added))} ${c("gray", "new source(s) · total")} ` +
    `${c("cyan", String(ds.total_frames.toLocaleString()))} ${c("gray", "frames across")} ` +
    `${c("cyan", String(ds.sources.length))} ${c("gray", "sources")}`,
  );
  term.writeln(`  ${c("dim", ">> switching to Data Health tab ...")}`);

  // Animate charts to the new state
  if (datavizHandle) {
    activateTab("data-health");
    datavizHandle.setData(ds);
  } else {
    activateTab("data-health", { animateIn: true });
  }

  prompt();
}

setupDropZone({
  onDrop: handleDroppedFiles,
}).catch((err) => console.warn("drop-zone setup failed:", err));

// ─── W5.10 first-launch · W1 wow moment ───────────────────────────────────
//
// After matrix rain completes, if first-run we show the welcome modal. On
// [Load sample] we stream a fake-ops log into the terminal (so the user
// sees "real" activity), then flip to Data Health and animate the 4 charts
// in from zero. End-to-end target: <30 seconds from .dmg open to live data.
//
// "skipped" path: modal closes, terminal banner prints as normal, Data
// Health remains MOCK-backed (still useful, just labeled).
async function runFirstLaunchSequence(sampleData) {
  setActiveDataset(sampleData);
  activeDataset = sampleData;

  const totalFrames = sampleData.total_frames || 6000;
  const sources = sampleData.sources || [];
  const modalities = sampleData.modalities || [];
  const jurisdictions = sampleData.jurisdictions || [];
  const quality = sampleData.quality || [];

  setStatus("loading", "ok");

  function w(line) { term.writeln(line); }
  function delay(ms) { return new Promise((r) => setTimeout(r, ms)); }

  w("");
  w(`  ${c("dim", "$")} ${c("cyan", "cybercode load sample")} ${c("magenta", sampleData.name || "sg/manip_demos_v3")}`);
  w("");
  await delay(220);

  w(`  ${c("magenta", "▰")} ${c("gray", "scanning manifest")} ${c("dim", "··· ")}${c("green", "ok")}  ${c("dim", sampleData.id || "sample:sg-manip-v3")}`);
  await delay(180);
  w(`  ${c("magenta", "▰")} ${c("gray", "jurisdiction origin")} ${c("dim", "··· ")}${c("cyan", (sampleData.jurisdiction_origin || "sg").toUpperCase())}`);
  await delay(160);
  w("");

  w(`  ${c("pink", ">>")} ${c("cyan", "sources")} (${sources.length})`);
  for (const s of sources) {
    const pct = (s.weight * 100).toFixed(0);
    const frames = s.frames.toLocaleString();
    w(`     ${c("magenta", "▰")} ${c("cyan", s.name.padEnd(28))} ${c("yellow", pct + "%")} ${c("gray", `· ${frames} frames · ${s.jurisdiction}`)}`);
    await delay(140);
  }
  w("");

  w(`  ${c("pink", ">>")} ${c("cyan", "modalities")} (${modalities.length})`);
  const modLine = modalities
    .map((m) => {
      const pct = (m.coverage * 100).toFixed(0);
      const col = m.coverage >= 0.8 ? "green" : m.coverage >= 0.5 ? "yellow" : "magenta";
      return `${c(col, m.name)}${c("gray", `(${pct}%)`)}`;
    })
    .join(c("gray", " · "));
  w(`     ${modLine}`);
  await delay(220);
  w("");

  w(`  ${c("pink", ">>")} ${c("cyan", "jurisdictions")}`);
  for (const j of jurisdictions) {
    const pct = (j.pct * 100).toFixed(0);
    w(`     ${c("magenta", "▰")} ${c("cyan", j.name.toUpperCase().padEnd(4))} ${c("yellow", pct + "%")}  ${c("gray", `· ${j.frames.toLocaleString()} frames`)}`);
    await delay(120);
  }
  w("");

  w(`  ${c("pink", ">>")} ${c("cyan", "quality flags")}`);
  for (const q of quality) {
    const pct = (q.pct * 100).toFixed(1);
    const col = q.name === "passed" ? "green" : q.name === "borderline" ? "yellow" : "red";
    w(`     ${c(col, q.name.padEnd(14))} ${c("yellow", pct + "%")}  ${c("gray", `· ${q.count.toLocaleString()} frames`)}`);
    await delay(120);
  }
  w("");

  w(`  ${c("green", "▰ ready ·")} ${c("cyan", totalFrames.toLocaleString())} ${c("gray", "frames loaded · lineage_root")} ${c("magenta", sampleData.lineage_root || "—")}`);
  w(`  ${c("dim", ">> opening Data Health tab in 600ms ...")}`);
  await delay(600);

  // Switch to Data Health. Two paths:
  //   (a) dataviz not yet mounted → activateTab passes animateIn so
  //       mountDataviz paints zeros → 80ms → real, driving ECharts tween.
  //   (b) dataviz already mounted (user clicked the tab before loading) →
  //       drive the same tween via setData() manually.
  if (datavizHandle) {
    activateTab("data-health");
    // W5.11: reuse exported zeroState instead of hand-rolling it here
    // (Gemini PR #8:388). One source of truth for the zero shape.
    datavizHandle.setData(zeroState(sampleData));
    setTimeout(() => datavizHandle.setData(sampleData), 80);
  } else {
    activateTab("data-health", { animateIn: true });
  }

  setStatus("online", "ok");
}

// ─── Init ─────────────────────────────────────────────────────────────────
setStatus("offline");

// Boot sequence: matrix rain for 1.5s → fade → (welcome modal | banner) →
// focus terminal. In non-cinematic mode (?nofx=1) skip rain; in
// ?firstrun=1 force the welcome flow regardless of localStorage.
const params = new URLSearchParams(location.search);
const skipRain = params.has("nofx");
const forceFirstRun = params.has("firstrun");
const rainCanvas = document.getElementById("matrix-rain");

function afterBoot() {
  // W5.5 wizard runs FIRST on first launch — gates the welcome modal.
  // runWizard() short-circuits if ~/.cybercode/state/config.toml exists,
  // so this is also safe on every subsequent launch.
  writeBanner();
  runWizard({
    onComplete: () => {
      // Wizard done (or skipped because already-configured) → welcome
      // modal for sample-load (W1 wow moment) if first run.
      if (forceFirstRun || isFirstRun()) {
        showWelcomeModal({
          onLoad: async (sampleData) => {
            markFirstRunDone();
            await runFirstLaunchSequence(sampleData);
            prompt();
          },
          onSkip: () => {
            markFirstRunDone();
            term.writeln("");
            term.writeln(`  ${c("dim", "[skip]")} ${c("gray", "no sample loaded — type")} ${c("magenta", "load-sample")} ${c("gray", "any time")}`);
            prompt();
          },
        });
      }
    },
    onCancel: (err) => {
      term.writeln("");
      term.writeln(`  ${c("yellow", "[wizard cancelled]")} ${c("gray", String(err && err.message || err || ""))}`);
      term.writeln(`  ${c("gray", "type")} ${c("magenta", "wizard")} ${c("gray", "to retry setup")}`);
      prompt();
    },
  });
  term.focus();
}

if (skipRain || !rainCanvas) {
  afterBoot();
} else {
  // Suppress title-bar / tab-bar / main panel during rain so the canvas
  // owns the screen — UI text won't bleed through and clutter the rain
  // (W5.10.3). Remove .booting just before rain begins its fadeOut so the
  // UI's 700ms opacity transition crossfades with the 400ms rain fade,
  // producing a brief intentional depth-overlap, then settling clean.
  //
  // W5.11 (CYB-1165) note: we intentionally drop the cancel handle
  // startRain returns — the rain finishes by its own duration timer
  // (1500ms) and self-cleans the resize listener in its fade-out path
  // (rain.js). No leak; no early-cancel needed in v0.1.
  // Resolves Gemini PR #6:229.
  document.body.classList.add("booting");
  startRain(rainCanvas, {
    duration: 1500,
    fadeOutMs: 400,
    onComplete: afterBoot,
    onFadeStart: () => document.body.classList.remove("booting"),
  });
}
