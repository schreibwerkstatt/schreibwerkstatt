// Für «Korrekturen rückgängig» (lektorat.js#saveCorrections → lektorat-undo.js).
// Einträge in `next`, die über `prev` hinaus gebucht sind — als Multimenge je
// `original`. Der Deckel in patchBookedLists lässt die früheren stehen und
// hängt Neues hinten an; die neuen sind darum je `original` die letzten.
export function newlyBooked(prev, next) {
  const extra = new Map();
  for (const e of next || []) extra.set(e?.original, (extra.get(e?.original) || 0) + 1);
  for (const e of prev || []) if (extra.has(e?.original)) extra.set(e.original, extra.get(e.original) - 1);
  const out = [];
  for (let i = (next || []).length - 1; i >= 0; i--) {
    const n = extra.get(next[i]?.original) || 0;
    if (n > 0) { extra.set(next[i].original, n - 1); out.unshift(next[i]); }
  }
  return out;
}
