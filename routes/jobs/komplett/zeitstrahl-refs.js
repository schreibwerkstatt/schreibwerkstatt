'use strict';
// P6 (Zeitstrahl): Vorgruppierung der Figuren-Lebensereignisse und Zusammenführung
// der Gruppen, die das Modell nennt. Reine Funktionen — Test:
// tests/unit/komplett-zeitstrahl-gruppen.test.mjs.
//
// Warum IDs neben den Namen: `figure_events` trägt `chapter_id`/`page_id`. Liefe
// der Anker nur über den Namen (Name → chNameToId), verlöre jedes Ereignis in
// einem gleichnamigen Kapitel («Einleitung» in Teil I und II) seinen Bezug —
// chapterNameMap lässt einen Namen, den zwei Kapitel tragen, bewusst weg.
// Die IDs reisen NICHT in den Konsolidierungs-Prompt, sondern in einer WeakMap
// neben den Gruppen.

/**
 * Gruppiert Zeilen aus listFigureEventsForTimeline nach `groupKey`
 * (cards/ereignisse/model.js#eventGroupKey). Liefert `{ events, refs }`:
 * `events` ist genau die Form, die der Prompt bekommt, `refs.get(ev)` die
 * Anker-IDs der Gruppe `{ chapter_ids, page_ids }`.
 */
function groupFigureEvents(rows, groupKey) {
  const byKey = new Map();
  const refs = new WeakMap();
  for (const row of rows || []) {
    const key = groupKey(row);
    let ev = byKey.get(key);
    if (!ev) {
      ev = {
        datum: row.datum,
        datum_label:      row.datum_label,
        datum_year:       row.datum_year,
        datum_month:      row.datum_month,
        datum_day:        row.datum_day,
        datum_ende_year:  row.datum_ende_year,
        datum_ende_month: row.datum_ende_month,
        datum_ende_day:   row.datum_ende_day,
        story_tag:        row.story_tag,
        datum_unsicher:   row.datum_unsicher ? true : false,
        subtyp:           row.subtyp || 'sonstiges',
        ereignis: row.ereignis, typ: row.evt_typ,
        bedeutung: row.bedeutung || '',
        kapitel: [],
        seiten:  [],
        figuren: [],
      };
      byKey.set(key, ev);
      refs.set(ev, { chapter_ids: [], page_ids: [] });
    }
    const r = refs.get(ev);
    // Sicheres Datum gewinnt: ist eine der zusammengeführten Figuren-Zeilen
    // explizit belegt (datum_unsicher=0), gilt das Gruppen-Event als sicher.
    if (!row.datum_unsicher) ev.datum_unsicher = false;
    if (!ev.figuren.some(f => f.id === row.fig_id))
      ev.figuren.push({ id: row.fig_id, name: row.fig_name, typ: row.fig_typ || 'andere' });
    if (row.kapitel && !ev.kapitel.includes(row.kapitel)) ev.kapitel.push(row.kapitel);
    if (row.seite   && !ev.seiten.includes(row.seite))   ev.seiten.push(row.seite);
    if (row.chapter_id != null && !r.chapter_ids.includes(row.chapter_id)) r.chapter_ids.push(row.chapter_id);
    if (row.page_id != null && !r.page_ids.includes(row.page_id)) r.page_ids.push(row.page_id);
  }
  return { events: [...byKey.values()], refs };
}

/** Vorgruppierte Events direkt speicherfertig: jedes trägt seine Anker-IDs. */
function withRefIds(events, refs) {
  return events.map(ev => {
    const r = refs.get(ev);
    return r ? { ...ev, chapter_ids: r.chapter_ids, page_ids: r.page_ids } : ev;
  });
}

const DATUM_FELDER = ['datum', 'datum_label', 'datum_year', 'datum_month', 'datum_day',
  'datum_ende_year', 'datum_ende_month', 'datum_ende_day', 'story_tag', 'datum_unsicher'];

// Welches Datum einer Gruppe gilt: belegtes Jahr vor abgeleitetem, dann das genauere.
const _datumRang = (ev) => {
  if (ev.datum_year != null) return 8 + (ev.datum_unsicher ? 0 : 4) + (ev.datum_month != null ? 2 : 0) + (ev.datum_day != null ? 1 : 0);
  return ev.story_tag != null ? 2 : (ev.datum_label || ev.datum ? 1 : 0);
};

/**
 * Führt die vom Modell genannten Gruppen zusammen. Das Modell nennt nur Nummern und die
 * gemeinsame Formulierung; Datum, Art, Figuren, Kapitel und Abschnitte kommen aus den
 * Ereignissen. Unbekannte und doppelt vergebene Nummern zählen nicht, eine Gruppe mit
 * weniger als zwei gültigen entfällt: kein Ereignis geht verloren.
 * @param {Array} events   Vorgruppen in der Reihenfolge des Prompts (Nummer = Index + 1)
 * @param {Array<{ nummern, ereignis, bedeutung }>} gruppen
 * @returns {Array} speicherfertige Ereignisse, Reihenfolge wie `events`
 */
function mergeGroups(events, refs, gruppen) {
  const vergeben = new Set(), merged = new Map();
  for (const g of gruppen || []) {
    const idx = [...new Set((Array.isArray(g?.nummern) ? g.nummern : []).map(n => Number(n) - 1))]
      .filter(i => events[i] && !vergeben.has(i)).sort((a, b) => a - b);
    if (idx.length < 2) continue;
    for (const i of idx) vergeben.add(i);
    merged.set(idx[0], _mergeEvents(withRefIds(idx.map(i => events[i]), refs), g));
  }
  return withRefIds(events, refs).flatMap((ev, i) => (merged.has(i) ? [merged.get(i)] : vergeben.has(i) ? [] : [ev]));
}

function _mergeEvents(members, { ereignis, bedeutung }) {
  const best = members.reduce((a, b) => (_datumRang(b) > _datumRang(a) ? b : a));
  const art = members.find(m => m.subtyp !== 'sonstiges') || best;
  const alle = (field) => [...new Set(members.flatMap(m => m[field] || []))];
  const text = (v) => (typeof v === 'string' ? v.trim() : '');
  return {
    ...Object.fromEntries(DATUM_FELDER.map(f => [f, best[f]])),
    typ: art.typ, subtyp: art.subtyp,
    ereignis: text(ereignis) || best.ereignis,
    bedeutung: text(bedeutung) || members.find(m => m.bedeutung)?.bedeutung || '',
    kapitel: alle('kapitel'), seiten: alle('seiten'), chapter_ids: alle('chapter_ids'), page_ids: alle('page_ids'),
    figuren: [...new Map(members.flatMap(m => m.figuren).map(f => [f.id, f])).values()],
  };
}

module.exports = { groupFigureEvents, withRefIds, mergeGroups };
