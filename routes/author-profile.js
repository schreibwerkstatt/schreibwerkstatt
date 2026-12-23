'use strict';
// Autorenprofil des Users: die stilistischen Kennzahlen seiner eigenen Buecher
// nebeneinander, in Werk-Reihenfolge.
//
// Eigener Router statt weiterer Routen in routes/usersettings.js: die Datei ist
// bereits eine LOC-Altlast (Ratsche in tests/unit/loc-limits.test.mjs) und darf
// nicht wachsen — dieselbe Begruendung wie bei routes/mybooks.js.
// Mount-Punkt `/me/author-profile`, user-bound wie `/me/profile-stats`.
//
// Kein KI-Call hier: GET ist reine Messung auf bereits vorhandenen Indexen
// (`book_lexicon`, `page_stats`); die Deutung rechnet der Job `autorenprofil`
// (routes/jobs/autorenprofil.js), PUT speichert Handarbeit oder übernimmt
// dessen offenen Vorschlag.

const express = require('express');
const { getAuthorProfile, saveAuthorProfileText, saveAuthorProfileRun } = require('../db/author-profile');
const { getProposal, deleteProposal } = require('../db/ai-proposals');
const { sessionEmail } = require('../lib/acl');
const logger = require('../logger');

const router = express.Router();
const jsonBody = express.json({ limit: '64kb' });

// DECKUNGSGLEICH mit STILPROFIL_MAX in routes/booksettings.js. Das ist kein
// Zufallswert: das Autorenprofil kann in das Stilprofil eines Buchs uebernommen
// werden, und ein groesserer Deckel hier erzeugte Texte, die dort nicht mehr
// hineinpassen — die Uebernahme muesste kuerzen oder scheitern.
const AUTHOR_PROFILE_MAX = 6000;

/**
 * GET /me/author-profile — Messung ueber die eigenen Buecher.
 *
 * Keine Buch-ACL: die Antwort ist ueber `books.owner_email` skopiert und
 * enthaelt ausschliesslich eigene Buecher. Sichtbarkeit endet beim Eigentum —
 * fremde Buecher, an denen man mitarbeitet, gehoeren nicht ins eigene Stilbild
 * (gleiche Definition wie der Keyness-Referenzkorpus in db/lexicon.js).
 *
 * Keine Buchnamen im Body (Content-Store-Regel) — das Frontend joint ueber
 * `book_id` aus `/content/books`.
 */
router.get('/', (req, res) => {
  const email = sessionEmail(req);
  if (!email) return res.status(401).json({ error_code: 'NOT_LOGGED_IN' });
  try {
    res.json(getAuthorProfile(email));
  } catch (e) {
    logger.error('[me/author-profile] DB-Fehler: ' + e.message, { user: email });
    res.status(500).json({ error_code: 'DB_ERROR' });
  }
});

/**
 * PUT /me/author-profile — den Profiltext speichern. Zwei Formen:
 *
 * - `{ profil_text }`: Handarbeit. Setzt `edited = 1` — die Karte weist den
 *   Text danach als bearbeitet aus. Nur der Fliesstext: die Deutungs-Listen
 *   (`konstanten`/`entwicklung`) gehoeren zum Lauf und sind kein Formularfeld,
 *   eine von Hand editierte „Entwicklung" waere eine Behauptung ohne Messung.
 * - `{ accept_proposal: { profil_text } }`: den offenen KI-Vorschlag
 *   übernehmen (Job `autorenprofil` legt ihn nur in `ai_proposals` ab). Text,
 *   Listen und Basis kommen aus dem gespeicherten Vorschlag, NICHT vom Client:
 *   die Listen sind serverseitig gegen die Messung geprüft
 *   (lib/author-profile.js#checkProfileFindings), und das soll beim Übernehmen
 *   so bleiben. Der mitgeschickte Text ist nur der Nachweis, WELCHEN Vorschlag
 *   die Karte gezeigt hat — hat ein neuerer Lauf ihn inzwischen ersetzt (anderer
 *   Tab), antwortet die Route mit 409 statt einen ungesehenen Text zu speichern.
 *   Setzt `edited = 0` und erledigt den Vorschlag.
 */
router.put('/', jsonBody, (req, res) => {
  const email = sessionEmail(req);
  if (!email) return res.status(401).json({ error_code: 'NOT_LOGGED_IN' });
  const accept = req.body?.accept_proposal;
  if (accept && typeof accept === 'object') return _acceptProposal(email, accept, res);
  const text = req.body?.profil_text;
  if (typeof text !== 'string') {
    return res.status(400).json({ error_code: 'PROFIL_TEXT_REQUIRED' });
  }
  if (text.length > AUTHOR_PROFILE_MAX) {
    return res.status(400).json({ error_code: 'AUTHOR_PROFILE_TOO_LONG', max: AUTHOR_PROFILE_MAX });
  }
  try {
    saveAuthorProfileText(email, text);
    logger.info(`Autorenprofil von Hand gespeichert: ${text.length} Zeichen.`);
    res.json({ ok: true });
  } catch (e) {
    logger.error('[me/author-profile] Schreibfehler: ' + e.message, { user: email });
    res.status(500).json({ error_code: 'DB_ERROR' });
  }
});

function _acceptProposal(email, accept, res) {
  const seen = typeof accept.profil_text === 'string' ? accept.profil_text.trim() : '';
  if (!seen) return res.status(400).json({ error_code: 'PROFIL_TEXT_REQUIRED' });
  const p = getProposal('autorenprofil', email, null)?.payload || null;
  const text = typeof p?.profilText === 'string' ? p.profilText.trim() : '';
  if (!text || text !== seen) {
    logger.info(`Autorenprofil-Vorschlag nicht übernommen: ${text ? 'inzwischen ersetzt' : 'kein offener Vorschlag'}.`);
    return res.status(409).json({ error_code: 'AUTHOR_PROFILE_PROPOSAL_STALE' });
  }
  if (text.length > AUTHOR_PROFILE_MAX) {
    return res.status(400).json({ error_code: 'AUTHOR_PROFILE_TOO_LONG', max: AUTHOR_PROFILE_MAX });
  }
  const list = (v) => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : []);
  const konstanten = list(p.konstanten), entwicklung = list(p.entwicklung);
  try {
    saveAuthorProfileRun(email, {
      profilText: text, konstanten, entwicklung,
      basis: list(p.basis),
      basisSig: typeof p.basisSig === 'string' ? p.basisSig : null,
    });
    deleteProposal('autorenprofil', email, null);
    logger.info(`Autorenprofil aus KI-Vorschlag übernommen: ${text.length} Zeichen, ${konstanten.length} Konstanten, ${entwicklung.length} Entwicklungen.`);
    res.json({ ok: true });
  } catch (e) {
    logger.error('[me/author-profile] Schreibfehler: ' + e.message, { user: email });
    res.status(500).json({ error_code: 'DB_ERROR' });
  }
}

module.exports = router;
