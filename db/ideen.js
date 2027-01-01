'use strict';
// Datenschicht der Ideen: Notizen und Pendenzen an einer Seite, einem Kapitel
// oder (ohne Anker) nur am Buch, plus die Bruecke `idea_links` zu Recherche/Beat/Strang/
// Motiv/Werkstatt-Figur.
//
// Warum als eigenes db/-Modul und nicht weiter als SQL im Handler: die Ausgabe
// einer Idee traegt Seiten- und Kapitelnamen, und der ist ein Namens-JOIN auf
// `pages`/`chapters`. Die Content-Store-Regel sagt dafuer ausdruecklich: solch
// ein JOIN gehoert in ein db/-Modul, nicht in einen Route-Handler (Muster
// db/sources/citations.js#listSourceCitations). Seit dem Ideen-Board gibt es
// ausserdem drei Lesepfade auf dieselbe Zeile (Seiten-/Kapitelliste, Board,
// Rueckwaerts-Lesung der drei Gegenseiten) — die Ausgabeform darf nicht
// dreimal danebenstehen.
//
// SKOPIERUNG, die keine Schicht verwischen darf: `ideen.user_email` ist der
// Sichtbarkeits-Scope, nicht blosse Attribution. Eine Idee gehoert ihrem Autor,
// auch auf einem geteilten Buch. Darum traegt JEDE Lesung hier `user_email` —
// besonders die Rueckwaerts-Lesung: `research_items` ist buchweit GETEILT, und
// ohne den Filter zeigte die Recherche-Karte dem einen Mitarbeiter die privaten
// Pendenzen des anderen.

const { db } = require('./connection');
require('./migrations');
const { NOW_ISO_SQL } = require('./now');
const { IDEA_LINK_KINDS, openStatusSql, normalizeIdeeStatus, isOpenIdeeStatus: isOpenStatus } = require('../lib/ideen-status');
const { qMarks } = require('../lib/validate');

// target_kind → { col, table, pk, nameCol, bookCol } fuer Validierung und
// Display-JOIN. `bookCol` traegt die Buch-Pruefung: der FK allein liesse eine
// Idee aus Buch A auf ein Motiv aus Buch B zeigen (gleiche Absicherung wie
// db/motifs/links.js#resolve*).
// `private`: der Katalog gehoert dem User, der ihn angelegt hat (`user_email`) —
// nur `research_items` ist buchweit geteilt. Dieselbe Achse wie im Picker
// (listIdeaLinkTargets); addIdeaLink prueft sie, sonst liesse sich per
// geratener ID der private Beat eines Mitarbeiters verknuepfen und sein Titel
// aus der Antwort lesen.
const LINK_TARGETS = {
  research: { col: 'research_id', table: 'research_items', pk: 'id', nameCol: 'title', bookCol: 'book_id', private: false },
  beat:     { col: 'beat_id',     table: 'plot_beats',     pk: 'id', nameCol: 'titel', bookCol: 'book_id', private: true },
  motif:    { col: 'motif_id',    table: 'motifs',         pk: 'id', nameCol: 'name',  bookCol: 'book_id', private: true },
  draft:    { col: 'draft_figure_id', table: 'draft_figures', pk: 'id', nameCol: 'name', bookCol: 'book_id', private: true },
  thread:   { col: 'thread_id',   table: 'plot_threads',   pk: 'id', nameCol: 'name',  bookCol: 'book_id', private: true },
};

// Eine Ausgabeform fuer ALLE Lesepfade, inkl. `lane_chapter_id`: fuer eine
// Kapitel-Idee das Kapitel selbst, fuer eine Seiten-Idee das Kapitel IHRER
// SEITE. Daran haengt der Kapitel-Filter des Boards — und das Board tauscht
// nach jedem Schreiben die Zeile aus der Antwort ein. Fehlte die Spalte dort,
// fiele eine eben bearbeitete Abschnitts-Idee aus dem Kapitel-Filter.
const SELECT_ROW = `
  SELECT i.id, i.book_id, i.page_id, p.page_name,
         i.chapter_id, c.chapter_name,
         COALESCE(i.chapter_id, p.chapter_id) AS lane_chapter_id,
         COALESCE(c.chapter_name, pc.chapter_name) AS lane_chapter_name,
         i.content, i.status, i.status_at, i.sort_order, i.due_date, i.created_at, i.updated_at,
         COALESCE(i.anchored_at, i.created_at) AS anchored_at,
         i.passage_quote, i.passage_bid, i.passage_start,
         h.beleg AS hint_beleg, h.page_id AS hint_page_id, hp.page_name AS hint_page_name,
         h.begruendung AS hint_begruendung, h.created_at AS hint_at
    FROM ideen i
    LEFT JOIN pages    p  ON p.page_id     = i.page_id
    LEFT JOIN chapters c  ON c.chapter_id  = i.chapter_id
    LEFT JOIN chapters pc ON pc.chapter_id = p.chapter_id
    LEFT JOIN idee_check_hints h ON h.idee_id = i.id
    LEFT JOIN pages    hp ON hp.page_id    = h.page_id
`;

