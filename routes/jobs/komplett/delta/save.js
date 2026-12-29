'use strict';
// Delta-Lauf: Antwort eines Blocks speichern (docs/komplett.md «Speichern eines Blocks»).
// Prüfung: ./answer.js, Transaktion: db/komplett-delta-save.js. Hier steht, was
// asynchron ist oder ausserhalb der Transaktion laufen muss. Zeitstrahl (P6),
// Embedding-Index und Beziehungsprüfung sind Sache des Jobs (../job.js).
const { idMapsFromContents } = require('../../shared/loader');
const { resolveDeltaAnswer } = require('./answer');
const { dublettenPaare, beurteileDubletten, wendeUrteileAn } = require('./dubletten');
const { logAbgelehnteBeziehungen } = require('../figuren-merge');
const { matchFactAnchors } = require('../world-facts-match');
const { ichErzaehlerFigureId } = require('../ich-erzaehler');
const { snapshotTextState } = require('../textstand');
const { saveDeltaToDb, retireDeltaPages } = require('../../../../db/komplett-delta-save');
const { loadDublettenBestand } = require('../../../../db/komplett-delta-bestand');
const { savePageStates } = require('../../../../db/komplett-page-state');
const { listKatalogAnker } = require('../../../../db/katalog-anker');
const { chapterNameMap } = require('../../../../db/write-helpers');
const { relationTypes } = require('../../../../lib/esm-bridge');
const { refreshFigureMentions } = require('../../../../lib/figure-mentions');
const { refreshCatalogMentions } = require('../../../../lib/catalog-mentions');
const searchIndex = require('../../../../lib/search');
const { pacedWrites, yieldToLoop } = require('../../../../lib/yield-loop');
const { db } = require('../../../../db/connection');

/** Vor dem ersten Block eines Buchs ohne Textstand: Unverändertes als gelesen, Geändertes
 *  als offen festhalten. Ohne das wäre nach dem ersten gespeicherten Block ein Stand da,
 *  und jeder Abschnitt ohne Zeile gälte als nie gelesen. */
function seedTextState(changes, userEmail) {
  if (changes.basis !== 'zeit') return;
  savePageStates(userEmail, { clean: snapshotTextState(changes.unchanged), unclean: changes.changed.map(p => p.id) });
}

/** Namens→ID-Karten aus den geladenen Abschnitten (Kapitel ohne Text fehlen). */
function contentIdMaps(contents) {
  const chapters = new Map(contents.filter(p => p.chapter_id != null).map(p => [p.chapter_id, p.chapter]));
  return idMapsFromContents({
    chNameToId: chapterNameMap([...chapters].map(([chapter_id, chapter_name]) => ({ chapter_id, chapter_name }))),
    pages: contents.map(p => ({ id: p.id, name: p.title, chapter_id: p.chapter_id })),
  });
}

/**
 * @param {object} p.raw      geparste Antwort (Schema SCHEMA_KOMPLETT_DELTA)
 * @param {object} p.block    { pageIds, bestand } aus delta/plan.js#buildDeltaPlan
 * @param {object} p.changes  textstand.js#detectTextChanges, aus dem der Block entstand
 * @param {Function} [p.judge]  async (paare) → { paare: [{ nr, gleich }] }; fehlt er, wird nichts zusammengelegt
 * @param {Array} [p.warnings]  Warnungen des Laufs, hier: das Urteil ist ausgefallen
 * @returns {{ stats, verworfen, songsGesehen }} `songsGesehen`: bekannte Songs im Text (Set der ids),
 *   null wenn die Antwort die Liste nicht führt
 */
