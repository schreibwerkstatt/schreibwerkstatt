'use strict';
// Listing-/Lookup-Tools: Buch-Inventar (Kapitel, Figuren, Orte, Szenen,
// Ideen, Buch-Settings, Revisionen). Reines DB-Aggregat, kein
// Volltext-Laden. Temporal-Tools (Kontinuitaet/Zeitstrahl) liegen in tools-timeline.js.

const { getBookSettings, getBookName, worldFactsScanState } = require('../../../db/schema');
const { listWorldFacts, FAKT_KATEGORIE_WL } = require('../../../db/world-facts');
const { narrativeLabels } = require('../narrative-labels');
const { buchtypLabel } = require('../../../lib/buchtyp');
const {
  _truncateResult, _findFigure, toolHint,
  clampInt, pagedList, clip, groupBy, findByName, ambiguousNameError, assertScope, invalidEnum, analysisStand,
  sortByReadingOrder,
} = require('./shared');
const { listMentionPages } = require('../../../db/catalog-mentions');
const { listPageNamesForBook } = require('../../../db/content-names');
const { pageIdAnywhere } = require('../../../db/write-helpers');
const { IDEE_STATUSES, isOpenIdeeStatus, normalizeIdeeStatus } = require('../../../lib/ideen-status');
const { listLocationChaptersWithNames } = require('../../../db/book-chat/text');
const { attachLinks: attachIdeaLinks } = require('../../../db/ideen');
const {
  listIdeenWithPlaces,
  listLocationsWithFirstPage, listLocationChaptersForLocations,
  listLocationFiguresForLocations, listLocationFigures, getLocationIdByLocId,
  getLocationByLocId, listLocationScenesWithPlaces,
  listSongsWithFirstPage, listSongChaptersForSongs, listSongFiguresForSongs,
  listScenesWithPlaces, listSceneFiguresForScenes,
  listSceneLocationsForScenes, listFiguresWithMentions,
} = require('../../../db/book-chat/catalog');

// ── list_ideen ────────────────────────────────────────────────────────────────

const IDEEN_CONTENT_CHARS = 400;
// Volltext-Abruf per idee_ids: so viele Ideen ungekürzt in einem Aufruf.
const IDEEN_FULL_MAX = 20;

function tool_list_ideen(input, ctx) {
  const userEmail = ctx.userEmail || '';
  // `status` ist die Achse (offen → in_arbeit → erledigt, daneben verworfen);
  // `offen_only` ist die Abkuerzung fuer die haeufigste Frage („was ist hier
  // noch offen?") und meint offen UND in_arbeit.
  const badStatus = invalidEnum('status', input?.status, IDEE_STATUSES);
  if (badStatus) return badStatus;
  const statusFilter = input?.status || null;
  const offenOnly = input?.offen_only === true;
  const pageFilter    = Number.isInteger(input?.page_id)    ? input.page_id    : null;
  const chapterFilter = Number.isInteger(input?.chapter_id) ? input.chapter_id : null;
  const scopeErr = assertScope(ctx, { chapterId: chapterFilter, pageId: pageFilter });
  if (scopeErr) return scopeErr;
  // idee_ids: gezielter Abruf mit ungekürztem Text (Zusammenführen/Umschreiben
  // braucht den ganzen Text). Unbekannte ids melden statt still weglassen.
  const ideeIds = Array.isArray(input?.idee_ids)
    ? [...new Set(input.idee_ids.filter(Number.isInteger))].slice(0, IDEEN_FULL_MAX)
    : null;

  let rows = listIdeenWithPlaces(ctx.bookId, userEmail, {
    status: statusFilter, offenOnly, pageId: pageFilter, chapterId: chapterFilter,
  });
  let missing = [];
  if (ideeIds?.length) {
    const want = new Set(ideeIds);
    rows = rows.filter(r => want.has(r.id));
    const found = new Set(rows.map(r => r.id));
    missing = ideeIds.filter(id => !found.has(id));
  }
  const full = !!ideeIds?.length;
  const missHint = missing.length
    ? { hint: `Nicht gefunden (andere Ideen-ID, anderer Filter oder keine Idee des Autors): ${missing.join(', ')}.` }
    : {};
  if (!rows.length) return { ...missHint, ideen: [], total: 0 };

  const total = rows.length;
  // Verknuepfungen (Beat / Motiv / Recherche-Fundstueck …) — Label per JOIN zur Lesezeit (db/ideen.js#attachLinks).
  const items = attachIdeaLinks(rows).map(r => ({
    id: r.id,
    scope: r.scope,
    content: full ? String(r.content || '') : clip(r.content, IDEEN_CONTENT_CHARS),
    ...(!full && String(r.content || '').length > IDEEN_CONTENT_CHARS ? { content_chars: String(r.content).length } : {}),
    status: normalizeIdeeStatus(r.status),
    status_at: r.status_at || null,
    // Fälligkeit nur, wenn gesetzt (Kalendertag) — die meisten Ideen haben keine.
    ...(r.due_date ? { due_date: r.due_date } : {}),
    created_at: r.created_at,
    updated_at: r.updated_at,
    page_id: r.page_id,
    page_name: r.page_name || null,
    chapter_id: r.effective_chapter_id ?? null,
    chapter_name: r.chapter_name || null,
    ...(r.links?.length
      ? { verknuepft: r.links.map(l => ({ art: l.target_kind, id: l.target_id, label: l.label })) }
      : {}),
  }));

  const offen = rows.filter(r => isOpenIdeeStatus(r.status)).length;
  return pagedList(input, ctx, {
    head: { ...missHint, total, offen, abgeschlossen: total - offen },
    key: 'ideen', items,
  });
}