// Hinweis des Auto-Erledigt-Checks (db/ideen-check.js) als ein Feld
// `check_hint` statt fünf flacher Spalten — null, wenn keiner vorliegt.
function _shapeHint(row) {
  row.check_hint = row.hint_beleg ? {
    beleg: row.hint_beleg, page_id: row.hint_page_id, page_name: row.hint_page_name || '',
    begruendung: row.hint_begruendung || '', at: row.hint_at,
  } : null;
  delete row.hint_beleg; delete row.hint_page_id; delete row.hint_page_name;
  delete row.hint_begruendung; delete row.hint_at;
}

// Textstelle als ein Feld `passage` — null ohne Stelle und wenn die Idee an keinem
// Abschnitt (mehr) haengt: der Wortlaut gehoert zu dessen Text.
function _shapePassage(row) {
  row.passage = row.passage_quote && row.page_id != null
    ? { quote: row.passage_quote, bid: row.passage_bid, start: row.passage_start } : null;
  delete row.passage_quote; delete row.passage_bid; delete row.passage_start;
}

// ── Verknuepfungen ──────────────────────────────────────────────────────────

// Links (und Herkunft, attachSources) einer Ideen-Menge nachladen, ein Pass je Ziel-Art (Muster
// db/research-items.js#attachRelations). Label kommt per JOIN zur Lesezeit —
// keine Snapshot-Spalte, ein umbenanntes Motiv heisst sofort ueberall neu.
function attachLinks(rows) {
  if (!rows.length) return rows;
  for (const r of rows) {
    if ('hint_beleg' in r) _shapeHint(r);
    if ('passage_quote' in r) _shapePassage(r);
  }
  const ids = rows.map(r => r.id);
  const ph = qMarks(ids);
  const byIdea = new Map();
  for (const kind of IDEA_LINK_KINDS) {
    const t = LINK_TARGETS[kind];
    const linkRows = db.prepare(`
      SELECT l.id AS link_id, l.idea_id, l.${t.col} AS target_id, e.${t.nameCol} AS label
        FROM idea_links l
        JOIN ${t.table} e ON e.${t.pk} = l.${t.col}
       WHERE l.idea_id IN (${ph}) AND l.target_kind = ?
    `).all(...ids, kind);
    for (const r of linkRows) {
      if (!byIdea.has(r.idea_id)) byIdea.set(r.idea_id, []);
      byIdea.get(r.idea_id).push({
        link_id: r.link_id, target_kind: kind, target_id: r.target_id, label: r.label || '',
      });
    }
  }
  for (const row of rows) row.links = byIdea.get(row.id) || [];
  attachSources(rows, ids, ph);
  return rows;
}

// ── Herkunft ────────────────────────────────────────────────────────────────

// Herkunft je Idee (`idea_sources`, lib/ideen-status.js#IDEE_SOURCE_KINDS) als
// `sources: [{ kind, ref, created_at }]`, älteste zuerst; leer = von Hand.
// Mehrere Einträge trägt eine Idee, in die andere zusammengeführt wurden.
function attachSources(rows, ids = rows.map(r => r.id), ph = qMarks(ids)) {
  if (!rows.length) return rows;
  const byIdea = new Map();
  const srcRows = db.prepare(`
    SELECT idea_id, kind, ref, created_at FROM idea_sources
     WHERE idea_id IN (${ph}) ORDER BY created_at, id
  `).all(...ids);
  for (const r of srcRows) {
    if (!byIdea.has(r.idea_id)) byIdea.set(r.idea_id, []);
    byIdea.get(r.idea_id).push({ kind: r.kind, ref: r.ref, created_at: r.created_at });
  }
  for (const row of rows) row.sources = byIdea.get(row.id) || [];
  return rows;
}