async function saveDeltaBlock({ bookId, userEmail, raw, block, changes, log, signal, judge = null, warnings = null }) {
  const bid = parseInt(bookId);
  const ids = new Set(block.pageIds);
  const text = changes.contents.filter(p => ids.has(p.id)).map(p => p.text).join('\n');
  const katalogIds = () => {
    const { figuren, orte } = listKatalogAnker(bid, userEmail);
    return { figIds: new Set(figuren.map(f => f.id)), ortIds: new Set(orte.map(o => o.id)) };
  };
  const pruefe = (kat) => resolveDeltaAnswer(raw, { ...block, ...kat, text });
  const urteile = judge ? await beurteileDubletten(
    await dublettenPaare(pruefe(katalogIds()), loadDublettenBestand(bid, userEmail)), judge, log, warnings) : [];
  // Während des Urteils arbeitet der Autor weiter: gegen den heutigen Katalog neu prüfen.
  const kat = katalogIds();
  const ops = wendeUrteileAn(pruefe(kat), urteile, kat);
  const { normalizeRelationTypes } = await relationTypes();
  for (const list of [ops.neu.beziehungen, ops.geaendert.beziehungen]) normalizeRelationTypes(list);
  const factMatches = await matchFactAnchors(bid, userEmail,
    [{ fakten: [...ops.neu.fakten, ...ops.geaendert.fakten] }], { signal, log });
  const opts = {
    stand: snapshotTextState(changes.contents.filter(p => ids.has(p.id))),
    pagePos: new Map(changes.contents.map((p, i) => [p.id, i])),
    idMaps: contentIdMaps(changes.contents),
    erzaehlerId: ichErzaehlerFigureId(bid, userEmail),
    factMatches,
  };
  // Die Transaktion ist unteilbar; Vorbereitung und Index laufen in eigenen Zeitscheiben.
  await yieldToLoop();
  const { stats, touched, songsGesehen, bzAbgelehnt } = saveDeltaToDb(bid, userEmail, ops, opts);
  await pacedWrites(db, [
    ...[...touched.szenen].map(id => () => searchIndex.upsertScene(id)),
    ...[...touched.figuren].map(id => () => searchIndex.upsertFigure(id)),
    ...[...touched.orte].map(id => () => searchIndex.upsertLocation(id)),
    ...[...touched.songs].map(id => () => searchIndex.upsertSong(id)),
  ], (write) => write());
  if (stats.figuren.neu || ops.geaendert.figuren.some(g => g.feld === 'name') || ops.neu.figuren.some(f => f.alsAlias)) {
    try { await refreshFigureMentions(bid, userEmail); }
    catch (e) { log.warn(`Figuren-Erwähnungen nach Delta-Block nicht aktualisiert: ${e.message}`); }
  }
  if (stats.orte.neu || stats.songs.neu) {
    try { await refreshCatalogMentions(bid); }
    catch (e) { log.warn(`Vorkommen von Schauplätzen und Songs nach Delta-Block nicht aktualisiert: ${e.message}`); }
  }
  log.info(`Delta-Block gespeichert (${block.pageIds.length} Abschnitte): ${Object.entries(stats)
    .map(([k, v]) => `${k} ${Object.entries(v).map(([a, n]) => `${a}=${n}`).join('/')}`).join(', ')}.`);
  if (ops.verworfen.length) {
    log.warn(`Delta-Block: ${ops.verworfen.length} Angaben verworfen: ${ops.verworfen.slice(0, 8)
      .map(v => `${v.bereich} ${v.id || '?'} (${v.grund})`).join(', ')}${ops.verworfen.length > 8 ? ' …' : ''}`);
  }
  logAbgelehnteBeziehungen(log, 'Delta-Block', bzAbgelehnt);
  if (!ops.songsImText) log.warn('Delta-Block: Antwort ohne songs_im_text – in diesem Lauf wird kein Song entfernt.');
  return { stats, verworfen: ops.verworfen, songsGesehen: ops.songsImText ? songsGesehen : null };
}

/** Abschnitte aus `changes.removedIds`: Einträge ausmustern, Stand löschen. */
function retireRemovedSections({ bookId, userEmail, pageIds, log }) {
  const r = retireDeltaPages(bookId, userEmail, pageIds);
  for (const id of r.szenen) searchIndex.upsertScene(id);
  if (pageIds.length) log.info(`${pageIds.length} Abschnitte ohne Text: ${r.szenen.length} Szenen ausgemustert, ${r.ereignisse} Ereignisse und ${r.fakten} Fakten entfernt.`);
  return r;
}

module.exports = { contentIdMaps, saveDeltaBlock, seedTextState, retireRemovedSections };
