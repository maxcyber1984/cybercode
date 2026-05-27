// Cyber Code · W5.10b drag-drop ingest (CYB-1154 · VISION §3 USABLE U1)
//
// Drag .parquet / .mcap / .jsonl onto the window → auto-detect schema →
// append to active dataset's sources[] → live-refresh Data Health charts +
// stream confirmation to terminal. No more `co.source("path")` strings.
//
// v0.1 sniffer is extension-based + mock metadata (frame count from file
// size heuristic, modalities from extension defaults). v0.2 will swap to
// real pyarrow / mcap sniff via cybercode subprocess.

const KNOWN_EXTS = new Set(["parquet", "mcap", "jsonl"]);

// Modality defaults per extension. parquet/jsonl tend to be tabular,
// mcap is robot-stack multi-modal. v0.2 replaces with real inspection.
const DEFAULT_MODALITIES = {
  parquet: ["rgb", "joint_state"],
  mcap:    ["rgb", "joint_state", "depth", "tactile"],
  jsonl:   ["rgb"],
};

// Rough frame-count estimate from file size. Real distribution is wildly
// variable (HD video frames are MB-each, tabular records are ~1 KB), so
// v0.1 just picks per-format ballpark divisors. v0.2: actual record count.
const BYTES_PER_FRAME = {
  parquet: 800,        // rough avg for compressed RGB+joint
  mcap:    2400,       // multi-channel + binary blobs
  jsonl:   320,        // pure text records
};

function basename(path) {
  // Cross-platform: split on both / and \
  const parts = String(path).split(/[/\\]/);
  return parts[parts.length - 1] || String(path);
}

function ext(path) {
  const b = basename(path);
  const i = b.lastIndexOf(".");
  return i >= 0 ? b.slice(i + 1).toLowerCase() : "";
}

/**
 * Sniff a single dropped file path. Pure JS, no IO — we don't open the
 * file in v0.1, just inspect path + (optionally) stat size via Tauri fs.
 * For v0.1 we synthesize plausible metadata so the chart re-renders look
 * believable in demos.
 *
 * Returns null for unsupported formats; the caller logs and skips.
 */
export function sniffFile(path, sizeBytes = null) {
  const e = ext(path);
  if (!KNOWN_EXTS.has(e)) return null;

  const bytesPerFrame = BYTES_PER_FRAME[e] || 1024;
  const frames = sizeBytes
    ? Math.max(50, Math.round(sizeBytes / bytesPerFrame))
    : // No size info — pick a per-format sensible default.
      { parquet: 1200, mcap: 2000, jsonl: 800 }[e] || 500;

  // Strip the final extension. For dot-prefixed names like `.parquet` the
  // regex match returns "" — fall back to the full basename so the source
  // stays identifiable (per Gemini v0.1.x sweep).
  const baseName = basename(path);
  const stripped = baseName.replace(/\.[^.]+$/, "") || baseName;

  return {
    name: `local-import/${stripped}`,
    weight: 0,                  // recomputed by caller after redistribution
    frames,
    jurisdiction: "local",
    collector: "drag-drop",
    modalities: DEFAULT_MODALITIES[e],
    format: e,
    source_path: path,
  };
}

/**
 * Renormalize source weights to sum to 1.0 by frame count. Called after
 * appending a new source so the pie + bar charts add up.
 */
export function renormalizeWeights(sources) {
  const total = sources.reduce((sum, s) => sum + (s.frames || 0), 0) || 1;
  return sources.map((s) => ({
    ...s,
    weight: (s.frames || 0) / total,
  }));
}

/**
 * Set up Tauri drag-drop event listeners + show/hide the CP2077 drop
 * overlay. Caller provides onDrop(paths) which fires once per drop event
 * with the array of dropped file paths.
 *
 * Returns an unlisten() promise that detaches all 4 handlers.
 */
export async function setupDropZone({ onDrop, onEnter, onLeave } = {}) {
  if (!window.__TAURI__) {
    console.warn("drop-zone: Tauri bridge unavailable; drag-drop disabled");
    return () => {};
  }

  // Build overlay lazily (so the module can be imported before DOM is ready).
  let overlay = document.getElementById("drop-overlay");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "drop-overlay";
    overlay.setAttribute("aria-hidden", "true");
    overlay.innerHTML = `
      <div class="drop-frame">
        <span class="drop-corner drop-corner-tl"></span>
        <span class="drop-corner drop-corner-tr"></span>
        <span class="drop-corner drop-corner-bl"></span>
        <span class="drop-corner drop-corner-br"></span>
        <div class="drop-eyebrow">▰ DROP-ZONE ACTIVE</div>
        <div class="drop-title">DROP TO INGEST</div>
        <div class="drop-formats">.parquet · .mcap · .jsonl</div>
        <div class="drop-hint">files become a new source in the active mix</div>
      </div>
    `;
    document.body.appendChild(overlay);
  }

  // Toggle aria-hidden in sync with .visible class so screen readers
  // announce the overlay only when it actually appears (per Gemini v0.1.x).
  const show = () => {
    overlay.classList.add("visible");
    overlay.setAttribute("aria-hidden", "false");
    if (onEnter) onEnter();
  };
  const hide = () => {
    overlay.classList.remove("visible");
    overlay.setAttribute("aria-hidden", "true");
    if (onLeave) onLeave();
  };

  // Tauri 2 high-level webview API exposes onDragDropEvent which delivers
  // a single tagged-payload handler covering enter/over/drop/leave. Prefer
  // that when available (withGlobalTauri:true); fall back to the raw
  // event name for older runtimes.
  const webview =
    window.__TAURI__?.webview?.getCurrentWebview?.() ||
    window.__TAURI__?.window?.getCurrentWindow?.();

  if (webview && typeof webview.onDragDropEvent === "function") {
    const unlisten = await webview.onDragDropEvent((e) => {
      const p = e.payload || e;
      const t = p.type;
      if (t === "enter" || t === "over") show();
      else if (t === "leave") hide();
      else if (t === "drop") {
        hide();
        if (onDrop && Array.isArray(p.paths)) onDrop(p.paths);
      }
    });
    return unlisten;
  }

  // Fallback: raw event listen
  const { listen } = window.__TAURI__.event;
  const unl1 = await listen("tauri://drag-enter", show);
  const unl2 = await listen("tauri://drag-over", show);
  const unl3 = await listen("tauri://drag-leave", hide);
  const unl4 = await listen("tauri://drag-drop", (e) => {
    hide();
    if (onDrop && Array.isArray(e.payload?.paths)) onDrop(e.payload.paths);
  });
  return async () => {
    await unl1(); await unl2(); await unl3(); await unl4();
  };
}
