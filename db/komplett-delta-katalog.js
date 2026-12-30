'use strict';
// Delta-Lauf der Komplettanalyse: Schreibpfade der buchweiten Einträge (Figuren,
// Schauplätze, Songs, Beziehungen, Welt-Fakten). Läuft in der Transaktion von
// ./komplett-delta-save.js. Ein Delta-Block legt hier nur an und ändert Genanntes;
// Figuren und Schauplätze mustert er nie aus, er sieht nur einen Teil des Buchs.
const { db } = require('./connection');
require('./migrations');
const { NOW_ISO_SQL } = require('./now');
const { inClause } = require('../lib/validate');
const { normLocName } = require('../lib/entity-match');
const { insertAnalysedFigure } = require('./figures/save');
const { listFigureAliasesByFigure, addFreeFigureAliases } = require('./figures/aliases');
const { dropAnalysedBelege } = require('./figures/page-belege');
const { addFigurenBeziehungen } = require('./figures/events');
const { relationKey, enrichBelegWithIds } = require('./figures/refs');
const { loadSuppressedRelationKeys, refreshManualRelation } = require('./figures/relation-edits');
const { FACT } = require('./manual-fields');
const { normNaehe } = require('../lib/relation-naehe');
const { listLocationAliasesByLocation } = require('./location-aliases');
const { manualFieldSet } = require('./location-fields');
const { manualFieldSet: figurFieldSet } = require('./figures/fields');
const { applyAnalysisParents } = require('./location-parents');
const { backfillLocationChaptersFromScenes, insertLocation, setLocationKi, linkLocationChapter } = require('./locations-write');
const { songTitleKey, findKnownSong, insertSong, linkSongFigure, linkSongChapter, songUidSource } = require('./songs');
const { factKey, normFaktKategorie } = require('./world-facts');
const { insertAnalysedFact, linkFact, unlinkFact, authorDecisions } = require('./world-fact-write');
const { chapterIdByName, resolveFirstMentionPageId, toRefString, normText } = require('./write-helpers');
const { landCode } = require('../lib/coerce');

/** Namens-Index: Normalform → id, nur wo eindeutig. Aktive Einträge gehen vor. */
function _nameIndex(rows, namesOf, norm) {
  const byName = new Map();
  for (const active of [true, false]) {
    const round = new Map();
    for (const r of rows) {
      if (!r.stale !== active) continue;
      for (const n of new Set(namesOf(r).map(norm).filter(Boolean))) {
        round.set(n, round.has(n) && round.get(n) !== r.id ? null : r.id);
      }
    }
    for (const [n, id] of round) if (!byName.has(n)) byName.set(n, id);
  }
  return byName;
}

/** Rollenbezeichnung durch den Namen aus dem Text ersetzen; sie bleibt als Alias. Heisst schon
 *  jemand so, steht sie in Klammern dahinter, sonst wären zwei Figuren nicht zu unterscheiden. */
function nameDeltaFigure(bookId, email, id, wert, byName) {
  const alt = db.prepare('SELECT name, kurzname, manually_edited, manual_fields FROM figures WHERE id = ? AND book_id = ? AND user_email = ?')
    .get(id, bookId, email);
  if (!alt || normText(alt.name) === normText(wert)) return false;
  const manual = figurFieldSet(alt);
  if (manual.has('name')) return false;
  const besetzt = byName.has(normText(wert)) && byName.get(normText(wert)) !== id;
  const name = besetzt ? `${wert} (${alt.name})` : wert;
  db.prepare(`UPDATE figures SET name = ?, ki_name = ?, kurzname = ?, namenlos = 0, updated_at = ${NOW_ISO_SQL} WHERE id = ?`)
    .run(name, name, besetzt || manual.has('kurzname') ? alt.kurzname : wert, id);
  addFreeFigureAliases(id, bookId, email, [alt.name]);
  dropAnalysedBelege(id);
  if (!besetzt) byName.set(normText(wert), id);
  return true;
}

