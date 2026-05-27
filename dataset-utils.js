// Cyber Code · dataset-utils (v0.1.x sweep · CYB-1156/1159 review)
//
// Shared helpers for mutating the active dataset across modules.
// Centralizes the recompute logic that was previously duplicated in:
//   - main.js handleDroppedFiles (W5.10b drag-drop)
//   - main.js gap onAddSource    (W5.13 gap analysis)
//   - main.js failure onExclude  (W5.16 failure storying)
//
// All three want the same thing: after mutating dataset.sources[], re-
// derive total_frames + jurisdictions[] + modalities[] aggregates and
// renormalize weights. The downstream Data Health chart reads those
// fields.

/**
 * Renormalize source weights to sum to 1.0 by frame count.
 */
export function renormalizeWeights(sources) {
  const total = sources.reduce((sum, s) => sum + Number(s.frames || 0), 0) || 1;
  return sources.map((s) => ({
    ...s,
    weight: Number(s.frames || 0) / total,
  }));
}

/**
 * Given a dataset whose `sources` array has been mutated, recompute all
 * derived aggregates in place and return the (mutated) dataset.
 *
 * Always casts numerics via `Number(x || 0)` so JSON-imported strings
 * don't accidentally string-concat (per Gemini PR #15:126).
 */
export function recomputeAggregates(ds) {
  // Cast all source.frames to numbers up front so downstream arithmetic
  // is safe even if a JSON source provided strings.
  ds.sources = (ds.sources || []).map((s) => ({
    ...s,
    frames: Number(s.frames || 0),
  }));

  ds.sources = renormalizeWeights(ds.sources);
  ds.total_frames = ds.sources.reduce((sum, x) => sum + x.frames, 0);

  // Jurisdictions: group source frames by jurisdiction
  const jurMap = {};
  for (const s of ds.sources) {
    const j = s.jurisdiction || "?";
    jurMap[j] = (jurMap[j] || 0) + s.frames;
  }
  ds.jurisdictions = Object.entries(jurMap).map(([name, frames]) => ({
    name,
    frames,
    pct: ds.total_frames > 0 ? frames / ds.total_frames : 0,
  }));

  // Modalities: group source frames by modality (frame-weighted)
  const modMap = {};
  for (const s of ds.sources) {
    for (const m of (s.modalities || [])) {
      modMap[m] = (modMap[m] || 0) + s.frames;
    }
  }
  ds.modalities = Object.entries(modMap)
    .sort((a, b) => b[1] - a[1])
    .map(([name, frames]) => ({
      name,
      frames,
      coverage: ds.total_frames > 0 ? frames / ds.total_frames : 0,
    }));

  return ds;
}

/**
 * Standard close-animation duration. CSS transitions on side panels use
 * 320ms cubic-bezier; setTimeout(remove, ...) must NOT undershoot or the
 * panel pops before the slide-out finishes (Gemini noted on composer /
 * gap / runs / failure / rollout).
 */
export const PANEL_CLOSE_MS = 320;
