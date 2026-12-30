'use strict';
// Erzählraster: eine Zeile je Abschnitt in Lesereihenfolge, darüber die Kapitel als Summe
// ihres Teilbaums. Pure, ohne DB und ohne KI — gerechnet aus dem, was der Index schon
// kennt (page_stats, Figurennennungen, Zeitstrahl); die Zeilen sammelt db/narrative-grid.js.
//
// Einheit ist der Abschnitt, nicht das Kapitel: ein Buch aus fünf Teilen à 30'000 Wörter
// hätte je Teil einen Wert, der nichts mehr unterscheidet.

const { buildChapterRollup } = require('./chapter-rollup');

const NARRATIVE_GRID_THRESHOLDS = {
  PERIOD_GAP_YEARS: 2,        // Jahre bis zu diesem Abstand gehören zur selben Handlungszeit
  NARRATOR_MIN_PAGES: 3,      // erst ab so vielen Abschnitten mit Erzähler-«ich» ist es ein Stilmittel
  NARRATOR_GAP_MIN_RUN: 5,    // so viele Abschnitte in Folge ohne ihn ⇒ Befund
};
const T = NARRATIVE_GRID_THRESHOLDS;
const UNCAT = '__uncat__';

/** Erkannte Erzählform eines Kapitels gegen die Soll-Form: `abweichung`, `gemischt`
 *  (wechselt im Kapitel — Rückblenden, Protokolle; nur ein Hinweis) oder null. Soll
 *  «gemischt» ist tolerant. */
function compareErzaehlform(soll, ist) {
  if (!soll || soll === 'gemischt' || !ist || ist === soll) return null;
  return ist === 'gemischt' ? 'gemischt' : 'abweichung';
}

/** Handlungszeit aus den datierten Ereignissen eines Abschnitts.
 *  `events`: [{ jahr, monat, endeJahr, endeMonat }].
 *  Liegt mehr als die Hälfte nahe beieinander, gilt diese Gruppe und der Rest steht in
 *  `neben` (Rückblende, Geburtsjahr). Sonst rafft der Abschnitt: die ganze Spanne gilt.
 *  Monate nur, wenn jedes Ereignis der Gruppe einen trägt. */
function mainPeriod(events) {
  const list = (events || []).filter(e => Number.isFinite(e?.jahr) && e.jahr !== 0)
    .map(e => {
      const spanne = Number.isFinite(e.endeJahr) && e.endeJahr >= e.jahr;
      return { von: e.jahr, bis: spanne ? e.endeJahr : e.jahr, vm: e.monat || null, bm: spanne ? (e.endeMonat || null) : (e.monat || null) };
    })
    .sort((a, b) => a.von - b.von || a.bis - b.bis);
  if (!list.length) return null;
  const groups = [];
  for (const e of list) {
    const g = groups[groups.length - 1];
    if (g && e.von - g.bis <= T.PERIOD_GAP_YEARS) { g.items.push(e); g.bis = Math.max(g.bis, e.bis); }
    else groups.push({ items: [e], bis: e.bis });
  }
  const main = groups.find(g => g.items.length * 2 > list.length);
  const items = main ? main.items : list;
  const monate = items.every(e => e.vm && e.bm);
  const key = (y, m) => y * 12 + (m || 1);
  const start = items.reduce((m, e) => (key(e.von, e.vm) < key(m.von, m.vm) ? e : m));
  const ende = items.reduce((m, e) => (key(e.bis, e.bm) > key(m.bis, m.bm) ? e : m));
  const drin = new Set(items);
  return {
    von: start.von, bis: ende.bis,
    vonMonat: monate ? start.vm : null, bisMonat: monate ? ende.bm : null,
    neben: [...new Set(list.filter(e => !drin.has(e)).map(e => e.von))],
  };
}

const _spanne = (zeiten) => {
  const z = zeiten.filter(Boolean);
  if (!z.length) return null;
  return { von: Math.min(...z.map(x => x.von)), bis: Math.max(...z.map(x => x.bis)), vonMonat: null, bisMonat: null, neben: [] };
};

const _dialog = (pages) => {
  const chars = pages.reduce((s, p) => s + (p.chars || 0), 0);
  return chars ? pages.reduce((s, p) => s + (p.dialog_chars || 0), 0) / chars : null;
};

/** Meistgenannte Figur einer Kapitelmenge: Nennungen je Figur summiert. */
function _topFigur(keys, mentionsByChapter) {
  const sum = new Map();
  for (const k of keys) {
    for (const m of mentionsByChapter.get(k) || []) sum.set(m.figure_id, (sum.get(m.figure_id) || 0) + m.count);
  }
  let best = null;
  for (const [id, n] of sum) if (!best || n > best.n) best = { id, n };
  return best?.id ?? null;
}

