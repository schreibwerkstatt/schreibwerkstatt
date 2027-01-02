'use strict';
const { db } = require('../../../db/schema');
const { activeFigureSql } = require('../../../db/figures');
const { manualFieldSet } = require('../../../db/figures/fields');
const { openStatusSql } = require('../../../lib/ideen-status');
const { listFigureAges } = require('../../../db/figure-ages');
const { birthCandidates, resolveBirth } = require('../../../lib/figure-birth');
const { birthEventsForBook } = require('../../../lib/figure-years');
const { pageFindings } = require('../../../lib/lektorat-findings');
const { qMarks } = require('../../../lib/validate');
const { parseJsonCol, parseJsonArray } = require('../../../lib/json-col');

/**
 * Offene Ideen einer Seite + der umliegenden Kapitel (user-spezifisch).
 * Werden im Seiten-Chat als Kontext eingespielt. Kapitel-Ideen sind oft
 * relevanter fuer Folgeseiten als rein seitenspezifische Notizen — daher
 * mit-eingespielt. `scope` ('page'|'chapter') unterscheidet im Prompt-Output;
 * `id` + `status` tragen die Änderungs-Vorschläge des Chats (`ideen_aenderungen`,
 * lib/chat-idee-proposals.js#normalizeChatIdeeUpdates), `chapter_id` deren Anker.
 *
 * `chapterIds` = Kapitelpfad des Abschnitts (Wurzel..direktes Kapitel, aus
 * contentStore.bookOutline): dann zählen die Ideen ALLER Kapitel des Pfads — eine
 * Pendenz am Oberkapitel gilt für jeden Abschnitt darunter. `ancestor: true` an
 * Ideen eines übergeordneten Kapitels. Ohne Pfad (Gliederung nicht geladen) nur
 * das direkte Kapitel. Reihenfolge: Abschnitt, direktes Kapitel, dann nach oben.
 *
 * „Offen" heisst `offen` ODER `in_arbeit` (lib/ideen-status.js#openStatusSql) —
 * `erledigt` und `verworfen` fallen beide raus. Eine verworfene Idee als Absicht
 * des Autors vorzulegen waere die schlechtere Halluzinationsquelle von beiden:
 * das Modell schlaegt dann genau das vor, wogegen er sich entschieden hat.
 */
function getOpenIdeen(pageId, userEmail, { chapterIds = null } = {}) {
  if (!pageId || !userEmail) return [];
  const pageRows = db.prepare(`
    SELECT 'page' AS scope, i.id, i.content, i.status, i.created_at, NULL AS chapter_id
    FROM ideen i
    WHERE i.page_id = ? AND i.user_email = ? AND ${openStatusSql('i')}
    ORDER BY i.created_at ASC
  `).all(pageId, userEmail);
  const path = Array.isArray(chapterIds) ? chapterIds.filter(id => Number.isInteger(id)) : null;
  let chapterRows;
  if (path) {
    chapterRows = path.length ? db.prepare(`
      SELECT 'chapter' AS scope, i.id, i.content, i.status, i.created_at, i.chapter_id
      FROM ideen i
      WHERE i.chapter_id IN (${qMarks(path)}) AND i.user_email = ? AND ${openStatusSql('i')}
      ORDER BY i.created_at ASC
    `).all(...path, userEmail) : [];
    const depth = new Map(path.map((id, i) => [id, i]));
    const direct = path[path.length - 1];
    chapterRows = chapterRows
      .map(r => (r.chapter_id === direct ? r : { ...r, ancestor: true }))
      .sort((a, b) => depth.get(b.chapter_id) - depth.get(a.chapter_id));
  } else {
    chapterRows = db.prepare(`
      SELECT 'chapter' AS scope, i.id, i.content, i.status, i.created_at, i.chapter_id
      FROM ideen i
      JOIN pages p ON p.chapter_id = i.chapter_id
      WHERE p.page_id = ? AND i.user_email = ? AND ${openStatusSql('i')}
      ORDER BY i.created_at ASC
    `).all(pageId, userEmail);
  }
  return [...pageRows, ...chapterRows];
}

