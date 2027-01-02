const express = require('express');
const { db, saveFigurenToDb, getChapterFigures, listFigurenWithDetails } = require('../db/schema');
const {
  validateFigurePatch, patchFigure, validateRestoreFields, restoreFigureAnalysis, deleteStaleFigures, deleteFigureRelation, retargetFigureRelation,
  validateCatalogFiguren, checkCatalogIdentity,
} = require('../db/figures');
const { loadAnalysisStand } = require('../db/analysis-stand');
const { mergeFigures } = require('../db/entity-merge');
const { loadOrderedBookContents, idMapsFromContents } = require('./jobs/shared/loader');
const { refreshFigureMentions } = require('../lib/figure-mentions');
const { toIntId } = require('../lib/validate');
const { aclParamGuard, sessionEmail } = require('../lib/acl');
const { bookParamHandler } = require('../lib/log-context');
const searchIndex = require('../lib/search');
const { enqueueEmbedIndexJob } = require('./jobs/embed-index');
const { runBookRelationCheck, setRelationFindingDismissed } = require('./jobs/finetune-export/lib/relation-check-book');
const { expectedFigureRowId } = require('./figure-expect');
const logger = require('../logger');

const router = express.Router();
// Figuren/Orte/Szenen sind nur fuer editor+ relevant (Buchwelt-CRUD); Lektor
// und Viewer sehen die Karten nicht — Server folgt der Frontend-Sicht.
router.param('book_id', aclParamGuard('editor'));
router.param('book_id', bookParamHandler);
const jsonBody = express.json();

// Der Zeitstrahl haengt am selben Prefix und damit am selben ACL-/Log-Guard,
// ist aber ein eigenes Thema (zeitstrahl_events statt figures) — Submodul auf
// demselben Router, Muster wie routes/history/. Muss VOR `/:book_id` stehen,
// sonst schluckt die Buch-Route den Pfad `/zeitstrahl/:book_id`.
require('./figures/zeitstrahl').register(router);
// Szenen ebenso: eigenes Thema (figure_scenes), gleicher Prefix und Guard.
require('./figures/scenes').register(router);

// Figuren eines Kapitels laden (für Kontext-Panel im Editor). Jahr/Alter
// (nur bei zeitlinie_real) reichert getChapterFigures selbst an — dort liegen
// INTEGER-id und fig_id zusammen vor, die Jahres-Map ist nach der INTEGER-id
// geschlüsselt.
router.get('/chapter/:book_id/:chapter_id', (req, res) => {
  const chapterId = toIntId(req.params.chapter_id);
  if (!chapterId) return res.status(400).json({ error_code: 'INVALID_ID' });
  // `fallback: true` = das Kapitel hat (noch) keine Auftritte im Index, die
  // Liste ist die ganze Besetzung des Buchs. Der Editor-Highlighter kann damit
  // leben (er matcht ohnehin Namen im Text); wer «gehört zum Kapitel» daraus
  // liest — der Referenz-Slot —, muss den Rückfall erkennen können.
  const email = sessionEmail(req);
  let figuren = getChapterFigures(req.bookId, chapterId, email, { withYears: true, bookFallback: false });
  const fallback = figuren.length === 0;
  if (fallback) figuren = getChapterFigures(req.bookId, chapterId, email, { withYears: true });
  res.json({ figuren, fallback });
});

// «Stand» der Karten aus der Komplettanalyse, je Bereich (docs/komplett.md «Stand je
// Bereich»). Unter /figures statt /jobs, damit er mit den Katalogdaten offline lesbar ist.
router.get('/analysis-stand/:book_id', (req, res) => {
  res.json({ stand: loadAnalysisStand(req.bookId, sessionEmail(req)) });
});

// Gespeicherte Figuren eines Buchs laden. Die Aufloesung selbst (sechs
// Abfragen, darunter Namens-JOINs auf chapters/pages) liegt in
// db/figures/queries.js — CLAUDE.md, harte Regel „Content-Store-Facade als
// einziger Eintrittspunkt": ein Namens-JOIN gehoert in das db-Modul der
// abgeleiteten Tabelle, nicht in den Handler.
router.get('/:book_id', (req, res) => {
  res.json(listFigurenWithDetails(req.bookId, sessionEmail(req)));
});