/**
 * @param {object} input
 *   chapters  [{ chapter_id, chapter_name, parent_chapter_id, position }] — ohne ausgeschlossene
 *   pages     [{ page_id, name, chapter_id|null, words, chars, dialog_chars, ich }] in Lesereihenfolge, nur mit Text
 *   events    [{ page_id, jahr, monat, endeJahr, endeMonat }]
 *   topByPage Map(page_id → figure_id), mentionsByChapter Map(chapterKey → [{ figure_id, count }])
 *   figuren   Map(figure_id → { id: fig_id, name })
 *   perspektive  Soll- bzw. überwiegende Perspektive des Buchs
 * @returns {{ rows: object[], pageCount: number, showIch: boolean, luecken: object[] }}
 */
function buildNarrativeGrid({ chapters, pages, events, topByPage, mentionsByChapter, figuren, perspektive }) {
  const known = new Set(chapters.map(c => String(c.chapter_id)));
  const byChapter = new Map();
  for (const p of pages) {
    const k = p.chapter_id != null && known.has(String(p.chapter_id)) ? String(p.chapter_id) : UNCAT;
    if (!byChapter.has(k)) byChapter.set(k, []);
    byChapter.get(k).push(p);
  }
  const eventsByPage = new Map();
  for (const e of events) {
    if (!eventsByPage.has(e.page_id)) eventsByPage.set(e.page_id, []);
    eventsByPage.get(e.page_id).push(e);
  }
  const zeitOf = new Map(pages.map(p => [p.page_id, mainPeriod(eventsByPage.get(p.page_id))]));
  const showIch = perspektive === 'er_sie_auktorial'
    && pages.filter(p => p.ich > 0).length >= T.NARRATOR_MIN_PAGES;

  const rollup = buildChapterRollup(chapters, [...byChapter.keys()].filter(k => k !== UNCAT));
  if (byChapter.has(UNCAT)) {
    rollup.push({ key: UNCAT, chapter_id: null, name: null, depth: 1, parent_key: null, has_children: false, keys: [UNCAT] });
  }
  const rows = [];
  const luecken = [];
  for (const c of rollup) {
    const own = byChapter.get(c.key) || [];
    const all = c.keys.flatMap(k => byChapter.get(k) || []);
    const haupt = _topFigur(c.keys, mentionsByChapter);
    // Kapitel mit genau einem Abschnitt: eine Zeile, die beide vertritt.
    const solo = !c.has_children && own.length === 1 && c.key !== UNCAT ? own[0] : null;
    rows.push({
      key: c.key, kind: 'kapitel', chapter_id: c.chapter_id, page_id: solo?.page_id ?? null, name: c.name,
      depth: c.depth, parent_key: c.parent_key, has_children: c.has_children || (own.length > 0 && !solo),
      words: all.reduce((s, p) => s + (p.words || 0), 0), dialog: _dialog(all),
      ich: all.reduce((s, p) => s + (p.ich || 0), 0),
      zeit: solo ? zeitOf.get(solo.page_id) : _spanne(all.map(p => zeitOf.get(p.page_id))),
      figur: figuren.get(haupt) || null, figurAnders: false,
    });
    if (!solo) {
      for (const p of own) {
        const top = topByPage.get(p.page_id) ?? null;
        rows.push({
          key: 'p' + p.page_id, kind: 'seite', chapter_id: c.chapter_id, page_id: p.page_id, name: p.name,
          depth: c.depth + 1, parent_key: c.key, has_children: false,
          words: p.words || 0, dialog: _dialog([p]), ich: p.ich || 0,
          zeit: zeitOf.get(p.page_id), figur: figuren.get(top) || null,
          figurAnders: top != null && haupt != null && top !== haupt,
        });
      }
    }
    if (showIch && c.key !== UNCAT) luecken.push(..._narratorGaps(c, own));
  }
  return { rows, pageCount: pages.length, showIch, luecken };
}

/** Strecken eines Kapitels, in denen sich die Erzählstimme nicht als «ich» meldet. */
function _narratorGaps(chapter, pages) {
  const out = [];
  let run = [];
  const flush = () => {
    if (run.length >= T.NARRATOR_GAP_MIN_RUN) {
      out.push({
        chapter_id: chapter.chapter_id, kapitel: chapter.name, n: run.length,
        words: run.reduce((s, p) => s + (p.words || 0), 0),
        vonPageId: run[0].page_id, von: run[0].name, bis: run[run.length - 1].name,
      });
    }
    run = [];
  };
  for (const p of pages) { if (p.ich > 0) flush(); else run.push(p); }
  flush();
  return out;
}

module.exports = { buildNarrativeGrid, mainPeriod, compareErzaehlform, NARRATIVE_GRID_THRESHOLDS };
