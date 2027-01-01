'use strict';
// Buecherregal des Users („Meine Buecher"): Uebersicht ueber ALLE fuer ihn
// sichtbaren Buecher mit Kennzahlen, plus die persoenlichen Achsen Anheften,
// Archivieren, „zuletzt offen gehabt" und Schreibhilfen je Buch.
//
// Eigener Router statt weiterer Routen in routes/usersettings.js: die Datei ist
// bereits eine LOC-Altlast (Ratsche in tests/unit/loc-limits.test.mjs) und darf
// nicht wachsen. Mount-Punkt `/me/books` — user-bound wie `/me/profile-stats`,
// nicht buch-bound.
//
// Was hier NICHT liegt:
//   • „fertig" — das ist `book_settings.is_finished` (buchweit, geht in die
//     Prompts) und wird ueber `PUT /booksettings/:book_id/finished` geschaltet.
//     Die Karte liest den Wert hier mit, schreibt ihn aber dort.
//   • Buchnamen — die hat das Frontend aus `/content/books` und joint ueber
//     `book_id` (Content-Store-Regel, gleiche Konvention wie /me/profile-stats).

const express = require('express');
const bookShelf = require('../db/book-shelf');
const bookAccess = require('../db/book-access');
const appUsers = require('../db/app-users');
const { shelfSettingsForBooks } = require('../db/book-settings');
const contentStore = require('../lib/content-store');
const { sessionEmail, requireBook } = require('../lib/acl');
const { bookParamHandler } = require('../lib/log-context');
const logger = require('../logger');
const { trackStyleMarksChange, trackSectionHidden } = require('../lib/style-marks-usage');
const pageStyleHidden = require('../db/page-style-hidden');
const { esmSync } = require('../lib/esm-bridge');
const { toIntId } = require('../lib/validate');

const router = express.Router();
const jsonBody = express.json({ limit: '8kb' });

router.param('book_id', bookParamHandler);

/**
 * GET /me/books — Regal-Zeilen des Users.
 *
 * Sichtbarkeit ist `book_access` (dieselbe Grenze wie `/content/books`), nicht
 * Eigentuemerschaft: ein Buch, an dem man als Lektor mitarbeitet, gehoert ins
 * eigene Regal — sonst kann man es nicht archivieren, und genau das will man
 * bei fremden Buechern, mit denen man fertig ist.
 */
router.get('/', async (req, res) => {
  const email = sessionEmail(req);
  if (!email) return res.status(401).json({ error_code: 'NOT_LOGGED_IN' });
  try {
    const accessRows = bookAccess.listBookIdsForUser(email);
    const ids = accessRows.map(r => r.book_id);
    if (!ids.length) {
      return res.json({ books: [], exportTypes: bookShelf.EXPORT_JOB_TYPES });
    }
    const roleByBook = new Map(accessRows.map(r => [r.book_id, r.role]));
    const shelf = bookShelf.shelfMap(email);
    const metrics = bookShelf.metricsForBooks(email, ids);
    // is_finished + Zielwerte kommen aus book_settings (Settings, kein
    // Buchinhalt). Fehlt die Zeile, gilt der Default 0 wie ueberall sonst.
    const settings = shelfSettingsForBooks(ids);
    // Kapitelzahl live ueber den Content-Store, wie die Abschnittszahl aus
    // page_stats — der Tages-Snapshot (book_stats_history) hinkt bis zu einem
    // Tag nach und fehlt bei einem frisch angelegten Buch ganz.
    const chapters = new Map(await Promise.all(ids.map(async (id) =>
      [id, (await contentStore.listChapters(id, req)).length])));
    const books = ids.map((id) => {
      const sh = shelf.get(id) || {};
      const st = settings.get(id) || {};
      return {
        ...(metrics.get(id) || { book_id: id }),
        chapters: chapters.get(id) || 0,
        role: roleByBook.get(id) || null,
        pinned: !!sh.pinnedAt,
        archived: !!sh.archivedAt,
        pinned_at: sh.pinnedAt || null,
        archived_at: sh.archivedAt || null,
        last_opened_at: sh.lastOpenedAt || null,
        is_finished: st.is_finished ? 1 : 0,
        exclude_from_stats: st.exclude_from_stats ? 1 : 0,
        goal_target_chars: st.goal_target_chars ?? null,
        goal_deadline: st.goal_deadline ?? null,
      };
    });
    res.json({ books, exportTypes: bookShelf.EXPORT_JOB_TYPES });
  } catch (e) {
    logger.error('[me/books] DB-Fehler: ' + e.message, { user: email });
    res.status(500).json({ error_code: 'DB_ERROR' });
  }
});

