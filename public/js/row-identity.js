// Kennungswechsel eines Katalogs (Figuren, Schauplätze). Die Komplettanalyse vergibt
// die öffentliche Kennung (`id` = fig_id/loc_id) neu, die Zeile (`row_id`) bleibt. Wer
// eine Kennung über ein Neuladen hinweg hält (Formular, Auswahl, Verlauf), vergleicht
// den Stand davor und danach und zieht nach: book/figuren-pflege.js, book/orte-identity.js.

/** Pure: Zuordnung Kennung → row_id eines Katalogs. */
export function rowIdMap(list) {
  const out = {};
  for (const e of list || []) if (e?.id != null && e.row_id != null) out[e.id] = e.row_id;
  return out;
}

/** Pure: Wohin ist jede bisherige Kennung gewandert? `prev`/`next` = rowIdMap.
 *  Liefert null, wenn jede bisherige Kennung dieselbe Zeile bezeichnet, sonst
 *  `{ remap: Map(alteId → neueId|null), moved }` — `moved` = mindestens eine Zeile
 *  trägt jetzt eine andere Kennung bzw. eine Kennung eine andere Zeile (Analyse-Lauf);
 *  bloss gelöschte Einträge zählen nicht dazu. */
export function idRemap(prev, next) {
  const idByRow = new Map(Object.entries(next || {}).map(([id, row]) => [row, id]));
  const remap = new Map();
  let changed = false, moved = false;
  for (const [id, row] of Object.entries(prev || {})) {
    const neu = idByRow.get(row) ?? null;
    remap.set(id, neu);
    if (neu === id) continue;
    changed = true;
    if (neu !== null || id in (next || {})) moved = true;
  }
  return changed ? { remap, moved } : null;
}