function _insertSources(ideaId, sources) {
  if (!sources?.length) return;
  const ins = db.prepare(`INSERT INTO idea_sources (idea_id, kind, ref, created_at)
                          VALUES (?, ?, ?, COALESCE(?, ${NOW_ISO_SQL}))`);
  for (const s of sources) ins.run(ideaId, s.kind, s.ref || null, s.createdAt || null);
}

/** Ausgabeform einer Idee (Namen per JOIN, Links angehaengt). */
function getIdee(id) {
  const row = db.prepare(`${SELECT_ROW} WHERE i.id = ?`).get(id);
  if (!row) return null;
  attachLinks([row]);
  return row;
}

/** Besitz-/Scope-Zeile fuer die Schreibpfade (ohne JOINs, ohne Links). */
function getIdeeOwned(id, userEmail) {
  return db.prepare(
    'SELECT id, book_id, page_id, chapter_id, status FROM ideen WHERE id = ? AND user_email = ?'
  ).get(id, userEmail);
}

/**
 * Verknuepfung anlegen. Liefert `{ ok }` oder `{ error_code }` — die Pruefung,
 * ob das Ziel ueberhaupt zum selben Buch gehoert, liegt hier und nicht im
 * Handler, weil sie die Ziel-Tabelle kennen muss.
 */
function addIdeaLink(ideaId, bookId, targetKind, targetId, userEmail) {
  const t = LINK_TARGETS[targetKind];
  if (!t) return { error_code: 'INVALID_LINK_KIND' };
  const target = db.prepare(
    `SELECT ${t.bookCol} AS book_id${t.private ? ', user_email' : ''} FROM ${t.table} WHERE ${t.pk} = ?`
  ).get(targetId);
  // Ein fremdes privates Ziel antwortet wie ein fehlendes — sonst verriete der
  // Unterschied, dass es die ID gibt.
  if (!target || (t.private && target.user_email !== userEmail)) return { error_code: 'LINK_TARGET_NOT_FOUND' };
  if (target.book_id !== bookId) return { error_code: 'BOOK_MISMATCH' };
  db.prepare(
    `INSERT OR IGNORE INTO idea_links (idea_id, target_kind, ${t.col}) VALUES (?, ?, ?)`
  ).run(ideaId, targetKind, targetId);
  return { ok: true };
}

/** Verknuepfung loesen. `idea_id` im WHERE, damit eine fremde link_id nichts trifft. */
function removeIdeaLink(ideaId, linkId) {
  return db.prepare('DELETE FROM idea_links WHERE id = ? AND idea_id = ?').run(linkId, ideaId).changes;
}

/**
 * Rueckwaerts-Lesung fuer die drei Gegenseiten: Map target_id → [Idee-Anrisse].
 * Ausschliesslich die Ideen von `userEmail` (siehe Skopierungs-Hinweis oben).
 * Buch-skopiert, damit eine Ziel-ID aus einem anderen Buch nichts zieht.
 */
function ideaLinksByTarget(targetKind, bookId, userEmail) {
  const t = LINK_TARGETS[targetKind];
  const out = new Map();
  if (!t || !bookId || !userEmail) return out;
  const rows = db.prepare(`
    SELECT l.id AS link_id, l.${t.col} AS target_id, i.id AS idea_id,
           i.content, i.status, i.page_id, p.page_name, i.chapter_id, c.chapter_name
      FROM idea_links l
      JOIN ideen i       ON i.id = l.idea_id
      LEFT JOIN pages    p ON p.page_id    = i.page_id
      LEFT JOIN chapters c ON c.chapter_id = i.chapter_id
     WHERE l.target_kind = ? AND i.book_id = ? AND i.user_email = ?
     ORDER BY i.created_at DESC, i.id DESC
  `).all(targetKind, bookId, userEmail);
  for (const r of rows) {
    if (!out.has(r.target_id)) out.set(r.target_id, []);
    out.get(r.target_id).push({
      link_id: r.link_id,
      idea_id: r.idea_id,
      content: r.content,
      status: normalizeIdeeStatus(r.status),
      page_id: r.page_id,
      page_name: r.page_name || '',
      chapter_id: r.chapter_id,
      chapter_name: r.chapter_name || '',
    });
  }
  return out;
}

