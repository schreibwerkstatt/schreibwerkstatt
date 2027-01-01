'use strict';
// list_chapters — die Gliederung als Landkarte des Buchs. Bei grossen Büchern die
// Ebene zwischen Titel und Volltext: mit `inhalt` je Abschnitt eine Inhaltsangabe
// (page_summaries, Job page-summaries), mit `chapter_id` nur ein Teilbaum, mit
// `zeitraum` nur datierte Abschnitte eines Zeitraums (Tagebuch) samt den
// Rückblicken des Users, die ihn überlappen.
//
// Kompakt + paginiert: die Zusammenfassung (Summen, hint, Seitenformat) steht VOR
// der Kapitelliste — wird gekürzt, verliert das Modell die hintersten Kapitel, nie
// die Summen. Seiten als Tupel `[page_id, page_name, words(, inhalt)]` statt Objekten
// (spart die Schlüssel pro Seite, bei Büchern mit hunderten Seiten der Hauptteil).
// Passt die Liste nicht in den Ergebnis-Deckel, wird sie eintragsweise abgeschnitten
// und `next_offset` genannt — kein String-Schnitt mitten in einer Seite.
//
// `chapters` ist die Gliederung in Lesereihenfolge (contentStore.bookOutline, SSoT
// order_json): ein Eintrag je zusammenhängender Strecke. Unterkapitel tragen
// `depth`/`parent_chapter_id`; Abschnitte eines Kapitels, die NACH seinen
// Unterkapiteln stehen, kommen als eigener Eintrag mit `continued: true`;
// Abschnitte ohne Kapitel als Eintrag mit `chapter_id: null` an ihrer Stelle.

const contentStore = require('../../../lib/content-store');
const { listChaptersWithStats, listPagesWithStats } = require('../../../db/book-chat/catalog');
const { summaryMap, STALE_MARK } = require('../../../db/page-summaries');
const { latestRueckblickPerZeitraum, getRueckblick } = require('../../../db/rueckblick');
const { listPageNamesForBook } = require('../../../db/content-names');
const { parseDateRange, buildRueckblickCoverage } = require('../rueckblick-dates');
const {
  _truncateResult, resultCapFor, toolHint, offeredList, clampInt, clip, assertScope, zeitraumFilter, openIdeenHint,
} = require('./shared');

const PAGE_FORMAT = '[page_id, page_name, words]';
const PAGE_FORMAT_INHALT = '[page_id, page_name, words, inhalt] (inhalt null = noch keine Inhaltsangabe; «(veraltet)» = Text seither geändert)';
const RUECKBLICK_MAX = 24;
const RUECKBLICK_TEXT_CHARS = 1500;
// Platz für paging_hint im Kopf; untere Grenze eines geteilten Eintrags.
const PAGING_HINT_CHARS = 120;
const ENTRY_MIN_CHARS = 600;

/** Einträge über `maxChars` (JSON) in Stücke mit mindestens einem Abschnitt teilen;
 *  Folgestücke tragen nur Kapitel-Kennung + `continued: true`. Pure. */
function _splitLargeEntries(entries, maxChars) {
  const out = [];
  for (const e of entries) {
    if (e.pages.length < 2 || JSON.stringify(e).length <= maxChars) { out.push(e); continue; }
    const tail = { chapter_id: e.chapter_id, ...(e.chapter_name != null ? { chapter_name: e.chapter_name } : {}), depth: e.depth, continued: true };
    let cur = { ...e, pages: [] };
    let size = JSON.stringify(cur).length;
    for (const p of e.pages) {
      const len = JSON.stringify(p).length + 1;
      if (cur.pages.length && size + len > maxChars) {
        out.push(cur);
        cur = { ...tail, pages: [] };
        size = JSON.stringify(cur).length;
      }
      cur.pages.push(p);
      size += len;
    }
    out.push(cur);
  }
  return out;
}

