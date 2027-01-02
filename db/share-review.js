'use strict';
// Review ueber den Share-Link: Reviewer eines Review-Links und die
// Entscheidung ueber Aenderungsvorschlaege. Link + Kommentare selbst:
// ./share-links.js. Fachlich: docs/share-link.md → „Review-Modus".
//
// Reviewer sind Namen, keine Konten. Ein Browser beansprucht einen Namen ueber
// sein reader_token (dasselbe Token wie die Kommentar-Identitaet); ein zweiter
// Browser darf den Namen uebernehmen (Laptop → Telefon) — unter Kollegen ist das
// gewollt, und ohne Anmeldung gaebe es keinen besseren Beweis.
// Die Liste kann der Autor vorgeben; wer ueber den Link kommt (z. B. im Team-
// Chat geteilt), traegt sich auch selbst ein (`claimReviewerByName`).

const { db } = require('./connection');
require('./migrations');
const { NOW_ISO_SQL } = require('./now');
const { nameKey } = require('../public/js/shared/fold-sharp-s.js');

const REVIEWER_NAME_MAX = 80;
// Ein Deckel fuer vorgegebene und selbst eingetragene Reviewer zusammen: der
// Link ist oeffentlich, Selbsteintragen darf die Liste nicht beliebig fuellen.
const REVIEWERS_MAX = 30;
const DONE_NOTE_MAX = 4000;
const SUGGESTION_STATES = ['open', 'accepted', 'rejected'];

// Herkunft eines Vorschlags: Link-Token (String) oder Word-Rücklauf `{ importId }`
// — gleiche Regel wie db/share-links.js#_origin.
const _isImport = (scope) => !!(scope && typeof scope === 'object' && scope.importId != null);
const _originSql = (scope) => (_isImport(scope) ? 'import_id = ?' : 'share_token = ?');
const _originVal = (scope) => (_isImport(scope) ? scope.importId : scope);

const _list = db.prepare(`
  SELECT r.*, pc.chapter_name AS pos_chapter_name, mc.chapter_name AS mark_chapter_name
    FROM share_link_reviewers r
    LEFT JOIN chapters pc ON pc.chapter_id = r.pos_chapter_id
    LEFT JOIN chapters mc ON mc.chapter_id = r.mark_chapter_id
   WHERE r.share_token = ? ORDER BY r.position, r.id
`);

// Lesestand eines Reviewers. `position`: zuletzt gelesene Stelle, `marker`: «Bis
// hier geprüft». Den Kapitelnamen bekommt nur der Owner.
function _place(r, p, withChapter) {
  if (!r[`${p}_at`]) return null;
  return {
    bid: r[`${p}_bid`], pct: r[`${p}_pct`], at: r[`${p}_at`],
    ...(p === 'pos' ? { off: r.pos_off || 0 } : {}),
    ...(withChapter ? { chapter_name: r[`${p}_chapter_name`] || null } : {}),
  };
}

/** Reviewer eines Links. Fuer Leser ohne reader_token; die Schlussnotiz sehen nur
 *  der Owner (`withPrivate`) und der Browser, der sie geschrieben hat. Den
 *  Lesestand sehen der Owner und der Browser, der den Namen gerade haelt: so
 *  nimmt ihn mit, wer vom Laptop aufs Telefon wechselt. */
function listReviewers(token, { withPrivate = false, readerToken = null } = {}) {
  return _list.all(String(token)).map(r => {
    const mine = !!readerToken && r.reader_token === readerToken;
    return {
      id: r.id,
      name: r.name,
      done: !!r.done_at,
      done_at: r.done_at || null,
      claimed: !!r.reader_token,
      mine,
      ...(withPrivate || (mine && r.done_token === readerToken) ? { done_note: r.done_note || null } : {}),
      ...(withPrivate || mine ? { position: _place(r, 'pos', withPrivate), marker: _place(r, 'mark', withPrivate) } : {}),
    };
  });
}

// Namen vergleicht `nameKey` in JS statt SQL `COLLATE NOCASE`: das faltet nur
// ASCII, «Ömer» und «ömer» waeren zwei Reviewer.

/** Namensliste normalisieren: getrimmt, gekappt, ohne Dubletten (ohne Gross-/Kleinschreibung). */
function normalizeReviewerNames(names) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(names) ? names : []) {
    const n = String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, REVIEWER_NAME_MAX);
    const k = nameKey(n);
    if (!n || seen.has(k)) continue;
    seen.add(k);
    out.push(n);
    if (out.length >= REVIEWERS_MAX) break;
  }
  return out;
}

