'use strict';
// CRUD fuer page_revisions.
// Schreib-Pfad: content-store-Facade ruft `insert()` nach jedem erfolgreichen
//   Backend-Save und legt den gerade geschriebenen Stand als Snapshot ab (jede
//   Revision = Inhalt NACH ihrem Save, nicht der Vorzustand).
// Lese-Pfad: routes/content.js Revisions-Endpoints. Die Liste im Editor ist ein
//   FENSTER (Default 100 juengste, Deckel 500), nicht die ganze Historie —
//   Keyset-Nachladen ueber `listForPageKeyset`. Grund steht direkt in der
//   Retention darunter: das `raw`-Bucket haelt jeden Autosave der letzten 24 h,
//   ein Schreibtag fuellt das erste Fenster also allein und die getierte
//   Historie dahinter waere ohne Nachladen unerreichbar.
// Retention: lib/cache-cleanup.js POLICIES ruft `pruneTiered()` taeglich.
// Strategie: Grandfather-Father-Son (GFS).
//   <=1 Tag:  alle behalten
//   1-7 Tage:   1 pro Kalendertag  (aelteste; alle Grenzen in UTC)
//   7-60 Tage:  1 pro ISO-Woche    (aelteste; Schluessel = Donnerstag der Woche)
//   60-365 T:   1 pro Kalendermonat (aelteste)
//   >1 Jahr:    1 pro Jahr         (aelteste)
// Floor `app.page_revision_limit` haelt zusaetzlich die N jueng­sten Revisions
// pro Seite (Safety-Net gegen Schema-Bugs + macht Rollback einfach moeglich).
// Angeheftete Revisionen (`pinned = 1`, vom User benannt) faellt die Retention
// nie.
// Aelteste-pro-Bucket: User-Intuition "Stand vor ~1 Monat" trifft den
// Bucket-Rand naeher als die juengste Rev des Buckets.

const crypto = require('node:crypto');
const { db } = require('./connection');
require('./migrations');
const { CHARS_PER_TOKEN } = require('../lib/ai');
const { NOW_ISO_SQL } = require('./now');
const { htmlToPlainText } = require('../lib/html-text');
const { recordActivity } = require('./writing-activity');
const { runSteps } = require('../lib/yield-loop');
const logger = require('../logger');

const VALID_SOURCES = new Set([
  'focus', 'main', 'book', 'chat-apply', 'lektorat-apply', 'review',
  'import', 'conflict', 'macapp', 'split', 'restore', 'offline', 'merge',
]);

// Deckel fuer den Namen einer angehefteten Revision.
const LABEL_MAX = 120;

// Spalten der Listen-/Meta-Antworten (ohne body_html).
const _META_COLS = `id, page_id, book_id, chars, words, tok,
         source, user_email, client, created_at, summary, pinned, label`;

