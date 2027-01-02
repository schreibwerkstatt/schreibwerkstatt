'use strict';
// Szene ↔ Schauplatz im Extraktions-Output: das Modell verweist per Kennung, der Server
// trägt den Namen ein.
//
// Orte und Szenen entstehen im selben Call (Pass B, Multi-Pass-Chunk) — die Szene kann
// also auf `orte[].id` derselben Antwort zeigen (`orte_refs: ["ort_3"]`). Ein Klarname
// («Küche») verfehlte den eindeutigen Ortsnamen («Küche der WG») und fiel beim Remap
// weg, sobald zwei Orte so heissen konnten. Die Gap-/Backfill-Pässe bekommen die schon
// erfassten Orte als `bek_N`-Liste und verweisen darauf.
//
// Unmittelbar nach dem Call (vor dem Cache) wird jede Kennung zum exakten Ortsnamen
// aufgelöst und als `orte_namen` gespeichert: Delta-Cache, Remap, Varianten-Aliasse und
// Konsolidierung arbeiten unverändert mit Namen, und der Name ist jetzt per Konstruktion
// derselbe wie der des Orts. Liefert ein Modell doch einen Klarnamen, bleibt er als Name
// stehen (Rettungsweg wie bisher: Remap-Rescue).

const { nameKey } = require('../../../public/js/shared/fold-sharp-s.js');

const KNOWN_PREFIX = 'bek_';
const REF_RE = /^(?:ort|bek)_\d+$/i;

/** Kennungen der Orte einer Antwort: Map(id → Name). */
function answerOrtRefMap(orte) {
  const map = new Map();
  for (const o of orte || []) {
    if (o?.id && o?.name) map.set(nameKey(o.id), o.name);
  }
  return map;
}

/** Liste schon erfasster Orte für einen Gap-/Backfill-Prompt: Zeilen «bek_N: Name» und
 *  die Auflösung dazu. Doppelte Namen nur einmal. */
function knownOrtRefs(orte) {
  const lines = [];
  const map = new Map();
  const seen = new Set();
  for (const o of orte || []) {
    const name = typeof o === 'string' ? o : o?.name;
    if (!name || seen.has(nameKey(name))) continue;
    seen.add(nameKey(name));
    const ref = `${KNOWN_PREFIX}${lines.length + 1}`;
    lines.push(`${ref}: ${name}`);
    map.set(ref, name);
  }
  return { lines, map };
}

/** Löst `orte_refs` (und ggf. vom Modell trotzdem gelieferte `orte_namen`) jeder Szene
 *  zu `orte_namen` auf. `refMaps`: eine oder mehrere Maps (Antwort + bekannte Orte).
 *  Mutiert die Szenen; gibt die Zahl verworfener Kennungen zurück (zeigt auf keinen Ort). */
function resolveSzenenOrtRefs(szenen, ...refMaps) {
  let dropped = 0;
  for (const s of szenen || []) {
    if (!s || typeof s !== 'object') continue;
    const raw = [
      ...(Array.isArray(s.orte_refs) ? s.orte_refs : []),
      ...(Array.isArray(s.orte_namen) ? s.orte_namen : []),
    ];
    const names = [];
    const seen = new Set();
    for (const r of raw) {
      const str = typeof r === 'string' ? r.trim() : (r?.name || r?.id || '');
      if (!str) continue;
      let name = null;
      for (const m of refMaps) { if (m?.has(nameKey(str))) { name = m.get(nameKey(str)); break; } }
      if (!name) {
        if (REF_RE.test(str)) { dropped++; continue; }
        name = str;
      }
      if (seen.has(nameKey(name))) continue;
      seen.add(nameKey(name));
      names.push(name);
    }
    s.orte_namen = names;
    delete s.orte_refs;
  }
  return dropped;
}

/** Löst `teil_von` jedes Orts (Kennung eines Orts derselben Antwort, `bek_N` eines schon
 *  erfassten oder ein Klarname) zu `teil_von_name` auf — wie bei den Szenen, damit Cache,
 *  Dedup und Konsolidierung nur Namen sehen (die ort_N-Kennungen gelten nur je Antwort und
 *  werden später neu vergeben). Selbstbezug und unbekannte Kennungen fallen weg. Mutiert. */
