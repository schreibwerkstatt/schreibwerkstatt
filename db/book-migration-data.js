'use strict';

// Optionale Extra-Daten fuer die Buch-Migration (.swbook v2): Komplettanalyse-
// Entities, gespeicherte Lektorats-Checks und Chat-Verlaeufe. Kernformat
// (Pages/Kapitel/Settings) bleibt in lib/book-bundle.js — hier liegt nur das,
// was direkten DB-Zugriff braucht (zu viele Tabellen fuer eine pure Facade).
//
//   collectExtras(bookId, { analysis, lektorat, chats, research })  → plain JSON
//   restoreExtras(bookId, extras, maps, importerEmail)    → counts
//
// `maps` = { pageIdMap: Map<srcPageId,newPageId>, chapterIdMap: Map<...> } —
// gefuellt vom Import-Worker beim Anlegen der Seiten/Kapitel. Alle uebrigen
// Entity-IDs (figures/locations/scenes/songs/storylines/events/checks/issues)
// werden hier waehrend des Inserts remapped. `user_email` aller Zeilen wird auf
// den importierenden User gesetzt — Owner nach Import = Importer, und es haelt
// die app_users-FK gueltig (Quell-User existiert auf der Zielinstanz evtl. nicht).
//
// GENAU EINE ANALYSE: weil beim Restore alle Zeilen dieselbe E-Mail bekommen,
// darf der Analyse-Block nur die Analyse EINES Users tragen — sonst verschmelzen
// zwei Kataloge desselben Buchs zu einem, in dem jede Figur zweimal steht.
// Durchgesetzt auf beiden Seiten: _pickScope beim Sammeln, _restoreToOneScope
// beim Einspielen. Lektorat und Chats sind davon bewusst ausgenommen (Protokolle,
// die nebeneinander bestehen koennen).

const { db } = require('./connection');
// Bundles aus fremden Instanzen können Alt-Zeilen mit 0-Platzhaltern statt NULL
// in den Datumsspalten tragen (siehe lib/datum-parse#normalizeDatumFields) —
// beim Import bereinigen, sonst wandert der Defekt mit dem Buch mit.
const { normalizeDatumFields } = require('../lib/datum-parse');
const { normNaehe } = require('../lib/relation-naehe');
const { SONG_ARTEN } = require('../lib/song-arten');
const { suppressRelation } = require('./figures/relation-edits');
const { manualFieldSet, serializeManualFields } = require('./location-fields');
const { EVENT, FACT, RELATION } = require('./manual-fields');
const { manualFieldSet: figureFieldSet, serializeManualFields: serializeFigureFields } = require('./figures/fields');
const { normFaktKategorie, markWorldFactsScanned } = require('./world-facts');
const searchIndex = require('../lib/search');
const { collectResearch, restoreResearch } = require('./book-migration-data/research');
const { FIGURE_EXTRA_QUERIES, restoreFigureExtras } = require('./book-migration-data/figure-extras');
const { IDEEN_QUERIES, restoreIdeen } = require('./book-migration-data/ideen');
const { STAND_QUERY, restoreStand } = require('./book-migration-data/stand');
const { collectWerk, restoreWerk } = require('./book-migration-data/werk');

function _now() { return new Date().toISOString(); }

// ── Analyse-Scope ─────────────────────────────────────────────────────────────

// Die Analyse-Tabellen mit eigener `user_email`-Spalte. Der Analyse-Block ist
// PRO USER skopiert: jeder Mitarbeitende hat seine EIGENE Komplettanalyse
// desselben Buchs (eigene Figuren, Orte, Szenen, Weltfakten, Zeitstrahl …).
const SCOPED_TABLES = [
  'figures', 'locations', 'figure_scenes', 'songs', 'world_facts',
  'zeitstrahl_events', 'continuity_checks', 'ideen',
];

// Vorhandene Analyse-Scopes eines Buchs, der zeilenreichste zuerst (Tie-Break:
// E-Mail, damit die Wahl reproduzierbar ist).
function _analysisScopes(bookId) {
  const sql = SCOPED_TABLES
    .map(t => `SELECT user_email FROM ${t} WHERE book_id = ?`)
    .join(' UNION ALL ');
  return db.prepare(`
    SELECT user_email AS email, COUNT(*) AS n FROM (${sql})
    GROUP BY user_email ORDER BY n DESC, email
  `).all(...SCOPED_TABLES.map(() => bookId));
}

/** Genau EINE Analyse waehlen: die des uebergebenen Users, sonst die
 *  vollstaendigste. **Why:** beim Restore bekommen alle Zeilen die E-Mail des
 *  Importierenden (der Quell-User existiert auf der Zielinstanz nicht) — zwei
 *  mitgenommene Analysen werden dabei zu EINEM Katalog verschmolzen, in dem
 *  jede Figur zweimal steht. Die drei Tabellen mit UNIQUE(book_id, key,
 *  user_email) verraten das an einem umbenannten Schluessel (`fig_3__2`, siehe
 *  `_uniqueKey`), die uebrigen (Szenen/Weltfakten/Zeitstrahl/Kontinuitaet/
 *  Ideen) verdoppeln sich lautlos. Ein Buch mit zwei Analysen ist der
 *  Normalfall, sobald zwei Leute daran arbeiten. */
function _pickScope(scopes, preferEmail) {
  if (!scopes.length) return { email: preferEmail ?? null, skipped: [] };
  const want = preferEmail ?? null;
  const chosen = scopes.find(s => (s.email ?? null) === want) || scopes[0];
  return { email: chosen.email ?? null, skipped: scopes.filter(s => s !== chosen) };
}