/**
 * Alle offenen Ideen eines Buchs (user-spezifisch) — der buchweite Ideen-Block des
 * Abschnitts-Chats (routes/jobs/chat/page-chat-kontext.js). Ort nur als ID
 * (page_id / chapter_id, beide NULL = Buch-Idee); Namen und Lesereihenfolge löst
 * der Aufrufer über die Gliederung auf.
 */
function getOpenBookIdeen(bookId, userEmail) {
  if (!bookId || !userEmail) return [];
  return db.prepare(`
    SELECT i.id, i.content, i.status, i.page_id, i.chapter_id
    FROM ideen i
    WHERE i.book_id = ? AND i.user_email = ? AND ${openStatusSql('i')}
    ORDER BY i.sort_order, i.created_at, i.id
  `).all(bookId, userEmail);
}

/**
 * Aktive Szenen eines Buchs (Komplettanalyse) mit den IDs ihrer Figuren — der Block
 * «frühere Szenen» des Abschnitts-Chats (routes/jobs/chat/page-chat-kontext.js).
 * Ort nur als ID; Namen und Reihenfolge löst der Aufrufer über die Gliederung auf.
 */
function getSzenenMitFiguren(bookId, userEmail) {
  if (!bookId || !userEmail) return [];
  const rows = db.prepare(`
    SELECT fs.id, fs.titel, fs.chapter_id, fs.page_id, GROUP_CONCAT(sf.figure_id) AS figure_ids
    FROM figure_scenes fs
    LEFT JOIN scene_figures sf ON sf.scene_id = fs.id
    WHERE fs.book_id = ? AND fs.user_email = ? AND fs.stale = 0
    GROUP BY fs.id
    ORDER BY fs.sort_order, fs.id
  `).all(bookId, userEmail);
  return rows.map(r => ({
    ...r,
    figure_ids: r.figure_ids ? String(r.figure_ids).split(',').map(Number) : [],
  }));
}

/**
 * Letztes Lektorat einer Seite (user-spezifisch). Wird im Seiten-Chat als
 * Kontext eingespielt, damit die KI auf bereits gefundene Beanstandungen Bezug
 * nehmen kann ohne sie neu zu erfinden.
 *
 * `fehler` sind nur die OFFENEN Befunde (lib/lektorat-findings.js#pageFindings,
 * dieselbe Regel wie Heatmap und Fassungs-Kennzahl); übernommene stehen schon im
 * Text und fallen weg, `fehler_uebernommen` zählt sie. Auf Prod waren über 80 %
 * der Befunde übernommen — der Chat las sonst fast nur erledigte Fehler, oft mehr
 * Zeichen als den Abschnitt selbst.
 */
function getLatestPageCheck(pageId, userEmail) {
  if (!pageId || !userEmail) return null;
  const row = db.prepare(`
    SELECT id, checked_at, error_count, errors_json, applied_errors_json, szenen_json, stilanalyse, fazit, model
    FROM page_checks
    WHERE page_id = ? AND user_email = ?
    ORDER BY checked_at DESC, id DESC LIMIT 1
  `).get(pageId, userEmail);
  if (!row) return null;
  const appliedRows = db.prepare(`
    SELECT id, checked_at, saved_at, applied_errors_json
    FROM page_checks
    WHERE page_id = ? AND user_email = ? AND applied_errors_json IS NOT NULL
    ORDER BY checked_at ASC, id ASC
  `).all(pageId, userEmail);
  const { open: fehler, all } = pageFindings(row, appliedRows);
  // Szenen-Bewertungen (titel/wertung/kommentar): die Kritik, über die der Autor
  // im Abschnitts-Chat am häufigsten spricht.
  const szenen = parseJsonArray(row.szenen_json);
  return {
    checked_at: row.checked_at,
    error_count: row.error_count,
    fehler,
    fehler_uebernommen: all.length - fehler.length,
    szenen,
    stilanalyse: row.stilanalyse || null,
    fazit: row.fazit || null,
    model: row.model || null,
  };
}

/** Letzte Buchbewertung für ein Buch (user-spezifisch) aus der DB. */
function getLatestReview(bookId, userEmail) {
  const row = db.prepare(`
    SELECT review_json FROM book_reviews
    WHERE book_id = ? AND user_email = ?
    ORDER BY reviewed_at DESC LIMIT 1
  `).get(bookId, userEmail);
  if (!row) return null;
  return parseJsonCol(row.review_json);
}