function _figuren(bookId, email, ops, { idMaps, touched }) {
  const map = new Map();
  const rows = db.prepare('SELECT id, name, ki_name, stale FROM figures WHERE book_id = ? AND user_email = ?').all(bookId, email);
  const aliases = listFigureAliasesByFigure(bookId, email);
  // Nur der ganze Name zählt: das Modell kennt den Katalog und nennt die Figur neu. Ein
  // Teilname («Meier») verbände sonst zwei Personen, und das ist schlimmer als ein Doppel.
  const byName = _nameIndex(rows, r => [r.name, r.ki_name, ...(aliases.get(r.id) || [])], normText);
  const revive = db.prepare('UPDATE figures SET stale = 0 WHERE id = ? AND stale = 1');
  let sort = db.prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM figures WHERE book_id = ? AND user_email = ?').get(bookId, email).n;
  const nameVon = db.prepare('SELECT name FROM figures WHERE id = ?').pluck();
  const schutzVon = db.prepare('SELECT manually_edited, manual_fields FROM figures WHERE id = ?');
  let neu = 0, geaendert = 0;
  for (const { key, f, katalogId, gleich, alsAlias, stattRolle } of ops.neu.figuren) {
    let id = katalogId ?? map.get(gleich) ?? byName.get(normText(f.name)) ?? null;
    if (id == null) {
      id = insertAnalysedFigure(bookId, email, f, idMaps, sort++);
      byName.set(normText(f.name), id);
      touched.figuren.add(id);
      neu++;
    } else {
      revive.run(id);
      // Der Katalog kennt bisher nur die Rolle, der Text nennt jetzt den Namen.
      const benannt = stattRolle && normText(nameVon.get(id)) === normText(stattRolle) && nameDeltaFigure(bookId, email, id, f.name, byName);
      if (benannt) geaendert++;
      if (benannt || (alsAlias && addFreeFigureAliases(id, bookId, email, [f.name]).length)) touched.figuren.add(id);
      if (!byName.has(normText(f.name))) byName.set(normText(f.name), id);
    }
    map.set(key, id);
  }
  for (const { id, feld, wert } of ops.geaendert.figuren) {
    if (feld === 'name') {
      if (nameDeltaFigure(bookId, email, id, wert, byName)) { touched.figuren.add(id); geaendert++; }
      continue;
    }
    // Zwischen Prompt und Speichern kann der Autor das Feld selbst geändert haben.
    if (figurFieldSet(schutzVon.get(id)).has(feld)) continue;
    // `feld` stammt aus der Whitelist von delta/answer.js.
    const n = db.prepare(`UPDATE figures SET ${feld} = @wert${feld === 'geburtstag' ? ', ki_geburtstag = @wert' : ''}, updated_at = ${NOW_ISO_SQL}
        WHERE id = @id AND book_id = @bookId AND user_email = @email AND ${feld} IS NOT @wert`)
      .run({ id, wert, bookId, email }).changes;
    if (n) { touched.figuren.add(id); geaendert++; }
  }
  return { map, byName, neu, geaendert };
}

