// Reihenfolge und Gruppen der Buchfakten-Karte (rein, ohne Alpine): nach Kategorie
// (Grundansicht) oder nach Kapitel (chapter-groups.js).
import { groupByChapter } from '../chapter-groups.js';

// Pure: Fakten zum selben Subjekt beisammen, Subjekte in der Reihenfolge ihres
// ersten Fakts, Fakten ohne Subjekt am Schluss. Der Lauf «Nur Änderungen» hängt neue
// Fakten hinten an — ohne diese Folge stünden sie weit weg von ihren Nachbarn.
export function nachSubjekt(fakten) {
  const gruppen = new Map(), ohne = [];
  for (const f of fakten) {
    const s = (f.subjekt || '').trim().toLowerCase();
    if (!s) { ohne.push(f); continue; }
    if (!gruppen.has(s)) gruppen.set(s, []);
    gruppen.get(s).push(f);
  }
  return [...gruppen.values(), ohne].flat();
}

// Pure: IDs der Fakten, deren Vorgänger dasselbe Subjekt hat (Liste aus nachSubjekt).
// Diese Zeilen nennen das Subjekt nicht noch einmal.
export function subjektFolgen(fakten) {
  const out = new Set();
  let vor = '';
  for (const f of fakten) {
    const s = (f.subjekt || '').trim().toLowerCase();
    if (s && s === vor) out.add(f.id);
    vor = s;
  }
  return out;
}

// Pure: Kapitel-Verweise der Zeile. Ein belegter Abschnitt trägt sein Kapitel schon im
// Tooltip; daneben steht nur, was der Autor selbst als Kapitel gesetzt hat.
export function faktKapitelRefs(f) {
  const refs = f.chapter_refs || [];
  return f.page_ids?.length ? refs.filter(r => r.manual) : refs;
}

const _gruppe = (key, items) => {
  const fakten = nachSubjekt(items);
  return { key, fakten, folgen: subjektFolgen(fakten) };
};

/** Pure: `[{ key, kategorie, fakten, folgen }]` in der Folge von `order`; `ranked`
 *  (Liste nach Treffergüte, search-rank.js): die Gruppe mit dem besten Treffer zuerst. */
export function faktenNachKategorie(fakten, order, katOf, { ranked = false } = {}) {
  const byKat = new Map(order.map(k => [k, []]));
  for (const f of fakten) byKat.get(katOf(f)).push(f);
  return (ranked ? [...new Set(fakten.map(katOf))] : order).filter(k => byKat.get(k).length)
    .map(k => ({ ..._gruppe(k, byKat.get(k)), kategorie: k }));
}

/** Pure: `[{ key, kapitel, fakten, folgen }]` in Buchfolge; `kapitel` = Gruppe aus
 *  chapter-groups.js. */
export function faktenNachKapitel(fakten, refOf, { ranked = false } = {}) {
  return groupByChapter(fakten, refOf, undefined, { ranked }).groups.map(g => ({ ..._gruppe(g.key, g.items), kapitel: g }));
}

/** Alle Gruppen-Schlüssel, die diese Fakten bilden können (Klappzustand). Aus den
 *  Kapitel-IDs, nicht aus dem Buchbaum: der lädt unabhängig von den Fakten. */
export function faktenGruppenKeys(fakten, kategorien) {
  const ids = new Set(fakten.flatMap(f => f.chapter_ids || []));
  return [...kategorien, 'mehrere', 'ohne', ...[...ids].map(id => 'c' + id)];
}