// Innenleben einer Figur für die Chat-Prompts (prompts/figuren-block.js): nur gefüllte
// Felder. Hat der Autor die Entwicklung selbst geschrieben, gilt sein Text statt des Bogens.
function _innenleben(r) {
  const arc = parseJsonCol(r.arc);
  const bogen = arc && typeof arc === 'object' && arc.typ !== 'statisch' && !manualFieldSet(r).has('entwicklung')
    ? arc : r.entwicklung;
  const zitate = parseJsonArray(r.schluesselzitate);
  const out = {
    ...(r.motivation ? { motivation: r.motivation } : {}),
    ...(r.konflikt ? { konflikt: r.konflikt } : {}),
    ...(r.hintergrund ? { vorgeschichte: r.hintergrund } : {}),
    ...(bogen ? { bogen } : {}),
    ...(zitate?.length ? { zitate } : {}),
  };
  return Object.keys(out).length ? { innenleben: out } : {};
}

/** Alle AKTIVEN Figuren eines Buchs (user-spezifisch) als kompaktes Objekt-Array —
 *  der Figuren-Kontext von Abschnitts-, Buch- und Plot-Chat sowie Rückblick.
 *  Ausgemusterte Figuren (`stale = 1`, «nicht mehr im Text») fallen samt ihren
 *  Ereignissen, Beziehungen (beide Enden), Schauplätzen und Szenen heraus
 *  (SSoT db/figures/active.js#activeFigureSql); ebenso ausgemusterte Schauplätze
 *  und Szenen selbst.
 *  chapterId (optional, Number): filtert auf Figuren/Orte/Szenen, die in
 *  diesem Kapitel auftreten. Übergabe per stabiler chapter_id (nicht Name) —
 *  Snapshot-Spalten existieren nicht mehr, alle Anzeige-Werte werden zur
 *  Lese-Zeit aus chapters JOIN'd. */
