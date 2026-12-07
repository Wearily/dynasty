// Hand-entered cells. Saved in this browser; data/seed.json is the shared baseline underneath.
const KEY = 'dynasty.edits.v1';
let edits = {};
try { edits = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { edits = {}; }

const save = () => { try { localStorage.setItem(KEY, JSON.stringify(edits)); } catch { /* storage full or blocked */ } };

export function get(path, fallback) {
  let o = edits;
  for (const k of path) { if (o == null || typeof o !== 'object') return fallback; o = o[k]; }
  return o === undefined ? fallback : o;
}
export function set(path, value) {
  let o = edits;
  for (const k of path.slice(0, -1)) o = o[k] = (o[k] && typeof o[k] === 'object') ? o[k] : {};
  const last = path[path.length - 1];
  if (value === undefined) delete o[last]; else o[last] = value;
  save();
}
export const exportJson = () => JSON.stringify(edits, null, 1);
export function importJson(text) { const v = JSON.parse(text); if (!v || typeof v !== 'object') throw new Error('Not an edits file'); edits = v; save(); }
export function reset() { edits = {}; save(); }
export const hasEdits = () => Object.keys(edits).length > 0;