// Beziehungsprüfung des Katalogs (docs/finetuning/qualitaet.md#beziehungsprüfung): dieselbe
// Prüfung, die den Fine-Tuning-Export anhält — hier nur als Hinweis. Keine KI,
// nur Daten; nach jeder Korrektur sofort aktuell.
router.get('/:book_id/relation-check', async (req, res) => {
  res.json(await runBookRelationCheck(req.bookId, sessionEmail(req)));
});

// Befund als Fehlalarm markieren bzw. wieder öffnen: Body `{ key, dismissed }`, `key`
// aus GET. Antwort = die neu gerechnete Prüfung.
router.put('/:book_id/relation-check/dismissal', jsonBody, async (req, res) => {
  const { key, dismissed } = req.body || {};
  if (typeof key !== 'string' || !key || typeof dismissed !== 'boolean') return res.status(400).json({ error_code: 'INVALID_VALUE' });
  const userEmail = sessionEmail(req);
  if (!await setRelationFindingDismissed(req.bookId, userEmail, key, dismissed)) return res.status(404).json({ error_code: 'NOT_FOUND' });
  res.json(await runBookRelationCheck(req.bookId, userEmail));
});

// Figuren eines Buchs speichern (Ganz-Ersatz, `onMissing: 'delete'`). Form- und
// Identitäts-Prüfung: db/figures/catalog-validate.js — fehlende/leere Liste nur mit
// `allow_empty: true`, Feldtypen, reservierte Park-IDs, und je Figur `row_id` (aus
// GET) als Vorbedingung «noch dieselbe Figur» (sonst 409 FIGURE_CHANGED).
router.put('/:book_id', jsonBody, async (req, res) => {
  const userEmail = sessionEmail(req);
  const bookId = req.bookId;
  const figuren = req.body?.figuren;
  const invalid = validateCatalogFiguren(figuren, req.body?.allow_empty === true);
  if (invalid) return res.status(400).json(invalid);
  // Namens→ID-Maps über den Content-Store (derselbe Bau wie in der Komplettanalyse,
  // inkl. ausgeschlossener Kapitel — der Katalog kennt auch deren Seiten). Ohne sie
  // fielen erste_erwaehnung_page_id und die Beleg-IDs der Beziehungen bei jedem
  // Katalog-Save auf NULL; mitgebrachte IDs dieses Buchs bleiben als Rückfall stehen.
  const idMaps = idMapsFromContents(await loadOrderedBookContents(bookId, { includeExcluded: true }));
  // Identität erst NACH dem await und synchron vor dem Speichern: während des Ladens
  // kann eine Komplettanalyse die fig_ids neu vergeben haben.
  const conflict = checkCatalogIdentity(bookId, userEmail, figuren);
  if (conflict) return res.status(conflict.status).json(conflict.body);
  // Reconcile per fig_id (round-trippt stabil durch GET→PUT): behaltene Figuren
  // behalten ihre figures.id → externe Referenzen (Plot/Recherche/Events) überleben
  // den manuellen Save. Im Katalog entfernte Figuren werden gelöscht (User autoritativ).
  saveFigurenToDb(bookId, figuren, userEmail, idMaps, { matchBy: 'figId', onMissing: 'delete' });
  res.json({ ok: true });
  // FTS-Index nachziehen: saveFigurenToDb ist Full-Replace pro Buch — daher
  // kind/book droppen und neu indexieren. Beides bewusst OHNE user_email:
  // `removeKindForBook` loescht buchweit, also muss auch buchweit neu geschrieben
  // werden — eine user-skopierte Auswahl hier liesse die Figuren der uebrigen
  // Mitarbeitenden desselben Buchs geloescht und unindiziert zurueck.
  // Eine Transaktion statt N Einzel-Commits.
  db.transaction(() => {
    searchIndex.removeKindForBook('figure', bookId);
    const figRows = db.prepare('SELECT id FROM figures WHERE book_id = ?').all(bookId);
    for (const r of figRows) searchIndex.upsertFigure(r.id);
  })();
  // Namen, Kurznamen und neue Figuren speisen den Erwähnungs-Scan: Volltext-Lauf im
  // Hintergrund (in Häppchen, blockiert den Server nicht).
  _refreshMentionsInBackground(bookId, userEmail, 'Katalog-Save');
});

