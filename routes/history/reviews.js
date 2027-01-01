'use strict';
// Bewertungen + Tagebuch-Rueckblicke: Buch-/Kapitel-Reviews und Rueckblicke
// lesen und loeschen, dazu der komplette History-Reset eines Buchs.

const {
  listChapterReviewHistory, deleteChapterReview,
  listRueckblicke, getRueckblick, searchRueckblickIds, deleteRueckblick,
  listBookReviewHistory, deleteBookReview,
} = require('../../db/schema');
const { resetBookHistory } = require('../../db/history-reset');
const { toIntId } = require('../../lib/validate');
const { guardBook, sessionEmail } = require('../../lib/acl');
const { buildRueckblickCoverage } = require('../jobs/rueckblick-dates');
const { listPageNamesForBook } = require('../../db/content-names');
const { latestRueckblickPerZeitraum, latestMonthRueckblickResults } = require('../../db/rueckblick');
const { buildRueckblickVerlauf } = require('../jobs/rueckblick-facets');
const { resolveProvider } = require('../../lib/ai');
const { _modelName } = require('../jobs/shared/model');
const logger = require('../../logger');

// Rückblick-Heatmap-Coverage eines Buchs für einen User. Geteilt mit der
// gebündelten Übersicht (routes/overview.js).
function rueckblickCoverage(bookId, userEmail) {
  return buildRueckblickCoverage(listPageNamesForBook(bookId), latestRueckblickPerZeitraum(bookId, userEmail));
}

function register(router) {
  // Buchbewertung löschen
  router.delete('/review/:id', (req, res) => {
    const user_email = sessionEmail(req);
    const id = toIntId(req.params.id);
    if (!id) return res.status(400).json({ error_code: 'INVALID_ID' });
    deleteBookReview(id, user_email);
    res.json({ ok: true });
  });

  // Tagebuch-Rückblick (History-Eintrag) löschen. Rückblicke sind persönlich —
  // der user_email-Filter ist die Rechteprüfung.
  router.delete('/rueckblick/:id', (req, res) => {
    const id = toIntId(req.params.id);
    if (!id) return res.status(400).json({ error_code: 'INVALID_ID' });
    deleteRueckblick(id, sessionEmail(req));
    res.json({ ok: true });
  });

  // Einzelner Rückblick samt Ergebnis (die Liste trägt nur Metadaten).
  router.get('/rueckblick-entry/:id', (req, res) => {
    const id = toIntId(req.params.id);
    if (!id) return res.status(400).json({ error_code: 'INVALID_ID' });
    const row = getRueckblick(id, sessionEmail(req));
    if (!row) return res.status(404).json({ error_code: 'NOT_FOUND' });
    // Persoenlich (user_email-Filter), aber buchgebunden: der Inhalt zitiert das
    // Buch — nach Entzug des Buchzugriffs nicht mehr lesbar.
    if (row.book_id != null && !guardBook(req, res, row.book_id, 'viewer')) return;
    res.json(row);
  });

  // Kompletter History-Reset für ein Buch (eingeloggter User) — Umfang und
  // Begründung in db/history-reset.js.
  router.delete('/book/:book_id', (req, res) => {
    const user_email = sessionEmail(req);
    const book_id = req.bookId;

    const result = resetBookHistory(book_id, user_email);

    logger.info(
      `History-Reset: book=${book_id} user=${user_email} ` +
      `page_checks=${result.page_checks} book_reviews=${result.book_reviews} ` +
      `chapter_reviews=${result.chapter_reviews} chat_sessions=${result.chat_sessions} ` +
      `werkstatt_runs=${result.werkstatt_runs} rueckblicke=${result.rueckblicke} review_cache=${result.review_cache}`
    );
    res.json({ ok: true, deleted: result });
  });

  // Buchbewertungs-Verlauf: die jüngsten zehn (db/book-reviews.js).
  router.get('/review/:book_id', (req, res) => {
    res.json(listBookReviewHistory(req.bookId, sessionEmail(req)));
  });

  // Tagebuch-Rückblicke eines Buchs: ALLE Läufe als Metadaten (ohne Ergebnis,
  // das lädt /rueckblick-entry/:id beim Öffnen) + das Modell, mit dem ein neuer
  // Lauf jetzt erstellt würde — die Karte bietet damit Neu-Erstellen an, wenn
  // ein Rückblick von einem älteren Modell stammt.
  router.get('/rueckblick/:book_id', (req, res) => {
    const userEmail = sessionEmail(req);
    res.json({
      current_model: _modelName(resolveProvider({ userEmail }), { userEmail }),
      entries: listRueckblicke(req.bookId, userEmail),
    });
  });

  // Volltextsuche im Inhalt der Rückblicke → passende IDs. Die Suche nach dem
  // lokalisierten Zeitraum-Label macht die Karte selbst.
  router.get('/rueckblick-search/:book_id', async (req, res) => {
    res.json({ ids: await searchRueckblickIds(req.bookId, sessionEmail(req), req.query.q) });
  });

  // Rückblick-Heatmap-Coverage: aggregiert datierte Seiten (Monats-/Jahres-Buckets)
  // + vorhandene KI-Rückblicke des Users zu fertigen Buckets fürs Overview-Tile.
  // Liest nur Metadaten (page_name/page_id) zur Datums-Aggregation — kein Buch-
  // Inhalt (folgt der Praxis von /fehler-heatmap, /style-stats). Kein KI-Call.
  router.get('/rueckblick-coverage/:book_id', (req, res) => {
    res.json(rueckblickCoverage(req.bookId, sessionEmail(req)));
  });

  // Verlauf über die Monate: Personen, Orte und Themen der jüngsten Monats-
  // Rückblicke, zusammengeführt über Namen + Aliase, mit Belegzahl je Monat.
  // Liest nur gespeicherte Rückblicke des Users, kein KI-Call.
  router.get('/rueckblick-verlauf/:book_id', async (req, res) => {
    res.json(buildRueckblickVerlauf(await latestMonthRueckblickResults(req.bookId, sessionEmail(req))));
  });

  // Kapitel-Reviews: gruppiert als { [chapter_id]: [entries] }, je Kapitel die
  // jüngsten zehn (db/chapter-reviews.js).
  router.get('/chapter-reviews/:book_id', (req, res) => {
    res.json(listChapterReviewHistory(req.bookId, sessionEmail(req)));
  });

  // Einzelnes Kapitel-Review löschen
  router.delete('/chapter-review/:id', (req, res) => {
    const id = toIntId(req.params.id);
    if (!id) return res.status(400).json({ error_code: 'INVALID_ID' });
    deleteChapterReview(id, sessionEmail(req));
    res.json({ ok: true });
  });
}

module.exports = { register, rueckblickCoverage };