/**
 * GET /me/books/last-opened — welches Buch hatte der User zuletzt vor sich.
 * `{ book_id, last_opened_at }` bzw. `{ book_id: null }`, wenn noch keines.
 *
 * Der Boot waehlt daraus sein Startbuch. Eigener, schlanker Endpunkt und NICHT
 * ein Feld an `GET /content/books`: die Buchliste liefert der Service Worker
 * als Stale-While-Revalidate (das ist ihr Zweck — der Seitenbaum steht sofort und
 * auch offline), und aus einer alten Kopie gelesen waere der Zeitstempel genau
 * der Stand des letzten Besuchs. Diese Antwort darf nicht stale sein.
 *
 * Auch nicht Teil von `GET /me/books`: das ist die Kennzahlen-Antwort der
 * Regal-Karte (ein Dutzend Aggregate ueber alle Buecher) und viel zu teuer fuer
 * den kritischen Boot-Pfad.
 */
router.get('/last-opened', (req, res) => {
  const email = sessionEmail(req);
  if (!email) return res.status(401).json({ error_code: 'NOT_LOGGED_IN' });
  // Explizit unkacheln. Der Service Worker beruehrt `/me/*` ohnehin nicht (er
  // behandelt nur `/config`, `/content/*` und Shell-Assets), aber die Aussage
  // dieses Endpunkts ist „Stand JETZT" — eine aus einem Zwischenspeicher
  // beantwortete Anfrage waere wieder der Stand des letzten Besuchs.
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    const ids = bookAccess.listBookIdsForUser(email).map(r => r.book_id);
    const row = bookShelf.lastOpenedBook(email, ids);
    res.json(row || { book_id: null, last_opened_at: null });
  } catch (e) {
    logger.error('[me/books/last-opened] DB-Fehler: ' + e.message, { user: email });
    res.status(500).json({ error_code: 'DB_ERROR' });
  }
});

// Obergrenze des writing_aids-JSON: drei Schalter + Stilmarkierungs-Block
// (~200 Zeichen) + Ignorier-Liste der Wiederholung (REPEAT_IGNORE_MAX Wörter à
// höchstens REPEAT_IGNORE_WORD_MAX Zeichen, shared/writing-aids.js).
const WRITING_AIDS_MAX_CHARS = 20000;
// Body-Grenze dazu passend: Umlaute zählen in UTF-8 doppelt.
const aidsBody = express.json({ limit: '48kb' });

/**
 * GET /me/books/writing-aids — alle Buecher, in denen der User Schreibhilfen
 * uebersteuert: `{ overrides: [{ book_id, writing_aids }] }`. Fuer den Hinweis
 * in «Profil & Einstellungen»; Buchnamen joint das Frontend.
 */
router.get('/writing-aids', (req, res) => {
  const email = sessionEmail(req);
  if (!email) return res.status(401).json({ error_code: 'NOT_LOGGED_IN' });
  try {
    const ids = bookAccess.listBookIdsForUser(email).map(r => r.book_id);
    res.json({ overrides: bookShelf.listWritingAids(email, ids) });
  } catch (e) {
    logger.error('[me/books/writing-aids] DB-Fehler: ' + e.message, { user: email });
    res.status(500).json({ error_code: 'DB_ERROR' });
  }
});

/**
 * GET /me/books/:book_id/writing-aids — Schreibhilfen dieses Buchs fuer den
 * User: `{ writing_aids, section_hidden }` — Uebersteuerung (normalisiert, `{}` =
 * alles wie global) und je Abschnitt ausgeblendete Pruefungen (`{ <page_id>: kind[] }`).
 * Rolle `viewer` wie die uebrigen Regal-Achsen: die Zeile gehoert dem User.
 */
router.get('/:book_id/writing-aids', (req, res) => {
  const bookId = requireBook(req, res, req.params.book_id, 'viewer', 'INVALID_BOOK_ID');
  if (!bookId) return;
  try {
    const email = sessionEmail(req);
    res.json({
      writing_aids: bookShelf.writingAidsOf(bookId, email),
      section_hidden: pageStyleHidden.hiddenForBook(bookId, email),
    });
  } catch (e) {
    logger.error(`[me/books] Schreibhilfen lesen fehlgeschlagen (book=${bookId}): ${e.message}`);
    res.status(500).json({ error_code: 'DB_ERROR' });
  }
});

