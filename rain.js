// Cyber Code · Matrix-style digital rain (CP2077 palette)
//
// JS canvas port of scripts/matrix-rain.py — no Python subprocess.
// Charset: 0/1 + halfwidth katakana (single-col terminal-safe in JS too).
// Palette: white lead char + electric cyan hot trail + cyan body +
// magenta highlights + dim cyan fade. Lead chars flicker (~10% mutate
// per frame); columns occasionally "surge" magenta for 2 frames.
//
// Usage:
//   import { startRain } from "./rain.js";
//   const cancel = startRain(canvas, { duration: 1500, onComplete: fn });
//   // cancel() to abort early. Pass duration=0 for endless (screensaver).

const KATAKANA = "ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜｦﾝ";
const CHARSET = ("01" + KATAKANA).split("");

const COLORS = {
  white:      "#ffffff",
  cyan_hot:   "#66e0ff",
  cyan:       "#46d8ff",
  cyan_fade:  "#1a4a6e",
  magenta:    "#ff2cdc",
  magenta_dim:"#aa1c8c",
};

function pickChar() {
  return CHARSET[(Math.random() * CHARSET.length) | 0];
}

export function startRain(canvas, opts = {}) {
  const {
    duration = 1500,        // ms (0 = endless)
    fps = 22,
    charWidth = 12,
    lineHeight = 18,
    fadeOutMs = 400,
    onComplete = null,
    onFadeStart = null,
    font = '700 14px "JetBrains Mono", "SF Mono", Menlo, monospace',
  } = opts;

  const ctx = canvas.getContext("2d");

  // ─── Sizing (devicePixelRatio for crisp rendering on retina) ────────────
  function fitCanvas() {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = window.innerWidth * dpr;
    canvas.height = window.innerHeight * dpr;
    canvas.style.width = window.innerWidth + "px";
    canvas.style.height = window.innerHeight + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = font;
    ctx.textBaseline = "top";
  }
  fitCanvas();

  // Paint a fully opaque background once so the UI behind doesn't bleed
  // through during the first ~500ms while the per-frame 0.18 alpha overlay
  // is still accumulating toward opacity.
  ctx.fillStyle = "#0a0e1a";
  ctx.fillRect(0, 0, window.innerWidth, window.innerHeight);

  // ─── Sizing state (W5.11 / CYB-1165) — recomputed on every resize so
  // the rain refills new columns instead of leaving black gutters when
  // the window grows. Resolves Gemini PR #4:59.
  let cols = Math.ceil(window.innerWidth / charWidth);
  let rows = Math.ceil(window.innerHeight / lineHeight);

  // ─── Column state ───────────────────────────────────────────────────────
  const columns = [];
  function makeColumn() {
    return {
      y: -Math.random() * rows,
      speed: 0.30 + Math.random() * 0.80,
      length: 4 + ((Math.random() * (rows - 4)) | 0),
      glyphs: Array.from({ length: rows }, pickChar),
      magentaMask: Array.from({ length: rows }, () => Math.random() < 0.18),
      surge: 0,
    };
  }
  for (let x = 0; x < cols; x++) columns.push(makeColumn());

  function onResize() {
    fitCanvas();
    const newCols = Math.ceil(window.innerWidth / charWidth);
    rows = Math.ceil(window.innerHeight / lineHeight);
    // Grow / shrink columns array to match. Lengths/glyphs of existing
    // columns intentionally not resized — cheaper, and the visible
    // garbage at row >= old rows count fades within ~1s.
    if (newCols > columns.length) {
      for (let x = columns.length; x < newCols; x++) columns.push(makeColumn());
    } else if (newCols < columns.length) {
      columns.length = newCols;
    }
    cols = newCols;
  }
  window.addEventListener("resize", onResize);

  function advance(col) {
    // Flicker: mutate ~10% of glyphs per frame
    for (let i = 0; i < rows; i++) {
      if (Math.random() < 0.10) col.glyphs[i] = pickChar();
      if (Math.random() < 0.04) col.magentaMask[i] = Math.random() < 0.18;
    }
    col.y += col.speed;
    if (col.y - col.length > rows) {
      col.y = -Math.random() * rows * 2;
      col.speed = 0.30 + Math.random() * 0.80;
      col.length = 4 + ((Math.random() * (rows - 4)) | 0);
    }
    if (col.surge > 0) col.surge--;
    else if (Math.random() < 0.006) col.surge = 2;
  }

  function render() {
    // Fade prior frame slightly — creates trailing afterimage
    ctx.fillStyle = "rgba(10, 14, 26, 0.18)";
    ctx.fillRect(0, 0, window.innerWidth, window.innerHeight);

    for (let x = 0; x < cols; x++) {
      const col = columns[x];
      const head = col.y | 0;
      const surge = col.surge > 0;
      const halfLen = Math.max(1, col.length >> 1);

      for (let i = 0; i < col.length; i++) {
        const y = head - i;
        if (y < 0 || y >= rows) continue;

        const glyph = col.glyphs[y];
        let color;
        if (surge && i > 0) {
          color = COLORS.magenta;
        } else if (i === 0) {
          color = COLORS.white;
        } else if (i < 2) {
          color = COLORS.cyan_hot;
        } else if (i < halfLen) {
          color = col.magentaMask[y] ? COLORS.magenta_dim : COLORS.cyan;
        } else {
          color = COLORS.cyan_fade;
        }

        ctx.fillStyle = color;
        ctx.fillText(glyph, x * charWidth, y * lineHeight);
      }
    }
  }

  // ─── Animation loop ─────────────────────────────────────────────────────
  const interval = 1000 / fps;
  const start = performance.now();
  let lastFrame = start;
  let rafId = null;
  let cancelled = false;

  function loop(now) {
    if (cancelled) return;
    if (now - lastFrame >= interval) {
      for (const col of columns) advance(col);
      render();
      lastFrame = now;
    }
    if (duration === 0 || now - start < duration) {
      rafId = requestAnimationFrame(loop);
    } else {
      // Fade out — fire onFadeStart so the caller can begin its own
      // crossfade transitions (e.g. fade UI chrome in) timed to overlap.
      if (onFadeStart) onFadeStart();
      canvas.style.transition = `opacity ${fadeOutMs}ms ease-out`;
      canvas.style.opacity = "0";
      setTimeout(() => {
        canvas.style.display = "none";
        // W5.11 (CYB-1165): drop the resize listener now that rain is
        // done — otherwise it keeps invoking fitCanvas + rebuilds the
        // (already-hidden) column array on every window resize.
        // Resolves Gemini PR #4/#6/#7 (rain.js cleanup).
        window.removeEventListener("resize", onResize);
        if (onComplete) onComplete();
      }, fadeOutMs);
    }
  }

  rafId = requestAnimationFrame(loop);

  // Cancel handle — also detach the resize listener for the abort path.
  return () => {
    cancelled = true;
    if (rafId !== null) cancelAnimationFrame(rafId);
    window.removeEventListener("resize", onResize);
    canvas.style.display = "none";
  };
}