/** Offene Ideen am Kapitel selbst und an den Abschnitten des Eintrags (ohne
 *  Unterkapitel, die eigene Einträge haben); Feld nur, wenn es welche gibt. */
function _withOpenIdeen(entry, { pages, chapters }) {
  const own = entry.continued ? 0 : chapters.get(entry.chapter_id) || 0;
  const n = entry.pages.reduce((sum, p) => sum + (pages.get(p[0]) || 0), own);
  if (!n) return entry;
  const { pages: list, ...head } = entry;
  return { ...head, offene_ideen: n, pages: list };
}

/** Kapitel-ID + alle Unterkapitel (aus der Gliederung). */
function _subtreeIds(outline, rootId) {
  const ids = new Set([rootId]);
  for (const n of outline) {
    if (n.type === 'chapter' && n.parent_id != null && ids.has(n.parent_id)) ids.add(n.id);
  }
  return ids;
}

/** Rückblicke des Users, deren Zeitraum den Bereich überlappt — verdichtet. */
function _rueckblickeFor(ctx, range) {
  const email = ctx.userEmail || '';
  const rows = latestRueckblickPerZeitraum(ctx.bookId, email);
  if (!rows.length) return [];
  const cov = buildRueckblickCoverage(listPageNamesForBook(ctx.bookId), rows);
  const out = [];
  for (const r of [...rows].sort((a, b) => a.zeitraum.localeCompare(b.zeitraum))) {
    if (out.length >= RUECKBLICK_MAX) break;
    const span = parseDateRange(r.zeitraum);
    if (!span || span.to < range.from || span.from > range.to) continue;
    const result = getRueckblick(r.id, email)?.result_json;
    if (!result) continue;
    const bucket = (r.zeitraum.length === 7 ? cov.months : cov.years)[r.zeitraum];
    out.push({
      zeitraum: r.zeitraum,
      ...(bucket?.rueckblick?.stale ? { stale: true } : {}),
      themen: (result.themen || []).map(t => t?.label).filter(Boolean),
      zusammenfassung: clip(String(result.zusammenfassung || ''), RUECKBLICK_TEXT_CHARS),
    });
  }
  return out;
}