function _orte(bookId, email, ops, { idMaps, touched }, figOf) {
  const map = new Map();
  const rows = db.prepare('SELECT id, name, ki_name, stale FROM locations WHERE book_id = ? AND user_email = ?').all(bookId, email);
  const aliases = listLocationAliasesByLocation(bookId, email);
  const byName = _nameIndex(rows, r => [r.name, r.ki_name, ...(aliases.get(r.id) || [])], normLocName);
  const revive = db.prepare('UPDATE locations SET stale = 0 WHERE id = ? AND stale = 1');
  const insLf = db.prepare('INSERT OR IGNORE INTO location_figures (location_id, figure_id) VALUES (?, ?)');
  let sort = db.prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM locations WHERE book_id = ? AND user_email = ?').get(bookId, email).n;
  const angelegt = [];
  for (const { key, o, katalogId, gleich, teilVon } of ops.neu.orte) {
    let id = katalogId ?? map.get(gleich) ?? byName.get(normLocName(o.name)) ?? null;
    if (id == null) {
      const land = landCode(o.land), name = o.name.trim();
      id = insertLocation(bookId, email, { ...o, name }, { locId: 'delta_tmp', land, sortOrder: sort++, kiName: name,
        erstePageId: resolveFirstMentionPageId(o.erste_erwaehnung, o.kapitel, idMaps.chNameToId, idMaps.pageNameToIdByChapter) });
      setLocationKi(id, o, land);
      db.prepare("UPDATE locations SET loc_id = 'neu_' || id WHERE id = ?").run(id);
      for (const n of o.figuren_namen || []) { const f = figOf(n); if (f != null) insLf.run(id, f); }
      for (const k of o.kapitel || []) { const c = chapterIdByName(idMaps.chNameToId, k); if (c != null) linkLocationChapter(id, c); }
      byName.set(normLocName(o.name), id);
      touched.orte.add(id);
      angelegt.push({ id, teilVon });
    } else revive.run(id);
    map.set(key, id);
  }
  const locIdOf = db.prepare('SELECT loc_id FROM locations WHERE id = ?').pluck();
  applyAnalysisParents(bookId, email, angelegt.filter(a => a.teilVon != null).map(a => ({
    locId: locIdOf.get(a.id), parentLocId: locIdOf.get(typeof a.teilVon === 'number' ? a.teilVon : map.get(a.teilVon)) ?? null,
  })));
  let geaendert = 0;
  const cur = db.prepare('SELECT * FROM locations WHERE id = ? AND book_id = ? AND user_email = ?');
  for (const { id, feld, wert } of ops.geaendert.orte) {
    const row = cur.get(id, bookId, email);
    if (!row || manualFieldSet(row).has(feld) || row[feld] === wert) continue;
    db.prepare(`UPDATE locations SET ${feld} = @wert, ki_${feld} = @wert, updated_at = ${NOW_ISO_SQL} WHERE id = @id`).run({ id, wert });
    touched.orte.add(id);
    geaendert++;
  }
  return { map, neu: angelegt.length, geaendert };
}

/** Figuren und Schauplätze. `maps.fig`/`maps.ort`: Verweis der Antwort → Zeilen-id;
 *  `maps.figName`: Kennung oder Klarname (Songs und Orte nennen Figuren in `figuren_namen`). */
function saveDeltaKatalog(bookId, email, ops, ctx) {
  const f = _figuren(bookId, email, ops, ctx);
  const fig = (r) => (typeof r === 'number' ? r : f.map.get(r) ?? null);
  const own = db.prepare('SELECT id FROM figures WHERE id = ? AND book_id = ? AND user_email = ?').pluck();
  const figName = (v) => {
    const s = toRefString(v);
    if (!s) return null;
    const k = /^K(\d+)$/.exec(s);
    return k ? own.get(Number(k[1]), bookId, email) ?? null : f.map.get(s) ?? f.byName.get(normText(s)) ?? null;
  };
  const o = _orte(bookId, email, ops, ctx, figName);
  const ort = (r) => (typeof r === 'number' ? r : o.map.get(r) ?? null);
  return { maps: { fig, ort, figName }, figuren: { neu: f.neu, geaendert: f.geaendert }, orte: { neu: o.neu, geaendert: o.geaendert } };
}

/** Beleg einer Kante: der Abschnitt des Blocks, an dem die Antwort sie festmacht. */
const _beleg = (p) => (p ? [{ kapitel: p.chapter_name, seite: p.page_name, chapter_id: p.chapter_id, page_id: p.page_id }] : []);

/** Kanten, denen ein Abschnitt widerspricht: dieselbe Zeile, neue Fassung. An einer Kante des
 *  Autors bleiben Paar, Typ und seine Werte, Aussagen, die er gelöscht hat, bleiben weg. Gibt es die neue Fassung am selben
 *  Paar schon, fällt die alte weg.
 *  @returns {{ geaendert, abgelehnt: Array<{ von, zu, typ, grund }> }} `abgelehnt` mit Figurennamen */
