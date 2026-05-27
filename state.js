// Cyber Code · W5.10 client-side state
//
// Lightweight localStorage wrappers for:
//   - first-run detection (welcome modal trigger)
//   - active sample dataset (drives Data Health tab)
//
// v0.1 keeps state in browser localStorage; v0.2 will mirror to
// ~/.cybercode/state.json via Tauri so the answer survives between
// the desktop App and the cybercode CLI.

const KEY_FIRST_RUN = "cybercode:first_run_done";
const KEY_DATASET = "cybercode:active_dataset";

export function isFirstRun() {
  try {
    return localStorage.getItem(KEY_FIRST_RUN) !== "1";
  } catch {
    // Private mode / disabled storage: behave as first-run, harmless.
    return true;
  }
}

export function markFirstRunDone() {
  try { localStorage.setItem(KEY_FIRST_RUN, "1"); } catch {}
}

export function getActiveDataset() {
  try {
    const raw = localStorage.getItem(KEY_DATASET);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function setActiveDataset(data) {
  try { localStorage.setItem(KEY_DATASET, JSON.stringify(data)); } catch {}
}

export function clearState() {
  try {
    localStorage.removeItem(KEY_FIRST_RUN);
    localStorage.removeItem(KEY_DATASET);
  } catch {}
}