function getFiguren(bookId, userEmail, chapterId = null) {
  const figParams = chapterId != null ? [bookId, userEmail, chapterId] : [bookId, userEmail];
  const rows = db.prepare(`
    SELECT f.id AS db_id, f.fig_id, f.name, f.kurzname, f.typ, f.beschreibung, f.beruf, f.geschlecht, f.geburtstag,
           f.verstorben, f.todestag,
           f.motivation, f.konflikt, f.hintergrund, f.entwicklung, f.arc, f.schluesselzitate,
           f.manually_edited, f.manual_fields,
           GROUP_CONCAT(DISTINCT ft.tag) AS tags,
           GROUP_CONCAT(DISTINCT c.chapter_name) AS kapitel
    FROM figures f
    LEFT JOIN figure_tags        ft ON ft.figure_id = f.id
    LEFT JOIN figure_appearances fa ON fa.figure_id = f.id
    LEFT JOIN chapters           c  ON c.chapter_id = fa.chapter_id
    WHERE f.book_id = ? AND f.user_email = ? AND ${activeFigureSql('f')}
    ${chapterId != null ? 'AND EXISTS (SELECT 1 FROM figure_appearances fa2 WHERE fa2.figure_id = f.id AND fa2.chapter_id = ?)' : ''}
    GROUP BY f.id
    ORDER BY f.sort_order
  `).all(...figParams);

  const evtRows = db.prepare(`
    SELECT f.fig_id, fe.datum, fe.ereignis, fe.bedeutung, fe.typ,
           c.chapter_name AS kapitel
    FROM figure_events fe
    JOIN figures f ON f.id = fe.figure_id
    LEFT JOIN chapters c ON c.chapter_id = fe.chapter_id
    WHERE f.book_id = ? AND f.user_email = ? AND ${activeFigureSql('f')}
    ORDER BY fe.sort_order
  `).all(bookId, userEmail);
  const eventsByFigId = {};
  for (const e of evtRows) {
    if (!eventsByFigId[e.fig_id]) eventsByFigId[e.fig_id] = [];
    eventsByFigId[e.fig_id].push({
      datum: e.datum, ereignis: e.ereignis,
      ...(e.bedeutung ? { bedeutung: e.bedeutung } : {}),
      typ: e.typ,
      ...(e.kapitel  ? { kapitel: e.kapitel }     : {}),
    });
  }

  const relRows = db.prepare(`
    SELECT ff.fig_id AS from_fig_id, ft.fig_id AS to_fig_id,
           r.typ, r.beschreibung, r.machtverhaltnis, r.naehe
    FROM figure_relations r
    JOIN figures ff ON ff.id = r.from_fig_id
    JOIN figures ft ON ft.id = r.to_fig_id
    WHERE r.book_id = ? AND r.user_email = ? AND ${activeFigureSql('ff')} AND ${activeFigureSql('ft')}
  `).all(bookId, userEmail);
  const relsByFigId = {};
  for (const r of relRows) {
    const entry = {
      typ: r.typ,
      ...(r.beschreibung    ? { beschreibung: r.beschreibung }       : {}),
      ...(r.machtverhaltnis != null ? { machtverhaltnis: r.machtverhaltnis } : {}),
      ...(r.naehe != null ? { naehe: r.naehe } : {}),
    };
    if (!relsByFigId[r.from_fig_id]) relsByFigId[r.from_fig_id] = [];
    relsByFigId[r.from_fig_id].push({ mit: r.to_fig_id, ...entry });
    if (!relsByFigId[r.to_fig_id]) relsByFigId[r.to_fig_id] = [];
    relsByFigId[r.to_fig_id].push({ mit: r.from_fig_id, ...entry });
  }

  const locParams = chapterId != null ? [chapterId, bookId, userEmail] : [bookId, userEmail];
  const locRows = db.prepare(chapterId != null ? `
    SELECT f.fig_id, l.name, l.typ, l.beschreibung, l.stimmung
    FROM location_figures lf
    JOIN figures f ON f.id = lf.figure_id
    JOIN locations l ON l.id = lf.location_id
    JOIN location_chapters lc ON lc.location_id = l.id AND lc.chapter_id = ?
    WHERE l.book_id = ? AND l.user_email = ? AND l.stale = 0 AND ${activeFigureSql('f')}
    ORDER BY l.sort_order
  ` : `
    SELECT f.fig_id, l.name, l.typ, l.beschreibung, l.stimmung
    FROM location_figures lf
    JOIN figures f ON f.id = lf.figure_id
    JOIN locations l ON l.id = lf.location_id
    WHERE l.book_id = ? AND l.user_email = ? AND l.stale = 0 AND ${activeFigureSql('f')}
    ORDER BY l.sort_order
  `).all(...locParams);
  const locsByFigId = {};
  for (const l of locRows) {
    if (!locsByFigId[l.fig_id]) locsByFigId[l.fig_id] = [];
    locsByFigId[l.fig_id].push({
      name: l.name,
      ...(l.typ         ? { typ:         l.typ         } : {}),
      ...(l.beschreibung? { beschreibung: l.beschreibung} : {}),
      ...(l.stimmung    ? { stimmung:     l.stimmung    } : {}),
    });
  }

  const sceneParams = chapterId != null ? [bookId, userEmail, chapterId] : [bookId, userEmail];
  const sceneRows = db.prepare(chapterId != null ? `
    SELECT f.fig_id, fs.titel, c.chapter_name AS kapitel, fs.wertung, fs.kommentar
    FROM scene_figures sf
    JOIN figures f ON f.id = sf.figure_id
    JOIN figure_scenes fs ON fs.id = sf.scene_id
    LEFT JOIN chapters c ON c.chapter_id = fs.chapter_id
    WHERE fs.book_id = ? AND fs.user_email = ? AND fs.chapter_id = ? AND fs.stale = 0 AND ${activeFigureSql('f')}
    ORDER BY fs.sort_order
  ` : `
    SELECT f.fig_id, fs.titel, c.chapter_name AS kapitel, fs.wertung, fs.kommentar
    FROM scene_figures sf
    JOIN figures f ON f.id = sf.figure_id
    JOIN figure_scenes fs ON fs.id = sf.scene_id
    LEFT JOIN chapters c ON c.chapter_id = fs.chapter_id
    WHERE fs.book_id = ? AND fs.user_email = ? AND fs.stale = 0 AND ${activeFigureSql('f')}
    ORDER BY fs.sort_order
  `).all(...sceneParams);
  const scenesByFigId = {};
  for (const s of sceneRows) {
    if (!scenesByFigId[s.fig_id]) scenesByFigId[s.fig_id] = [];
    scenesByFigId[s.fig_id].push({
      titel: s.titel,
      ...(s.kapitel   ? { kapitel:   s.kapitel   } : {}),
      ...(s.wertung  != null ? { wertung:  s.wertung  } : {}),
      ...(s.kommentar ? { kommentar: s.kommentar } : {}),
    });
  }

  // Geburtsjahr nach derselben Vorrangregel wie `get_figure_age` (lib/figure-birth.js).
  // Ohne Jahrgang rechnet kein Chat ein Alter («wann wird X eingeschult?»), und ein
  // Widerspruch zwischen Steckbrief, Geburts-Ereignis und Alters-Index ist genau der
  // Befund, den eine solche Frage sucht.
  const indexById = new Map(listFigureAges(bookId, userEmail).map(a => [a.fig_id, a]));
  const birthEvents = birthEventsForBook(bookId, userEmail);
  const birthById = new Map();
  for (const r of rows) {
    const { birth, widerspruch } = resolveBirth(birthCandidates(bookId, userEmail,
      { id: r.db_id, geburtstag: r.geburtstag }, indexById.get(r.fig_id) ?? null, birthEvents));
    if (!birth) continue;
    birthById.set(r.db_id, {
      geburtsjahr: birth.y, geburtsjahr_quelle: birth.quelle,
      ...(widerspruch ? { geburtsjahr_widerspruch: widerspruch } : {}),
    });
  }

  return rows.map(r => ({
    id: r.fig_id, name: r.name, kurzname: r.kurzname, typ: r.typ,
    beschreibung: r.beschreibung, beruf: r.beruf, geschlecht: r.geschlecht,
    ...(r.geburtstag ? { geburtstag: r.geburtstag } : {}),
    ...birthById.get(r.db_id),
    ...(r.verstorben ? { verstorben: r.todestag || true } : {}),
    eigenschaften: r.tags ? r.tags.split(',') : [],
    kapitel: r.kapitel ? r.kapitel.split(',') : [],
    ..._innenleben(r),
    ...(eventsByFigId[r.fig_id]?.length  ? { lebensereignisse: eventsByFigId[r.fig_id]  } : {}),
    ...(relsByFigId[r.fig_id]?.length    ? { beziehungen:      relsByFigId[r.fig_id]    } : {}),
    ...(locsByFigId[r.fig_id]?.length    ? { schauplätze:      locsByFigId[r.fig_id]    } : {}),
    ...(scenesByFigId[r.fig_id]?.length  ? { szenen:           scenesByFigId[r.fig_id]  } : {}),
  }));
}