const _byName = (token, name) => {
  const k = nameKey(name);
  const all = _list.all(String(token));
  return all.find(r => r.name === name) || all.find(r => nameKey(r.name) === k) || null;
};
const _insert = db.prepare(`
  INSERT INTO share_link_reviewers (share_token, name, position, created_at) VALUES (?, ?, ?, ${NOW_ISO_SQL})
`);
const _delete = db.prepare('DELETE FROM share_link_reviewers WHERE id = ?');
const _setPos = db.prepare('UPDATE share_link_reviewers SET position = ?, name = ? WHERE id = ?');

const _respell = db.prepare('UPDATE share_comments SET reader_name = ? WHERE share_token = ? AND reader_name = ? AND is_author = 0');

/** Reviewer-Liste ersetzen. Bestehende Namen behalten Anspruch und Abschluss —
 *  ein Umsortieren oder Ergaenzen setzt niemanden zurueck. `knownIds`: die
 *  Reviewer, die das Formular beim Oeffnen kannte; nur sie koennen wegfallen.
 *  Wer sich inzwischen ueber den Link selbst eingetragen hat, bleibt. */
const replaceReviewers = db.transaction((token, names, { knownIds = null } = {}) => {
  const known = Array.isArray(knownIds) ? new Set(knownIds.map(Number)) : null;
  const rows = _list.all(String(token));
  const wanted = normalizeReviewerNames(names);
  // Selbst eingetragen, seit das Formular offen ist: bleibt, und zaehlt mit zum Deckel.
  const inForm = new Set(wanted.map(nameKey));
  const own = known ? rows.filter(r => !known.has(r.id) && !inForm.has(nameKey(r.name))) : [];
  const list = wanted.slice(0, Math.max(0, REVIEWERS_MAX - own.length));
  const match = list.map(name => _byName(token, name));
  // Erst loeschen, dann umbenennen: im Bestand koennen zwei Schreibweisen
  // desselben Namens stehen (der UNIQUE-Index faltet nur ASCII).
  const keep = new Set([...own, ...match.filter(Boolean)].map(r => r.id));
  for (const r of rows) if (!keep.has(r.id)) _delete.run(r.id);
  list.forEach((name, i) => {
    if (match[i]) {
      _setPos.run(i, name, match[i].id);
      // Neue Schreibweise: die bisherigen Kommentare mitziehen (ueber den Namen,
      // nicht das reader_token: nach einem Geraetewechsel tragen sie mehrere),
      // sonst fuehrt der Reviewer-Filter der Leisten dieselbe Person doppelt.
      if (match[i].name !== name) _respell.run(name, String(token), match[i].name);
    }
    else _insert.run(String(token), name, i);
  });
  own.forEach((r, i) => _setPos.run(list.length + i, r.name, r.id));
  return list;
});

const _mode = db.prepare('SELECT mode FROM share_links WHERE token = ?');
/** Link-Write und Reviewer-Liste in einer Transaktion: scheitert die Liste,
 *  bleibt auch der Link beim alten Stand. `token` null = aus dem Ergebnis von
 *  `write` (Anlegen). Nur Review-Links tragen Reviewer. Liefert `write()`. */
const withReviewers = db.transaction((token, names, knownIds, write) => {
  const out = write();
  const tk = token || out?.token;
  if (Array.isArray(names) && _mode.get(String(tk))?.mode === 'review') replaceReviewers(tk, names, { knownIds });
  return out;
});

const _clearClaim = db.prepare('UPDATE share_link_reviewers SET reader_token = NULL WHERE share_token = ? AND reader_token = ? AND id <> ?');
const _claim = db.prepare('UPDATE share_link_reviewers SET reader_token = ? WHERE id = ? AND share_token = ?');
const _get = db.prepare('SELECT id, name, reader_token, done_at FROM share_link_reviewers WHERE id = ? AND share_token = ?');

/** Ein Browser beansprucht einen Reviewer-Namen. Ein Browser = ein Reviewer:
 *  ein frueherer Anspruch desselben Browsers faellt. Liefert die Zeile oder null. */
const claimReviewer = db.transaction((token, reviewerId, readerToken) => {
  const row = _get.get(reviewerId, String(token));
  if (!row) return null;
  _clearClaim.run(String(token), readerToken, reviewerId);
  _claim.run(readerToken, reviewerId, String(token));
  return _get.get(reviewerId, String(token));
});