async function tool_list_chapters(input, ctx) {
  const chapterId = Number.isInteger(input?.chapter_id) ? input.chapter_id : null;
  const scopeErr = assertScope(ctx, { chapterId });
  if (scopeErr) return scopeErr;
  const zr = zeitraumFilter(ctx, input?.zeitraum), zf = zr.filter;
  if (zr.error) return zr;
  const withInhalt = input?.inhalt === true;

  const outline = await contentStore.bookOutline(ctx.bookId);
  const chapterWords = new Map(listChaptersWithStats(ctx.bookId).map(r => [r.chapter_id, r.words]));
  const pageRows = listPagesWithStats(ctx.bookId);
  const pageStats = new Map(pageRows.map(p => [p.page_id, p]));
  const summaries = withInhalt ? summaryMap(ctx.bookId) : null;
  const subtree = chapterId != null ? _subtreeIds(outline, chapterId) : null;
  const pageAllowed = (n) => (!subtree || subtree.has(n.chapter_id)) && (!zf || zf.pageIds.has(n.id));

  let totalWords = 0, totalChars = 0;
  for (const p of pageRows) { totalWords += p.words; totalChars += p.chars; }

  // Wortsumme je Kapitel inkl. Unterkapitel (nur ausgewiesen, wenn es welche hat).
  const subtreeWords = new Map();
  const hasSub = new Set();
  for (const n of outline) {
    if (n.type === 'chapter' && n.parent_id != null) hasSub.add(n.parent_id);
    if (n.type !== 'page') continue;
    const w = pageStats.get(n.id)?.words || 0;
    for (const cid of n.chapter_ids) subtreeWords.set(cid, (subtreeWords.get(cid) || 0) + w);
  }

  const allChapters = [];
  const chapterNodes = new Map();
  let cur = null;
  let totalChapters = 0;
  let shownPages = 0, missing = 0, stale = 0;
  for (const n of outline) {
    if (n.type === 'chapter') {
      totalChapters++;
      chapterNodes.set(n.id, n);
      if (subtree && !subtree.has(n.id)) { cur = null; continue; }
      cur = {
        chapter_id:   n.id,
        chapter_name: n.name,
        depth:        n.depth,
        ...(n.parent_id != null ? { parent_chapter_id: n.parent_id } : {}),
        words:        chapterWords.get(n.id) || 0,
        ...(hasSub.has(n.id) ? { words_total: subtreeWords.get(n.id) || 0 } : {}),
        pages:        [],
      };
      allChapters.push(cur);
      continue;
    }
    if (!pageAllowed(n)) continue;
    if (!cur || cur.chapter_id !== n.chapter_id) {
      const ch = n.chapter_id != null ? chapterNodes.get(n.chapter_id) : null;
      cur = ch
        ? { chapter_id: ch.id, chapter_name: ch.name, depth: ch.depth, continued: true, pages: [] }
        : { chapter_id: null, depth: 0, pages: [] };
      allChapters.push(cur);
    }
    const tuple = [n.id, n.name, pageStats.get(n.id)?.words || 0];
    if (summaries) {
      const s = summaries.get(n.id);
      if (!s) missing++;
      else if (s.stale) stale++;
      tuple.push(s ? (s.stale ? STALE_MARK : '') + s.inhalt : null);
    }
    cur.pages.push(tuple);
    shownPages++;
  }
  // Zeitraum: Kapitel ohne Abschnitt im Bereich sind Rauschen — ein Tagebuch hat
  // hunderte Monats-Kapitel.
  const ideen = openIdeenHint(ctx);
  const withIdeen = ideen ? allChapters.map(c => _withOpenIdeen(c, ideen)) : allChapters;
  const chapterEntries = zf ? withIdeen.filter(c => c.pages.length) : withIdeen;

  const filtered = subtree || zf;
  const offset = clampInt(input?.offset, 0, 0);
  const head = {
    total_chapters: totalChapters,
    total_pages:    pageRows.length,
    total_words:    totalWords,
    ...(filtered ? { pages_in_scope: shownPages } : {}),
    ...(chapterId != null ? { chapter_id: chapterId } : {}),
    ...zr.fields,
    hint:           _hint(totalChars, ctx, { filtered, withInhalt, missing, stale }),
    page_format:    withInhalt ? PAGE_FORMAT_INHALT : PAGE_FORMAT,
  };
  if (!head.hint) delete head.hint;
  if (chapterEntries.some(c => c.offene_ideen)) head.ideen_hint = ideen.hint;
  if (zf) {
    const rb = _rueckblickeFor(ctx, zf.range);
    if (rb.length) head.rueckblicke = rb;
  }

  const cap = resultCapFor(ctx);
  // Ein Eintrag, der allein nicht in den Deckel passt (ein Kapitel mit hunderten
  // Abschnitten samt Inhaltsangaben), wird in Folge-Einträge (`continued`) geteilt —
  // so blättert next_offset auch innerhalb des Kapitels, statt dass die Kürzung die
  // Angaben anschneidet. Die Teilung hängt nur an Deckel und Kopf, nicht am offset:
  // jeder Folgeaufruf sieht dieselben Einträge.
  const headChars = JSON.stringify({ ...head, total_entries: 0, offset: 0, next_offset: 0 }).length + PAGING_HINT_CHARS;
  const entries = _splitLargeEntries(chapterEntries, Math.max(ENTRY_MIN_CHARS, cap - headChars));
  if (entries.length !== totalChapters) head.total_entries = entries.length;
  const limit  = clampInt(input?.limit, 0, 0) || entries.length; // 0/fehlend = alle
  let shown = entries.slice(offset, offset + limit);
  const build = (list) => ({
    ...head,
    offset,
    chapters: list,
    ...(offset + list.length < entries.length ? { next_offset: offset + list.length } : {}),
  });
  let out = build(shown);
  // Eintragsweise kürzen, bis es passt (mindestens ein Eintrag bleibt).
  while (shown.length > 1 && JSON.stringify(out).length > cap) {
    shown = shown.slice(0, Math.max(1, Math.floor(shown.length * 0.75)));
    out = build(shown);
  }
  if (out.next_offset != null) {
    out.paging_hint = `Weitere Einträge: erneut mit offset=${out.next_offset} (gleiche Filter) aufrufen.`;
  }
  return _truncateResult(out, cap);
}

