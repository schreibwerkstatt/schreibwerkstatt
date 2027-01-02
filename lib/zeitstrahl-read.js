'use strict';
// Lese-Aufbereitung des konsolidierten Zeitstrahls fuer GET /figures/zeitstrahl
// (routes/figures/zeitstrahl.js). Reine Funktionen ohne DB, direkt testbar
// (tests/unit/zeitstrahl-read.test.js). Alles hier fuellt nur den Speicher der
// Antwort — kein DB-Write: die Tabelle behaelt den Stand der Analyse bzw. des
// Autors, und Jahr/Alter je Figur (lib/figure-years.js) rechnen weiter nur mit
// sicher datierten Zeilen.

const { parseDatum } = require('./datum-parse');
const { nameKey } = require('../public/js/shared/fold-sharp-s.js');

/** Labels ohne strukturierte Felder (Alt-Bestand, nachtraeglich verbesserter
 *  Parser) erneut parsen — inklusive «ca.»/«um», sonst zaehlte ein geschaetztes
 *  Jahr in der Chronologie als sicher. Mutiert die Zeilen. */
function fillLazyDatum(rows) {
  for (const r of rows || []) {
    if (!r.datum_label || r.datum_year != null || r.datum_month != null
        || r.datum_day != null || r.story_tag != null) continue;
    const p = parseDatum(r.datum_label);
    if (p.year  != null) r.datum_year  = p.year;
    if (p.month != null) r.datum_month = p.month;
    if (p.day   != null) r.datum_day   = p.day;
    if (p.story_tag != null) r.story_tag = p.story_tag;
    if (p.ende_year != null) {
      r.datum_ende_year = p.ende_year;
      if (p.ende_month != null) r.datum_ende_month = p.ende_month;
      if (p.ende_day != null) r.datum_ende_day = p.ende_day;
    }
    if (p.unsicher && (p.year != null || p.month != null)) r.datum_unsicher = 1;
  }
  return rows;
}