function changeDeltaRelations(bookId, email, list, { pages, idMaps }) {
  if (!list.length) return { geaendert: 0, abgelehnt: [] };
  const name = db.prepare('SELECT name FROM figures WHERE id = ? AND book_id = ? AND user_email = ?').pluck();
  const abgelehnt = [];
  const ablehnen = (b, grund) => { abgelehnt.push({ von: name.get(b.von, bookId, email), zu: name.get(b.zu, bookId, email), typ: b.typ, grund }); };
  const suppressed = loadSuppressedRelationKeys(bookId, email);
  const cur = db.prepare("SELECT * FROM figure_relations WHERE id = ? AND book_id = ? AND user_email = ?");
  const paar = db.prepare(`SELECT id, from_fig_id, to_fig_id, typ FROM figure_relations
     WHERE book_id = ? AND user_email = ? AND id <> ? AND from_fig_id IN (?, ?) AND to_fig_id IN (?, ?)`);
  const upd = db.prepare(`UPDATE figure_relations SET from_fig_id = ?, to_fig_id = ?, typ = ?, beschreibung = COALESCE(?, beschreibung),
     machtverhaltnis = ?, naehe = ?, belege = ? WHERE id = ?`);
  let n = 0;
  for (const b of list) {
    const row = cur.get(b.id, bookId, email), key = relationKey(b.von, b.zu, b.typ);
    if (!row) { ablehnen(b, 'Änderung, inzwischen vom Autor gelöscht'); continue; }
    const eigene = relationKey(row.from_fig_id, row.to_fig_id, row.typ) === key;
    if (row.origin === 'manual' && !eigene) { ablehnen(b, 'Änderung, Typ vom Autor gepflegt'); continue; }
    if (suppressed.has(key)) { ablehnen(b, 'Änderung, vom Autor verworfen'); continue; }
    n++;
    // Belege des alten Typs tragen den neuen nicht.
    const alt = eigene && row.belege ? JSON.parse(row.belege) : [];
    const neu = _beleg(pages.get(b.pageId)).map(x => enrichBelegWithIds(x, idMaps));
    const belege = [...neu, ...alt.filter(x => !neu.some(y => y.page_id === x.page_id))].slice(0, 5);
    const belegeJson = belege.length ? JSON.stringify(belege) : null;
    if (row.origin === 'manual') { refreshManualRelation(row, { ...b, fromId: b.von, belege: belegeJson }); continue; }
    if (paar.all(bookId, email, b.id, b.von, b.zu, b.von, b.zu).some(r => relationKey(r.from_fig_id, r.to_fig_id, r.typ) === key)) {
      db.prepare('DELETE FROM figure_relations WHERE id = ?').run(b.id);
      continue;
    }
    // Nicht genannte Werte bleiben; das Vorzeichen der Macht hängt an der Richtung des Paars.
    const macht = b.machtverhaltnis ?? (row.machtverhaltnis != null && b.von !== row.from_fig_id ? 0 - row.machtverhaltnis : row.machtverhaltnis);
    upd.run(b.von, b.zu, b.typ, String(b.beschreibung || '').trim() || null, macht, normNaehe(b.naehe) ?? row.naehe,
      belegeJson, b.id);
  }
  return { geaendert: n, abgelehnt };
}

/** Neue Kanten über den Schreibpfad von P3b: ein besetztes Paar und vom Autor verworfene
 *  Kanten bleiben gesperrt. Der Beleg ist der Abschnitt des Blocks.
 *  @returns {{ neu, abgelehnt: Array<{ von, zu, typ, grund }> }} `abgelehnt` mit Figurennamen */
function addDeltaRelations(bookId, email, list, { pages, maps, idMaps }) {
  if (!list.length) return { neu: 0, abgelehnt: [] };
  const figur = db.prepare('SELECT fig_id, name FROM figures WHERE id = ? AND book_id = ? AND user_email = ?');
  const count = db.prepare('SELECT COUNT(*) FROM figure_relations WHERE book_id = ? AND user_email = ?').pluck();
  const before = count.get(bookId, email);
  const namen = new Map();
  const figId = (ref) => {
    const f = figur.get(maps.fig(ref), bookId, email);
    if (f) namen.set(f.fig_id, f.name);
    return f?.fig_id;
  };
  const abgelehnt = addFigurenBeziehungen(bookId, list.map(b => ({
    ...b, von: figId(b.von), zu: figId(b.zu), belege: _beleg(pages.get(b.pageId)),
  })), email, idMaps);
  return {
    neu: count.get(bookId, email) - before,
    abgelehnt: abgelehnt.map(a => ({ ...a, von: namen.get(a.von), zu: namen.get(a.zu) })),
  };
}

