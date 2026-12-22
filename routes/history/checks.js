'use strict';
// Lektorats-Laeufe (`page_checks`): Lauf-Historie einer Seite, Detail-JSON,
// Speichern/Loeschen eines Laufs sowie die beiden buchweiten Ableitungen
// Seiten-Alter und Abdeckung.

const { db } = require('../../db/schema');
const { getOwnedCheck, listPageChecks, lektoratCoverage } = require('../../db/page-checks');
const { parseFindings } = require('../../lib/lektorat-findings');
const { toIntId } = require('../../lib/validate');
const { guardBook, sessionEmail } = require('../../lib/acl');
const { resolvePageBookId } = require('../../lib/content-ownership');
const logger = require('../../logger');
const { jsonBody } = require('./shared');

const _isFinding = (e) => !!e && typeof e === 'object' && !Array.isArray(e) && typeof e.original === 'string';

/**
 * Buchungszeit `at` je Annahme. Ein Eintrag, der (gleiches `original` +
 * `korrektur`, als Multimenge) schon gebucht war, behält dessen `at`; ein alter
 * Eintrag ohne `at` friert auf das bisherige `saved_at` ein. Neu Gebuchtes bekommt
 * `now`. Ein `at` vom Client zählt nicht — sonst liesse sich die Zählregel von
 * aussen verschieben.
 */
function stampBookedAt(prevList, nextList, prevSavedAt, now) {
  const key = (e) => `${e.original}\u0000${e.korrektur ?? ''}`;
  const pool = new Map();
  for (const e of prevList) {
    if (!_isFinding(e)) continue;
    const k = key(e);
    if (!pool.has(k)) pool.set(k, []);
    pool.get(k).push(e.at || prevSavedAt || now);
  }
  return nextList.map((e) => {
    const { at: _clientAt, ...rest } = e;
    const left = pool.get(key(e));
    return { ...rest, at: left?.length ? left.shift() : now };
  });
}