// ── Collect ───────────────────────────────────────────────────────────────────

function _all(sql, ...args) { return db.prepare(sql).all(...args); }

// JOIN-Scoping auf book_id fuer Bridge-/Kind-Tabellen ohne eigene book_id-Spalte;
// zusaetzlich auf genau EINEN Analyse-Scope (`user_email` des Traegers, siehe
// _pickScope). `storylines` hat keine user_email (UNIQUE(book_id, name)) und
// bleibt darum ungefiltert.
function collectAnalysis(bookId, scopeEmail = null) {
  const em = scopeEmail ?? null;
  const q = (sql) => _all(sql, bookId, em);
  return {
    figures:               q('SELECT * FROM figures WHERE book_id = ? AND user_email IS ?'),
    figureTags:            q('SELECT ft.* FROM figure_tags ft JOIN figures f ON f.id = ft.figure_id WHERE f.book_id = ? AND f.user_email IS ?'),
    ...Object.fromEntries(Object.entries(FIGURE_EXTRA_QUERIES).map(([k, sql]) => [k, q(sql)])),
    figureRelations:       q('SELECT * FROM figure_relations WHERE book_id = ? AND user_email IS ?'),
    figureRelationSuppressions: q('SELECT * FROM figure_relation_suppressions WHERE book_id = ? AND user_email IS ?'),
    figureAppearances:     q('SELECT fa.* FROM figure_appearances fa JOIN figures f ON f.id = fa.figure_id WHERE f.book_id = ? AND f.user_email IS ?'),
    figureEvents:          q('SELECT fe.* FROM figure_events fe JOIN figures f ON f.id = fe.figure_id WHERE f.book_id = ? AND f.user_email IS ?'),
    pageFigureMentions:    q('SELECT pfm.* FROM page_figure_mentions pfm JOIN figures f ON f.id = pfm.figure_id WHERE f.book_id = ? AND f.user_email IS ?'),
    figurePageBelege:      q('SELECT b.* FROM figure_page_belege b JOIN figures f ON f.id = b.figure_id WHERE f.book_id = ? AND f.user_email IS ?'),
    locations:             q('SELECT * FROM locations WHERE book_id = ? AND user_email IS ?'),
    locationFigures:       q('SELECT lf.* FROM location_figures lf JOIN locations l ON l.id = lf.location_id WHERE l.book_id = ? AND l.user_email IS ?'),
    locationChapters:      q('SELECT lc.* FROM location_chapters lc JOIN locations l ON l.id = lc.location_id WHERE l.book_id = ? AND l.user_email IS ?'),
    scenes:                q('SELECT * FROM figure_scenes WHERE book_id = ? AND user_email IS ?'),
    sceneFigures:          q('SELECT sf.* FROM scene_figures sf JOIN figure_scenes s ON s.id = sf.scene_id WHERE s.book_id = ? AND s.user_email IS ?'),
    sceneLocations:        q('SELECT sl.* FROM scene_locations sl JOIN figure_scenes s ON s.id = sl.scene_id WHERE s.book_id = ? AND s.user_email IS ?'),
    songs:                 q('SELECT * FROM songs WHERE book_id = ? AND user_email IS ?'),
    songFigures:           q('SELECT sf.* FROM song_figures sf JOIN songs s ON s.id = sf.song_id WHERE s.book_id = ? AND s.user_email IS ?'),
    songChapters:          q('SELECT sc.* FROM song_chapters sc JOIN songs s ON s.id = sc.song_id WHERE s.book_id = ? AND s.user_email IS ?'),
    worldFacts:            q('SELECT * FROM world_facts WHERE book_id = ? AND user_email IS ?'),
    worldFactChapters:     q('SELECT wfc.* FROM world_fact_chapters wfc JOIN world_facts wf ON wf.id = wfc.fact_id WHERE wf.book_id = ? AND wf.user_email IS ?'),
    worldFactPages:        q('SELECT wfp.* FROM world_fact_pages wfp JOIN world_facts wf ON wf.id = wfp.fact_id WHERE wf.book_id = ? AND wf.user_email IS ?'),
    storylines:            _all('SELECT * FROM storylines WHERE book_id = ?', bookId),
    zeitstrahlEvents:      q('SELECT * FROM zeitstrahl_events WHERE book_id = ? AND user_email IS ?'),
    zeitstrahlEventChapters: q('SELECT zec.* FROM zeitstrahl_event_chapters zec JOIN zeitstrahl_events ze ON ze.id = zec.event_id WHERE ze.book_id = ? AND ze.user_email IS ?'),
    zeitstrahlEventPages:  q('SELECT zep.* FROM zeitstrahl_event_pages zep JOIN zeitstrahl_events ze ON ze.id = zep.event_id WHERE ze.book_id = ? AND ze.user_email IS ?'),
    zeitstrahlEventFigures: q('SELECT zef.* FROM zeitstrahl_event_figures zef JOIN zeitstrahl_events ze ON ze.id = zef.event_id WHERE ze.book_id = ? AND ze.user_email IS ?'),
    continuityChecks:      q('SELECT * FROM continuity_checks WHERE book_id = ? AND user_email IS ?'),
    continuityIssues:      q('SELECT * FROM continuity_issues WHERE book_id = ? AND user_email IS ?'),
    continuityIssueFigures: q('SELECT cif.* FROM continuity_issue_figures cif JOIN continuity_issues ci ON ci.id = cif.issue_id WHERE ci.book_id = ? AND ci.user_email IS ?'),
    continuityIssueChapters: q('SELECT cic.* FROM continuity_issue_chapters cic JOIN continuity_issues ci ON ci.id = cic.issue_id WHERE ci.book_id = ? AND ci.user_email IS ?'),
    analysisStand:         q(STAND_QUERY),
    ...Object.fromEntries(Object.entries(IDEEN_QUERIES).map(([k, sql]) => [k, q(sql)])),
  };
}