// Erwähnungs-Index nach Katalog-Save, Umbenennen oder Zusammenführen auf Volltext
// neu aufbauen, im Hintergrund und je (Buch, User) gebündelt (lib/figure-mentions.js).
// Die Antwort ist dann schon raus; ein Fehler wird nur geloggt.
function _refreshMentionsInBackground(bookId, userEmail, anlass) {
  refreshFigureMentions(bookId, userEmail)
    .then(({ figures, pagesProcessed, runs }) => logger.info(
      `Figuren-Mentions nach ${anlass} aktualisiert: Buch ${bookId}, ${figures} Figuren × ${pagesProcessed} Abschnitte (${runs} Lauf/Läufe).`))
    .catch(e => logger.warn(`Figuren-Mentions nach ${anlass} (Buch ${bookId}) fehlgeschlagen: ${e.message}`));
}

// Zwei Figuren zusammenführen: alle Referenzen der Quelle wandern aufs Ziel, die
// Quelle wird gelöscht (Merge-Kern db/entity-merge.js). Gedacht für verwaiste
// («nicht mehr im Text») Einträge, deren Verknüpfungen beim blossen Löschen
// verloren gingen — bewusst OHNE stale-Gate, weil der Reconcile dieselbe Figur
// gelegentlich auch als zwei aktive Einträge auseinanderhält.
// `source`/`target` sind `figures.fig_id` (TEXT) — dieselbe Kennung, die GET als
// `id` ausliefert und die der Einzel-Delete-Handler nimmt. Alternativ
// `source_id`/`target_id` (figures.id): das Redundanz-Radar trägt die Zeilen-IDs
// seines Laufs — die fig_id wird von jeder Komplettanalyse neu vergeben und zeigte
// nach einem Lauf womöglich auf eine andere Figur. Besitz-Prüfung in beiden Fällen
// über Buch + User.
router.post('/:book_id/merge', jsonBody, (req, res) => {
  const bookId = req.bookId;
  const userEmail = sessionEmail(req);
  const byRowId = req.body?.source_id != null || req.body?.target_id != null;
  let src, tgt, get;
  if (byRowId) {
    src = toIntId(req.body?.source_id);
    tgt = toIntId(req.body?.target_id);
    get = db.prepare('SELECT id FROM figures WHERE id = ? AND book_id = ? AND user_email IS ?');
  } else {
    src = String(req.body?.source || '').trim();
    tgt = String(req.body?.target || '').trim();
    get = db.prepare('SELECT id FROM figures WHERE fig_id = ? AND book_id = ? AND user_email IS ?');
  }
  if (!src || !tgt) return res.status(400).json({ error_code: 'INVALID_ID' });
  if (src === tgt) return res.status(409).json({ error_code: 'SAME_ENTITY' });
  const sRow = get.get(src, bookId, userEmail);
  const tRow = get.get(tgt, bookId, userEmail);
  if (!sRow) return res.status(404).json({ error_code: 'NOT_FOUND', side: 'source' });
  if (!tRow) return res.status(404).json({ error_code: 'NOT_FOUND', side: 'target' });
  if (sRow.id === tRow.id) return res.status(409).json({ error_code: 'SAME_ENTITY' });

  const result = mergeFigures(bookId, userEmail, sRow.id, tRow.id);
  if (result.draftsUnlinked.length) {
    logger.info(`Figuren-Merge: ${result.draftsUnlinked.length} Werkstatt-Figur(en) der Quelle von der Katalogfigur gelöst (Ziel hat schon eine).`);
  }
  // Index-Pflege wie beim Einzel-Delete: Quelle raus, Ziel neu schreiben (der
  // Feld-Backfill kann seinen FTS-Text verändert haben).
  // semantic_chunks.figure_id hängt per ON DELETE CASCADE an figures — kein
  // eigenes Aufräumen nötig.
  searchIndex.remove('figure', sRow.id);
  searchIndex.upsertFigure(tRow.id);
  // Embedding-Index: die Ziel-Figur trägt jetzt die Felder/Fakten der Quelle, ihr
  // Chunk ist veraltet. Delta-Lauf (nur geänderte Chunks); non-fatal.
  try { enqueueEmbedIndexJob(bookId); }
  catch (e) { logger.warn(`Figuren-Merge: Embedding-Index nicht angestossen (Buch ${bookId}): ${e.message}`); }
  logger.info(`Figuren-Merge: «${result.sourceName}» → «${result.targetName}» (Buch ${bookId}).`);
  res.json({ ok: true, ...result });
  // page_figure_mentions ist abgeleitet: die Summe aus dem Merge hält den Stand
  // brauchbar, korrekt wird er erst mit dem Neu-Scan (der auch den kurzname des
  // Ziels berücksichtigt).
  _refreshMentionsInBackground(bookId, userEmail, 'Merge');
});