// ── Kanonische Form fuer den Dedup ──────────────────────────────────────────
// Zwei Bodies gelten als gleich, wenn sie sich nur in Dingen unterscheiden, die
// weder sichtbar noch inhaltlich sind: Block-IDs (`data-bid`), Attribut- und
// Klassen-Reihenfolge, Anfuehrungszeichen, `<br/>` vs. `<br>`, NBSP vs. Space,
// Whitespace-Laeufe und Whitespace an Blockgrenzen. Alles andere — Formatierung,
// Ueberschriften-Ebene, Bilder, Link-Ziele, Todo-Haken, Absatzgrenzen,
// Diagramm-Quelltext — ist eine Aenderung und bekommt eine Revision.
// Why nicht der sichtbare Text: der verwarf genau diese Aenderungen, die
// juengste Revision war dann nicht der aktuelle Stand, und ein Restore nahm sie
// still zurueck. Diagramme fallen im Plain-Text ganz weg — sie hatten gar keine
// Geschichte.
const _TAG_RE = /<([a-zA-Z][\w:-]*)((?:\s+[^\s"'>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*\/?>/g;
const _ATTR_RE = /([^\s"'>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
const _BLOCK_EDGE_RE = /\s*(<\/?(?:p|h[1-6]|li|ul|ol|blockquote|pre|div|table|thead|tbody|tfoot|tr|td|th|caption|figure|figcaption|hr|br)\b[^>]*>)\s*/gi;

function _canonTag(_m, name, attrs) {
  const out = [];
  for (const a of String(attrs || '').matchAll(_ATTR_RE)) {
    const key = a[1].toLowerCase();
    if (key === 'data-bid') continue;
    let val = a[2] ?? a[3] ?? a[4];
    if (key === 'class' && val != null) {
      val = val.split(/\s+/).filter(Boolean).sort().join(' ');
      if (!val) continue;
    }
    out.push(val == null ? key : `${key}="${val.replace(/"/g, '&quot;')}"`);
  }
  out.sort();
  return `<${name.toLowerCase()}${out.length ? ' ' + out.join(' ') : ''}>`;
}

function canonicalHtml(html) {
  // <pre> (Code, Mermaid) behaelt seinen Whitespace: Zeilenumbrueche tragen
  // dort Bedeutung. Nur das Tag selbst wird normalisiert.
  const pres = [];
  let out = String(html || '').replace(/<pre\b[\s\S]*?<\/pre>/gi, (m) => {
    pres.push(m.replace(_TAG_RE, _canonTag));
    return `\u0000${pres.length - 1}\u0000`;
  });
  out = out.replace(_TAG_RE, _canonTag)
    .replace(/&nbsp;|&#160;|&#x0*a0;|\u00a0/gi, ' ')
    .replace(/\s+/g, ' ')
    .replace(_BLOCK_EDGE_RE, '$1')
    .trim();
  return out.replace(/\u0000(\d+)\u0000/g, (_m, i) => pres[Number(i)]);
}

// Gleich im Sinne des Dedup: byte-gleich oder kanonisch gleich.
function sameContent(a, b) {
  return a === b || canonicalHtml(a) === canonicalHtml(b);
}

// Hash der kanonischen Form, gespeichert in `canon_hash` (Migration 380): der
// Dedup vergleicht zwei Hashes statt bei jedem Save den juengsten Body zu
// lesen und zu kanonisieren. Kein Sicherheits-Hash — nur Gleichheit.
function canonHash(html) {
  return crypto.createHash('sha1').update(canonicalHtml(html)).digest('hex');
}

// Hash einer gespeicherten Zeile; Alt-Zeilen ohne Hash rechnen aus dem Body.
function _rowHash(row) {
  if (!row) return null;
  if (row.canon_hash) return row.canon_hash;
  return canonHash(_bodyStmt.get(row.id)?.body_html || '');
}

function _statsFromHtml(html) {
  const text = htmlToPlainText(html);
  const chars = text.length;
  const words = text === '' ? 0 : text.split(/\s+/).length;
  const tok = Math.round(chars / CHARS_PER_TOKEN);
  return { chars, words, tok };
}

const _insertStmt = db.prepare(`
  INSERT INTO page_revisions
    (page_id, book_id, body_html, chars, words, tok,
     source, user_email, client, summary, canon_hash, created_at)
  VALUES
    (@page_id, @book_id, @body_html, @chars, @words, @tok,
     @source, @user_email, @client, @summary, @canon_hash, COALESCE(@created_at, ${NOW_ISO_SQL}))
`);

const _bodyStmt = db.prepare('SELECT body_html FROM page_revisions WHERE id = ?');

const _lastStmt = db.prepare(`
  SELECT id, canon_hash
    FROM page_revisions
   WHERE page_id = ?
   ORDER BY created_at DESC, id DESC
   LIMIT 1
`);

// Vergleichsstand fuer die Tageswerte: ohne Offline-Zwischenstaende (rueckdatiert,
// sie zaehlen selbst nicht) — sonst fehlte ihr Text im Zuwachs.
const _lastOnlineBodyStmt = db.prepare(`
  SELECT body_html FROM page_revisions
   WHERE page_id = ? AND source <> 'offline'
   ORDER BY created_at DESC, id DESC LIMIT 1
`);

// Eigenen Save in die Tageswerte buchen (db/writing-activity.js). Umbauten
// (`before split`/`before merge`) schreiben keinen Text. Darf die Revision nie
// verhindern.
function _bookActivity({ pageId, bookId, bodyHtml, source, userEmail, client, summary, prevHtml }) {
  if (!userEmail || _NOT_WRITING_SUMMARIES.includes(summary)) return;
  try {
    recordActivity({ userEmail, bookId, source, client, before: htmlToPlainText(prevHtml), after: htmlToPlainText(bodyHtml) });
  } catch (e) {
    logger.warn(`writing_activity fehlgeschlagen (page=${pageId}): ${e.message}`);
  }
}

// Dedup: gleiche kanonische Form wie die juengste Revision derselben Seite →
// skip (siehe `canonicalHtml`). Faengt Autosave-Bursts und Phantom-Revs aus
// nicht-inhaltlichen HTML-Aenderungen (trailing NBSP, Attribut-Reorder,
// nachgezogene Block-IDs), ohne echte Formatierungs-Aenderungen zu schlucken.
// `createdAt` (optional, ISO): Zeitpunkt des Stands statt «jetzt» — nur fuer
// den Ausgangsstand (content-store#_ensureBaselineRevision), der den Text vom
// letzten Write VOR der Revisions-Geschichte traegt.
function insert({ pageId, bookId, bodyHtml, source, userEmail = null, client = null, summary = null, createdAt = null }) {
  if (!Number.isInteger(pageId) || pageId <= 0) throw new Error('page-revisions.insert: pageId required');
  if (!Number.isInteger(bookId) || bookId <= 0) throw new Error('page-revisions.insert: bookId required');
  if (typeof bodyHtml !== 'string') throw new Error('page-revisions.insert: bodyHtml required');
  if (!VALID_SOURCES.has(source)) throw new Error(`page-revisions.insert: invalid source "${source}"`);
  const hash = canonHash(bodyHtml);
  if (_rowHash(_lastStmt.get(pageId)) === hash) return null;
  const { chars, words, tok } = _statsFromHtml(bodyHtml);
  const prevHtml = userEmail ? _lastOnlineBodyStmt.get(pageId)?.body_html || '' : '';
  const result = _insertStmt.run({
    page_id: pageId,
    book_id: bookId,
    body_html: bodyHtml,
    chars, words, tok,
    source,
    user_email: userEmail,
    client: typeof client === 'string' && client ? client.slice(0, 160) : null,
    summary,
    canon_hash: hash,
    created_at: typeof createdAt === 'string' && createdAt ? createdAt : null,
  });
  _bookActivity({ pageId, bookId, bodyHtml, source, userEmail, client, summary, prevHtml });
  return result.lastInsertRowid;
}

const _neighborBeforeStmt = db.prepare(`
  SELECT id, canon_hash FROM page_revisions
   WHERE page_id = ? AND created_at <= ?
   ORDER BY created_at DESC, id DESC LIMIT 1
`);
const _neighborAfterStmt = db.prepare(`
  SELECT id, canon_hash FROM page_revisions
   WHERE page_id = ? AND created_at > ?
   ORDER BY created_at ASC, id ASC LIMIT 1
`);
const _offlineAtStmt = db.prepare(`
  SELECT 1 FROM page_revisions WHERE page_id = ? AND source = 'offline' AND created_at = ? LIMIT 1
`);

// Offline-Zwischenstand (docs/revisionen.md → «Offline-Zwischenstände»):
// rückdatiert auf `createdAt`, also zwischen bestehende Revisionen. Dedup darum
// gegen BEIDE Nachbarn (der ältere ist der Stand vor dem Ausfall, der jüngere
// oft schon der Save nach dem Wiederverbinden). Idempotent über (Seite,
// Quelle, Zeitpunkt): ein nachgesendeter Satz nach verlorener Antwort legt
// nichts doppelt an. Liefert die neue ID oder null.
function insertOffline({ pageId, bookId, bodyHtml, userEmail = null, client = null, createdAt }) {
  if (typeof createdAt !== 'string' || !createdAt) throw new Error('page-revisions.insertOffline: createdAt required');
  if (!Number.isInteger(pageId) || pageId <= 0) throw new Error('page-revisions.insertOffline: pageId required');
  if (!Number.isInteger(bookId) || bookId <= 0) throw new Error('page-revisions.insertOffline: bookId required');
  if (typeof bodyHtml !== 'string') throw new Error('page-revisions.insertOffline: bodyHtml required');
  if (_offlineAtStmt.get(pageId, createdAt)) return null;
  const hash = canonHash(bodyHtml);
  for (const n of [_neighborBeforeStmt.get(pageId, createdAt), _neighborAfterStmt.get(pageId, createdAt)]) {
    if (n && _rowHash(n) === hash) return null;
  }
  const { chars, words, tok } = _statsFromHtml(bodyHtml);
  return _insertStmt.run({
    page_id: pageId, book_id: bookId, body_html: bodyHtml, chars, words, tok,
    source: 'offline', user_email: userEmail,
    client: typeof client === 'string' && client ? client.slice(0, 160) : null,
    summary: null, canon_hash: hash, created_at: createdAt,
  }).lastInsertRowid;
}

const _listForPageStmt = db.prepare(`
  SELECT ${_META_COLS}
    FROM page_revisions
   WHERE page_id = ?
   ORDER BY created_at DESC, id DESC
   LIMIT ?
`);

function listForPage(pageId, limit = 100) {
  return _listForPageStmt.all(pageId, Math.min(Math.max(limit, 1), 500));
}

const _listBeforeStmt = db.prepare(`
  SELECT ${_META_COLS}
    FROM page_revisions
   WHERE page_id = @page_id
     AND (created_at < @before
          OR (created_at = @before AND id < @before_id))
   ORDER BY created_at DESC, id DESC
   LIMIT @limit
`);

// Keyset-Seite fuer die Revisionsliste im Editor. `before`/`beforeId` zeigen auf
// die letzte bereits gelieferte Revision, `hasMore` sagt, ob dahinter noch etwas
// liegt (ohne zweites COUNT: es wird limit+1 geholt und die Zusatzzeile
// verworfen). Die Zusatzzeile geht als `older` mit: sie ist die Vorgaengerin
// der aeltesten gelieferten Revision, die Liste braucht sie fuer Zeichen-Delta,
// Vergleich und «Stand davor» am Fensterrand.
// Keyset statt OFFSET: das `raw`-Bucket der Retention (pruneTiered) haelt jeden
// Autosave der letzten 24 h, und die Liste ist DESC. Zwischen zwei Klicks fuegt
// ein Autosave also vorne ein bzw. der naechtliche Prune loescht hinten — ein
// OFFSET wuerde dann Revisionen doppelt liefern bzw. ueberspringen. Der Cursor
// haengt am Datenpunkt, nicht an der Position.
// `id` als zweites Cursor-Feld, weil `created_at` bei Autosave-Bursts kollidieren
// kann (Millisekunden-Aufloesung) — sonst blieben kollidierende Revisionen
// unerreichbar.
function listForPageKeyset(pageId, { limit = 100, before = null, beforeId = null } = {}) {
  const n = Math.min(Math.max(parseInt(limit, 10) || 100, 1), 500);
  const rows = (typeof before === 'string' && before && Number.isInteger(beforeId))
    ? _listBeforeStmt.all({ page_id: pageId, before, before_id: beforeId, limit: n + 1 })
    : _listForPageStmt.all(pageId, n + 1);
  const hasMore = rows.length > n;
  return { revisions: hasMore ? rows.slice(0, n) : rows, hasMore, older: hasMore ? rows[n] : null };
}

const _getStmt = db.prepare(`
  SELECT ${_META_COLS}, body_html
    FROM page_revisions
   WHERE id = ?
`);

function get(id) {
  return _getStmt.get(id) || null;
}

const _prevStmt = db.prepare(`
  SELECT ${_META_COLS}
    FROM page_revisions
   WHERE page_id = @page_id
     AND (created_at < @created_at
          OR (created_at = @created_at AND id < @id))
   ORDER BY created_at DESC, id DESC
   LIMIT 1
`);

// Unmittelbare Vorgaengerin (Meta, ohne Body) — fuer den Vergleich einer
// Revision, deren Vorgaengerin der Client nicht geladen hat (Fensterrand,
// angeheftete Revision ausserhalb des Fensters).
function prevOf(rev) {
  if (!rev?.id || !rev.created_at) return null;
  return _prevStmt.get({ page_id: rev.page_id, created_at: rev.created_at, id: rev.id }) || null;
}

const _nextStmt = db.prepare(`
  SELECT ${_META_COLS}
    FROM page_revisions
   WHERE page_id = @page_id
     AND (created_at > @created_at
          OR (created_at = @created_at AND id > @id))
   ORDER BY created_at ASC, id ASC
   LIMIT 1
`);

// Unmittelbare Nachfolgerin (Meta, ohne Body) — Gegenstueck zu `prevOf`.
function nextOf(rev) {
  if (!rev?.id || !rev.created_at) return null;
  return _nextStmt.get({ page_id: rev.page_id, created_at: rev.created_at, id: rev.id }) || null;
}

const _countStmt = db.prepare('SELECT COUNT(*) AS n FROM page_revisions WHERE page_id = ?');
function countForPage(pageId) {
  return _countStmt.get(pageId)?.n || 0;
}

const _hasAnyStmt = db.prepare('SELECT 1 AS x FROM page_revisions WHERE page_id = ? LIMIT 1');
function hasAny(pageId) {
  return !!_hasAnyStmt.get(pageId);
}

const _listPinnedStmt = db.prepare(`
  SELECT ${_META_COLS}
    FROM page_revisions
   WHERE page_id = ? AND pinned = 1
   ORDER BY created_at DESC, id DESC
`);

// Alle angehefteten Revisionen einer Seite, unabhaengig vom Listen-Fenster:
// genau die, die jemand bewusst wiederfinden will, liegen oft weit hinten.
function listPinned(pageId) {
  return _listPinnedStmt.all(pageId);
}

const _setPinStmt = db.prepare('UPDATE page_revisions SET pinned = @pinned, label = @label WHERE id = @id');

// Anheften/Loesen + Name. Loesen verwirft den Namen: ein Name ohne Anheften
// waere ein Etikett an etwas, das die naechste Retention loeschen darf.
// `label` undefined (nicht mitgegeben) behaelt den bisherigen Namen, `null`
// oder Leerstring loescht ihn.
function setPin(id, { pinned, label }) {
  const p = pinned ? 1 : 0;
  const next = label === undefined ? get(id)?.label : label;
  const l = p && typeof next === 'string' && next.trim() ? next.trim().slice(0, LABEL_MAX) : null;
  _setPinStmt.run({ id, pinned: p, label: l });
  return get(id);
}

// `pinned` prüft erst das Löschen: inzwischen angeheftete Revisionen bleiben.
const PRUNE_BATCH = 20;
const _delUnpinnedStmt = db.prepare('DELETE FROM page_revisions WHERE id = ? AND pinned = 0');

// Tiered Retention (GFS) + Floor. Erst die Auswahl (nur Index-Spalten), dann das
// Löschen in kleinen Gruppen mit Pausenstellen (lib/yield-loop.js `runStepsPaced`).
// Why getrennt: ein `DELETE … WHERE pinned = 0 AND id NOT IN (…)` liest für jede
// Revision die Zeile hinter dem Text und damit den ganzen Bestand von der Platte.
// `floor`: Mindestanzahl jueng­ste Revisions pro page_id, die zusaetzlich zum
// Bucket-Schema garantiert behalten werden.
// `now` (optional): ISO-Timestamp-Override; Default = SQLite 'now'. Nur fuer
// Tests; Produktion ruft ohne Argument auf.
function* pruneTieredSteps({ floor, now = null } = {}) {
  const n = parseInt(floor, 10);
  if (!Number.isInteger(n) || n <= 0) throw new Error('pruneTiered: floor must be positive int');
  const nowExpr = now ? '@now' : "'now'";
  const sql = `
    WITH classified AS (
      SELECT
        id, page_id, created_at,
        CASE
          WHEN julianday(${nowExpr}) - julianday(created_at) <= 1   THEN 'raw'
          WHEN julianday(${nowExpr}) - julianday(created_at) <= 7   THEN 'd:' || date(created_at)
          WHEN julianday(${nowExpr}) - julianday(created_at) <= 60  THEN 'w:' || date(created_at, '-3 days', 'weekday 4')
          WHEN julianday(${nowExpr}) - julianday(created_at) <= 365 THEN 'm:' || strftime('%Y-%m', created_at)
          ELSE                                                            'y:' || strftime('%Y', created_at)
        END AS bucket
        FROM page_revisions
    ),
    keep_buckets AS (
      SELECT id FROM classified WHERE bucket = 'raw'
      UNION
      SELECT id FROM (
        SELECT id, ROW_NUMBER() OVER (
                     PARTITION BY page_id, bucket
                     ORDER BY created_at ASC, id ASC
                   ) AS rn
          FROM classified
         WHERE bucket <> 'raw'
      ) WHERE rn = 1
    ),
    keep_floor AS (
      SELECT id FROM (
        SELECT id, ROW_NUMBER() OVER (
                     PARTITION BY page_id
                     ORDER BY created_at DESC, id DESC
                   ) AS rn
          FROM page_revisions
      ) WHERE rn <= @floor
    )
    SELECT id FROM classified
     WHERE id NOT IN (SELECT id FROM keep_buckets)
       AND id NOT IN (SELECT id FROM keep_floor)
  `;
  const params = now ? { floor: n, now } : { floor: n };
  const ids = db.prepare(sql).pluck().all(params);
  let removed = 0;
  for (let i = 0; i < ids.length; i += PRUNE_BATCH) {
    yield;
    db.transaction(() => {
      for (const id of ids.slice(i, i + PRUNE_BATCH)) removed += _delUnpinnedStmt.run(id).changes;
    })();
  }
  return removed;
}
const pruneTiered = (opts) => runSteps(pruneTieredSteps(opts));

// Stand eines Abschnitts zu einem Zeitpunkt (Body + Meta): die jüngste Revision
// bis `iso`; gibt es keine, die älteste danach — der früheste bekannte Stand.
// Konsument: Veraltet-Signal des Ideen-Boards (lib/ideen-rewritten.js) — «wie
// sah der Abschnitt aus, als die Idee notiert wurde?». Die Retention dünnt alte
// Stände aus; das Ergebnis ist darum eine Näherung, nie genauer als der Bucket.
const _atOrBeforeStmt = db.prepare(`
  SELECT id, body_html, created_at FROM page_revisions
   WHERE page_id = ? AND created_at <= ?
   ORDER BY created_at DESC, id DESC LIMIT 1
`);
const _firstAfterStmt = db.prepare(`
  SELECT id, body_html, created_at FROM page_revisions
   WHERE page_id = ? AND created_at > ?
   ORDER BY created_at ASC, id ASC LIMIT 1
`);
function bodyAt(pageId, iso) {
  if (!pageId || typeof iso !== 'string' || !iso) return null;
  return _atOrBeforeStmt.get(pageId, iso) || _firstAfterStmt.get(pageId, iso) || null;
}

// Dieselbe Wahl wie bodyAt, nur die Id — fuer Cache-Schluessel, ohne den Body
// zu lesen (lib/ideen-rewritten.js).
const _idAtOrBeforeStmt = db.prepare(`
  SELECT id FROM page_revisions
   WHERE page_id = ? AND created_at <= ?
   ORDER BY created_at DESC, id DESC LIMIT 1
`);
const _idFirstAfterStmt = db.prepare(`
  SELECT id FROM page_revisions
   WHERE page_id = ? AND created_at > ?
   ORDER BY created_at ASC, id ASC LIMIT 1
`);
function revisionIdAt(pageId, iso) {
  if (!pageId || typeof iso !== 'string' || !iso) return null;
  return _idAtOrBeforeStmt.get(pageId, iso) || _idFirstAfterStmt.get(pageId, iso) || null;
}

// Quellen, die als Schreiben zaehlen (Schreibsprint). Nicht: `import` (ganzer
// Text auf einmal), `restore` (Sprung auf einen alten Stand), `review`, und
// `split`/`merge` — Umbauten verschieben Text, sie schreiben keinen (beim
// Zusammenfuehren wuchse der Kopf um den ganzen Folgeabschnitt, dessen
// Papierkorb-Gang keine Revision schreibt).
const _WRITING_SOURCES = ['focus', 'main', 'book', 'macapp', 'offline', 'chat-apply',
  'lektorat-apply', 'conflict'];
// Stand vor einem Umbau (Quelle `main`, mit Autor): kein Schreiben. Ohne
// Vorgaengerin zaehlte er sonst den ganzen Abschnitt als neu.
const _NOT_WRITING_SUMMARIES = ['before split', 'before merge'];

// Aeussere Abfrage: eigene Revisionen im Fenster (idx_page_revisions_book).
// Je Revision die unmittelbare Vorgaengerin desselben Abschnitts, egal von wem
// (idx_page_revisions_page) — so rechnet ein eigener Save gegen den Stand
// eines Mitautors, und die Abfrage liest nur das Fenster plus eine Zeile je
// Revision, nicht die ganze Geschichte des Abschnitts.
const _PREV_OF_R = `
  FROM page_revisions p
 WHERE p.page_id = r.page_id
   AND (p.created_at < r.created_at OR (p.created_at = r.created_at AND p.id < r.id))
 ORDER BY p.created_at DESC, p.id DESC
 LIMIT 1`;
const _ownCharsStmt = db.prepare(`
  SELECT COALESCE(SUM(r.chars - COALESCE((SELECT p.chars ${_PREV_OF_R}), 0)), 0) AS chars
    FROM page_revisions r
   WHERE r.book_id = @book_id
     AND r.created_at >= @start AND r.created_at <= @end
     AND (
       (r.user_email = @email
         AND r.source IN (${_WRITING_SOURCES.map(s => `'${s}'`).join(',')})
         AND (r.summary IS NULL OR r.summary NOT IN (${_NOT_WRITING_SUMMARIES.map(s => `'${s}'`).join(',')})))
       -- Nachzug nach Offline-Zwischenständen (offline-revisions.js#_anchorCurrent,
       -- ohne Autor): nimmt verworfenen Offline-Text zurück. Zählt fürs Konto,
       -- dessen Revision er ablöst — sonst blieben dessen Zwischenstände im Plus.
       OR (r.user_email IS NULL AND r.summary = 'after offline'
         AND (SELECT p.user_email ${_PREV_OF_R}) = @email)
     )
`);

// Netto-Zeichen, die ein Konto zwischen `startIso` und `endIso` in einem Buch
// geschrieben hat (Schreibsprint, docs/my-stats.md#sprints): Summe der
// Zeichen-Deltas seiner Revisionen gegen die jeweilige Vorgaengerin des
// Abschnitts. Zaehlt jeden Client gleich (Web-Editoren, Mac-App), Text anderer
// Konten nicht. Die Revisionen im Fenster (hoechstens 12 h) haelt die Retention
// vollstaendig; die Vorgaengerin der ersten kann sie ausduennen — dann rechnet
// das erste Delta gegen einen aelteren Stand. Erste Revision eines Abschnitts
// zaehlt gegen den leeren Stand.
function ownCharsBetween(userEmail, bookId, startIso, endIso) {
  if (!userEmail || !Number.isInteger(bookId) || !startIso || !endIso) return 0;
  return Number(_ownCharsStmt.get({ email: userEmail, book_id: bookId, start: startIso, end: endIso })?.chars) || 0;
}

module.exports = {
  ownCharsBetween,
  insertOffline,
  insert,
  listForPage,
  listForPageKeyset,
  get,
  prevOf,
  nextOf,
  bodyAt,
  revisionIdAt,
  countForPage,
  hasAny,
  listPinned,
  setPin,
  pruneTiered, pruneTieredSteps,
  canonicalHtml,
  canonHash,
  sameContent,
  VALID_SOURCES,
  LABEL_MAX,
};