function collectLektorat(bookId) {
  return {
    pageChecks: _all('SELECT pc.* FROM page_checks pc JOIN pages p ON p.page_id = pc.page_id WHERE p.book_id = ?', bookId),
  };
}

function collectChats(bookId) {
  return {
    sessions: _all('SELECT * FROM chat_sessions WHERE book_id = ?', bookId),
    messages: _all('SELECT cm.* FROM chat_messages cm JOIN chat_sessions cs ON cs.id = cm.session_id WHERE cs.book_id = ?', bookId),
  };
}

// Liefert nur die angeforderten Bloecke; nicht angeforderte bleiben weg.
// `scopeEmail` waehlt die mitgenommene Analyse (die des exportierenden Users,
// sonst die vollstaendigste — siehe _pickScope). Lektorat und Chats bleiben
// bewusst ungefiltert: sie sind Protokolle und koennen nebeneinander bestehen,
// waehrend zwei Analyse-Kataloge desselben Buchs sich beim Restore vermischen.
// Die uebersprungenen Scopes stehen in `out.analysisScope` — der Aufrufer soll
// sagen koennen, dass er nicht alles mitnimmt.
function collectExtras(bookId, { analysis = false, lektorat = false, chats = false, research = false, werk = false } = {}, scopeEmail = null) {
  const out = {};
  if (analysis) {
    const scope = _pickScope(_analysisScopes(bookId), scopeEmail);
    out.analysis = collectAnalysis(bookId, scope.email);
    out.analysisScope = {
      email: scope.email,
      skippedScopes: scope.skipped.length,
      skippedRows: scope.skipped.reduce((n, s) => n + s.n, 0),
    };
  }
  if (lektorat) out.lektorat = collectLektorat(bookId);
  if (chats)    out.chats = collectChats(bookId);
  if (research) out.research = collectResearch(bookId);
  // Werk-Block im selben User-Scope wie die Analyse (Plot-Board, Läufe …).
  if (werk)     out.werk = collectWerk(bookId, out.analysisScope ? out.analysisScope.email : scopeEmail);
  return out;
}

// ── Restore ─────────────────────────────────────────────────────────────────

// Letzte Absicherung fuer die drei Natural-Keys mit UNIQUE(book_id, key,
// user_email): fig_id / loc_id / song_uid. Der Normalfall ist, dass hier nichts
// zu tun ist — _restoreToOneScope schneidet das Bundle vorher auf EINE Analyse,
// und innerhalb einer Analyse sind die Schluessel schon eindeutig. Greift also
// nur noch bei von Hand gebauten oder beschaedigten Bundles; das Umbenennen
// haelt den INSERT am Leben, ist aber KEIN Weg, zwei Analysen zu vereinen (das
// Ergebnis waere ein Katalog, in dem jede Figur zweimal steht).
function _uniqueKey(used, key) {
  const base = key || '';
  if (!used.has(base)) { used.add(base); return base; }
  let i = 2;
  while (used.has(`${base}__${i}`)) i += 1;
  const nk = `${base}__${i}`;
  used.add(nk);
  return nk;
}

// Die Trage-Tabellen des Analyse-Blocks im Bundle (Pendant zu SCOPED_TABLES).
// Bruecken-Zeilen haengen an ihnen und fallen ueber die leeren id-Maps von selbst
// weg (jeder Bruecken-INSERT unten prueft `if (!fid) continue`).
const SCOPED_ARRAYS = [
  'figures', 'figureRelations', 'locations', 'scenes', 'songs', 'worldFacts',
  'zeitstrahlEvents', 'continuityChecks', 'continuityIssues', 'ideen',
];

/** Ein Bundle darf nur EINE Analyse einspielen. Neue Bundles tragen von sich aus
 *  nur eine (collectExtras skopiert beim Export); aeltere Bundles und solche aus
 *  fremden Instanzen koennen mehrere enthalten. Dieselbe Regel wie beim Export:
 *  die vollstaendigste gewinnt, der Rest bleibt draussen — hier gibt es keinen
 *  bevorzugten User, weil die Quell-Adressen auf dieser Instanz nichts bedeuten.
 *  Ohne diesen Schnitt landet jede Figur zweimal im Katalog (mit umbenanntem
 *  `fig_id`, siehe `_uniqueKey`) und Szenen/Weltfakten/Zeitstrahl verdoppeln sich
 *  ohne jedes Signal. Kuerzt die uebergebenen Arrays in place. */