/**
 * Namen aller aktiven Figuren eines Buchs samt Kapitel-Zuordnung — schlank, für
 * den Namensabgleich des Abschnitts-Chats (routes/jobs/chat/page-chat-figuren.js).
 * `chapter_ids` kommen aus figure_appearances; Namen und Reihenfolge der Kapitel
 * löst der Aufrufer über die Gliederung (content-store) auf.
 */
function getFigurenNamen(bookId, userEmail) {
  const rows = db.prepare(`
    SELECT f.id, f.fig_id, f.name, f.kurzname, f.weitere_namen, f.namenlos, f.typ, f.erste_erwaehnung,
           GROUP_CONCAT(DISTINCT fa.chapter_id) AS chapter_ids
    FROM figures f
    LEFT JOIN figure_appearances fa ON fa.figure_id = f.id
    WHERE f.book_id = ? AND f.user_email = ? AND ${activeFigureSql('f')}
    GROUP BY f.id
    ORDER BY f.sort_order
  `).all(bookId, userEmail);
  return rows.map(r => ({
    ...r,
    chapter_ids: r.chapter_ids ? String(r.chapter_ids).split(',').map(Number) : [],
  }));
}

/**
 * Konversationshistorie einer Session als Messages-Array für die KI.
 * Fasst aufeinanderfolgende Messages derselben Rolle zusammen, damit die
 * user/assistant-Alternation strikt bleibt (LM-Studio-Chat-Templates werfen
 * sonst eine Jinja-Exception). Das passiert z.B. nach einem abgebrochenen
 * Job, der eine User-Message ohne Antwort in der DB hinterlassen hat.
 *
 * `annotate(row)` (optional) hängt an eine Nachricht einen Zusatz an — der
 * Seiten-Chat gibt so die früheren `vorschlaege` samt Status mit (die Zeile trägt
 * `role`, `content`, `vorschlaege` und `context_info` als JSON-String; der Buch-Chat
 * hängt so die validierten Belege früherer Antworten an, siehe
 * routes/jobs/agentic-chat.js#buildAgenticHistory). Ohne `annotate` ist die
 * Historie reiner Gesprächstext.
 *
 * `sanitize(row)` (optional) bearbeitet den gespeicherten Text, BEVOR der Zusatz
 * angehängt wird — der Buch-Chat entfernt so ein Beleg-Echo aus einer Antwort
 * (lib/chat-history-note.js), ohne den Verlaufs-Hinweis selbst anzufassen.
 *
 * Abgelöste Runden fallen weg: trägt eine Frage `context_info.supersedes` (ID einer
 * Antwort derselben Session — «Frage erneut stellen» nach einem Deckel-Abbruch), sieht
 * das Modell diese Antwort und die Frage(n) direkt davor nicht mehr. Im UI bleiben
 * sie stehen; dem Modell stünde sonst die abgebrochene Antwort als Vorlage im Verlauf.
 */