/**
 * Ideen an den Kapiteln eines Teilbaums: Map Wurzel-Kapitel → [{ idea_id, content,
 * status }], neueste zuerst. Zaehlt Kapitel-Ideen samt Unterkapiteln; Ideen an
 * einem Abschnitt nur, wenn er der einzige seines Kapitels ist (dort IST der
 * Abschnitt der Kapitel-Anker, lib/idee-anchor.js). Nur die Ideen von `userEmail`.
 */
function ideasByChapterTree(chapterIds, bookId, userEmail) {
  const out = new Map();
  const ids = [...new Set((chapterIds || []).filter(id => id != null))];
  if (!ids.length || !userEmail) return out;
  const rows = db.prepare(`
    WITH RECURSIVE tree(root_id, chapter_id) AS (
      SELECT chapter_id, chapter_id FROM chapters WHERE book_id = ? AND chapter_id IN (${qMarks(ids)})
      UNION
      SELECT t.root_id, c.chapter_id FROM chapters c JOIN tree t ON c.parent_chapter_id = t.chapter_id
    )
    SELECT t.root_id, i.id AS idea_id, i.content, i.status
      FROM ideen i
      LEFT JOIN pages p ON p.page_id = i.page_id
      JOIN tree t ON t.chapter_id = COALESCE(i.chapter_id, p.chapter_id)
     WHERE i.book_id = ? AND i.user_email = ?
       AND (i.page_id IS NULL
            OR (SELECT COUNT(*) FROM pages q WHERE q.chapter_id = p.chapter_id) = 1)
     ORDER BY i.created_at DESC, i.id DESC
  `).all(bookId, ...ids, bookId, userEmail);
  for (const r of rows) {
    if (!out.has(r.root_id)) out.set(r.root_id, []);
    out.get(r.root_id).push({ idea_id: r.idea_id, content: r.content, status: normalizeIdeeStatus(r.status) });
  }
  return out;
}

/**
 * Ideen-Anrisse an eine bereits geladene Liste haengen (`rows[i].ideas`).
 * Der eine Griff, den Recherche-Karte, Beat-Board und Motiv-Werkstatt teilen —
 * sonst schriebe jede Gegenseite ihre eigene Gruppierung.
 */
function attachIdeasTo(rows, targetKind, bookId, userEmail) {
  const map = ideaLinksByTarget(targetKind, bookId, userEmail);
  for (const row of rows || []) row.ideas = map.get(row.id) || [];
  return rows;
}

/**
 * Verknuepfbare Ziele eines Buches fuer den Link-Picker.
 *
 * Skopierung je Katalog verschieden, und das ist kein Versehen:
 * `research_items` ist buchweit GETEILT (jeder Mitarbeitende sieht denselben
 * Bestand), `plot_beats` und `motifs` gehoeren dagegen dem User, der sie
 * angelegt hat. Ein Picker, der fremde Beats anboete, wuerde Kanten erzeugen,
 * deren Gegenseite der Autor in seiner Werkstatt nie zu Gesicht bekommt.
 *
 * Verworfene Beats und archivierte Fundstuecke bleiben draussen — als NEUES
 * Ziel taugen sie nicht. Eine bestehende Kante dorthin bleibt bestehen und wird
 * weiter angezeigt (der Chip liest ueber attachLinks, nicht ueber diese Liste).
 */
function listIdeaLinkTargets(bookId, userEmail) {
  const bid = parseInt(bookId);
  return {
    research: db.prepare(`
      SELECT id, COALESCE(NULLIF(TRIM(title), ''), substr(COALESCE(body,''), 1, 60)) AS label
        FROM research_items
       WHERE book_id = ? AND archived = 0
       ORDER BY pinned DESC, updated_at DESC, id DESC
    `).all(bid).map(r => ({ id: r.id, label: r.label || '' })),
    beat: db.prepare(`
      SELECT b.id, b.titel AS label, a.name AS sublabel
        FROM plot_beats b
        JOIN plot_acts a ON a.id = b.act_id
       WHERE b.book_id = ? AND b.user_email = ? AND b.verworfen = 0
       ORDER BY a.position, b.sort_order, b.id
    `).all(bid, userEmail).map(r => ({ id: r.id, label: r.label || '', sublabel: r.sublabel || '' })),
    motif: db.prepare(`
      SELECT id, name AS label
        FROM motifs
       WHERE book_id = ? AND user_email = ?
       ORDER BY position, id
    `).all(bid, userEmail).map(r => ({ id: r.id, label: r.label || '' })),
    // Werkstatt-Figuren und Stränge gehoeren wie Beats und Motive dem User.
    draft: db.prepare(`
      SELECT id, name AS label
        FROM draft_figures
       WHERE book_id = ? AND user_email = ?
       ORDER BY name COLLATE NOCASE, id
    `).all(bid, userEmail).map(r => ({ id: r.id, label: r.label || '' })),
    thread: db.prepare(`
      SELECT id, name AS label
        FROM plot_threads
       WHERE book_id = ? AND user_email = ?
       ORDER BY position, id
    `).all(bid, userEmail).map(r => ({ id: r.id, label: r.label || '' })),
  };
}