const _count = db.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(position), -1) AS maxPos FROM share_link_reviewers WHERE share_token = ?');

/** Ein Browser traegt sich mit freiem Namen ein. Gleicher Name (ohne Gross-/
 *  Kleinschreibung) beansprucht den bestehenden Reviewer, sonst entsteht ein
 *  neuer am Ende der Liste. Liefert die Zeile, `{ full: true }` beim Deckel
 *  oder null bei leerem Namen. */
const claimReviewerByName = db.transaction((token, rawName, readerToken) => {
  const [name] = normalizeReviewerNames([rawName]);
  if (!name) return null;
  const hit = _byName(token, name);
  let id = hit?.id;
  if (!id) {
    const { n, maxPos } = _count.get(String(token));
    if (n >= REVIEWERS_MAX) return { full: true };
    id = Number(_insert.run(String(token), name, maxPos + 1).lastInsertRowid);
  }
  return claimReviewer(token, id, readerToken);
});

const _byReader = db.prepare('SELECT id, name, done_at FROM share_link_reviewers WHERE share_token = ? AND reader_token = ?');
function reviewerForReader(token, readerToken) {
  if (!readerToken) return null;
  return _byReader.get(String(token), readerToken) || null;
}

const _done = db.prepare(`
  UPDATE share_link_reviewers SET done_at = ${NOW_ISO_SQL},
         done_note  = CASE WHEN @note IS NULL AND done_token IS NOT reader_token THEN done_note ELSE @note END,
         done_token = CASE WHEN @note IS NULL AND done_token IS NOT reader_token THEN done_token ELSE reader_token END
   WHERE share_token = @token AND reader_token = @reader
`);
const _undone = db.prepare('UPDATE share_link_reviewers SET done_at = NULL WHERE share_token = ? AND reader_token = ?');
/** Review des beanspruchten Reviewers abschliessen bzw. wieder oeffnen. Schliesst ein anderer
 *  Browser ohne Notiz ab, bleibt die bisherige: er kennt sie nicht und kann sie nicht leeren wollen. */
function setReviewerDone(token, readerToken, done, note = null) {
  const n = note == null ? null : String(note).trim().slice(0, DONE_NOTE_MAX) || null;
  const r = done ? _done.run({ note: n, token: String(token), reader: readerToken }) : _undone.run(String(token), readerToken);
  return r.changes > 0;
}

const _placeSql = (sets) => db.prepare(`
  UPDATE share_link_reviewers SET ${sets} WHERE share_token = @token AND reader_token = @reader
  RETURNING pos_at, mark_at
`);
const _setPlace = {
  pos: _placeSql(`pos_bid = @bid, pos_off = @off, pos_pct = @pct, pos_chapter_id = @chapterId, pos_at = ${NOW_ISO_SQL}`),
  mark: _placeSql(`mark_bid = @bid, mark_pct = @pct, mark_chapter_id = @chapterId, mark_at = ${NOW_ISO_SQL}`),
};
const _clearMark = _placeSql('mark_bid = NULL, mark_pct = NULL, mark_chapter_id = NULL, mark_at = NULL');

/** Lesestand des beanspruchten Reviewers speichern. `kind`: 'pos' | 'mark';
 *  `place` null loescht den Marker. Liefert `{ at }` (Serverzeit, null nach dem
 *  Loeschen) oder null, wenn der Browser keinen Namen haelt. */
function setReviewerPlace(token, readerToken, kind, place) {
  const who = { token: String(token), reader: readerToken };
  const row = place
    ? _setPlace[kind].get({ ...who, bid: place.bid, pct: place.pct, chapterId: place.chapterId ?? null, ...(kind === 'pos' ? { off: place.off } : {}) })
    : _clearMark.get(who);
  return row ? { at: row[`${kind}_at`] } : null;
}

const _rename = db.prepare(`
  UPDATE share_comments SET reader_name = ? WHERE share_token = ? AND reader_token = ? AND is_author = 0
`);
/** Nach dem Beanspruchen: bisherige Kommentare dieses Browsers tragen den Reviewer-Namen. */
function renameReaderComments(token, readerToken, name) {
  return _rename.run(name, String(token), readerToken).changes;
}

// ── Aenderungsvorschlaege ────────────────────────────────────────────────────