function resolveOrtTeilVon(orte, ...refMaps) {
  for (const o of orte || []) {
    if (!o || typeof o !== 'object') continue;
    const raw = typeof o.teil_von === 'string' ? o.teil_von.trim() : '';
    delete o.teil_von;
    if (!raw) continue;
    let name = null;
    for (const m of refMaps) { if (m?.has(nameKey(raw))) { name = m.get(nameKey(raw)); break; } }
    if (!name && !REF_RE.test(raw)) name = raw;
    if (name && nameKey(name) !== nameKey(o.name)) o.teil_von_name = name;
  }
  return orte;
}

const _norm = (k) => nameKey(String(k || '').replace(/^#{1,6}\s+/, ''));

/** Übersetzt `nach` (Nummer in der Liste, die der Gap-Prompt zeigte; 0 = vor allen
 *  Szenen des Kapitels) in einen stabilen Anker: `nach_titel` = Titel der genannten Szene,
 *  `nach_start` = Kapitelanfang. Die Nummer gilt nur für genau diese Liste — ein gecachter
 *  Gap-Treffer (Multi-Pass `:gap`) sähe im nächsten Lauf eine andere. `ordered` ist die
 *  gezeigte Liste als Objekte (bekannte, dann die neuen in Fundreihenfolge). Mutiert. */
function anchorGapSzenen(fresh, ordered) {
  for (const s of fresh || []) {
    if (!s || typeof s !== 'object' || !('nach' in s)) continue;
    const n = Number.isInteger(s.nach) ? s.nach : parseInt(s.nach, 10);
    delete s.nach;
    if (n === 0) s.nach_start = true;
    else if (n > 0 && ordered?.[n - 1]?.titel && ordered[n - 1] !== s) s.nach_titel = ordered[n - 1].titel;
  }
  return fresh;
}

/** Lesereihenfolge der Abschnitte: `kapitel` (der «pfad» des <kapitel>-Tags) + `seiten`
 *  (die «titel» der <abschnitt>-Tags) → laufende Nummer im Buch. Eingabe:
 *  `[{ kapitel, seiten: [titel, …] }]` in Buchreihenfolge (fromGroups baut sie aus dem
 *  Loader). Ein Titel, der im Buch mehrfach vorkommt, löst nur zusammen mit dem Kapitel auf. */
function buildPageOrder(kapitelListe) {
  const byKey = new Map();
  const bySeite = new Map(); // Titel → Nummer, -1 = mehrdeutig
  let n = 0;
  for (const k of kapitelListe || []) {
    const kap = _norm(k?.kapitel);
    for (const titel of k?.seiten || []) {
      const s = _norm(titel);
      if (!s) continue;
      const key = `${kap}|${s}`;
      if (!byKey.has(key)) byKey.set(key, n);
      bySeite.set(s, bySeite.has(s) && bySeite.get(s) !== byKey.get(key) ? -1 : byKey.get(key));
      n++;
    }
  }
  return { byKey, bySeite };
}

/** Abschnitts-Reihenfolge aus den Loader-Gruppen (loader.js#groupByChapter); geteilte
 *  Abschnitte (Multi-Pass-Teile) tragen denselben Titel und zählen einmal. */
function pageOrderFromGroups(groups, groupOrder) {
  return buildPageOrder((groupOrder || []).map(key => {
    const g = groups?.get(key);
    return { kapitel: g?.name, seiten: (g?.pages || []).map(p => p.title) };
  }));
}

function _pageIdx(order, s) {
  if (!order || !s) return null;
  const seite = _norm(s.seite);
  if (!seite) return null;
  const exact = order.byKey.get(`${_norm(s.kapitel)}|${seite}`);
  if (exact != null) return exact;
  const loose = order.bySeite.get(seite);
  return loose != null && loose >= 0 ? loose : null;
}

/** Reiht nachgezogene Szenen ein. Reihenfolge der Regeln:
 *  1. Anker (`anchorGapSzenen`): hinter die Szene mit `nach_titel` im selben Kapitel, an
 *     den Kapitelanfang bei `nach_start` — sofern der Anker zum Abschnitt der Szene passt
 *     (die Szene davor liegt nicht in einem späteren, die danach nicht in einem früheren
 *     Abschnitt). Mehrere neue Szenen am selben Anker behalten ihre Reihenfolge.
 *  2. Abschnitt (`opts.pageOrder`, buildPageOrder): hinter die letzte Szene, deren Abschnitt
 *     nicht nach dem der neuen liegt; gibt es keine, vor die erste spätere.
 *  3. Sonst hinter die letzte Szene des Kapitels in `target`, sonst ans Ende.
 *  Die Array-Reihenfolge wird zur sort_order (remap.js#remapSzenen). Mutiert `target` und
 *  zählt in `opts.stats` (`{ anker, abschnitt, ende }`), welche Regel gegriffen hat. */
function placeGapSzenen(target, fresh, { pageOrder = null, stats = null } = {}) {
  const count = (k) => { if (stats) stats[k] = (stats[k] || 0) + 1; };
  const lastAfter = new Map(); // Anker → zuletzt dahinter eingefügte Szene
  const idx = (s) => _pageIdx(pageOrder, s);
  // Passt die Einfügestelle `at` zum Abschnitt `p` der neuen Szene?
  const fits = (at, p) => {
    if (p == null) return true;
    const before = at > 0 ? idx(target[at - 1]) : null;
    const after = at < target.length ? idx(target[at]) : null;
    return (before == null || before <= p) && (after == null || after >= p);
  };
  const anchorAt = (anchorKey, base) => {
    const last = lastAfter.get(anchorKey);
    return last && target.includes(last) ? target.indexOf(last) + 1 : base;
  };
  for (const s of fresh || []) {
    if (!s || typeof s !== 'object') continue;
    const kap = _norm(s.kapitel);
    const start = s.nach_start === true;
    const titel = s.nach_titel;
    delete s.nach_start; delete s.nach_titel; delete s.nach;
    const p = idx(s);
    let anchorKey = null, base = -1;
    if (start) {
      anchorKey = `start:${kap}`;
      base = target.findIndex(t => _norm(t.kapitel) === kap);
    } else if (titel) {
      anchorKey = `nach:${kap}:${_norm(titel)}`;
      const prev = target.findIndex(t => _norm(t.kapitel) === kap && _norm(t.titel) === _norm(titel));
      base = prev >= 0 ? prev + 1 : -1;
    }
    if (base >= 0) {
      const at = anchorAt(anchorKey, base);
      if (fits(at, p)) {
        target.splice(at, 0, s);
        lastAfter.set(anchorKey, s);
        count('anker');
        continue;
      }
    }
    if (p != null) {
      let at = -1;
      for (let i = target.length - 1; i >= 0; i--) {
        const q = idx(target[i]);
        if (q != null && q <= p) { at = i + 1; break; }
      }
      if (at < 0) at = target.findIndex(t => { const q = idx(t); return q != null && q > p; });
      if (at >= 0) { target.splice(at, 0, s); count('abschnitt'); continue; }
    }
    let at = -1;
    for (let i = target.length - 1; i >= 0; i--) {
      if (_norm(target[i].kapitel) === kap) { at = i; break; }
    }
    if (at >= 0) target.splice(at + 1, 0, s);
    else target.push(s);
    count('ende');
  }
  return target;
}

/** Anzeige- und Dedup-Schlüssel einer Szene in der Gap-Liste: der Abschnitt steht dabei,
 *  damit das Modell die Position einer nachgezogenen Szene (`nach`) daran ablesen kann. */
function gapSzeneKey(s) {
  return `${s.titel || ''} (${s.kapitel || ''}${s.seite ? ` › ${s.seite}` : ''})`;
}

/** Zeile einer erfassten Szene in der Gap-Liste: Schlüssel plus Kommentar — er nennt die
 *  Episoden, die sie schon umfasst. Nur Anzeige; Dedup läuft über gapSzeneKey. */
function gapSzeneAnzeige(s) {
  const kommentar = String(s.kommentar || '').replace(/\s+/g, ' ').trim();
  return kommentar ? `${gapSzeneKey(s)} – ${kommentar}` : gapSzeneKey(s);
}

/** Log-Text zu den placeGapSzenen-stats: welche Regel wie oft gegriffen hat. */
function gapPlacementText(stats) {
  return `${stats.anker || 0} per Anker, ${stats.abschnitt || 0} per Abschnitt, ${stats.ende || 0} ans Kapitelende`;
}

module.exports = {
  gapSzeneKey, gapSzeneAnzeige, gapPlacementText, resolveOrtTeilVon,
  answerOrtRefMap, knownOrtRefs, resolveSzenenOrtRefs, anchorGapSzenen, placeGapSzenen,
  buildPageOrder, pageOrderFromGroups, KNOWN_PREFIX,
};
