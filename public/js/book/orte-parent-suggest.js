// Elternort-Vorschläge für die Schauplatz-Hierarchie (docs/schauplaetze.md#hierarchie).
// Rein regelbasiert, kein KI-Call: der Autor übernimmt oder verwirft jeden einzeln.
//
// Zwei Indizien, das erste gewinnt:
//   1. Name enthält einen anderen Ort am Wortanfang — «Kellerbar im Haupthotel
//      Dieters» → «Haupthotel Dieters», «Turnhalle des Bifang-Schulhauses» →
//      «Bifang-Schulhaus». Der längste enthaltene Name gewinnt («Hinterausgang der
//      Badi Olten» → «Badi Olten», nicht «Olten»).
//   2. Die KI-Verortung (geo_query) nennt die Gemeinde eines anderen Orts —
//      «Marcs Garten» (verortet als «Olten») → «Olten»; «Säliwald» (verortet als
//      «Säliwald, Olten») → «Olten».
// Ein Elternort ist nie feiner als sein Kind (Typ-Rang: Region › Stadt ›
// Landschaft › Gebäude/andere › Raum) — «Kanton Solothurn» landet nicht unter
// «Solothurn». Vorgeschlagen wird nur für Orte ohne Elternort, nie ein Kreis.
// Pure — Node-testbar (tests/unit/orte-parent-suggest.test.mjs).

const TYP_RANK = { region: 0, stadt: 1, landschaft: 2, gebaeude: 3, andere: 3, raum: 4 };
const MIN_NAME = 3;

const norm = (s) => String(s || '').trim().toLocaleLowerCase('de').replace(/\s+/g, ' ');
const rank = (typ) => TYP_RANK[typ] ?? 3;

// Steht `needle` in `hay` an einem Wortanfang? (davor Anfang oder kein Buchstabe/Ziffer)
function containsAtWordStart(hay, needle) {
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) {
    if (i === 0 || !/[\p{L}\p{N}]/u.test(hay[i - 1])) return true;
  }
  return false;
}

// Gemeinde aus einer KI-Auflösung: Teil nach dem ersten Komma, sonst das Ganze.
export function townOfQuery(q) {
  const s = String(q || '').trim();
  if (!s) return '';
  const i = s.indexOf(',');
  return i < 0 ? s : s.slice(i + 1).trim();
}

/** Schlüssel eines verworfenen Paars: über die Zeile (`row_id`), weil jede Analyse die
 *  loc_ids neu vergibt. */
export const parentPairKey = (child, parent) => `${child.row_id ?? child.id}>${parent.row_id ?? parent.id}`;

// orte: Katalog ({ id, row_id, name, typ, parent, stale, geo_query }).
// dismissed: Set von `parentPairKey`-Schlüsseln.
// Liefert [{ id, parentId, via: 'name'|'geo' }] in Katalog-Reihenfolge.
export function suggestParents(orte, dismissed = new Set()) {
  const list = (orte || []).filter(o => o && o.id != null && !o.stale);
  const byId = new Map(list.map(o => [o.id, o]));
  const named = list
    .map(o => ({ o, n: norm(o.name) }))
    .filter(x => x.n.length >= MIN_NAME)
    .sort((a, b) => b.n.length - a.n.length);
  const byName = new Map();
  for (const x of named) if (!byName.has(x.n)) byName.set(x.n, x.o);

  // Liegt `childId` in der Elternkette von `p` (oder ist `p` selbst)? → Kreis.
  const closesCycle = (childId, p) => {
    const seen = new Set();
    for (let cur = p; cur && !seen.has(cur.id); cur = cur.parent ? byId.get(cur.parent) : null) {
      if (cur.id === childId) return true;
      seen.add(cur.id);
    }
    return false;
  };
  const fits = (c, p) => p && p.id !== c.id && rank(p.typ) <= rank(c.typ) && !closesCycle(c.id, p)
    && !dismissed.has(parentPairKey(c, p));

  const out = [];
  for (const c of list) {
    if (c.parent) continue;
    const cn = norm(c.name);
    let pick = null;
    let via = 'name';
    for (const x of named) {
      if (x.n.length >= cn.length) continue;
      if (containsAtWordStart(cn, x.n) && fits(c, x.o)) { pick = x.o; break; }
    }
    if (!pick) {
      const town = norm(townOfQuery(c.geo_query));
      const p = town && town !== cn ? byName.get(town) : null;
      if (fits(c, p)) { pick = p; via = 'geo'; }
    }
    if (pick) out.push({ id: c.id, parentId: pick.id, via });
  }
  return out;
}
