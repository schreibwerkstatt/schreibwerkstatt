'use strict';
// Schauplatz-Katalog (docs/schauplaetze.md). Die Analyse schreibt über
// db/locations-write.js#saveOrteToDb (Komplett-Job); diese Routen sind der Lesepfad
// und die manuelle Pflege durch den Autor. Ein Full-Replace des Katalogs gibt es
// bewusst nicht — jeder Edit adressiert genau einen Ort.
const express = require('express');
const { patchOrtCoords } = require('../db/schema');
const { listLocationsForBook } = require('../db/locations-read');
const {
  createLocation, updateLocation, restoreLocationAnalysis, deleteLocation, deleteStaleLocations, locationRef,
  LocationEditError,
} = require('../db/locations-edit');
const { mergeLocations } = require('../db/entity-merge');
const logger = require('../logger');
const { aclParamGuard, sessionEmail } = require('../lib/acl');
const { bookParamHandler } = require('../lib/log-context');
const searchIndex = require('../lib/search');
const { enqueueEmbedIndexJob, scheduleAutoIndex } = require('./jobs/embed-index');
const { parseRowId } = require('./expect-row');
const { refreshCatalogMentions } = require('../lib/catalog-mentions');

const router = express.Router();
router.param('book_id', aclParamGuard('editor'));
router.param('book_id', bookParamHandler);
const jsonBody = express.json();

// Fachfehler der Pflege-Funktionen als JSON-Antwort; alles andere wirft weiter
// (→ 500 im finalen Fehler-Handler).
function sendEditError(res, e) {
  if (!(e instanceof LocationEditError)) throw e;
  return res.status(e.status).json({ error_code: e.code, ...(e.params ? { params: e.params } : {}) });
}

// Vorbedingung «noch derselbe Ort» (`row_id` aus GET): eine Komplettanalyse vergibt die
// loc_ids neu, ein vorher geöffnetes Formular bezeichnete sonst einen anderen Ort
// (409 LOCATION_CHANGED, nichts geschrieben). Ohne den Wert gilt die loc_id allein.
function _expect(req, field) {
  const id = parseRowId(req.body?.[field] ?? req.query?.[field]);
  if (Number.isNaN(id)) throw new LocationEditError('INVALID_VALUE', 400, { field });
  return id;
}

// Nach einer Namensänderung den Erwähnungs-Index im Hintergrund neu aufbauen.
function _refreshMentions(bookId) {
  refreshCatalogMentions(bookId)
    .then(({ pages }) => logger.info(`Schauplatz-Erwähnungen aktualisiert: Buch ${bookId}, ${pages} Abschnitte.`))
    .catch(e => logger.warn(`Schauplatz-Erwähnungen (Buch ${bookId}) fehlgeschlagen: ${e.message}`));
}

// Schauplätze eines Buchs laden
router.get('/:book_id', (req, res) => {
  res.json(listLocationsForBook(req.bookId, sessionEmail(req)));
});

// Schauplatz manuell anlegen. Body: { name, typ?, beschreibung?, stimmung?, land?, parent?,
// expect_parent?, aliases? }
router.post('/:book_id', jsonBody, (req, res) => {
  try {
    const { id, locId } = createLocation(req.bookId, sessionEmail(req), req.body || {}, { expectParent: _expect(req, 'expect_parent') });
    searchIndex.upsertLocation(id);
    scheduleAutoIndex(req.bookId);
    _refreshMentions(req.bookId);
    res.json({ ok: true, id: locId });
  } catch (e) { sendEditError(res, e); }
});

// Nur Koordinaten einzelner Schauplätze patchen (Marker-Drag, Undo/Redo,
// Georeferenz löschen). Berührt FTS nicht (Index hängt an Name/Beschreibung).
// Body: { patches: [{ id, lat, lng, expect_id? }] } — bezeichnet eine loc_id inzwischen
// einen anderen Ort, wird keiner geschrieben (409). Muss VOR '/:book_id/:id' stehen.
router.patch('/:book_id/coords', jsonBody, (req, res) => {
  const patches = Array.isArray(req.body?.patches) ? req.body.patches : [];
  try {
    for (const p of patches) {
      const expectId = parseRowId(p?.expect_id);
      if (Number.isNaN(expectId)) throw new LocationEditError('INVALID_VALUE', 400, { field: 'expect_id' });
      if (expectId != null) locationRef(req.bookId, sessionEmail(req), p.id, expectId);
    }
    const updated = patchOrtCoords(req.bookId, patches, sessionEmail(req));
    res.json({ ok: true, updated });
  } catch (e) { sendEditError(res, e); }
});