function register(router) {
  // Lauf als gespeichert markieren (oder zurücksetzen).
  router.patch('/check/:id/saved', jsonBody, (req, res) => {
    if (req.body?.saved !== undefined && typeof req.body.saved !== 'boolean') {
      return res.status(400).json({ error_code: 'INVALID_FINDINGS' });
    }
    const saved = req.body?.saved === false ? 0 : 1;
    const now = new Date().toISOString();
    const saved_at = saved ? now : null;
    const user_email = sessionEmail(req);
    const id = toIntId(req.params.id);
    if (!id) return res.status(400).json({ error_code: 'INVALID_ID' });
    // Beide Listen sind Befund-Arrays aus Objekten mit `original`; alles andere
    // landete sonst in der Spalte und kippte die Zählregel (lib/lektorat-findings.js).
    for (const k of ['applied_errors_json', 'selected_errors_json']) {
      const v = req.body?.[k];
      if (v !== undefined && !(Array.isArray(v) && v.every(_isFinding))) {
        return res.status(400).json({ error_code: 'INVALID_FINDINGS' });
      }
    }
    const selected = req.body?.selected_errors_json !== undefined
      ? JSON.stringify(req.body.selected_errors_json)
      : null;

    // Erst Ownership prüfen (user_email-Scope), dann updaten. Verhindert ID-Raten
    // über Buch-/User-Grenzen und liefert verifizierte book_id für das Log.
    const row = getOwnedCheck(id, user_email);
    if (!row) return res.status(404).json({ error_code: 'NOT_FOUND' });
    if (!row.book_id) return res.status(400).json({ error_code: 'CHECK_HAS_NO_BOOK' });
    if (!guardBook(req, res, row.book_id, 'lektor')) return;

    // Buchungszeit je Annahme (`at`): die Zählregel entscheidet damit, ob eine
    // Annahme den Text betrifft, den der jüngste Lauf gesehen hat. Sie wird beim
    // ersten Buchen gestempelt und wandert danach nie — `saved_at` dagegen setzt
    // jeder PATCH neu, auch der Gespeichert-Schalter im Verlauf.
    const cur = db.prepare('SELECT saved_at, applied_errors_json FROM page_checks WHERE id = ?').get(id);
    const nextApplied = req.body?.applied_errors_json !== undefined
      ? req.body.applied_errors_json
      : (cur?.applied_errors_json ? parseFindings(cur.applied_errors_json) : null);
    const applied = nextApplied
      ? JSON.stringify(stampBookedAt(parseFindings(cur?.applied_errors_json), nextApplied, cur?.saved_at || null, now))
      : null;

    db.prepare('UPDATE page_checks SET saved = ?, saved_at = ?, applied_errors_json = COALESCE(?, applied_errors_json), selected_errors_json = COALESCE(?, selected_errors_json) WHERE id = ? AND user_email = ? AND book_id = ?')
      .run(saved, saved_at, applied, selected, id, user_email, row.book_id);

    if (saved) {
      const appliedErrors = req.body?.applied_errors_json;
      if (Array.isArray(appliedErrors)) {
        // Je Fehlertyp zählen, den es gibt — das Typ-Set hängt am Buchtyp-Profil.
        const counts = {};
        for (const f of appliedErrors) if (f?.typ) counts[f.typ] = (counts[f.typ] || 0) + 1;
        const byType = Object.entries(counts).map(([t, n]) => `${t}=${n}`).join(' ') || '-';
        logger.info(
          `Lektorat gespeichert: «${row.page_name}» (user=${user_email || '-'}, book=${row.book_id || '-'}, chap=${row.chapter_id || '-'}, page=${row.page_id}, ${appliedErrors.length} Korrekturen: ${byType})`
        );
      }
    }

    res.json({ ok: true });
  });

  // Letzte 20 Läufe für eine Seite (Listenansicht – ohne grosse JSON-Felder).
  // JSON-Daten (errors_json/szenen_json/applied/selected) lädt das Frontend
  // lazy via /check/:id/details, sobald der User einen Eintrag öffnet. Spart
  // 20× JSON.parse pro Aufruf, auch wenn keiner expandiert wird.
  router.get('/page/:page_id', (req, res) => {
    const user_email = sessionEmail(req);
    const pageId = toIntId(req.params.page_id);
    if (!pageId) return res.status(400).json({ error_code: 'INVALID_ID' });
    const bookId = resolvePageBookId(pageId);
    if (!bookId) return res.status(404).json({ error_code: 'PAGE_NOT_FOUND' });
    if (!guardBook(req, res, bookId, 'viewer')) return;
    const rows = listPageChecks(pageId, user_email, 20);
    res.json(rows.map(r => ({ ...r, saved: !!r.saved })));
  });

  // JSON-Detail eines page_check (errors/szenen/applied/selected).
  // Wird vom Frontend bei Klick auf einen History-Eintrag nachgeladen.
  router.get('/check/:id/details', (req, res) => {
    const user_email = sessionEmail(req);
    const id = toIntId(req.params.id);
    if (!id) return res.status(400).json({ error_code: 'INVALID_ID' });
    const r = db.prepare(`
      SELECT book_id, errors_json, applied_errors_json, selected_errors_json, szenen_json
      FROM page_checks WHERE id = ? AND user_email = ?`).get(id, user_email);
    if (!r) return res.status(404).json({ error_code: 'NOT_FOUND' });
    if (r.book_id && !guardBook(req, res, r.book_id, 'viewer')) return;
    // Defensiv parsen: eine korrupte Zeile darf weder den Verlauf noch jede
    // weitere Buchung auf diesen Lauf blockieren (lektorat-booking.js liest hier).
    res.json({
      errors_json: parseFindings(r.errors_json),
      applied_errors_json: r.applied_errors_json ? parseFindings(r.applied_errors_json) : null,
      selected_errors_json: r.selected_errors_json ? parseFindings(r.selected_errors_json) : null,
      szenen_json: r.szenen_json ? parseFindings(r.szenen_json) : null,
    });
  });

  // Lektorat-Prüfung löschen. Wie beim Speichern: eigener Lauf UND Zugriff aufs
  // Buch — ein entzogener Zugang löscht keine Läufe mehr.
  router.delete('/check/:id', (req, res) => {
    const user_email = sessionEmail(req);
    const id = toIntId(req.params.id);
    if (!id) return res.status(400).json({ error_code: 'INVALID_ID' });
    const row = getOwnedCheck(id, user_email);
    if (!row) return res.status(404).json({ error_code: 'NOT_FOUND' });
    if (row.book_id && !guardBook(req, res, row.book_id, 'lektor')) return;
    db.prepare('DELETE FROM page_checks WHERE id = ? AND user_email = ?')
      .run(id, user_email);
    res.json({ ok: true });
  });

  // Pro Seite: letzter Check-Zeitpunkt + Pending-Flag. Cross-User — alle Editoren
  // mit Buchzugriff sehen denselben Status, damit Co-Editoren wissen, was schon
  // geprüft ist. Findings/Reviews bleiben weiterhin user-spezifisch.
  // "Pending" = jüngster Check hat Fehler, wurde weder geöffnet noch übernommen.
  // Wenn Korrekturen aus einem Check übernommen wurden, zählt saved_at — sonst
  // würde das anschliessende updated_at die Seite sofort wieder auf
  // "bearbeitet seit Lektorat" (warn) flippen.
  // `by` enthält die E-Mail des Editors, der den jüngsten Check gemacht hat
  // (oder null) — Frontend zeigt das als „geprüft von …" im Tooltip.
  router.get('/page-ages/:book_id', (req, res) => {
    const bookId = req.bookId;
    const rows = db.prepare(`
      WITH latest AS (
        SELECT page_id, checked_at, saved_at, error_count, user_email,
               ROW_NUMBER() OVER (PARTITION BY page_id ORDER BY checked_at DESC, id DESC) AS rn
        FROM page_checks
        WHERE book_id = ?
      )
      SELECT page_id,
             CASE WHEN saved_at IS NOT NULL AND saved_at > checked_at THEN saved_at ELSE checked_at END AS at,
             CASE WHEN saved_at IS NULL AND error_count > 0 THEN 1 ELSE 0 END AS pending,
             user_email AS by_email
      FROM latest
      WHERE rn = 1
    `).all(bookId);
    const map = {};
    for (const r of rows) map[r.page_id] = { at: r.at, pending: !!r.pending, by: r.by_email || null };
    res.json(map);
  });

  // Lektorat-Abdeckung: wie viele Seiten eines Buchs wurden schon geprüft. Cross-User.
  router.get('/coverage/:book_id', (req, res) => {
    res.json(lektoratCoverage(req.bookId));
  });
}

module.exports = { register };