function buildChatMessageHistory(sessionId, { annotate = null, sanitize = null } = {}) {
  const all = db.prepare(`
    SELECT id, role, content, vorschlaege, context_info FROM chat_messages
    WHERE session_id = ? ORDER BY created_at ASC, id ASC
  `).all(sessionId);
  const rows = _dropSupersededRounds(all);
  const out = [];
  for (const r of rows) {
    const base = sanitize ? sanitize(r) : r.content;
    const extra = annotate ? annotate(r) : '';
    const content = extra ? `${base}\n\n${extra}` : base;
    const last = out[out.length - 1];
    if (last && last.role === r.role) {
      last.content += '\n\n' + content;
    } else {
      out.push({ role: r.role, content });
    }
  }
  return out;
}

// Antwort-IDs, die eine spätere Frage per `context_info.supersedes` ablöst.
function _supersededIds(rows) {
  const ids = new Set();
  for (const r of rows) {
    if (r.role !== 'user' || !r.context_info || !r.context_info.includes('supersedes')) continue;
    try {
      const id = JSON.parse(r.context_info)?.supersedes;
      if (Number.isInteger(id)) ids.add(id);
    } catch { /* kaputtes JSON: nichts ablösen */ }
  }
  return ids;
}

// Abgelöste Antworten samt der Fragen seit der vorigen Antwort entfernen.
function _dropSupersededRounds(rows) {
  const superseded = _supersededIds(rows);
  if (!superseded.size) return rows;
  const out = [];
  let roundStart = 0; // Index in `out`, ab dem die Fragen der laufenden Runde stehen
  for (const r of rows) {
    if (r.role === 'assistant' && superseded.has(r.id)) {
      out.length = roundStart;
      continue;
    }
    out.push(r);
    if (r.role === 'assistant') roundStart = out.length;
  }
  return out;
}

// Offene Fragen gelten nur, solange sie frisch sind: eine Stunde nach der letzten
// unbeantworteten Frage ist ein neuer Anlauf meist ein neues Thema.
const OPEN_QUESTION_MAX_AGE_MS = 60 * 60 * 1000;
const OPEN_QUESTION_SCAN = 12;

// Zeitstempel einer Chat-Nachricht → ms. Die App schreibt ISO mit Zone; die
// SQLite-Form ohne Zone (`YYYY-MM-DD HH:MM:SS`, datetime('now')) ist UTC.
function _msgTsMs(s) {
  const t = String(s || '');
  return Date.parse(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(t) ? `${t.replace(' ', 'T')}Z` : t);
}

/**
 * Fragen ohne Antwort direkt vor der aktuellen (= letzten) Nachricht einer Session,
 * älteste zuerst — nur die, die höchstens `maxAgeMs` vor der aktuellen gestellt
 * wurden. Leer, wenn die letzte Nachricht keine Frage ist.
 */