// ── Lesepfade ───────────────────────────────────────────────────────────────

/** Ideen einer Seite ODER eines Kapitels (offen zuerst, je Block neueste oben). */
function listIdeenForScope(kind, scopeId, userEmail) {
  const col = kind === 'chapter' ? 'chapter_id' : 'page_id';
  const rows = db.prepare(`
    ${SELECT_ROW}
    WHERE i.${col} = ? AND i.user_email = ?
    ORDER BY CASE WHEN ${openStatusSql('i')} THEN 0 ELSE 1 END,
             i.created_at DESC
  `).all(scopeId, userEmail);
  return attachLinks(rows);
}

/**
 * Map Anker-ID → Zahl der OFFENEN Ideen (Seitenbaum-Plakette, `/ideen/counts`).
 * `verworfen` zaehlt bewusst nicht mit — eine fallengelassene Idee ist keine
 * offene Pendenz und soll keine Plakette setzen.
 */
function openIdeenCounts(bookId, userEmail, kind) {
  const col = kind === 'chapter' ? 'chapter_id' : 'page_id';
  const rows = db.prepare(`
    SELECT ${col} AS scope_id, COUNT(*) AS n
      FROM ideen
     WHERE book_id = ? AND user_email = ? AND ${openStatusSql()} AND ${col} IS NOT NULL
     GROUP BY ${col}
  `).all(bookId, userEmail);
  const map = {};
  for (const r of rows) map[r.scope_id] = r.n;
  return map;
}

/**
 * Alle Ideen eines Buches fuer das Board — eine Abfrage, ein Lesepfad.
 *
 * `lane_chapter_id` (SELECT_ROW) traegt den Kapitel-Filter — ohne die Spalte
 * muesste das Frontend die Seite→Kapitel-Zuordnung aus dem Baum nachschlagen
 * und haette bei einer Seite, die der Baum (noch) nicht kennt, eine stumme
 * Luecke. Die REIHENFOLGE der Bahnen kommt weiterhin aus dem Baum (SSoT
 * `book_order`), nicht von hier.
 */
function listBoardIdeen(bookId, userEmail) {
  const rows = db.prepare(`
    ${SELECT_ROW}
     WHERE i.book_id = ? AND i.user_email = ?
     ORDER BY i.created_at DESC, i.id DESC
  `).all(bookId, userEmail);
  return attachLinks(rows);
}

// ── Schreibpfade ────────────────────────────────────────────────────────────

/**
 * Idee anlegen. `sources`: Herkunft als `[{ kind, ref?, createdAt? }]`, schon
 * geprüft (lib/ideen-status.js#normalizeIdeeSource); leer = von Hand.
 * `passage`: markierte Textstelle (lib/idee-passage.js), zaehlt nur am Abschnitt.
 * Zeile, Herkunft und Stelle in einer Transaktion.
 */