// Altersangaben statt Datum: «mit 13», «im Alter von 13 Jahren», «13-jährig»,
// «als Sandra 12 war» (en: «at 13», «aged 13», «when Sandra was 12»). Nur das
// ganze Label, kein Teilstring — «mit 13 Freunden» ist keine Altersangabe.
const MAX_AGE = 120;
const AGE_PATTERNS = [
  { re: /^(?:mit|im alter von)\s+(\d{1,3})(?:\s+jahren)?$/iu, age: 1 },
  { re: /^(\d{1,3})\s*-?\s*jährig$/iu, age: 1 },
  { re: /^als\s+(\p{L}[\p{L}\s.'-]*?)\s+(\d{1,3})(?:\s+jahre(?:\s+alt)?)?\s+war$/iu, name: 1, age: 2 },
  { re: /^(?:at|aged|age)\s+(\d{1,3})$/iu, age: 1 },
  { re: /^when\s+(\p{L}[\p{L}\s.'-]*?)\s+was\s+(\d{1,3})(?:\s+years?\s+old)?$/iu, name: 1, age: 2 },
];

/** Label → `{ age, name }` (name nur, wenn das Label eine Figur nennt) oder null. */
function parseAgeLabel(label) {
  const s = String(label || '').trim().replace(/\s+/g, ' ');
  if (!s) return null;
  for (const p of AGE_PATTERNS) {
    const m = p.re.exec(s);
    if (!m) continue;
    const age = Number(m[p.age]);
    if (!Number.isInteger(age) || age < 0 || age > MAX_AGE) return null;
    return { age, name: p.name ? m[p.name].trim() : null };
  }
  return null;
}

function _nameMatches(fig, name) {
  const n = nameKey(name);
  for (const v of [fig.name, fig.kurzname]) {
    if (!v) continue;
    const full = nameKey(v);
    if (full === n || full.split(' ').includes(n)) return true;
  }
  return false;
}

/**
 * Ereignisse mit Altersangabe als Label bekommen ein Jahr: Geburtsjahr der Figur
 * + Alter, immer als «unsicher» (das Geburtsjahr kann selbst geschaetzt sein, und
 * «mit 13» ist ein Jahr breit). Welche Figur gemeint ist: die im Label genannte
 * unter den verknuepften, sonst die einzige verknuepfte mit Geburtsjahr. Bleibt es
 * offen, bleibt das Ereignis undatiert — ein falsches Jahr wiegt schwerer als
 * keins. Setzt `datum_aus_alter`, damit die Anzeige die Angabe mitnennt.
 *
 * events: Zeilen mit `datum_label` und `figuren: [{ rowId, name, kurzname }]`.
 * birthYears: Map figures.id → Geburtsjahr. Mutiert die Zeilen.
 */
function resolveAgeLabels(events, birthYears) {
  if (!birthYears || !birthYears.size) return events;
  for (const ev of events || []) {
    if (ev.datum_year != null || ev.story_tag != null) continue;
    const a = parseAgeLabel(ev.datum_label || ev.datum);
    if (!a) continue;
    const figs = (ev.figuren || []).filter(f => f.rowId != null && birthYears.has(f.rowId));
    let fig = null;
    if (a.name) {
      const named = figs.filter(f => _nameMatches(f, a.name));
      if (named.length === 1) fig = named[0];
    } else if (figs.length === 1) {
      fig = figs[0];
    }
    if (!fig) continue;
    ev.datum_year = birthYears.get(fig.rowId) + a.age;
    ev.datum_unsicher = 1;
    ev.datum_aus_alter = true;
  }
  return events;
}

/**
 * "In welchem Jahr spielt der Roman?" aus den datierten Events.
 *   includeEstimated=false → nur sicher datierte (datum_unsicher = 0)
 *   includeEstimated=true  → auch geschaetzte («ca.», aus dem Alter abgeleitet)
 * Ergebnis `{ minYear, maxYear, endYear, chapters: [{ chapter_id, name, minYear,
 * maxYear }] }` — Kapitel in Lese-Reihenfolge (`ordinal`: Map 'c'+id → Position),
 * oder null ohne passende Events. Events: Kanonform der Route (kapitel[i] gehoert
 * zu chapter_ids[i]).
 */
function computeChronology(events, ordinal, { includeEstimated = false } = {}) {
  const valid = (y) => Number.isInteger(y) && y !== 0;
  const picked = (events || []).filter(e => valid(e.datum_year) && (includeEstimated || !e.datum_unsicher));
  if (!picked.length) return null;
  const endOf = (e) => (valid(e.datum_ende_year) && e.datum_ende_year > e.datum_year ? e.datum_ende_year : e.datum_year);
  let minYear = Infinity, maxYear = -Infinity;
  const byChapter = new Map();
  for (const e of picked) {
    const end = endOf(e);
    if (e.datum_year < minYear) minYear = e.datum_year;
    if (end > maxYear) maxYear = end;
    const ids = e.chapter_ids || [], names = e.kapitel || [];
    ids.forEach((cid, i) => {
      if (cid == null) return;
      const c = byChapter.get(cid);
      if (!c) { byChapter.set(cid, { chapter_id: cid, name: names[i] || null, min: e.datum_year, max: end }); return; }
      if (e.datum_year < c.min) c.min = e.datum_year;
      if (end > c.max) c.max = end;
      if (!c.name && names[i]) c.name = names[i];
    });
  }
  const pos = (id) => ordinal?.get('c' + id) ?? Infinity;
  const chapters = [...byChapter.values()]
    .filter(c => c.name) // ohne Namen nicht anzeigbar (z.B. geloeschtes Kapitel)
    .sort((a, b) => pos(a.chapter_id) - pos(b.chapter_id))
    .map(c => ({ chapter_id: c.chapter_id, name: c.name, minYear: c.min, maxYear: c.max }));
  return { minYear, maxYear, endYear: maxYear, chapters };
}

/** Lese-Position je Kapitel/Abschnitt aus einem book_order-Baum (Depth-First). */
function readingOrdinalMap(tree) {
  const map = new Map();
  let i = 0;
  (function walk(nodes) {
    for (const n of (nodes || [])) {
      if (n.type === 'chapter') { map.set('c' + n.id, i++); walk(n.children); }
      else if (n.type === 'page') { map.set('p' + n.id, i++); }
    }
  })(tree || []);
  return map;
}

module.exports = { fillLazyDatum, parseAgeLabel, resolveAgeLabels, computeChronology, readingOrdinalMap };