function _restoreToOneScope(data) {
  const perScope = new Map();
  for (const k of SCOPED_ARRAYS) {
    for (const r of (Array.isArray(data[k]) ? data[k] : [])) {
      const e = r?.user_email ?? null;
      perScope.set(e, (perScope.get(e) || 0) + 1);
    }
  }
  if (perScope.size <= 1) return { skippedScopes: 0, skippedRows: 0 };
  const scopes = [...perScope].map(([email, n]) => ({ email, n }))
    .sort((a, b) => b.n - a.n || String(a.email).localeCompare(String(b.email)));
  const keep = scopes[0].email;
  let skippedRows = 0;
  for (const k of SCOPED_ARRAYS) {
    if (!Array.isArray(data[k])) continue;
    const kept = data[k].filter(r => (r?.user_email ?? null) === keep);
    skippedRows += data[k].length - kept.length;
    data[k] = kept;
  }
  return { skippedScopes: scopes.length - 1, skippedRows };
}

function restoreAnalysis(bookId, data, ctx) {
  if (!data || typeof data !== 'object') return {};
  const { pageOf, chapterOf, email } = ctx;
  const counts = _restoreToOneScope(data);
  const arr = (k) => (Array.isArray(data[k]) ? data[k] : []);

  const figMap = new Map();      // srcFigureId  → newId
  const locMap = new Map();      // srcLocationId → newId
  const sceneMap = new Map();    // srcSceneId   → newId
  const songMap = new Map();     // srcSongId    → newId
  const slMap = new Map();       // srcStorylineId → newId
  const evMap = new Map();       // srcEventId   → newId
  const factMap = new Map();     // srcFactId    → newId
  const checkMap = new Map();    // srcCheckId   → newId
  const issueMap = new Map();    // srcIssueId   → newId

  // 1) storylines
  const insSl = db.prepare('INSERT INTO storylines (book_id,name,farbe,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?)');
  for (const r of arr('storylines')) {
    const res = insSl.run(bookId, r.name, r.farbe ?? null, r.sort_order ?? 0, r.created_at || _now(), r.updated_at || _now());
    slMap.set(r.id, res.lastInsertRowid);
  }

  // 2) figures
  const usedFig = new Set();
  const insFig = db.prepare(`INSERT INTO figures
    (book_id,fig_id,name,kurzname,typ,geburtstag,geschlecht,beruf,beschreibung,sort_order,meta,updated_at,user_email,
     sozialschicht,praesenz,rolle,motivation,konflikt,entwicklung,erste_erwaehnung,erste_erwaehnung_page_id,
     schluesselzitate,wohnadresse,aeusseres,stimme,hintergrund,arc,manually_edited,ki_name,ist_erzaehler,weitere_namen,verstorben,todestag,
     manual_fields,ki_werte,namenlos)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  for (const r of arr('figures')) {
    const res = insFig.run(
      bookId, _uniqueKey(usedFig, r.fig_id), r.name, r.kurzname ?? null, r.typ ?? null, r.geburtstag ?? null,
      r.geschlecht ?? null, r.beruf ?? null, r.beschreibung ?? null, r.sort_order ?? 0, r.meta ?? null,
      r.updated_at || _now(), email, r.sozialschicht ?? null, r.praesenz ?? null, r.rolle ?? null,
      r.motivation ?? null, r.konflikt ?? null, r.entwicklung ?? null, r.erste_erwaehnung ?? null,
      pageOf(r.erste_erwaehnung_page_id), r.schluesselzitate ?? null, r.wohnadresse ?? null,
      r.aeusseres ?? null, r.stimme ?? null, r.hintergrund ?? null, r.arc ?? null,
      r.manually_edited ? 1 : 0, r.ki_name ?? null, r.ist_erzaehler ? 1 : 0, r.weitere_namen ?? null,
      r.verstorben ? 1 : 0, r.todestag ?? null, serializeFigureFields(figureFieldSet(r)), r.ki_werte ?? null, r.namenlos ?? null,
    );
    figMap.set(r.id, res.lastInsertRowid);
  }

  const insTag = db.prepare('INSERT OR IGNORE INTO figure_tags (figure_id,tag) VALUES (?,?)');
  for (const r of arr('figureTags')) {
    const fid = figMap.get(r.figure_id);
    if (fid) insTag.run(fid, r.tag);
  }

  // Schulweg, Berufsweg, Hobbys (db/book-migration-data/figure-extras.js).
  restoreFigureExtras(arr, { figMap, pageOf });

  const insRel = db.prepare(`INSERT OR IGNORE INTO figure_relations
    (book_id,from_fig_id,to_fig_id,typ,beschreibung,user_email,machtverhaltnis,naehe,belege,origin,manual_fields)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
  for (const r of arr('figureRelations')) {
    const from = figMap.get(r.from_fig_id); const to = figMap.get(r.to_fig_id);
    if (from && to) insRel.run(bookId, from, to, r.typ, r.beschreibung ?? null, email, r.machtverhaltnis ?? null, normNaehe(r.naehe), r.belege ?? null,
      r.origin === 'manual' ? 'manual' : 'ki', RELATION.serialize(RELATION.fieldSet(r)));
  }

  // Löschmarken verworfener KI-Kanten (db/figures/relation-edits.js): reisen mit, sonst
  // legte die erste Komplettanalyse im Zielbuch die verworfenen Kanten wieder an.
  for (const r of arr('figureRelationSuppressions')) {
    const from = figMap.get(r.from_fig_id); const to = figMap.get(r.to_fig_id);
    if (from && to && from !== to && r.typ) suppressRelation(bookId, email, from, to, r.typ);
  }

  const insApp = db.prepare('INSERT OR IGNORE INTO figure_appearances (figure_id,chapter_id,haeufigkeit) VALUES (?,?,?)');
  for (const r of arr('figureAppearances')) {
    const fid = figMap.get(r.figure_id); const cid = chapterOf(r.chapter_id);
    if (fid && cid) insApp.run(fid, cid, r.haeufigkeit ?? 1);
  }

  const insEv = db.prepare(`INSERT INTO figure_events
    (figure_id,datum,datum_label,datum_year,datum_month,datum_day,datum_ende_year,datum_ende_month,datum_ende_day,
     story_tag,ereignis,bedeutung,typ,subtyp,storyline_id,manually_edited,sort_order,chapter_id,page_id,datum_unsicher)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  for (const r of arr('figureEvents')) {
    const fid = figMap.get(r.figure_id);
    if (!fid) continue;
    const d = normalizeDatumFields(r);
    insEv.run(fid, r.datum, r.datum_label ?? null, d.datum_year, d.datum_month, d.datum_day,
      d.datum_ende_year, d.datum_ende_month, d.datum_ende_day, d.story_tag,
      r.ereignis, r.bedeutung ?? null, r.typ ?? 'persoenlich', r.subtyp ?? 'sonstiges',
      r.storyline_id == null ? null : (slMap.get(r.storyline_id) ?? null),
      r.manually_edited ?? 0, r.sort_order ?? 0, chapterOf(r.chapter_id), pageOf(r.page_id), r.datum_unsicher ?? 0);
  }

  const insPfm = db.prepare('INSERT OR IGNORE INTO page_figure_mentions (page_id,figure_id,count,first_offset) VALUES (?,?,?,?)');
  for (const r of arr('pageFigureMentions')) {
    const pid = pageOf(r.page_id); const fid = figMap.get(r.figure_id);
    if (pid && fid) insPfm.run(pid, fid, r.count ?? 0, r.first_offset ?? null);
  }

  const insBeleg = db.prepare('INSERT OR IGNORE INTO figure_page_belege (figure_id,page_id,quelle) VALUES (?,?,?)');
  for (const r of arr('figurePageBelege')) {
    const pid = pageOf(r.page_id); const fid = figMap.get(r.figure_id);
    if (pid && fid && ['analyse', 'semantik'].includes(r.quelle)) insBeleg.run(fid, pid, r.quelle);
  }

  // 3) locations
  const usedLoc = new Set();
  const insLoc = db.prepare(`INSERT INTO locations
    (book_id,loc_id,name,typ,beschreibung,erste_erwaehnung,erste_erwaehnung_page_id,stimmung,sort_order,user_email,
     updated_at,lat,lng,land,geo_query,geo_land,geo_fallback,manually_edited,manually_created,ki_name,manual_fields,ki_typ,ki_beschreibung,ki_stimmung,ki_land) VALUES (${Array(25).fill('?').join(',')})`);
  for (const r of arr('locations')) {
    const res = insLoc.run(bookId, _uniqueKey(usedLoc, r.loc_id), r.name, r.typ ?? null, r.beschreibung ?? null,
      r.erste_erwaehnung ?? null, pageOf(r.erste_erwaehnung_page_id), r.stimmung ?? null, r.sort_order ?? 0, email,
      r.updated_at || _now(), r.lat ?? null, r.lng ?? null, r.land ?? null, r.geo_query ?? null, r.geo_land ?? null, r.geo_fallback ?? null,
      r.manually_edited ? 1 : 0, r.manually_created ? 1 : 0, r.ki_name ?? null, serializeManualFields(manualFieldSet(r)), r.ki_typ ?? null, r.ki_beschreibung ?? null, r.ki_stimmung ?? null, r.ki_land ?? null);
    locMap.set(r.id, res.lastInsertRowid);
  }
  // Hierarchie erst nach allen Inserts: der Elternort kann später im Export stehen.
  const setLocParent = db.prepare('UPDATE locations SET parent_id = ?, ki_parent_id = ? WHERE id = ?');
  const remapLoc = (id) => (id != null ? locMap.get(id) ?? null : null);
  // Elternort des Autors bzw. der Analyse und letzter Analyse-Elternort (ki_parent_id).
  for (const r of arr('locations')) setLocParent.run(remapLoc(r.parent_id), remapLoc(r.ki_parent_id), locMap.get(r.id));

  const insLf = db.prepare('INSERT OR IGNORE INTO location_figures (location_id,figure_id) VALUES (?,?)');
  for (const r of arr('locationFigures')) {
    const lid = locMap.get(r.location_id); const fid = figMap.get(r.figure_id);
    if (lid && fid) insLf.run(lid, fid);
  }
  const insLc = db.prepare('INSERT OR IGNORE INTO location_chapters (location_id,chapter_id,haeufigkeit) VALUES (?,?,?)');
  for (const r of arr('locationChapters')) {
    const lid = locMap.get(r.location_id); const cid = chapterOf(r.chapter_id);
    if (lid && cid) insLc.run(lid, cid, r.haeufigkeit ?? 1);
  }

  // 4) scenes
  const insScene = db.prepare(`INSERT INTO figure_scenes
    (book_id,user_email,titel,wertung,kommentar,sort_order,chapter_id,page_id,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?)`);
  for (const r of arr('scenes')) {
    const res = insScene.run(bookId, email, r.titel, r.wertung ?? null, r.kommentar ?? null, r.sort_order ?? 0,
      chapterOf(r.chapter_id), pageOf(r.page_id), r.updated_at || _now());
    sceneMap.set(r.id, res.lastInsertRowid);
  }
  const insSf = db.prepare('INSERT OR IGNORE INTO scene_figures (scene_id,figure_id) VALUES (?,?)');
  for (const r of arr('sceneFigures')) {
    const sid = sceneMap.get(r.scene_id); const fid = figMap.get(r.figure_id);
    if (sid && fid) insSf.run(sid, fid);
  }
  const insSloc = db.prepare('INSERT OR IGNORE INTO scene_locations (scene_id,location_id) VALUES (?,?)');
  for (const r of arr('sceneLocations')) {
    const sid = sceneMap.get(r.scene_id); const lid = locMap.get(r.location_id);
    if (sid && lid) insSloc.run(sid, lid);
  }

  // 5) songs
  const usedSong = new Set();
  const insSong = db.prepare(`INSERT INTO songs
    (book_id,song_uid,titel,interpret,art,genre,kontext_typ,beschreibung,stimmung,erste_erwaehnung,erste_erwaehnung_page_id,
     sort_order,user_email,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  for (const r of arr('songs')) {
    const res = insSong.run(bookId, _uniqueKey(usedSong, r.song_uid), r.titel, r.interpret ?? null,
      SONG_ARTEN.includes(r.art) ? r.art : null, r.genre ?? null, r.kontext_typ ?? null, r.beschreibung ?? null, r.stimmung ?? null, r.erste_erwaehnung ?? null,
      pageOf(r.erste_erwaehnung_page_id), r.sort_order ?? 0, email, r.updated_at || _now());
    songMap.set(r.id, res.lastInsertRowid);
  }
  const insSongFig = db.prepare('INSERT OR IGNORE INTO song_figures (song_id,figure_id,kontext_typ) VALUES (?,?,?)');
  for (const r of arr('songFigures')) {
    const sid = songMap.get(r.song_id); const fid = figMap.get(r.figure_id);
    if (sid && fid) insSongFig.run(sid, fid, r.kontext_typ ?? null);
  }
  const insSongCh = db.prepare('INSERT OR IGNORE INTO song_chapters (song_id,chapter_id,haeufigkeit) VALUES (?,?,?)');
  for (const r of arr('songChapters')) {
    const sid = songMap.get(r.song_id); const cid = chapterOf(r.chapter_id);
    if (sid && cid) insSongCh.run(sid, cid, r.haeufigkeit ?? 1);
  }
  // `songScenes` aelterer Bundles wird bewusst ignoriert (Tabelle entfallen).

  // 6) world_facts
  const insWf = db.prepare(`INSERT INTO world_facts
    (book_id,kategorie,subjekt,fakt,seite_label,sort_order,user_email,updated_at,manually_edited,manual_fields) VALUES (?,?,?,?,?,?,?,?,?,?)`);
  for (const r of arr('worldFacts')) {
    // Kategorie über die Whitelist — ein roher Fremd-Wert fiele aus jedem Kategorien-Filter.
    const res = insWf.run(bookId, normFaktKategorie(r.kategorie), r.subjekt ?? null, r.fakt, r.seite_label ?? null,
      r.sort_order ?? 0, email, r.updated_at || _now(), r.manually_edited ? 1 : 0, FACT.serialize(FACT.fieldSet(r)));
    factMap.set(r.id, res.lastInsertRowid);
  }
  const insWfc = db.prepare('INSERT OR IGNORE INTO world_fact_chapters (fact_id,chapter_id,manual) VALUES (?,?,?)');
  for (const r of arr('worldFactChapters')) {
    const fid = factMap.get(r.fact_id); const cid = chapterOf(r.chapter_id);
    if (fid && cid) insWfc.run(fid, cid, r.manual ? 1 : 0);
  }
  const insWfp = db.prepare('INSERT OR IGNORE INTO world_fact_pages (fact_id,page_id) VALUES (?,?)');
  for (const r of arr('worldFactPages')) {
    const fid = factMap.get(r.fact_id); const pid = pageOf(r.page_id);
    if (fid && pid) insWfp.run(fid, pid);
  }
  if (arr('worldFacts').length) markWorldFactsScanned(bookId, email);

  // 7) zeitstrahl_events
  const insZe = db.prepare(`INSERT INTO zeitstrahl_events
    (book_id,user_email,datum,datum_label,datum_year,datum_month,datum_day,datum_ende_year,datum_ende_month,datum_ende_day,
     story_tag,ereignis,typ,subtyp,bedeutung,storyline_id,manually_edited,sort_order,updated_at,datum_unsicher,ki_key,manual_fields)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  for (const r of arr('zeitstrahlEvents')) {
    const d = normalizeDatumFields(r);
    const res = insZe.run(bookId, email, r.datum, r.datum_label ?? null, d.datum_year, d.datum_month,
      d.datum_day, d.datum_ende_year, d.datum_ende_month, d.datum_ende_day,
      d.story_tag, r.ereignis, r.typ ?? 'persoenlich', r.subtyp ?? 'sonstiges', r.bedeutung ?? null,
      r.storyline_id == null ? null : (slMap.get(r.storyline_id) ?? null), r.manually_edited ?? 0, r.sort_order ?? 0,
      r.updated_at ?? null, r.datum_unsicher ?? 0, r.ki_key ?? null, EVENT.serialize(EVENT.fieldSet(r)));
    evMap.set(r.id, res.lastInsertRowid);
  }
  const insZec = db.prepare('INSERT INTO zeitstrahl_event_chapters (event_id,chapter_id,sort_order) VALUES (?,?,?)');
  for (const r of arr('zeitstrahlEventChapters')) {
    const eid = evMap.get(r.event_id);
    if (eid) insZec.run(eid, chapterOf(r.chapter_id), r.sort_order ?? 0);
  }
  const insZep = db.prepare('INSERT INTO zeitstrahl_event_pages (event_id,page_id,sort_order) VALUES (?,?,?)');
  for (const r of arr('zeitstrahlEventPages')) {
    const eid = evMap.get(r.event_id);
    if (eid) insZep.run(eid, pageOf(r.page_id), r.sort_order ?? 0);
  }
  const insZef = db.prepare('INSERT INTO zeitstrahl_event_figures (event_id,figure_id,figur_name,sort_order) VALUES (?,?,?,?)');
  for (const r of arr('zeitstrahlEventFigures')) {
    const eid = evMap.get(r.event_id);
    if (eid) insZef.run(eid, r.figure_id == null ? null : (figMap.get(r.figure_id) ?? null), r.figur_name ?? null, r.sort_order ?? 0);
  }

  restoreStand(bookId, email, arr('analysisStand'));

  // 8) continuity — `quelle` landet in der Karte als Link: aus einem fremden Bundle
  // nur http(s)-URLs übernehmen (kein `javascript:` o. ä.), sonst null.
  const _httpUrlOrNull = (v) => (typeof v === 'string' && /^https?:\/\//i.test(v.trim())) ? v.trim() : null;
  const insCc = db.prepare('INSERT INTO continuity_checks (book_id,user_email,checked_at,summary,model) VALUES (?,?,?,?,?)');
  for (const r of arr('continuityChecks')) {
    const res = insCc.run(bookId, email, r.checked_at || _now(), r.summary ?? null, r.model ?? null);
    checkMap.set(r.id, res.lastInsertRowid);
  }
  const insCi = db.prepare(`INSERT INTO continuity_issues
    (check_id,book_id,user_email,schwere,typ,beschreibung,stelle_a,stelle_b,empfehlung,quelle,sort_order,updated_at,
     resolved,resolved_at,dismissed,dismissed_at,page_a_id,page_b_id,discard_reason,discard_detail,missing_since)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  // Pipeline-Verwurf (discard_reason) mitnehmen: ohne ihn käme ein verworfener Befund als
  // „kein Fehler" des Autors an und vererbte sich auf spätere Läufe. Unbekannter Grund → kein Verwurf.
  const _DISCARD = new Set(['entwarnung', 'zitat', 'verify']);
  for (const r of arr('continuityIssues')) {
    const cid = checkMap.get(r.check_id);
    if (!cid) continue;
    const discard = _DISCARD.has(r.discard_reason) ? r.discard_reason : null;
    const res = insCi.run(cid, bookId, email, r.schwere ?? null, r.typ ?? null, r.beschreibung ?? null,
      r.stelle_a ?? null, r.stelle_b ?? null, r.empfehlung ?? null, _httpUrlOrNull(r.quelle), r.sort_order ?? 0, r.updated_at ?? null,
      r.resolved ?? 0, r.resolved_at ?? null, discard ? 1 : (r.dismissed ?? 0), r.dismissed_at ?? null,
      pageOf(r.page_a_id), pageOf(r.page_b_id), discard, discard ? (r.discard_detail ?? null) : null,
      r.missing_since ?? null);
    issueMap.set(r.id, res.lastInsertRowid);
  }
  const insCif = db.prepare('INSERT INTO continuity_issue_figures (issue_id,figure_id,figur_name,sort_order) VALUES (?,?,?,?)');
  for (const r of arr('continuityIssueFigures')) {
    const iid = issueMap.get(r.issue_id);
    if (iid) insCif.run(iid, r.figure_id == null ? null : (figMap.get(r.figure_id) ?? null), r.figur_name ?? null, r.sort_order ?? 0);
  }
  const insCic = db.prepare('INSERT INTO continuity_issue_chapters (issue_id,chapter_id,sort_order) VALUES (?,?,?)');
  for (const r of arr('continuityIssueChapters')) {
    const iid = issueMap.get(r.issue_id);
    if (iid) insCic.run(iid, chapterOf(r.chapter_id), r.sort_order ?? 0);
  }

  // 9) ideen samt Herkunft (db/book-migration-data/ideen.js)
  restoreIdeen(arr, { bookId, email, pageOf, chapterOf });

  // Fuer den Recherche-Block: dessen Verknuepfungen auf Figuren/Orte/Szenen
  // zeigen auf genau diese neu angelegten Zeilen.
  ctx.entityMaps = { figure: figMap, location: locMap, scene: sceneMap, fact: factMap };

  counts.figures = figMap.size;
  counts.locations = locMap.size;
  counts.scenes = sceneMap.size;
  counts.songs = songMap.size;
  counts.events = evMap.size + arr('figureEvents').length;
  counts.continuityIssues = issueMap.size;
  counts.ideen = arr('ideen').length;
  return counts;
}

function restoreLektorat(bookId, data, ctx) {
  if (!data || typeof data !== 'object') return { pageChecks: 0 };
  const { pageOf, chapterOf, email } = ctx;
  const ins = db.prepare(`INSERT INTO page_checks
    (page_id,book_id,checked_at,error_count,errors_json,stilanalyse,fazit,model,saved,saved_at,applied_errors_json,
     user_email,selected_errors_json,szenen_json,chapter_id,words)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  let n = 0;
  for (const r of (Array.isArray(data.pageChecks) ? data.pageChecks : [])) {
    const pid = pageOf(r.page_id);
    if (!pid) continue;
    ins.run(pid, bookId, r.checked_at || _now(), r.error_count ?? 0, r.errors_json ?? null, r.stilanalyse ?? null,
      r.fazit ?? null, r.model ?? null, r.saved ?? 0, r.saved_at ?? null, r.applied_errors_json ?? null,
      email, r.selected_errors_json ?? null, r.szenen_json ?? null, chapterOf(r.chapter_id),
      Number.isFinite(r.words) ? r.words : null);
    n += 1;
  }
  return { pageChecks: n };
}

// Buchweite Session-Arten (page_id IS NULL). Alles andere ist eine Seiten-Session
// und braucht eine remappte page_id (CHECK auf chat_sessions).
const BUNDLE_SESSION_KINDS = new Set(['page', 'book', 'research', 'plot', 'ideen']);

function restoreChats(bookId, data, ctx) {
  if (!data || typeof data !== 'object') return { sessions: 0, messages: 0 };
  const { pageOf, email } = ctx;
  const sessionMap = new Map();
  const insSession = db.prepare(`INSERT INTO chat_sessions
    (book_id,kind,page_id,user_email,title,created_at,last_message_at,opening_page_text) VALUES (?,?,?,?,?,?,?,?)`);
  for (const r of (Array.isArray(data.sessions) ? data.sessions : [])) {
    let pid = null;
    if (!BUNDLE_SESSION_KINDS.has(r.kind) || r.kind === 'page') { pid = pageOf(r.page_id); if (!pid) continue; } // CHECK: page-Session braucht page_id
    const res = insSession.run(bookId, BUNDLE_SESSION_KINDS.has(r.kind) ? r.kind : 'page', pid, email, r.title ?? null,
      r.created_at || _now(), r.last_message_at || r.created_at || _now(), r.opening_page_text ?? null);
    sessionMap.set(r.id, res.lastInsertRowid);
  }
  const insMsg = db.prepare(`INSERT INTO chat_messages
    (session_id,role,content,vorschlaege,context_info,provider,model,tokens_in,tokens_out,cache_read_in,
     cache_creation_in,tps,created_at,client_msg_id,job_id,cache_creation_1h_in)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  let n = 0;
  for (const r of (Array.isArray(data.messages) ? data.messages : [])) {
    const sid = sessionMap.get(r.session_id);
    if (!sid) continue;
    insMsg.run(sid, r.role, r.content, r.vorschlaege ?? null, r.context_info ?? null, r.provider ?? null,
      r.model ?? null, r.tokens_in ?? null, r.tokens_out ?? null, r.cache_read_in ?? 0, r.cache_creation_in ?? 0,
      r.tps ?? null, r.created_at || _now(), r.client_msg_id ?? null, r.job_id ?? null, r.cache_creation_1h_in ?? 0);
    n += 1;
  }
  ctx.sessionMap = sessionMap;
  return { sessions: sessionMap.size, messages: n };
}

// Schreibt alle vorhandenen Extra-Bloecke in einer Transaktion. `maps` traegt
// die vom Import-Worker gefuellten pageIdMap/chapterIdMap (srcId → neue ID).
function restoreExtras(bookId, extras, maps, importerEmail) {
  if (!extras || typeof extras !== 'object') return {};
  const pageIdMap = maps?.pageIdMap instanceof Map ? maps.pageIdMap : new Map();
  const chapterIdMap = maps?.chapterIdMap instanceof Map ? maps.chapterIdMap : new Map();
  const ctx = {
    email: importerEmail,
    pageOf: (src) => (src == null ? null : (pageIdMap.get(src) ?? null)),
    chapterOf: (src) => (src == null ? null : (chapterIdMap.get(src) ?? null)),
    sourceMap: maps?.sourceIdMap instanceof Map ? maps.sourceIdMap : new Map(),
    pageImageMap: maps?.pageImageIdMap instanceof Map ? maps.pageImageIdMap : new Map(),
  };
  const result = {};
  const run = db.transaction(() => {
    if (extras.analysis) result.analysis = restoreAnalysis(bookId, extras.analysis, ctx);
    if (extras.lektorat) result.lektorat = restoreLektorat(bookId, extras.lektorat, ctx);
    if (extras.chats)    result.chats = restoreChats(bookId, extras.chats, ctx);
    // Nach der Analyse: die Recherche-Verknuepfungen brauchen deren id-Maps.
    if (extras.research) result.research = restoreResearch(bookId, extras.research, ctx);
    // Zuletzt: der Werk-Block verweist auf alle übrigen Blöcke (Figuren, Chats, Recherche).
    if (extras.werk)     result.werk = restoreWerk(bookId, extras.werk, ctx);
  });
  run();
  // Suchindex ausserhalb der Transaktion (FTS-Schreibfehler duerfen den Import
  // nicht zurueckrollen).
  for (const id of (ctx.researchIds || [])) {
    try { searchIndex.upsertResearch(id); } catch { /* Index-Rebuild faengt es */ }
  }
  for (const [kind, block] of [['idea', extras.analysis], ['beat', extras.werk]]) if (block) searchIndex.rebuildKindForBook(kind, bookId); // Sammel-INSERTs
  return result;
}

module.exports = {
  collectExtras, collectAnalysis, collectLektorat, collectChats, collectResearch,
  restoreExtras,
};