const createIdee = db.transaction(({ bookId, pageId, chapterId, userEmail, content, dueDate = null, restore = null, sources = [], passage = null }) => {
  let id;
  if (restore) {
    // Undo eines Löschens (lib/restore-fields.js): Anlege-/Status-Zeitpunkt und
    // Rang aus dem Snapshot, sonst käme die Idee als «heute angelegt» zurück.
    id = db.prepare(`
      INSERT INTO ideen (book_id, page_id, chapter_id, user_email, content,
                         status, status_at, sort_order, due_date, created_at, anchored_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${NOW_ISO_SQL})
    `).run(bookId, pageId || null, chapterId || null, userEmail, content,
      restore.status || 'offen', restore.statusAt, restore.sortOrder || 0, dueDate || null, restore.createdAt,
      restore.anchoredAt || restore.createdAt).lastInsertRowid;
  } else {
    id = db.prepare(`
      INSERT INTO ideen (book_id, page_id, chapter_id, user_email, content,
                         status, due_date, created_at, anchored_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'offen', ?, ${NOW_ISO_SQL}, ${NOW_ISO_SQL}, ${NOW_ISO_SQL})
    `).run(bookId, pageId || null, chapterId || null, userEmail, content, dueDate || null).lastInsertRowid;
  }
  if (passage && pageId) {
    db.prepare('UPDATE ideen SET passage_quote = ?, passage_bid = ?, passage_start = ? WHERE id = ?')
      .run(passage.quote, passage.bid, passage.start, id);
  }
  _insertSources(id, sources);
  return id;
});

/**
 * Schon festgehaltene Idee desselben Befunds (Dubletten-Sperre je Person, Buch
 * und Herkunft): ID oder null. Nur mit `ref` — ohne Schlüssel gibt es nichts
 * zu vergleichen. Findet auch einen Befund, der per Zusammenführen in eine
 * andere Idee gewandert ist.
 */
function findIdeeBySource(bookId, userEmail, kind, ref) {
  if (!kind || !ref) return null;
  const row = db.prepare(`
    SELECT i.id FROM idea_sources s JOIN ideen i ON i.id = s.idea_id
     WHERE s.kind = ? AND s.ref = ? AND i.user_email = ? AND i.book_id = ?
     LIMIT 1
  `).get(kind, ref, userEmail, bookId);
  return row ? row.id : null;
}

/**
 * Teil-Update. `fields` kennt `content`, `status`, `due_date` (Tag oder null =
 * ohne Termin) und den Umzug (`page_id` bzw. `chapter_id`) — welche
 * Kombination erlaubt ist, entscheidet der Handler. Die Fälligkeit wechselt
 * keine Board-Zelle und lässt Rang und Hinweis stehen.
 * `status_at` wandert mit dem Status mit und wird nie separat gesetzt.
 * `passage` (Objekt oder null) setzt die Textstelle; ohne das Feld faellt sie bei
 * einem echten Ortswechsel weg, weil ihr Wortlaut am alten Ort steht.
 */
