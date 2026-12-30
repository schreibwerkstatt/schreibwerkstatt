// Offenes Formular über einem Bestand, der sich darunter ändern kann (Live-
// Abgleich, zweites Gerät, andere Karte). Regel: der Ausgangsstand ist der
// Stand beim Öffnen, nicht die inzwischen nachgeladene Zeile.
//   - rebaseDraft:   neuer Bestand → unberührte Felder ziehen nach, eigene bleiben
//   - changedFields: gesendet wird nur, was sich gegen den Ausgangsstand geändert hat
// Sonst gilt ein unberührtes Formular als «geändert» und schreibt beim Schliessen
// den alten Stand über die fremde Änderung.
//
// Listen mit IDs (Verknüpfungen, Figuren, Schlagwörter) sind Mengen: haben beide
// Seiten geändert, gehen eigene Zu- und Abgänge auf den neuen Bestand.

const keyOf = (x) => {
  if (x == null) return null;
  if (typeof x !== 'object') return String(x);
  const id = x.figId ?? x.id;
  return id == null ? null : String(id);
};
const isIdList = (v) => Array.isArray(v) && v.every((x) => keyOf(x) != null);

export function sameField(a, b) {
  if (isIdList(a) && isIdList(b)) {
    if (a.length !== b.length) return false;
    const sa = a.map(keyOf).sort();
    const sb = b.map(keyOf).sort();
    return sa.every((x, i) => x === sb[i]);
  }
  const norm = (v) => (v == null || v === '' ? null : v);
  const na = norm(a), nb = norm(b);
  if (na === null || nb === null) return na === nb;
  if (typeof na === 'object' || typeof nb === 'object') return JSON.stringify(na) === JSON.stringify(nb);
  return String(na) === String(nb);
}

function mergeIdList(draft, base, fresh) {
  const had = new Set(base.map(keyOf));
  const kept = new Set(draft.map(keyOf));
  const there = new Set(fresh.map(keyOf));
  return [
    ...fresh.filter((x) => kept.has(keyOf(x)) || !had.has(keyOf(x))),
    ...draft.filter((x) => !had.has(keyOf(x)) && !there.has(keyOf(x))),
  ];
}

/** Felder von `draft` auf den Bestand `fresh` nachgezogen; `base` ist der Stand,
 *  aus dem der Entwurf gefüllt wurde. Alle drei tragen dieselben Schlüssel. */
export function rebaseDraft(draft, base, fresh) {
  const next = { ...draft };
  for (const k of Object.keys(fresh)) {
    if (sameField(draft[k], base[k])) next[k] = fresh[k];
    else if (isIdList(draft[k]) && isIdList(base[k]) && isIdList(fresh[k])) next[k] = mergeIdList(draft[k], base[k], fresh[k]);
  }
  return next;
}

/** Nur die Felder von `now`, die vom Ausgangsstand abweichen. */
export function changedFields(now, base) {
  return Object.fromEntries(Object.entries(now).filter(([k, v]) => !sameField(v, base[k])));
}

/** Die Felder `keys` aus `obj` (Gegenstück für den Undo-Schritt). */
export function pickFields(obj, keys) {
  return Object.fromEntries(keys.map((k) => [k, obj[k]]));
}
