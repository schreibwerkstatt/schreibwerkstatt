'use strict';
// User-Custom-Dictionary CRUD fuer LanguageTool-Spellcheck und KI-Lektorat.
//
// GET    /dictionary           -> alle Eintraege des Users (je mit `covered_by`)
// POST   /dictionary           -> { word, bookId?, lang? } anlegen (Client-Vertrag)
// PUT    /dictionary           -> { word, bookId?, lang?, newWord, newBookId? } Schreibweise/Geltungsbereich
// POST   /dictionary/import    -> { words[], bookId? } viele Woerter in einen Geltungsbereich
// DELETE /dictionary           -> { word, bookId?, lang? } loeschen
//
// Keine Cache-Invalidierung noetig: der LT-Absatz-Cache haelt ungefilterte
// Treffer, der Proxy filtert beim Ausliefern (lib/languagetool-filter.js).

const express = require('express');
const logger = require('../logger');
const dict = require('../db/user-dictionary');
const { toIntId } = require('../lib/validate');
const { guardBook, sessionEmail } = require('../lib/acl');
const { setContext } = require('../lib/log-context');
const { normWord } = require('../lib/dictionary-forms');
const { recordUsageEvent } = require('../lib/usage-events');

const router = express.Router();
const WORD_MAX = 80;
const IMPORT_MAX = 5000;

const _validWord = (w) => !!w && w.length <= WORD_MAX;
const _str = (v) => (typeof v === 'string' ? v.trim() : '');
const _lang = (v) => {
  const l = _str(v);
  return !l || l === 'auto' ? '*' : l;
};
const _log = (userEmail, bookId) => logger.child({ job: 'lt-dict', user: userEmail, book: bookId || '-' });
// Nutzungs-Event (docs/usage-events.md): nie das Wort, nur Aktion + Geltungsbereich.
const _track = (userEmail, action, bookId, count) => recordUsageEvent({
  userEmail, event: 'dictionary.change', bookId: bookId || null,
  meta: { action, scope: bookId ? 'book' : 'all', count },
});

router.get('/', (req, res) => {
  const userEmail = sessionEmail(req);
  res.json({ entries: dict.listForUser(userEmail) });
});

router.post('/', express.json({ limit: '4kb' }), (req, res) => {
  const userEmail = sessionEmail(req);
  const body = req.body || {};
  const word = normWord(_str(body.word));
  if (!_validWord(word)) {
    return res.status(400).json({ error_code: 'INVALID_WORD', params: { max: WORD_MAX } });
  }
  const bookId = toIntId(body.bookId) || 0;
  const lang = _lang(body.lang);
  if (bookId && !guardBook(req, res, bookId, 'viewer')) return;
  try {
    dict.add(userEmail, { word, bookId, lang });
    _log(userEmail, bookId).info(`add "${word}" lang=${lang}`);
    _track(userEmail, 'add', bookId);
    res.json({ ok: true });
  } catch (err) {
    logger.warn(`dictionary add failed: ${err.message}`);
    res.status(500).json({ error_code: 'ADD_FAILED' });
  }
});

// Bearbeiten im Profil: Schreibweise und/oder Geltungsbereich. Das Ziel-Buch
// braucht die Buch-ACL wie beim Anlegen; die Quelle ist eine eigene Zeile und
// laeuft ohne Guard (wie DELETE).
router.put('/', express.json({ limit: '4kb' }), (req, res) => {
  const userEmail = sessionEmail(req);
  const body = req.body || {};
  const word = _str(body.word);
  const newWord = normWord(_str(body.newWord));
  if (!word) return res.status(400).json({ error_code: 'WORT_REQUIRED' });
  if (!_validWord(newWord)) {
    return res.status(400).json({ error_code: 'INVALID_WORD', params: { max: WORD_MAX } });
  }
  const bookId = toIntId(body.bookId) || 0;
  const newBookId = toIntId(body.newBookId) || 0;
  const lang = _lang(body.lang);
  if (newBookId && !guardBook(req, res, newBookId, 'viewer')) return;
  if (newBookId || bookId) setContext({ book: newBookId || bookId });
  const r = dict.update(userEmail, { word, bookId, lang }, { word: newWord, bookId: newBookId });
  if (!r.found) return res.status(404).json({ error_code: 'DICT_ENTRY_NOT_FOUND' });
  _log(userEmail, newBookId).info(`update "${word}"@${bookId || '-'} -> "${newWord}"@${newBookId || '-'} lang=${lang} merged=${r.merged}`);
  _track(userEmail, 'edit', newBookId);
  res.json({ ok: true, merged: r.merged });
});

// Import einer Wortliste (Profil: Textdatei). Ungueltige Zeilen zaehlen als
// `invalid`, schon vorhandene als `skipped`.
router.post('/import', express.json({ limit: '512kb' }), (req, res) => {
  const userEmail = sessionEmail(req);
  const body = req.body || {};
  if (!Array.isArray(body.words)) return res.status(400).json({ error_code: 'WORDS_REQUIRED' });
  if (body.words.length > IMPORT_MAX) {
    return res.status(400).json({ error_code: 'DICT_IMPORT_TOO_LARGE', params: { max: IMPORT_MAX } });
  }
  const bookId = toIntId(body.bookId) || 0;
  if (bookId && !guardBook(req, res, bookId, 'viewer')) return;
  const unique = new Set();
  let invalid = 0;
  for (const raw of body.words) {
    const w = normWord(typeof raw === 'string' ? raw : '');
    if (!w) continue;
    if (!_validWord(w)) { invalid++; continue; }
    unique.add(w);
  }
  const added = dict.addMany(userEmail, [...unique], { bookId, lang: '*' });
  const skipped = unique.size - added;
  _log(userEmail, bookId).info(`import added=${added} skipped=${skipped} invalid=${invalid}`);
  _track(userEmail, 'import', bookId, added);
  res.json({ ok: true, added, skipped, invalid });
});

router.delete('/', express.json({ limit: '4kb' }), (req, res) => {
  const userEmail = sessionEmail(req);
  const body = req.body || {};
  const word = _str(body.word);
  if (!word) return res.status(400).json({ error_code: 'WORT_REQUIRED' });
  const bookId = toIntId(body.bookId) || 0;
  const lang = _lang(body.lang);
  // Kein Buch-Guard: gelöscht wird nur eine EIGENE Zeile (user_email im WHERE).
  // Ein Guard sperrte die Einträge eines Buchs, aus dem der User entfernt wurde,
  // für immer — sie stünden weiter im Profil, ohne Weg sie loszuwerden.
  if (bookId) setContext({ book: bookId });
  const changes = dict.remove(userEmail, { word, bookId, lang });
  _log(userEmail, bookId).info(`remove "${word}" lang=${lang} removed=${changes}`);
  if (changes) _track(userEmail, 'remove', bookId);
  res.json({ ok: true, removed: changes });
});

module.exports = router;