// Stammdaten eines Schauplatzes korrigieren. Tatsächlich geänderte Felder landen in
// manual_fields — die nächste Komplettanalyse überschreibt genau diese nicht. Body:
// beliebige Teilmenge von { name, typ, beschreibung, stimmung, land, parent, aliases };
// parent = loc_id oder null, geschützt wie die übrigen Felder. `aliases` ersetzt die
// weiteren Namen (409 ALIAS_TAKEN, wenn ein anderer Ort so heisst). Vorbedingungen:
// expect_id, expect_parent.
router.patch('/:book_id/:id', jsonBody, (req, res) => {
  try {
    const r = updateLocation(req.bookId, sessionEmail(req), req.params.id, req.body || {},
      { expectId: _expect(req, 'expect_id'), expectParent: _expect(req, 'expect_parent') });
    if (r.changed) { searchIndex.upsertLocation(r.id); scheduleAutoIndex(req.bookId); }
    if (r.namesChanged) _refreshMentions(req.bookId);
    res.json({ ok: true, changed: r.changed });
  } catch (e) { sendEditError(res, e); }
});

// «Analyse-Werte übernehmen»: Schutz aufheben und den letzten Analysewert sofort
// zurückschreiben. Body: { fields?: [...], expect_id? } — ohne `fields` alle geschützten Felder.
router.post('/:book_id/:id/restore-analysis', jsonBody, (req, res) => {
  try {
    const fields = Array.isArray(req.body?.fields) ? req.body.fields.map(String) : null;
    const r = restoreLocationAnalysis(req.bookId, sessionEmail(req), req.params.id, fields, { expectId: _expect(req, 'expect_id') });
    if (r.restored.includes('name') || r.restored.includes('beschreibung')) searchIndex.upsertLocation(r.id);
    if (r.restored.length) scheduleAutoIndex(req.bookId);
    if (r.restored.includes('name')) _refreshMentions(req.bookId);
    res.json({ ok: true, changed: r.changed, restored: r.restored, unprotected: r.unprotected });
  } catch (e) { sendEditError(res, e); }
});

// Zwei Schauplätze zusammenführen: Referenzen der Quelle wandern aufs Ziel, die
// Quelle wird gelöscht (Merge-Kern db/entity-merge.js). `source`/`target` sind loc_ids
// (Vorbedingungen expect_source/expect_target).
// Ein verwaistes Ziel ist gesperrt (409 TARGET_STALE): das Ergebnis stünde mit allen
// Verknüpfungen als «nicht mehr im Text» da und fiele beim Aufräumen weg.
router.post('/:book_id/merge', jsonBody, (req, res) => {
  const bookId = req.bookId;
  const src = String(req.body?.source || '').trim();
  const tgt = String(req.body?.target || '').trim();
  if (!src || !tgt) return res.status(400).json({ error_code: 'INVALID_ID' });
  if (src === tgt) return res.status(409).json({ error_code: 'SAME_ENTITY' });
  const userEmail = sessionEmail(req);
  let s, t;
  try {
    s = locationRef(bookId, userEmail, src, _expect(req, 'expect_source'));
    t = locationRef(bookId, userEmail, tgt, _expect(req, 'expect_target'));
  } catch (e) { return sendEditError(res, e); }
  if (!s) return res.status(404).json({ error_code: 'NOT_FOUND', side: 'source' });
  if (!t) return res.status(404).json({ error_code: 'NOT_FOUND', side: 'target' });
  if (t.stale) return res.status(409).json({ error_code: 'TARGET_STALE' });
  const sId = s.id, tId = t.id;

  const result = mergeLocations(bookId, userEmail, sId, tId);
  searchIndex.remove('location', sId);
  searchIndex.upsertLocation(tId);
  _refreshMentions(bookId);
  // Embedding-Index: Ziel-Chunk ist nach dem Feld-Backfill veraltet, die Quelle
  // fällt per CASCADE heraus. Delta-Lauf; non-fatal.
  try { enqueueEmbedIndexJob(bookId); }
  catch (e) { logger.warn(`Schauplatz-Merge: Embedding-Index nicht angestossen (Buch ${bookId}): ${e.message}`); }
  logger.info(`Schauplatz-Merge: «${result.sourceName}» → «${result.targetName}» (Buch ${bookId}).`);
  res.json({ ok: true, ...result });
});

// Bulk-Cleanup: alle STALE Schauplätze eines Buchs löschen (Danger-Zone).
// Muss VOR '/:book_id/:id' stehen, sonst matcht 'stale' als :id.
router.delete('/:book_id/stale', (req, res) => {
  const ids = deleteStaleLocations(req.bookId, sessionEmail(req));
  for (const id of ids) searchIndex.remove('location', id);
  res.json({ ok: true, deleted: { locations: ids.length } });
});

// Einzelnen Schauplatz löschen — nur verwaiste («nicht mehr im Text») und vom Autor
// angelegte (409 NOT_DELETABLE sonst). `:id` ist die öffentliche loc_id.
router.delete('/:book_id/:id', (req, res) => {
  try {
    const id = deleteLocation(req.bookId, sessionEmail(req), req.params.id, { expectId: _expect(req, 'expect_id') });
    searchIndex.remove('location', id);
    res.json({ ok: true });
  } catch (e) { sendEditError(res, e); }
});

module.exports = router;