/** Entscheidung des Owners: 'accepted' erledigt den Thread mit, 'rejected' laesst
 *  ihn offen (der Owner antwortet meist, warum), 'open' nimmt sie zurueck.
 *  Zuruecknehmen oeffnet den Thread immer wieder (auch einen, den das Erledigen
 *  samt Vorschlag geschlossen hat), Ablehnen den, den das Uebernehmen erledigt
 *  hatte — sonst stuende ein offener Vorschlag in einem erledigten Thread, und
 *  `complete` waere nie mehr erreichbar.
 *  `expectedText` (beim Uebernehmen): der Ersatztext, den der Owner eingesetzt
 *  hat. Hat der Leser den Vorschlag inzwischen bearbeitet, faellt der Entscheid
 *  (`{ ok: false, changed: true }`) — sonst stuende «uebernommen» an einem Text,
 *  der nie im Abschnitt gelandet ist.
 *  Nur unter dem Link `token`; wer entscheiden darf, prueft die Route.
 *  Liefert `{ ok: true }` | `{ ok: false, changed?: true }`. */
function setSuggestionState(commentId, scope, state, { expectedText = null } = {}) {
  if (!SUGGESTION_STATES.includes(state)) throw new Error('share-review.setSuggestionState: invalid');
  const decided = state === 'open' ? 'NULL' : NOW_ISO_SQL;
  const resolved = state === 'accepted'
    ? `COALESCE(resolved_at, ${NOW_ISO_SQL})`
    : state === 'open' ? 'NULL'
      : "CASE WHEN suggestion_state = 'accepted' THEN NULL ELSE resolved_at END";
  const r = db.prepare(`
    UPDATE share_comments
       SET suggestion_state = ?, suggestion_decided_at = ${decided}, resolved_at = ${resolved}
     WHERE id = ? AND parent_id IS NULL AND suggestion_text IS NOT NULL
       AND (? IS NULL OR suggestion_text = ?)
       AND ${_originSql(scope)}
  `).run(state, commentId, expectedText, expectedText, _originVal(scope));
  if (r.changes > 0) return { ok: true };
  if (expectedText == null) return { ok: false };
  const row = db.prepare('SELECT suggestion_text FROM share_comments WHERE id = ?').get(commentId);
  return row && row.suggestion_text != null && row.suggestion_text !== expectedText
    ? { ok: false, changed: true } : { ok: false };
}

// ── Stand eines Review-Links (Owner-Karte, Status-Kopplung) ──────────────────

// Offene Threads ohne die offenen Vorschlaege: die zaehlt `openSuggestions`.
const _openThreads = db.prepare(`
  SELECT COUNT(*) AS n FROM share_comments
   WHERE share_token = ? AND parent_id IS NULL AND is_author = 0 AND resolved_at IS NULL
     AND COALESCE(suggestion_state, '') <> 'open'
`);
const _openSuggestions = db.prepare(`
  SELECT COUNT(*) AS n FROM share_comments
   WHERE share_token = ? AND parent_id IS NULL AND suggestion_state = 'open'
`);

/**
 * `{ reviewers, done, total, active, openThreads, openSuggestions, complete }`.
 * `complete`: alle beanspruchten Reviewer fertig (mindestens einer) und nichts
 * mehr offen —
 * Voraussetzung, damit die App «gegengelesen» anbietet (gesetzt wird nie
 * automatisch, docs/bearbeitungsstand.md).
 */
function reviewState(token) {
  const reviewers = listReviewers(token, { withPrivate: true });
  const done = reviewers.filter(r => r.done).length;
  // Fuer «gegengelesen» zaehlen nur Reviewer, die ein Browser beansprucht hat:
  // ein nie gewaehlter Name (Tippfehler beim Selbst-Eintragen, vorgegebener
  // Kollege, der nie kam, Eintrag ueber den oeffentlichen Link) blockierte den
  // Abschluss sonst fuer immer. Abgeschlossen hat immer ein beanspruchter.
  const active = reviewers.filter(r => r.claimed || r.done);
  const openThreads = _openThreads.get(String(token)).n;
  const openSuggestions = _openSuggestions.get(String(token)).n;
  return {
    reviewers, done, total: reviewers.length, active: active.length, openThreads, openSuggestions,
    complete: active.length > 0 && active.every(r => r.done) && openThreads === 0 && openSuggestions === 0,
  };
}

module.exports = {
  listReviewers, normalizeReviewerNames, replaceReviewers, withReviewers, claimReviewer, claimReviewerByName, reviewerForReader, renameReaderComments,
  setReviewerDone, setReviewerPlace, setSuggestionState, reviewState,
  REVIEWER_NAME_MAX, REVIEWERS_MAX, DONE_NOTE_MAX, SUGGESTION_STATES,
};