function _hint(totalChars, ctx, { filtered, withInhalt, missing, stale }) {
  const parts = [];
  if (withInhalt && missing > 0) {
    parts.push(`${missing} Abschnitt(e) ohne Inhaltsangabe (neu oder noch nicht zusammengefasst) — dort fehlt nur der Überblick, nicht der Text.`);
  }
  if (withInhalt && stale > 0) {
    parts.push(`${stale} Inhaltsangabe(n) «(veraltet)»: der Text wurde seither geändert — für Details den Text lesen.`);
  }
  if (!filtered) {
    const lese = _listChaptersHint(totalChars, ctx.inputBudgetChars, ctx);
    if (lese) parts.push(lese);
  }
  return parts.join(' ') || undefined;
}

// Lade-Hinweis abhängig davon, ob das ganze Buch in das Input-Budget passt.
// Schwelle 50 % des Budgets: lässt Platz für System-Prompt, Tool-Schemas und
// Chat-Historie. Ziel: bei semantischen Selektions-Aufgaben (lustigste/schönste
// Stellen, Ton, Stimmung) den Agenten zur Voll-Lektüre lenken statt zum seriellen
// search_passages-Stichwort-Raten. budget unbekannt → konservativer Wort-Fallback.
// Der Hinweis nennt die BEDINGUNG zuerst und die Erlaubnis danach: «passt in den Kontext»
// ist eine Aussage über Kapazität, kein Auftrag. Sonst liest der Agent Voll-Lektüre als
// Standardweg und lädt auch für eine einzelne Faktenfrage ganze Kapitel.
function _listChaptersHint(totalChars, inputBudgetChars, ctx) {
  const budget = Number(inputBudgetChars) || 0;
  const cheap = offeredList(ctx, ['search_similar', 'search_passages', 'get_figure_profile'], '/');
  const cheapFirst = 'Für eine einzelne Faktenfrage (Alter, Datum, Beruf, Ort, Beziehung) bleibst du '
    + `beim Erst-Kontext${cheap ? ` bzw. ${cheap}` : ''} — Volltext nicht nötig.`;
  const read = [
    toolHint(ctx, 'get_chapter_text', 'ganze Kapitel via get_chapter_text (mehrere gebündelt in EINER Runde)'),
    toolHint(ctx, 'get_pages', 'Abschnitte via get_pages'),
  ].filter(Boolean).join(' oder ');
  if (!read) return undefined;
  if (budget > 0 && totalChars > 0 && totalChars < budget * 0.5) {
    return 'NUR falls die Frage den ganzen Text sichten muss (inhaltliche/semantische Selektion über '
      + 'das Buch — lustigste/schönste/spannendste Stellen, Ton, Stimmung): das ganze Buch passt in den '
      + `Kontext, lade dann ${read} und wähle aus eigener Lektüre aus, statt nach Stichwörtern zu raten. ${cheapFirst}`;
  }
  if (totalChars > 0 && totalChars < 60000) {
    return `Eher kleines Buch – du kannst ${read} laden, WENN die Frage Lektüre statt Stichwort-Suche verlangt. ${cheapFirst}`;
  }
  return undefined;
}

module.exports = { tool_list_chapters };