function addDeltaSongs(bookId, email, songs, { maps, idMaps, touched }) {
  const rows = db.prepare('SELECT id, song_uid, titel, interpret, sort_order FROM songs WHERE book_id = ? AND user_email = ?').all(bookId, email);
  const freshUid = songUidSource(rows.map(r => r.song_uid));
  let sort = rows.reduce((m, r) => Math.max(m, (r.sort_order ?? 0) + 1), 0), neu = 0;
  for (const s of songs) {
    // Bekannte Songs führt ./komplett-delta-songs.js nach.
    if (!songTitleKey(s) || findKnownSong(rows, s)) continue;
    const id = insertSong(bookId, email, s, { uid: freshUid(), titel: s.titel.trim(), sortOrder: sort++,
      erstePageId: resolveFirstMentionPageId(s.erste_erwaehnung, s.kapitel, idMaps.chNameToId, idMaps.pageNameToIdByChapter) });
    for (const f of s.figuren_namen || []) {
      const fid = maps.figName(f);
      if (fid != null) linkSongFigure(id, fid, f?.rolle);
    }
    for (const k of s.kapitel || []) {
      const c = chapterIdByName(idMaps.chNameToId, k);
      if (c != null) linkSongChapter(id, c, k?.haeufigkeit || 1);
    }
    rows.push({ id, titel: s.titel, interpret: s.interpret });
    touched.songs.add(id);
    neu++;
  }
  return { neu };
}

const _factRow = db.prepare(`SELECT id, subjekt, fakt, kategorie, manually_edited, manual_fields FROM world_facts
    WHERE id = ? AND book_id = ? AND user_email = ?`);

/** Zeile eines Fakts, dessen Wortlaut der Analyse gehört; `schutz`: was der Autor daran
 *  geändert hat. null = fremd, gelöscht oder vom Autor formuliert. */
function _freierFakt(id, bookId, email) {
  const row = _factRow.get(id, bookId, email);
  const schutz = FACT.fieldSet(row);
  return row && !schutz.has('fakt') ? { ...row, schutz } : null;
}
const _delFact = db.prepare('DELETE FROM world_facts WHERE id = ?');

/** Fakten von diesen Abschnitten lösen; ohne weiteren Beleg fällt die Aussage weg,
 *  ausser der Autor hat etwas an ihr geändert. Sein Wortlaut bleibt samt Belegen. → Zahl der gelösten */
function detachFacts(bookId, email, ids, pageIds) {
  let n = 0;
  for (const id of ids) {
    const row = _freierFakt(id, bookId, email);
    if (!row) continue;
    if (!unlinkFact(id, pageIds) && !row.schutz.size) _delFact.run(id);
    n++;
  }
  return n;
}