function openQuestions(sessionId, { maxAgeMs = OPEN_QUESTION_MAX_AGE_MS } = {}) {
  const rows = db.prepare(`
    SELECT role, content, created_at FROM chat_messages
    WHERE session_id = ? ORDER BY created_at DESC, id DESC LIMIT ?
  `).all(sessionId, OPEN_QUESTION_SCAN);
  if (!rows.length || rows[0].role !== 'user') return [];
  const ref = _msgTsMs(rows[0].created_at);
  const out = [];
  for (const r of rows.slice(1)) {
    if (r.role !== 'user') break;
    const t = _msgTsMs(r.created_at);
    if (Number.isFinite(ref) && Number.isFinite(t) && ref - t > maxAgeMs) break;
    out.unshift(String(r.content ?? ''));
  }
  return out;
}

/**
 * Trennt die aktuelle Frage vom Verlauf, den `buildChatMessageHistory` (bzw.
 * `buildAgenticHistory`) liefert — die Frage ist zu dem Zeitpunkt schon gespeichert
 * und steht am Ende; unbeantwortete Fragen davor hat die Rollen-Zusammenfassung mit
 * ihr zu EINER User-Nachricht verschmolzen. Diese fällt aus `history` ganz heraus
 * (`history` endet mit einer Antwort); die offenen Fragen kommen frisch aus der DB
 * (`openQuestions`, nur jünger als eine Stunde) und werden mit `formatTurn`
 * (prompts/chat-pending-turn.js#buildPendingTurn) gekennzeichnet vor die aktuelle
 * gestellt. Eine wortgleich erneut getippte Frage steht nur einmal drin.
 *
 * Hat der Autor die aktuelle Nachricht ausdrücklich als Nachtrag in einen laufenden
 * Lauf geschickt (`context_info.nachtrag`, chat/shared.js#_handleChatPost), bekommt
 * `formatTurn` `{ nachtrag: true }` — dann sind beide Fragen zu beantworten.
 *
 * @param {{ sessionId?: number, open?: string[], nachtrag?: boolean, formatTurn?: (pending: string[], message: string, opts: { nachtrag: boolean }) => string }} opts
 *   `open`/`nachtrag` statt `sessionId`: die offenen Fragen direkt (Tests).
 * @returns {{ history: Array, turn: string, text: string }}
 *   `turn` geht ans Modell; `text` ist der Klartext ohne Kennzeichnung (Suche,
 *   Figurenabgleich, Sitzungstitel).
 */
function splitCurrentTurn(history, message, { sessionId = null, open = null, nachtrag = null, formatTurn = null } = {}) {
  const rest = history.at(-1)?.role === 'user' ? history.slice(0, -1) : history;
  const msg = String(message ?? '');
  const list = open ?? (sessionId != null ? openQuestions(sessionId) : []);
  const pending = [];
  for (const o of list) {
    const t = String(o ?? '').trim();
    if (t && t !== msg.trim() && !pending.includes(t)) pending.push(t);
  }
  if (!pending.length) return { history: rest, turn: msg, text: msg };
  const text = [...pending, msg].join('\n\n');
  const isNachtrag = nachtrag ?? (sessionId != null ? currentIsNachtrag(sessionId) : false);
  return { history: rest, turn: formatTurn ? formatTurn(pending, msg, { nachtrag: isNachtrag }) : text, text };
}

/** Wurde die letzte Nachricht der Session als Nachtrag in einen laufenden Lauf
 *  geschickt? (`context_info.nachtrag`, gesetzt in chat/shared.js#_handleChatPost) */
function currentIsNachtrag(sessionId) {
  const row = db.prepare(`
    SELECT role, context_info FROM chat_messages
    WHERE session_id = ? ORDER BY created_at DESC, id DESC LIMIT 1
  `).get(sessionId);
  return row?.role === 'user' && parseJsonCol(row.context_info)?.nachtrag === true;
}

module.exports = { getOpenIdeen, getOpenBookIdeen, getSzenenMitFiguren, getLatestReview, getLatestPageCheck, getFiguren, getFigurenNamen, buildChatMessageHistory, splitCurrentTurn, openQuestions };