/** Gemeinsamer Rahmen von PUT und PATCH: schreiben, Nutzungs-Event, Antwort. */
function _writeAids(req, res, bookId, write) {
  const email = sessionEmail(req);
  try {
    const before = bookShelf.writingAidsOf(bookId, email).styleMarks;
    const saved = write(email);
    trackStyleMarksChange({
      userEmail: email, bookId, before, after: saved.styleMarks,
      global: before ? undefined : appUsers.styleMarksOf(appUsers.getUser(email)),
    });
    logger.info(`Schreibhilfen je Buch gesetzt: book=${bookId} keys=${Object.keys(saved).join(',') || '(wie global)'} ignoriert=${saved.repeatIgnore?.length || 0}.`);
    res.json({ ok: true, writing_aids: saved });
  } catch (e) {
    logger.error(`[me/books] Schreibhilfen-Write fehlgeschlagen (book=${bookId}): ${e.message}`);
    res.status(500).json({ error_code: 'DB_ERROR' });
  }
}

/**
 * PUT /me/books/:book_id/writing-aids — Schreibhilfen dieses Buchs setzen.
 * Body `{ writing_aids: {…} | null }`, ersetzt den ganzen Stand; fehlende
 * Schluessel heissen «wie global». Antwort: der gespeicherte, normalisierte Stand.
 */
router.put('/:book_id/writing-aids', aidsBody, (req, res) => {
  const bookId = requireBook(req, res, req.params.book_id, 'viewer', 'INVALID_BOOK_ID');
  if (!bookId) return;
  const wa = req.body?.writing_aids;
  if (wa === undefined || (wa !== null
      && (typeof wa !== 'object' || Array.isArray(wa) || JSON.stringify(wa).length > WRITING_AIDS_MAX_CHARS))) {
    return res.status(400).json({ error_code: 'INVALID_VALUE', params: { field: 'writing_aids', allowed: 'object, null' } });
  }
  _writeAids(req, res, bookId, (email) => bookShelf.setWritingAids(bookId, email, wa));
});

/**
 * PATCH /me/books/:book_id/writing-aids — Teil-Aenderung auf dem Stand des
 * Servers. Body `{ set?: { <Schluessel>: Wert | null }, repeatIgnore?: { word,
 * ignored } }`. Antwort: der gespeicherte, normalisierte Stand.
 */
router.patch('/:book_id/writing-aids', aidsBody, (req, res) => {
  const bookId = requireBook(req, res, req.params.book_id, 'viewer', 'INVALID_BOOK_ID');
  if (!bookId) return;
  const { set, repeatIgnore } = req.body || {};
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const word = isObj(repeatIgnore) && typeof repeatIgnore.word === 'string' ? repeatIgnore.word.trim() : '';
  if ((!set && !repeatIgnore) || (set && !isObj(set)) || (repeatIgnore && !word)) {
    return res.status(400).json({ error_code: 'INVALID_VALUE', params: { field: 'writing_aids', allowed: 'set, repeatIgnore' } });
  }
  _writeAids(req, res, bookId, (email) => bookShelf.patchWritingAids(bookId, email, { set, repeatIgnore }));
});

/**
 * PATCH /me/books/:book_id/sections/:page_id/style-hidden — eine Stilpruefung in
 * diesem Abschnitt aus- oder wieder einblenden, nur fuer den User. Body `{ kind,
 * hidden }`, `kind` aus SECTION_HIDE_KINDS (shared/writing-aids.js). Antwort:
 * `{ hidden: kind[] }`, der Stand des Abschnitts danach.
 */