// ── list_locations ────────────────────────────────────────────────────────────

function tool_list_locations(input, ctx) {
  const userEmail = ctx.userEmail || null;
  const chapterFilter = Number.isInteger(input?.chapter_id) ? input.chapter_id : null;
  const scopeErr = assertScope(ctx, { chapterId: chapterFilter });
  if (scopeErr) return scopeErr;

  const rows = listLocationsWithFirstPage(ctx.bookId, userEmail, chapterFilter);
  if (!rows.length) {
    return { locations: [], hint: 'Keine Orte vorhanden. Komplettanalyse ausführen.' };
  }

  const locIds = rows.map(r => r.id);

  const chRows = listLocationChaptersForLocations(locIds);
  const fgRows = listLocationFiguresForLocations(ctx.bookId, userEmail, locIds);

  const chByLoc = groupBy(chRows, r => r.location_id,
    r => ({ chapter_id: r.chapter_id, chapter_name: r.chapter_name || null, haeufigkeit: r.haeufigkeit }));
  const fgByLoc = groupBy(fgRows, r => r.location_id, r => ({ fig_id: r.fig_id, name: r.name || null }));

  return pagedList(input, ctx, {
    head: { ...analysisStand(ctx, 'orte'), total: rows.length },
    key: 'locations',
    items: rows.map(r => {
      const kap = chByLoc.get(r.id) || [];
      return {
        loc_id: r.loc_id,
        name: r.name,
        typ: r.typ || null,
        beschreibung: r.beschreibung || null,
        stimmung: r.stimmung || null,
        erste_erwaehnung: r.erste_erwaehnung || null,
        erste_erwaehnung_page_id: r.erste_erwaehnung_page_id || null,
        erste_erwaehnung_page_name: r.erste_erwaehnung_page_name || null,
        kapitel: kap,
        last_chapter: kap.length ? kap[kap.length - 1] : null,
        figuren: fgByLoc.get(r.id) || [],
      };
    }),
  });
}

// ── list_songs ──────────────────────────────────────────────────────────────