function updateIdee(id, userEmail, fields) {
  const sets = [];
  const vals = [];
  // Hinweis-Löschen und UPDATE in einer Transaktion: scheitert das UPDATE (CHECK,
  // FK), bleibt der Hinweis stehen.
  let dropHint = null;
  // Bedingungen, unter denen die Idee die Board-Zelle (Bahn × Stufe) wechselt.
  const cellChange = [];
  const cellVals = [];
  if (typeof fields.content === 'string') { sets.push('content = ?'); vals.push(fields.content); }
  if (typeof fields.due_date === 'string' || fields.due_date === null) { sets.push('due_date = ?'); vals.push(fields.due_date); }
  if (typeof fields.status === 'string') {
    sets.push('status = ?');    vals.push(fields.status);
    sets.push(`status_at = ${NOW_ISO_SQL}`);
    cellChange.push('status IS NOT ?'); cellVals.push(fields.status);
    // Ein Stufenwechsel beantwortet den Auto-Check-Hinweis — er ist danach
    // erledigt (abgehakt) oder überholt (verworfen, wieder in Arbeit).
    dropHint = () => db.prepare(`DELETE FROM idee_check_hints WHERE idee_id = ?
                 AND idee_id IN (SELECT id FROM ideen WHERE user_email = ? AND status <> ?)`)
      .run(id, userEmail, fields.status);
  }
  const setsPassage = fields.passage !== undefined;
  if (setsPassage) {
    const p = fields.passage;
    sets.push('passage_quote = ?', 'passage_bid = ?', 'passage_start = ?');
    vals.push(p?.quote ?? null, p?.bid ?? null, p?.start ?? null);
  }
  // Anker: Zahl setzt, null leert — ein Wechsel Seite ↔ Kapitel setzt beide in
  // einem UPDATE, damit der CHECK (hoechstens ein Anker) nie dazwischen greift.
  const anchorTouched = (typeof fields.page_id === 'number' || fields.page_id === null)
    || (typeof fields.chapter_id === 'number' || fields.chapter_id === null);
  if (typeof fields.page_id === 'number' || fields.page_id === null)       { sets.push('page_id = ?');    vals.push(fields.page_id); }
  if (typeof fields.chapter_id === 'number' || fields.chapter_id === null) { sets.push('chapter_id = ?'); vals.push(fields.chapter_id); }
  if (anchorTouched) {
    // Der Vergleich liest (wie jeder Ausdruck im SET) die Werte VOR dem Update.
    const moved = '(page_id IS NOT ? OR chapter_id IS NOT ?)';
    const movedVals = [fields.page_id === undefined ? null : fields.page_id, fields.chapter_id === undefined ? null : fields.chapter_id];
    // Seit wann die Idee an diesem Ort haengt (Veraltet-Signal, lib/ideen-rewritten.js).
    sets.push(`anchored_at = CASE WHEN ${moved} THEN ${NOW_ISO_SQL} ELSE anchored_at END`);
    vals.push(...movedVals);
    if (!setsPassage) {
      for (const col of ['passage_quote', 'passage_bid', 'passage_start']) {
        sets.push(`${col} = CASE WHEN ${moved} THEN NULL ELSE ${col} END`);
        vals.push(...movedVals);
      }
    }
    cellChange.push(moved); cellVals.push(...movedVals);
  }
  // Ein Stufen- oder Ortswechsel ist ein Zellwechsel: der Rang der alten Zelle
  // gilt in der neuen nicht. 0 = „nie einsortiert", die Idee steht oben in der
  // Zielzelle; ein Drag nummeriert danach die Zelle neu (reorderIdeen).
  // Gleiche Stufe am gleichen Ort ist kein Wechsel und behaelt den Platz.
  if (cellChange.length) {
    sets.push(`sort_order = CASE WHEN ${cellChange.join(' OR ')} THEN 0 ELSE sort_order END`);
    vals.push(...cellVals);
  }
  if (!sets.length) return 0;
  sets.push(`updated_at = ${NOW_ISO_SQL}`);
  vals.push(id, userEmail);
  return db.transaction(() => {
    if (dropHint) dropHint();
    // Ein neuer Ort macht den Hinweis hinfällig: sein Beleg stammt vom alten.
    if (anchorTouched) {
      db.prepare(`DELETE FROM idee_check_hints WHERE idee_id = ?
                   AND idee_id IN (SELECT id FROM ideen WHERE user_email = ?
                                    AND (page_id IS NOT ? OR chapter_id IS NOT ?))`)
        .run(id, userEmail, fields.page_id === undefined ? null : fields.page_id, fields.chapter_id === undefined ? null : fields.chapter_id);
    }
    return db.prepare(`UPDATE ideen SET ${sets.join(', ')} WHERE id = ? AND user_email = ?`).run(...vals).changes;
  })();
}

/**
 * Manuelle Reihenfolge einer Board-Zelle (Bahn × Stufe) setzen: `ids` in
 * Anzeige-Reihenfolge bekommen `sort_order` 1..n. Ganz oder gar nicht — gehoert
 * eine ID nicht diesem User in diesem Buch, wird nichts geschrieben (`false`).
 * Welche Ideen eine Zelle bilden, entscheidet das Board; hier wird nur
 * sichergestellt, dass niemand fremde Zeilen umordnet. `updated_at` bleibt
 * stehen: Umsortieren aendert die Idee nicht.
 */
const reorderIdeen = db.transaction((bookId, userEmail, ids) => {
  const own = db.prepare('SELECT 1 FROM ideen WHERE id = ? AND book_id = ? AND user_email = ?');
  for (const id of ids) if (!own.get(id, bookId, userEmail)) return false;
  const upd = db.prepare('UPDATE ideen SET sort_order = ? WHERE id = ? AND user_email = ?');
  ids.forEach((id, i) => upd.run(i + 1, id, userEmail));
  return true;
});

/**
 * Dubletten zusammenführen: `sourceIds` gehen in `targetId` auf. Verknüpfungen
 * der Quellen wandern an das Ziel (eine schon vorhandene Kante bleibt einmal),
 * ebenso ihre Herkunft (`idea_sources`), `content` ersetzt den Text des Ziels (ohne: Text bleibt), danach fallen die
 * Quellen. Ort und Stufe des Ziels bleiben — wer anderes will, ändert danach.
 * Hat das Ziel keine Fälligkeit, übernimmt es die früheste der Quellen: ein
 * Termin einer Dublette fiele sonst still weg. Hat es keine Textstelle, uebernimmt
 * es die der aeltesten Quelle am selben Abschnitt.
 * Ganz oder gar nicht; → { ok } | { error_code }.
 *
 * Ein abgeschlossenes Ziel nimmt keine offene Quelle auf: die offene Pendenz
 * verschwände sonst in einer erledigten Idee.
 */