router.patch('/:book_id/sections/:page_id/style-hidden', jsonBody, (req, res) => {
  const bookId = requireBook(req, res, req.params.book_id, 'viewer', 'INVALID_BOOK_ID');
  if (!bookId) return;
  const pageId = toIntId(req.params.page_id);
  if (!pageId) return res.status(400).json({ error_code: 'INVALID_PAGE_ID' });
  const { kind, hidden } = req.body || {};
  const { SECTION_HIDE_KINDS } = esmSync('public/js/shared/writing-aids.js');
  if (!SECTION_HIDE_KINDS.includes(kind) || typeof hidden !== 'boolean') {
    return res.status(400).json({ error_code: 'INVALID_VALUE', params: { field: 'kind, hidden', allowed: SECTION_HIDE_KINDS.join(', ') } });
  }
  const email = sessionEmail(req);
  try {
    const saved = pageStyleHidden.setHidden(bookId, pageId, email, kind, hidden);
    if (!saved) return res.status(404).json({ error_code: 'PAGE_NOT_FOUND' });
    if (saved.changed) trackSectionHidden({ userEmail: email, bookId, kind, hidden });
    logger.info(`Stilpruefung im Abschnitt ${hidden ? 'aus' : 'ein'}geblendet: book=${bookId} page=${pageId} kind=${kind} ausgeblendet=${saved.kinds.join(',') || '(nichts)'}.`);
    res.json({ ok: true, hidden: saved.kinds });
  } catch (e) {
    logger.error(`[me/books] Stilpruefung im Abschnitt schreiben fehlgeschlagen (book=${bookId} page=${pageId}): ${e.message}`);
    res.status(500).json({ error_code: 'DB_ERROR' });
  }
});

/**
 * PUT /me/books/:book_id — Regal-Zustand setzen. Teil-Update: nur uebergebene
 * Achsen aendern sich.
 *
 * Rolle `viewer` genuegt. Der Eintrag sagt nichts ueber das Buch, sondern ueber
 * die eigene Liste — wer ein Buch sehen darf, darf es auch anheften.
 */
router.put('/:book_id', jsonBody, (req, res) => {
  const bookId = requireBook(req, res, req.params.book_id, 'viewer', 'INVALID_BOOK_ID');
  if (!bookId) return;
  const b = req.body || {};
  if (b.pinned === undefined && b.archived === undefined) {
    return res.status(400).json({ error_code: 'NOTHING_TO_UPDATE' });
  }
  try {
    const next = bookShelf.setShelf(bookId, sessionEmail(req), {
      pinned:   b.pinned   === undefined ? undefined : !!b.pinned,
      archived: b.archived === undefined ? undefined : !!b.archived,
    });
    logger.info(`Regal-Zustand gesetzt: book=${bookId}`
      + (b.pinned === undefined ? '' : ` angeheftet=${!!b.pinned}`)
      + (b.archived === undefined ? '' : ` archiviert=${!!b.archived}`) + '.');
    res.json({ ok: true, ...next });
  } catch (e) {
    logger.error(`[me/books] Regal-Write fehlgeschlagen (book=${bookId}): ${e.message}`);
    res.status(500).json({ error_code: 'DB_ERROR' });
  }
});

/**
 * PUT /me/books/:book_id/opened — „ich habe dieses Buch gerade vor mir".
 * Setzt `book_shelf.last_opened_at` auf jetzt.
 *
 * Der Startpunkt der App beim Aufruf der Stamm-URL ist das Buch mit dem
 * groessten dieser Zeitstempel. Bewusst eine EIGENE Route neben `PUT
 * /:book_id`: das dortige `NOTHING_TO_UPDATE` verlangt eine Achse im Body, und
 * die Aussage hier ist keine Regal-Aenderung, die der User trifft, sondern eine
 * Messung, die der Client nebenbei meldet. Kein Body, damit sie sich nicht
 * versehentlich mit Anheften/Archivieren vermischt.
 *
 * Rolle `viewer` wie die uebrigen Regal-Achsen — die Zeile sagt etwas ueber die
 * eigene Liste, nicht ueber das Buch. Der Client ruft das gedrosselt (Buchwahl,
 * Seitenoeffnung, Sichtbarwerden des Tabs); der Aufruf ist idempotent.
 */
router.put('/:book_id/opened', (req, res) => {
  const bookId = requireBook(req, res, req.params.book_id, 'viewer', 'INVALID_BOOK_ID');
  if (!bookId) return;
  try {
    const next = bookShelf.touchOpened(bookId, sessionEmail(req));
    res.json({ ok: true, ...next });
  } catch (e) {
    logger.error(`[me/books] Opened-Write fehlgeschlagen (book=${bookId}): ${e.message}`);
    res.status(500).json({ error_code: 'DB_ERROR' });
  }
});

module.exports = router;