function tool_list_songs(input, ctx) {
  const userEmail = ctx.userEmail || null;
  const chapterFilter = Number.isInteger(input?.chapter_id) ? input.chapter_id : null;
  const scopeErr = assertScope(ctx, { chapterId: chapterFilter });
  if (scopeErr) return scopeErr;

  let figFilterId = null;
  if (input?.figur_id || input?.figur_name) {
    const figRow = _findFigure(input, ctx);
    if (!figRow) return { error: 'Figur nicht gefunden', errorKey: 'chat.toolError.figureNotFound' };
    figFilterId = figRow.id;
  }

  const rows = listSongsWithFirstPage(ctx.bookId, userEmail, {
    chapterId: chapterFilter, figureId: figFilterId,
  });
  if (!rows.length) {
    return { songs: [], total: 0, hint: 'Keine Songs für diesen Filter. Songs werden in der Musikbibliothek bzw. via Komplettanalyse erfasst.' };
  }

  const songIds = rows.map(r => r.id);

  const chRows = listSongChaptersForSongs(songIds);
  const fgRows = listSongFiguresForSongs(songIds);

  const chBy = groupBy(chRows, r => r.song_id,
    r => ({ chapter_id: r.chapter_id, chapter_name: r.chapter_name || null, haeufigkeit: r.haeufigkeit }));
  const fgBy = groupBy(fgRows, r => r.song_id,
    r => ({ fig_id: r.fig_id, name: r.name || null, kontext_typ: r.kontext_typ || null }));

  const total = rows.length;
  const items = rows.map(r => ({
    song_id:                    r.song_uid,
    titel:                      r.titel,
    interpret:                  r.interpret || null,
    art:                        r.art || null,
    genre:                      r.genre || null,
    kontext_typ:                r.kontext_typ || null,
    beschreibung:               r.beschreibung || null,
    stimmung:                   r.stimmung || null,
    erste_erwaehnung:           r.erste_erwaehnung || null,
    erste_erwaehnung_page_id:   r.erste_erwaehnung_page_id || null,
    erste_erwaehnung_page_name: r.erste_erwaehnung_page_name || null,
    kapitel:                    chBy.get(r.id) || [],
    figuren:                    fgBy.get(r.id) || [],
  }));

  return pagedList(input, ctx, { head: { ...analysisStand(ctx, 'songs'), total }, key: 'songs', items });
}

// ── get_location_profile ──────────────────────────────────────────────────────

async function tool_get_location_profile(input, ctx) {
  const userEmail = ctx.userEmail || null;
  let locRow = null;
  const locId = typeof input?.loc_id === 'string' ? input.loc_id.trim() : '';
  if (locId) {
    locRow = getLocationByLocId(ctx.bookId, locId, userEmail);
  }
  if (!locRow && typeof input?.name === 'string' && input.name.trim()) {
    // Namens-Lookup in JS (shared.js#findByName): SQLite-LIKE fände «österreich»
    // nicht in «Österreich-Haus», und ein mehrdeutiger Teilstring nähme still den ersten.
    const hit = findByName(listLocationsWithFirstPage(ctx.bookId, userEmail, null), input.name);
    if (hit.ambiguous) {
      return ambiguousNameError(input.name, hit.ambiguous, l => ({ loc_id: l.loc_id, name: l.name }), 'loc_id');
    }
    locRow = hit.row;
  }
  if (!locRow) return { error: `Ort nicht gefunden.${toolHint(ctx, 'list_locations', ' Erst list_locations rufen, um loc_id/Name zu ermitteln.')}`, errorKey: 'chat.toolError.locationNotFound' };

  const kapitel = listLocationChaptersWithNames(locRow.id).map(r => ({ chapter_id: r.chapter_id, chapter_name: r.chapter_name || null, haeufigkeit: r.haeufigkeit }));

  const figuren = listLocationFigures(ctx.bookId, userEmail, locRow.id).map(r => ({ fig_id: r.fig_id, name: r.name || null }));

  const szenen = listLocationScenesWithPlaces(locRow.id, ctx.bookId, userEmail).map(r => ({
    scene_id: r.scene_id, titel: r.titel, wertung: r.wertung || null,
    chapter_id: r.chapter_id, chapter_name: r.chapter_name || null,
    page_id: r.page_id, page_name: r.page_name || null,
  }));

  // Abschnitte mit Namensnennung in Lesereihenfolge, aus demselben Index wie die
  // Schauplätze-Karte (lib/catalog-mentions.js) — die Kapitel-Ebene der Analyse ist in
  // Büchern mit wenigen grossen Kapiteln zu grob.
  const pageNames = new Map(listPageNamesForBook(ctx.bookId).map(p => [p.page_id, p.page_name]));
  const abschnitte = await sortByReadingOrder(ctx.bookId,
    (listMentionPages('location', ctx.bookId, userEmail).get(locRow.loc_id) || [])
      .filter(m => m.count > 0)
      .map(m => ({ page_id: m.page_id, page_name: pageNames.get(m.page_id) || null, count: m.count })));

  return _truncateResult({
    ...analysisStand(ctx, 'orte'),
    total_kapitel: kapitel.length,
    total_figuren: figuren.length,
    total_szenen: szenen.length,
    total_abschnitte: abschnitte.length,
    loc_id:                     locRow.loc_id,
    name:                       locRow.name,
    typ:                        locRow.typ || null,
    beschreibung:               locRow.beschreibung || null,
    stimmung:                   locRow.stimmung || null,
    erste_erwaehnung:           locRow.erste_erwaehnung || null,
    erste_erwaehnung_page_id:   locRow.erste_erwaehnung_page_id || null,
    erste_erwaehnung_page_name: locRow.erste_erwaehnung_page_name || null,
    kapitel,
    last_chapter: kapitel.length ? kapitel[kapitel.length - 1] : null,
    figuren,
    szenen,
    abschnitte: abschnitte.slice(0, LOCATION_PAGES_MAX),
  });
}
const LOCATION_PAGES_MAX = 80;