const mergeIdeen = db.transaction((targetId, sourceIds, userEmail, content = null) => {
  const own = db.prepare('SELECT id, book_id, status FROM ideen WHERE id = ? AND user_email = ?');
  const target = own.get(targetId, userEmail);
  if (!target) return { error_code: 'IDEE_NOT_FOUND' };
  const merged = [];
  for (const sid of sourceIds) {
    const r = own.get(sid, userEmail);
    if (!r) return { error_code: 'IDEE_NOT_FOUND' };
    if (r.book_id !== target.book_id) return { error_code: 'BOOK_MISMATCH' };
    merged.push(r);
  }
  if (!isOpenStatus(target.status) && merged.some(r => isOpenStatus(r.status))) {
    return { error_code: 'MERGE_TARGET_CLOSED' };
  }
  const ph = qMarks(sourceIds);
  for (const kind of IDEA_LINK_KINDS) {
    const col = LINK_TARGETS[kind].col;
    db.prepare(`
      INSERT OR IGNORE INTO idea_links (idea_id, target_kind, ${col})
      SELECT ?, target_kind, ${col} FROM idea_links WHERE target_kind = ? AND idea_id IN (${ph})
    `).run(targetId, kind, ...sourceIds);
  }
  // Herkunft zieht ganz ins Ziel um (Art, Befund-Schlüssel, Zeitpunkt): die
  // Idee trägt danach jede Herkunft ihrer Teile, und die Dubletten-Sperre
  // findet einen aufgegangenen Befund weiter (findIdeeBySource).
  db.prepare(`UPDATE idea_sources SET idea_id = ? WHERE idea_id IN (${ph})`).run(targetId, ...sourceIds);
  db.prepare(`UPDATE ideen SET due_date = (SELECT MIN(due_date) FROM ideen WHERE id IN (${ph}) AND user_email = ?)
               WHERE id = ? AND user_email = ? AND due_date IS NULL`).run(...sourceIds, userEmail, targetId, userEmail);
  const src = db.prepare(`SELECT s.passage_quote AS quote, s.passage_bid AS bid, s.passage_start AS start
                            FROM ideen s JOIN ideen t ON t.id = ? AND t.page_id = s.page_id AND t.passage_quote IS NULL
                           WHERE s.id IN (${ph}) AND s.user_email = ? AND s.passage_quote IS NOT NULL
                           ORDER BY s.created_at, s.id LIMIT 1`).get(targetId, ...sourceIds, userEmail);
  if (src) {
    db.prepare('UPDATE ideen SET passage_quote = ?, passage_bid = ?, passage_start = ? WHERE id = ? AND user_email = ?')
      .run(src.quote, src.bid, src.start, targetId, userEmail);
  }
  if (typeof content === 'string') {
    db.prepare(`UPDATE ideen SET content = ?, updated_at = ${NOW_ISO_SQL} WHERE id = ? AND user_email = ?`)
      .run(content, targetId, userEmail);
  } else {
    db.prepare(`UPDATE ideen SET updated_at = ${NOW_ISO_SQL} WHERE id = ? AND user_email = ?`).run(targetId, userEmail);
  }
  db.prepare(`DELETE FROM ideen WHERE id IN (${ph}) AND user_email = ?`).run(...sourceIds, userEmail);
  return { ok: true };
});

function deleteIdee(id, userEmail) {
  return db.prepare('DELETE FROM ideen WHERE id = ? AND user_email = ?').run(id, userEmail).changes;
}

module.exports = {
  LINK_TARGETS,
  attachLinks,
  getIdee,
  getIdeeOwned,
  listIdeenForScope,
  listBoardIdeen,
  openIdeenCounts,
  createIdee,
  findIdeeBySource,
  updateIdee,
  reorderIdeen,
  mergeIdeen,
  deleteIdee,
  addIdeaLink,
  removeIdeaLink,
  ideaLinksByTarget,
  ideasByChapterTree,
  listIdeaLinkTargets,
  attachIdeasTo,
};
