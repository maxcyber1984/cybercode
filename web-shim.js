// Cyber Code · web-demo Tauri shim
//
// Loaded as a CLASSIC <script> BEFORE main.js (an ES module, deferred), so it
// runs first and defines window.__TAURI__. This lets the full desktop App UI
// run in a plain browser (e.g. public GitHub Pages) with mock data and NO Rust
// backend — for "click around the interface" demos.
//
// Real Tauri injects window.__TAURI__ itself, so when bundled in the .app this
// shim no-ops (guard below). It only activates in the browser.
//
// What it stubs:
//   - core.invoke(cmd, args)  → mock result per command (Promise)
//   - event.listen(name, cb)  → registers cb; returns an unlisten fn (Promise)
// Plus a tiny scripted terminal session so the TERMINAL tab feels alive.

(function () {
  if (window.__TAURI__) return; // real Tauri present → don't override

  // event-name → Set<callback>
  const listeners = new Map();
  function emit(name, payload) {
    const cbs = listeners.get(name);
    if (!cbs) return;
    for (const cb of cbs) {
      try { cb({ payload, event: name, id: 0 }); } catch (e) { console.warn("shim emit", name, e); }
    }
  }

  async function listen(name, cb) {
    if (!listeners.has(name)) listeners.set(name, new Set());
    listeners.get(name).add(cb);
    return () => listeners.get(name)?.delete(cb);
  }

  // Scripted demo so `Enter` (cybercode version) and `chat` show output
  // instead of a dead prompt. Delays mimic a real subprocess.
  function scriptVersion() {
    setTimeout(() => emit("cybercode-out", "Cyber Code v0.1.0  ·  web demo (mock backend)"), 120);
    setTimeout(() => emit("cybercode-out", "cyberorigin SDK 0.1.x · MCP tools: compose / validate / trace_frame / trace_failure / verify_certificate"), 260);
    setTimeout(() => emit("cybercode-exit", 0), 420);
  }
  function scriptChat() {
    const lines = [
      "\r\n\x1b[36m▰ cybercode chat\x1b[0m \x1b[90m(web demo — no live Claude Code)\x1b[0m\r\n",
      "\x1b[90m这是浏览器演示版：可视化面板可点，实时对话/训练请装桌面 App 或 CLI。\x1b[0m\r\n",
      "\x1b[35m试试上方标签页：\x1b[0m DATA HEALTH · DATA LAYERS · L4 DASHBOARD\r\n",
    ];
    lines.forEach((l, i) => setTimeout(() => emit("pty-out", l), 150 + i * 180));
  }

  // command → mock response. Unknown commands resolve to null (benign).
  const HANDLERS = {
    // Terminal / subprocess — return null but drive scripted output via events.
    start_cybercode: (args) => {
      const a = (args && args.args) || [];
      if (a.includes("version") || a.length === 0) scriptVersion();
      else scriptVersion();
      return null;
    },
    pty_spawn: () => { scriptChat(); return null; },
    pty_write: () => null,
    pty_resize: () => null,
    pty_kill: () => null,
    send_input: () => null,
    cybercode_reset_state: () => null,
    open_logs: () => "~/.cybercode/log/cybercode-demo.log",
    file_size: () => 0,
    // Data fetches — return [] so main.js falls back to its bundled MOCK_* data
    // (gives the panels rich demo content + a [mock fallback] badge).
    list_runs: () => [],
    list_catalog: () => [],
    // Generic MCP tool call — return a benign demo payload.
    invoke_mcp_tool: (args) => ({
      ok: true,
      demo: true,
      tool: (args && args.tool) || "unknown",
      note: "web demo — install the desktop App or CLI for live MCP results",
    }),
  };

  async function invoke(cmd, args) {
    const h = HANDLERS[cmd];
    if (h) return h(args);
    return null;
  }

  window.__TAURI__ = {
    core: { invoke },
    event: { listen },
    _webDemo: true,
  };

  // Flag for any UI that wants to show a "demo" affordance.
  window.__CYBERCODE_WEB_DEMO__ = true;
})();