function saveDeltaFacts(bookId, email, ops, { pages, factMatches }) {
  const blockPages = [...pages.keys()];
  const weg = detachFacts(bookId, email, ops.weg.fakten, blockPages);
  const rows = db.prepare('SELECT id, subjekt, fakt, sort_order FROM world_facts WHERE book_id = ? AND user_email = ?').all(bookId, email);
  const byKey = new Map(rows.map(r => [factKey(r.subjekt, r.fakt), r.id]));
  let sort = rows.reduce((m, r) => Math.max(m, (r.sort_order ?? 0) + 1), 0);
  const entscheid = authorDecisions(bookId, email, factMatches);
  /** Zeile, die diese Aussage schon trägt; false = vom Autor verworfen; null = neu. */
  const existing = (key) => byKey.get(key) ?? entscheid(key);
  const link = (id, pageIds) => linkFact(id, { pageIds, chapterIds: pageIds.map(p => pages.get(p).chapter_id).filter(c => c != null) });
  const add = (f, pageIds) => {
    const key = factKey(f.subjekt, f.fakt);
    let id = existing(key);
    if (id === false) return 0;
    const isNew = id == null;
    if (isNew) {
      id = insertAnalysedFact(bookId, email, { kategorie: normFaktKategorie(f.kategorie), subjekt: f.subjekt, fakt: f.fakt, seite: pages.get(f.pageId).page_name }, sort++);
      byKey.set(key, id);
    }
    link(id, pageIds);
    return isNew ? 1 : 0;
  };
  const linked = db.prepare('SELECT page_id FROM world_fact_pages WHERE fact_id = ?').pluck();
  let geaendert = 0, neu = 0;
  for (const f of ops.geaendert.fakten) {
    const row = _freierFakt(f.id, bookId, email), page = pages.get(f.pageId);
    if (!row || !page) continue;
    // Nennt die Antwort einen seiner Abschnitte, gilt der Wortlaut an allen des Blocks;
    // nennt sie einen anderen, ist die Aussage dorthin gewandert.
    const imBlock = linked.all(f.id).filter(p => pages.has(p));
    const pageIds = imBlock.includes(f.pageId) ? imBlock : [f.pageId];
    const key = factKey(f.subjekt, f.fakt), da = existing(key);
    // Die Aussage gibt es schon oder der Autor hat sie verworfen: seine Zeile weicht ihr nicht.
    if (row.schutz.size && da != null && da !== f.id) continue;
    const bleibt = unlinkFact(f.id, blockPages);
    geaendert++;
    if (!bleibt) byKey.delete(factKey(row.subjekt, row.fakt));
    if (bleibt || (da != null && da !== f.id)) {
      // Die alte Fassung gilt anderswo weiter, oder die neue gibt es schon bzw. ist verworfen.
      if (!bleibt) _delFact.run(f.id);
      add(f, pageIds);
      continue;
    }
    db.prepare(`UPDATE world_facts SET kategorie = ?, subjekt = ?, fakt = ?, seite_label = ?, updated_at = ${NOW_ISO_SQL} WHERE id = ?`)
      .run(row.schutz.has('kategorie') ? row.kategorie : normFaktKategorie(f.kategorie), f.subjekt, f.fakt, page.page_name, f.id);
    byKey.set(key, f.id);
    link(f.id, pageIds);
  }
  for (const f of ops.neu.fakten) if (pages.has(f.pageId)) neu += add(f, [f.pageId]);
  return { neu, geaendert, weg };
}

/** Abgeleitete Kapitel-Bezüge ergänzen (nie kürzen, das tut der Volllauf): Kapitel-
 *  Auftritte der Figuren und Kapitel der Schauplätze aus den berührten Szenen/Ereignissen. */
function touchAppearances(bookId, email, { szenen, figuren }) {
  if (szenen.size) {
    const c = inClause([...szenen]);
    db.prepare(`INSERT OR IGNORE INTO figure_appearances (figure_id, chapter_id, haeufigkeit)
      SELECT sf.figure_id, s.chapter_id, COUNT(*) FROM scene_figures sf JOIN figure_scenes s ON s.id = sf.scene_id
       WHERE s.stale = 0 AND s.chapter_id IS NOT NULL AND s.id IN ${c.sql} GROUP BY 1, 2`).run(...c.values);
    backfillLocationChaptersFromScenes(bookId, email);
  }
  if (figuren.size) {
    const c = inClause([...figuren]);
    db.prepare(`INSERT OR IGNORE INTO figure_appearances (figure_id, chapter_id, haeufigkeit)
      SELECT figure_id, chapter_id, COUNT(*) FROM figure_events
       WHERE chapter_id IS NOT NULL AND figure_id IN ${c.sql} GROUP BY 1, 2`).run(...c.values);
  }
}

module.exports = { saveDeltaKatalog, nameDeltaFigure, addDeltaRelations, changeDeltaRelations, addDeltaSongs, saveDeltaFacts, detachFacts, touchAppearances };