// ── list_scenes ───────────────────────────────────────────────────────────────

function tool_list_scenes(input, ctx) {
  const userEmail = ctx.userEmail || null;
  const chapterFilter = Number.isInteger(input?.chapter_id) ? input.chapter_id : null;
  const pageFilter    = Number.isInteger(input?.page_id)    ? input.page_id    : null;
  const scopeErr = assertScope(ctx, { chapterId: chapterFilter, pageId: pageFilter });
  if (scopeErr) return scopeErr;

  let figFilterId = null;
  if (input?.figur_id || input?.figur_name) {
    const figRow = _findFigure(input, ctx);
    if (!figRow) return { error: 'Figur nicht gefunden', errorKey: 'chat.toolError.figureNotFound' };
    figFilterId = figRow.id;
  }
  let locFilterId = null;
  if (input?.loc_id) {
    const locRow = getLocationIdByLocId(ctx.bookId, input.loc_id, userEmail);
    if (!locRow) return { error: 'Ort nicht gefunden', errorKey: 'chat.toolError.locationNotFound' };
    locFilterId = locRow.id;
  }

  const rows = listScenesWithPlaces(ctx.bookId, userEmail, {
    chapterId: chapterFilter, pageId: pageFilter, figureId: figFilterId, locationId: locFilterId,
  });
  if (!rows.length) return { scenes: [], total: 0, hint: 'Keine Szenen für diesen Filter.' };

  const sceneIds = rows.map(r => r.id);

  const sfRows = listSceneFiguresForScenes(sceneIds);
  const slRows = listSceneLocationsForScenes(sceneIds);

  const sfBy = groupBy(sfRows, r => r.scene_id, r => ({ fig_id: r.fig_id, name: r.name }));
  const slBy = groupBy(slRows, r => r.scene_id, r => ({ loc_id: r.loc_id, name: r.name }));

  const total = rows.length;
  const items = rows.map(r => ({
    scene_id: r.id,
    titel: r.titel,
    wertung: r.wertung || null,
    kommentar: r.kommentar || null,
    chapter_id: r.chapter_id, chapter_name: r.chapter_name || null,
    page_id: r.page_id, page_name: r.page_name || null,
    figuren: sfBy.get(r.id) || [],
    orte:    slBy.get(r.id) || [],
  }));

  return pagedList(input, ctx, { head: { ...analysisStand(ctx, 'szenen'), total }, key: 'scenes', items });
}

// ── get_book_settings ─────────────────────────────────────────────────────────