// Einzelne Figur im Katalog pflegen (Steckbrief der Figurenkarte). Nur die
// übergebenen Felder dieser Figur; geänderte landen in manual_fields (die Analyse
// überschreibt genau diese nicht). Schreibkern + Validierung: db/figures/patch.js. `:fig_id` ist die
// öffentliche Kennung (figures.fig_id), wie GET sie als `id` liefert. Body
// `expect_id` (optional) = `row_id` aus GET: Vorbedingung «noch dieselbe Figur»,
// sonst 409 FIGURE_CHANGED (routes/figure-expect.js) — die Komplettanalyse
// vergibt fig_ids neu, ein offenes Formular sähe sonst eine andere Figur.
router.patch('/:book_id/:fig_id', jsonBody, (req, res) => {
  const figId = String(req.params.fig_id || '').trim();
  if (!figId) return res.status(400).json({ error_code: 'INVALID_ID' });
  const { fields, error } = validateFigurePatch(req.body);
  if (error) return res.status(400).json(error);
  const expectId = expectedFigureRowId(req);
  if (Number.isNaN(expectId)) return res.status(400).json({ error_code: 'INVALID_VALUE', params: { field: 'expect_id' } });
  const bookId = req.bookId;
  const userEmail = sessionEmail(req);
  const r = patchFigure(bookId, userEmail, figId, fields, { expectId });
  if (!r) return res.status(404).json({ error_code: 'NOT_FOUND' });
  if (r.conflict) return res.status(409).json({ error_code: 'FIGURE_CHANGED' });
  if (r.changed.length) searchIndex.upsertFigure(r.id);
  res.json({ ok: true, changed: r.changed });
  // Name/Kurzname speisen den Erwähnungs-Scan.
  if (r.nameChanged) _refreshMentionsInBackground(bookId, userEmail, 'Steckbrief-Änderung');
});

// «Analyse-Werte übernehmen»: Schutz der Felder aufheben und den letzten Analysewert
// zurückschreiben, wo einer bekannt ist. Body: { fields?: [...], expect_id? } — ohne
// `fields` alle geschützten Felder. 409 NO_ANALYSIS: die Analyse hat die Figur nie gefunden.
router.post('/:book_id/:fig_id/restore-analysis', jsonBody, (req, res) => {
  const { fields, error } = validateRestoreFields(req.body?.fields);
  if (error) return res.status(400).json(error);
  const expectId = expectedFigureRowId(req);
  if (Number.isNaN(expectId)) return res.status(400).json({ error_code: 'INVALID_VALUE', params: { field: 'expect_id' } });
  const bookId = req.bookId;
  const userEmail = sessionEmail(req);
  const r = restoreFigureAnalysis(bookId, userEmail, String(req.params.fig_id), fields, { expectId });
  if (!r) return res.status(404).json({ error_code: 'NOT_FOUND' });
  if (r.conflict) return res.status(409).json({ error_code: 'FIGURE_CHANGED' });
  if (r.noAnalysis) return res.status(409).json({ error_code: 'NO_ANALYSIS' });
  if (r.restored.length) searchIndex.upsertFigure(r.id);
  res.json({ ok: true, restored: r.restored, unprotected: r.unprotected });
  if (r.nameChanged) _refreshMentionsInBackground(bookId, userEmail, 'Übernahme der Analyse-Werte');
});

