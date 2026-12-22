// Buchung am Lektorat-Lauf (`page_checks.applied_errors_json` /
// `selected_errors_json` / `saved`): der einzige Schreiber für
// `PATCH /history/check/:id/saved` im Frontend. Konsumenten: «Korrekturen
// speichern» (lektorat.js#saveCorrections), «Korrekturen rückgängig»
// (lektorat-undo.js), Übernehmen im Edit-Modus (lektorat-live.js) und der
// Gespeichert-Schalter im Verlauf (book/history.js).
//
// Der PATCH ersetzt die Listen, er ergänzt nicht. Darum liest jede Änderung den
// Serverstand frisch (`/details`) und rechnet ihre Änderung darauf — ein Stand
// aus der Session (Verlaufseintrag) kennt die Buchungen der anderen Wege nicht
// und würde sie überschreiben. Je Lauf laufen die Änderungen hintereinander:
// jede sieht, was die vorige geschrieben hat.

const _chain = new Map();

function _enqueue(checkId, task) {
  const run = (_chain.get(checkId) || Promise.resolve()).catch(() => {}).then(task);
  _chain.set(checkId, run);
  run.finally(() => { if (_chain.get(checkId) === run) _chain.delete(checkId); }).catch(() => {});
  return run;
}

async function _patch(checkId, body) {
  const r = await fetch('/history/check/' + checkId + '/saved', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
}

// Verlaufseintrag der offenen Seite nachführen, wie der Server ihn jetzt hat
// (der stempelt `saved_at` bei jedem PATCH mit `saved` neu). Die Buchungszeit je
// Annahme (`at`) setzt nur der Server; der Verlaufseintrag braucht sie nicht.
function _syncEntry(entry, { saved, applied, selected }) {
  if (!entry) return;
  entry.saved_at = saved ? new Date().toISOString() : null;
  entry.saved = saved;
  if (applied) entry.applied_errors_json = applied;
  if (selected) entry.selected_errors_json = selected;
}

/** Gebuchte Listen eines Laufs, frisch vom Server, dazu seine Befunde (`errors`). */
export async function fetchBookedLists(checkId) {
  const r = await fetch('/history/check/' + checkId + '/details');
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const d = await r.json();
  return { applied: d.applied_errors_json || [], selected: d.selected_errors_json || [], errors: d.errors_json || [] };
}

// Je `original` höchstens so viele Einträge, wie der Lauf Befunde dazu hat — eine
// erneut gesendete Auswahl bucht so nichts doppelt. Einträge, deren `original`
// der Lauf nicht kennt, bleiben unberührt. Die früheren Einträge gewinnen.
function _clampToRun(list, errors) {
  if (!Array.isArray(list) || !errors?.length) return list;
  const left = new Map();
  for (const e of errors) if (e?.original) left.set(e.original, (left.get(e.original) || 0) + 1);
  return list.filter(e => {
    if (!left.has(e?.original)) return true;
    const n = left.get(e.original);
    if (n <= 0) return false;
    left.set(e.original, n - 1);
    return true;
  });
}

/** Gebuchte Form eines Befunds: ohne die transienten Laufzeit-Flags. */
export function bookingEntry(f) {
  const { umgeschrieben, erledigt, mehrfach, ...rest } = f;
  return rest;
}

/** `items` an `existing` anhängen, als Multimenge: zwei gleichlautende Stellen,
 *  nacheinander übernommen, sind zwei Annahmen. Gedeckelt auf die Befunde des
 *  Laufs wird in `patchBookedLists`. */
export function mergeByOriginal(existing, items) {
  return [...(existing || []), ...(items || [])];
}

/** `list` ohne die Einträge, deren `original` in `originals` (Set) steht — ALLE
 *  Vorkommen. Wer einzelne Befunde zurücknimmt, nimmt `withoutEntries`. */
export function withoutOriginals(list, originals) {
  return (list || []).filter(e => !originals.has(e.original));
}

/** `list` ohne je einen Eintrag pro Befund in `items` (gleiches `original`),
 *  der zuletzt gebuchte zuerst — Multimenge wie `mergeByOriginal`. */
export function withoutEntries(list, items) {
  const take = new Map();
  for (const f of items || []) if (f?.original != null) take.set(f.original, (take.get(f.original) || 0) + 1);
  const out = [...(list || [])];
  for (let i = out.length - 1; i >= 0; i--) {
    const n = take.get(out[i]?.original) || 0;
    if (n > 0) { take.set(out[i].original, n - 1); out.splice(i, 1); }
  }
  return out;
}

/**
 * Gebuchte Listen eines Laufs ändern. `change(prev)` bekommt den frischen
 * Serverstand `{ applied, selected }` und liefert `{ applied, selected, saved? }`
 * (`saved` fehlt → true, wie am Server). `entry` (optional): Verlaufseintrag,
 * der danach den Serverstand spiegelt. Liefert `{ prev, next }`, wirft bei Fehlern.
 */
export function patchBookedLists(checkId, change, { entry = null } = {}) {
  return _enqueue(checkId, async () => {
    const prev = await fetchBookedLists(checkId);
    const changed = change(prev);
    const next = { ...changed, applied: _clampToRun(changed.applied, prev.errors), selected: _clampToRun(changed.selected, prev.errors) };
    const saved = next.saved ?? true;
    await _patch(checkId, { saved, applied_errors_json: next.applied, selected_errors_json: next.selected });
    _syncEntry(entry, { saved, applied: next.applied, selected: next.selected });
    return { prev, next: { ...next, saved } };
  });
}

/** Nur den Gespeichert-Status eines Laufs setzen (Listen bleiben). Wirft bei Fehlern. */
export function patchCheckSaved(checkId, saved, { entry = null } = {}) {
  return _enqueue(checkId, async () => {
    await _patch(checkId, { saved });
    _syncEntry(entry, { saved });
  });
}