function tool_get_book_settings(_input, ctx) {
  const userEmail = ctx.userEmail || null;
  const settings = getBookSettings(ctx.bookId, userEmail);
  const labels = narrativeLabels(settings);
  return {
    book_id:                  ctx.bookId,
    book_name:                getBookName(ctx.bookId) || null,
    language:                 settings.language,
    region:                   settings.region,
    locale:                   `${settings.language}-${settings.region}`,
    buchtyp:                  settings.buchtyp || null,
    buchtyp_label:            buchtypLabel(settings.buchtyp, settings.language),
    erzaehlperspektive:       settings.erzaehlperspektive || null,
    erzaehlperspektive_label: labels.erzaehlperspektive,
    erzaehlzeit:              settings.erzaehlzeit || null,
    erzaehlzeit_label:        labels.erzaehlzeit,
    buch_kontext:             settings.buch_kontext || null,
    is_finished:              settings.is_finished ? 1 : 0,
    // 0 = bewusst kein Tagesziel, null = nicht gesetzt — beides bleibt unterscheidbar.
    daily_goal_chars:         settings.daily_goal_chars ?? null,
  };
}

// ── list_figures ──────────────────────────────────────────────────────────────
// Der ganze Katalog samt Rolle (Kurzbeschreibung) — «wer kommt vor?» und die
// Namenswahl («welcher Name ist noch frei?») brauchen ALLE Figuren, nicht die
// ersten 50. Figuren als Tupel (spart die Schlüssel je Figur, so passen ~150
// Figuren in den üblichen Deckel); passt der Rest nicht, `next_offset`.

// Als Text wie `page_format` (list_chapters): ein Array im Kopf hielte die
// Werkzeug-Anzeige für die Liste.
const FIGURE_FORMAT = '[fig_id, name, kurzname, typ, praesenz, mentions, rolle] (kurzname null = wie name)';

function tool_list_figures(input, ctx) {
  const userEmail = ctx.userEmail || null;
  const sort = ['mentions_desc', 'name', 'presence_desc'].includes(input?.sort) ? input.sort : 'mentions_desc';

  const all = listFiguresWithMentions(ctx.bookId, userEmail);
  // name: Teilstring über Name + Kurzname — «ist der Name vergeben?» ohne durch
  // eine gekürzte Liste zu blättern (Prod: Antwort aus 73 von 146 Figuren).
  const nameQ = typeof input?.name === 'string' && input.name.trim() ? input.name.trim().toLocaleLowerCase('de') : null;
  const rows = nameQ
    ? all.filter(r => [r.name, r.kurzname].some(n => typeof n === 'string' && n.toLocaleLowerCase('de').includes(nameQ)))
    : all;

  const PRES_ORDER = { 'haupt': 0, 'protagonist': 0, 'haupt-': 0, 'wichtig': 1, 'neben': 2, 'rand': 3, 'statist': 4 };
  const presKey = (p) => {
    if (!p) return 99;
    const k = String(p).toLowerCase();
    for (const key of Object.keys(PRES_ORDER)) if (k.includes(key)) return PRES_ORDER[key];
    return 50;
  };

  const sorted = [...rows];
  if (sort === 'mentions_desc') sorted.sort((a, b) => b.mentions - a.mentions || a.id - b.id);
  else if (sort === 'name')      sorted.sort((a, b) => a.name.localeCompare(b.name));
  else if (sort === 'presence_desc') sorted.sort((a, b) => presKey(a.praesenz) - presKey(b.praesenz) || b.mentions - a.mentions);

  const items = sorted.map(r => [
    r.fig_id,
    r.name,
    r.kurzname && r.kurzname !== r.name ? r.kurzname : null,
    r.typ || null,
    r.praesenz || null,
    r.mentions,
    r.rolle || null,
  ]);
  const head = nameQ
    ? {
      ...analysisStand(ctx, 'figuren'), total: all.length, matched: rows.length, figure_format: FIGURE_FORMAT,
      ...(rows.length ? {} : { hint: `Keine Figur im Katalog, deren Name oder Kurzname «${input.name.trim()}» enthält. Randfiguren ohne Analyse-Eintrag findet nur die Textsuche.` }),
    }
    : { ...analysisStand(ctx, 'figuren'), total: rows.length, figure_format: FIGURE_FORMAT };
  return pagedList(input, ctx, { head, key: 'results', items });
}