// Einzelne Beziehung löschen bzw. umhängen (Knöpfe an gemeldeten Kanten der
// Figuren-Karte, book/figuren-relcheck.js). `:rel_id` = figure_relations.id, wie GET
// sie je Beziehung als `rel_id` ausliefert. Eine KI-Kante bekommt dabei eine
// Löschmarke, damit die nächste Komplettanalyse sie nicht wieder anlegt
// (db/figures/relation-edits.js). Umhängen: Body `{ to }` = fig_id des neuen Ziels.
// Muss VOR '/:book_id/:id' stehen — dort ist nur ein Segment nach der Buch-ID.
router.delete('/:book_id/relations/:rel_id', (req, res) => {
  const relId = toIntId(req.params.rel_id);
  if (!relId) return res.status(400).json({ error_code: 'INVALID_ID' });
  if (!deleteFigureRelation(req.bookId, sessionEmail(req), relId)) return res.status(404).json({ error_code: 'NOT_FOUND' });
  res.json({ ok: true });
});

router.patch('/:book_id/relations/:rel_id', jsonBody, (req, res) => {
  const relId = toIntId(req.params.rel_id);
  if (!relId) return res.status(400).json({ error_code: 'INVALID_ID' });
  const to = typeof req.body?.to === 'string' ? req.body.to.trim() : '';
  if (!to) return res.status(400).json({ error_code: 'MISSING_TARGET' });
  const r = retargetFigureRelation(req.bookId, sessionEmail(req), relId, to);
  if (r.error === 'NOT_FOUND' || r.error === 'TARGET_NOT_FOUND') return res.status(404).json({ error_code: r.error });
  if (r.error) return res.status(400).json({ error_code: r.error });
  res.json({ ok: true });
});

// Bulk-Cleanup: alle STALE Figuren eines Buchs auf einmal löschen (Danger-Zone). Pendant
// zum Einzel-Delete '/:book_id/:id'. Nur stale wird angefasst — aktive Figuren bleiben
// unberührt. CASCADE räumt die Bridges mit.
// Muss VOR '/:book_id/:id' stehen, sonst matcht 'stale' als :id.
router.delete('/:book_id/stale', (req, res) => {
  const ids = deleteStaleFigures(req.bookId, sessionEmail(req));
  for (const id of ids) searchIndex.remove('figure', id);
  res.json({ ok: true, deleted: { figures: ids.length } });
});

// Einzelne STALE-Figur endgültig löschen (GUI-Button auf "nicht mehr im Text"-Zeilen).
// Nur stale erlaubt — aktive Figuren überleben die Re-Analyse via Reconcile. CASCADE räumt
// figure_relations/-events/-scenes/-appearances/-tags/page_figure_mentions +
// plot_beat_figures/research_item_links mit.
// `:id` ist die oeffentliche Figuren-Kennung `figures.fig_id` (TEXT) — dieselbe, die GET
// als `id` ausliefert; die INTEGER-PK verlaesst die Route nie. Bei stale-Figuren ist sie
// 'orphan_<rowid>', also nie eine Zahl.
router.delete('/:book_id/:id', (req, res) => {
  const figId = String(req.params.id || '').trim();
  if (!figId) return res.status(400).json({ error_code: 'INVALID_ID' });
  const row = db.prepare(
    'SELECT id, stale FROM figures WHERE fig_id = ? AND book_id = ? AND user_email IS ?'
  ).get(figId, req.bookId, sessionEmail(req));
  if (!row) return res.status(404).json({ error_code: 'NOT_FOUND' });
  if (!row.stale) return res.status(409).json({ error_code: 'NOT_STALE' });
  db.prepare('DELETE FROM figures WHERE id = ?').run(row.id);
  searchIndex.remove('figure', row.id);
  res.json({ ok: true });
});

module.exports = router;