// ── list_world_facts ────────────────────────────────────────────────────────
// Deklaratives Buch-Wissen (Weltregeln/Fakten) aus der Komplettanalyse, über den
// SSoT-Lesepfad db/world-facts.js#listWorldFacts (Kapitelnamen per JOIN zur
// Lesezeit). Optionale Filter: kategorie (Whitelist-Key), subjekt (Teilstring,
// auch bei Umlauten gross-/kleinschreibungsunabhängig).
//
// Leerer Index heisst „nie analysiert", nicht „das Buch hat keine Weltregeln":
// `scanned` trennt beides, damit der Agent aus einer leeren Antwort nicht
// schliesst, es gebe nichts, und die Aussage als Fakt weitergibt.
/** Abschnittsname → page_id, nur für Namen, die im Buch eindeutig sind — typografisch
 *  tolerant wie die Schreibpfade (db/write-helpers.js#pageIdAnywhere). */
function _pageIdResolver(bookId) {
  const byChapter = {};
  for (const p of listPageNamesForBook(bookId)) {
    const n = String(p.page_name || '').trim();
    if (!n) continue;
    const m = (byChapter[p.chapter_id ?? 0] ??= {});
    // Zwei gleichnamige Abschnitte im selben Kapitel: der Name löst nicht auf.
    m[n] = Object.hasOwn(m, n) && m[n] !== p.page_id ? null : p.page_id;
  }
  return seite => (seite ? pageIdAnywhere(byChapter, String(seite).trim()) : null);
}

function tool_list_world_facts(input, ctx) {
  const userEmail = ctx.userEmail || null;
  const kategorie = typeof input?.kategorie === 'string' && input.kategorie.trim() ? input.kategorie.trim().toLowerCase() : null;
  const subjekt   = typeof input?.subjekt === 'string' && input.subjekt.trim() ? input.subjekt.trim() : null;
  const badKategorie = invalidEnum('kategorie', kategorie, [...FAKT_KATEGORIE_WL]);
  if (badKategorie) return { ...badKategorie, fakten: [] };

  const rows = listWorldFacts(ctx.bookId, userEmail, { kategorien: kategorie ? [kategorie] : null, subjekt, withRefuted: true });
  if (!rows.length) {
    const { scanned } = worldFactsScanState(ctx.bookId, userEmail);
    const hint = !scanned
      ? 'Der Buchfakten-Index ist NICHT erhoben (Komplettanalyse nie gelaufen). Das ist keine Aussage über das Buch — sage nicht, es gebe keine Weltregeln, sondern nutze andere Werkzeuge oder benenne die Lücke.'
      : (kategorie !== null || subjekt !== null)
        ? 'Index erhoben, aber zu diesem Filter kein Fakt. Ohne kategorie/subjekt erneut fragen, bevor du „nicht etabliert" schliesst.'
        : 'Index erhoben, enthält aber keinen einzigen Buchfakt.';
    return { fakten: [], scanned, hint };
  }

  // Abschnitt des Fakts: die Analyse hält ihn als Namen (`seite`) fest. Eindeutige
  // Abschnittsnamen lösen auf eine page_id auf — damit lässt sich die Stelle lesen.
  const pageIdOf = _pageIdResolver(ctx.bookId);
  return pagedList(input, ctx, {
    head: { ...analysisStand(ctx, 'fakten'), total: rows.length, scanned: true },
    key: 'fakten',
    items: rows.map(r => {
      const pageId = pageIdOf(r.seite);
      return {
        kategorie:    r.kategorie || null,
        subjekt:      r.subjekt || null,
        fakt:         r.fakt,
        seite:        r.seite || null,
        ...(pageId != null ? { page_id: pageId } : {}),
        kapitel:      r.kapitel,
        // Faktencheck: per Quelle als real falsch belegt — Buchaussage, keine reale Tatsache.
        ...(r.widerlegt ? { real_widerlegt: true } : {}),
      };
    }),
  });
}

module.exports = {
  tool_list_ideen,
  tool_list_locations,
  tool_get_location_profile,
  tool_list_scenes,
  tool_list_songs,
  tool_get_book_settings,
  tool_list_figures,
  tool_list_world_facts,
};
