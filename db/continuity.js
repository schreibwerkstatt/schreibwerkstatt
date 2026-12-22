'use strict';
// Kontinuitaetspruefung + Faktencheck: eine Zeile pro Issue
// (`continuity_issues`) plus Bruecken-Tabellen fuer Figuren-/Kapitel-Referenzen.
// Vorbild: figure_scenes mit scene_figures/scene_locations.
//
// Triage-Status (`resolved` = behoben, `dismissed` = kein Fehler) lebt an der Issue-
// Zeile, jeder Lauf legt aber frische Zeilen an. Damit „kein Fehler" einen neuen Lauf
// (auch den Nacht-Cron) übersteht, übernimmt das Speichern ihn von früheren,
// wiedererkannten Befunden (lib/continuity-carryover.js); „erledigt" nicht — ein
// wiedergefundener Befund ist nicht behoben. Alte Checks bleiben dafür stehen;
// angezeigt wird nur der neueste.
//
// Verworfene Befunde (`discard_reason` gesetzt): was die Pipeline selbst aussortiert hat
// (Entwarnung des Modells, erfundenes Zitat, Verify-Urteil) wird mit Grund gespeichert
// statt still zu verschwinden. Sie tragen dismissed = 1, damit jeder Leser offener
// Befunde sie schon über das bestehende Flag auslässt; getLatestContinuityCheck liefert
// sie getrennt (`discarded`), und die Triage-Übernahme sieht sie nicht — ein Pipeline-
// Verwurf ist keine Entscheidung des Autors. „Doch ein Fehler" = dismissed aufheben.

const DISCARD_REASONS = ['entwarnung', 'zitat', 'verify'];
const DISCARD_DETAIL_MAX = 500;

const { db } = require('./connection');
// Prepared Statements dieses Moduls sitzen auf migrierten Spalten — die
// Migrationen muessen vor dem Anlegen gelaufen sein.
require('./migrations');
const { NOW_ISO_SQL } = require('./now');
const { toRefString: _toRefString, chapterIdByName } = require('./write-helpers');
const { carryOverStatus, unmatchedPrior } = require('../lib/continuity-carryover');

/** SQL-Ausdruck: Bezugspunkt für «seit der Prüfung bearbeitet» eines Befunds (Alias
 *  `ci`): das letzte Nachprüf-Urteil, sonst der Check (`checkedAt` = SQL-Platzhalter für
 *  `continuity_checks.checked_at`) — ausser bei Faktencheck-Befunden, die später an den
 *  Check angehängt werden (saveFaktencheckIssues): für sie zählt ihr eigener
 *  Schreibzeitpunkt, sonst gälte jede Bearbeitung zwischen Check und Faktencheck als
 *  Änderung nach dem Befund. */
function issueBaselineSql(checkedAt) {
  return `COALESCE(ci.recheck_at, CASE WHEN ci.typ = 'faktenfehler' THEN ci.updated_at ELSE ${checkedAt} END)`;
}

/** SQL-Ausdruck: wurde eine der beiden verankerten Stellen (Aliase `pa`/`pb` auf
 *  `pages`) nach `baseline` (issueBaselineSql) gespeichert? Geteilt von der
 *  Kontinuitäts-Karte (getLatestContinuityCheck) und dem Chat-Werkzeug
 *  list_continuity_issues (db/book-chat/timeline.js) — ein Vergleich, eine Stelle. */
function issuePagesChangedSql(baseline) {
  return `(COALESCE(pa.local_updated_at, pa.updated_at) > ${baseline}
             OR COALESCE(pb.local_updated_at, pb.updated_at) > ${baseline})`;
}
const { pageChapters } = require('./content-names');

const _insContinuityCheck = db.prepare(
  `INSERT INTO continuity_checks (book_id, user_email, checked_at, summary, model)
   VALUES (?, ?, ${NOW_ISO_SQL}, ?, ?)`
);
const _insContinuityIssue = db.prepare(
  `INSERT INTO continuity_issues
   (check_id, book_id, user_email, schwere, typ, beschreibung, stelle_a, stelle_b, empfehlung, quelle,
    page_a_id, page_b_id, resolved, resolved_at, dismissed, dismissed_at, discard_reason, discard_detail,
    sort_order, updated_at)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${NOW_ISO_SQL})`
);
const _insContinuityIssueFig = db.prepare(
  `INSERT INTO continuity_issue_figures (issue_id, figure_id, figur_name, sort_order) VALUES (?, ?, ?, ?)`
);
const _insContinuityIssueCh = db.prepare(
  `INSERT INTO continuity_issue_chapters (issue_id, chapter_id, sort_order) VALUES (?, ?, ?)`
);
// Mitgeführter Befund („nicht mehr gemeldet"): Kopie der offenen Zeile des Vorlaufs samt
// Nachprüf-Urteil; `missing_since` bleibt vom ersten Lauf ohne Meldung stehen.
const _copyMissingIssue = db.prepare(
  `INSERT INTO continuity_issues
   (check_id, book_id, user_email, schwere, typ, beschreibung, stelle_a, stelle_b, empfehlung, quelle,
    page_a_id, page_b_id, resolved, dismissed, recheck_verdict, recheck_reason, recheck_beleg, recheck_at,
    missing_since, sort_order, updated_at)
   SELECT ?, book_id, user_email, schwere, typ, beschreibung, stelle_a, stelle_b, empfehlung, quelle,
          page_a_id, page_b_id, 0, 0, recheck_verdict, recheck_reason, recheck_beleg, recheck_at,
          COALESCE(missing_since, ${NOW_ISO_SQL}), ?, ${NOW_ISO_SQL}
     FROM continuity_issues WHERE id = ?`
);
const _copyMissingIssueFigs = db.prepare(
  `INSERT INTO continuity_issue_figures (issue_id, figure_id, figur_name, sort_order)
   SELECT ?, figure_id, figur_name, sort_order FROM continuity_issue_figures WHERE issue_id = ?`
);
const _copyMissingIssueChs = db.prepare(
  `INSERT INTO continuity_issue_chapters (issue_id, chapter_id, sort_order)
   SELECT ?, chapter_id, sort_order FROM continuity_issue_chapters WHERE issue_id = ?`
);

// Figuren-/Kapitelnamen eines KI-Befunds auflösen (dedupliziert, Reihenfolge bleibt).
// figIdToRowId: TEXT-fig_id → INTEGER figures.id.
// anchorChapters: page_id → { chapter_id, chapter_name } der verankerten Abschnitte.
// Verankerte Abschnitte geben ihr Kapitel vor; sind ALLE Stellen verankert, gilt
// nur das, nicht der KI-Name — das Modell lässt `kapitel` oft leer oder hält einen
// Abschnitt für das gleichnamige Kapitel.
function _resolveRefs(it, figNameToId, figIdToRowId, chNameToId, anchorChapters = null) {
  const figs = [];
  const seenFig = new Set();
  for (const name of (Array.isArray(it.figuren) ? it.figuren.map(_toRefString).filter(Boolean) : [])) {
    const fid = figNameToId?.[name] || null;
    const key = (fid || '') + '|' + name;
    if (seenFig.has(key)) continue;
    seenFig.add(key);
    figs.push({ name, fid, rowId: fid ? (figIdToRowId[fid] ?? null) : null });
  }
  const chs = [];
  const seenCh = new Set();
  for (const pid of [it.page_a_id, it.page_b_id]) {
    const pc = pid != null ? anchorChapters?.get(pid) : null;
    if (!pc || seenCh.has(pc.chapter_id + '|')) continue;
    seenCh.add(pc.chapter_id + '|');
    chs.push({ name: pc.chapter_name, cid: pc.chapter_id });
  }
  // Server-seitig erzeugte Befunde (Faktencheck) bringen ihre Kapitel schon als
  // IDs mit — die gelten wie Anker; ein Name-Rueckweg verloere gleichnamige Kapitel.
  if (Array.isArray(it.chapter_refs)) {
    for (const r of it.chapter_refs) {
      if (!Number.isInteger(r?.chapter_id) || seenCh.has(r.chapter_id + '|')) continue;
      seenCh.add(r.chapter_id + '|');
      chs.push({ name: r.chapter_name || '', cid: r.chapter_id });
    }
    return _refsOut(figs, chs);
  }
  // KI-Namen nur, solange eine vorhandene Stelle unverankert ist — deren Kapitel
  // kennt sonst niemand. Sind alle Stellen verankert, entscheiden nur die Anker.
  const allAnchored = chs.length > 0 && [[it.stelle_a, it.page_a_id], [it.stelle_b, it.page_b_id]]
    .every(([st, pid]) => !_toRefString(st) || anchorChapters?.has(pid));
  const kiNames = allAnchored ? [] : (Array.isArray(it.kapitel) ? it.kapitel.map(_toRefString).filter(Boolean) : []);
  for (const name of kiNames) {
    const cid = chapterIdByName(chNameToId, name);
    const key = (cid ?? '') + '|' + name;
    if (seenCh.has(key)) continue;
    seenCh.add(key);
    chs.push({ name, cid });
  }
  return _refsOut(figs, chs);
}

function _refsOut(figs, chs) {
  return {
    figs, chs,
    figuren: figs.map(f => f.name),
    fig_ids: figs.filter(f => f.fid).map(f => f.fid),
    kapitel: chs.map(c => c.name),
    chapter_ids: chs.filter(c => c.cid != null).map(c => c.cid),
  };
}

// Eine Issue-Zeile + Figuren-/Kapitel-Bridges anlegen und die Frontend-Normalform
// zurückgeben. Geteilt von saveContinuityCheck (Voll-Check) und saveFaktencheckIssues
// (Anhang an bestehenden Check). `status` = übernommener Triage-Status oder null
// (carryOverStatus vererbt nur `dismissed`); `discard` = { reason, detail } eines
// Pipeline-Verwurfs (dann immer dismissed, nie übernommen).
function _persistOneContinuityIssue(cid, bookIdInt, email, it, refs, status, sortIndex, discard = null) {
  const discardReason = discard && DISCARD_REASONS.includes(discard.reason) ? discard.reason : null;
  const discardDetail = discardReason && discard.detail
    ? String(discard.detail).replace(/\s+/g, ' ').trim().slice(0, DISCARD_DETAIL_MAX) || null
    : null;
  const resolved = !discardReason && !!status?.resolved;
  const dismissed = !!discardReason || !!status?.dismissed;
  const dismissedAt = discardReason ? new Date().toISOString() : (status?.dismissed_at || null);
  const { lastInsertRowid: issueId } = _insContinuityIssue.run(
    cid, bookIdInt, email,
    it.schwere || null, it.typ || null, it.beschreibung || null,
    it.stelle_a || null, it.stelle_b || null, it.empfehlung || null,
    it.quelle || null,
    it.page_a_id ?? null, it.page_b_id ?? null,
    resolved ? 1 : 0, resolved ? (status.resolved_at || null) : null,
    dismissed ? 1 : 0, dismissed ? dismissedAt : null,
    discardReason, discardDetail,
    sortIndex,
  );
  refs.figs.forEach((f, j) => _insContinuityIssueFig.run(issueId, f.rowId, f.name, j));
  refs.chs.forEach((c, j) => { if (c.cid != null) _insContinuityIssueCh.run(issueId, c.cid, j); });
  return {
    id: issueId,
    ...(discardReason
      ? { resolved: false, dismissed: false, discarded: true, discard_reason: discardReason, discard_detail: discardDetail }
      : { resolved, dismissed }),
    schwere: it.schwere || null, typ: it.typ || null,
    beschreibung: it.beschreibung || null,
    stelle_a: it.stelle_a || null, stelle_b: it.stelle_b || null,
    empfehlung: it.empfehlung || null,
    quelle: it.quelle || null,
    page_a_id: it.page_a_id ?? null, page_b_id: it.page_b_id ?? null,
    figuren: refs.figuren, fig_ids: refs.fig_ids,
    kapitel: refs.kapitel, chapter_ids: refs.chapter_ids,
  };
}

function _figIdToRowIdMap(bookIdInt, email) {
  // continuity_issue_figures.figure_id ist INTEGER (figures.id) seit Mig 73 —
  // figNameToId liefert TEXT-fig_id, zusaetzlicher Lookup TEXT → INT.
  const figRows = db.prepare(
    'SELECT id, fig_id FROM figures WHERE book_id = ? AND user_email IS ?'
  ).all(bookIdInt, email);
  return Object.fromEntries(figRows.map(r => [r.fig_id, r.id]));
}

// Wie viele frühere Checks die Wiedererkennung durchsucht. Ein Fehlalarm, der über so
// viele Läufe nie wieder auftauchte, ist kein Kandidat mehr; der Deckel hält das
// Speichern bei einem Buch mit Nacht-Cron über Monate billig.
const PRIOR_CHECKS_LIMIT = 20;

/** Befunde der letzten PRIOR_CHECKS_LIMIT Checks dieses Buchs, ALLE Triage-Status (auch
 *  offene — eine jüngere offene Zeile schlägt eine ältere verworfene), neueste
 *  zuerst — Kandidaten für carryOverStatus. Ohne Pipeline-Verwürfe (`discard_reason`):
 *  sie sind keine Autoren-Entscheidung und dürfen weder „kein Fehler" vererben noch
 *  eine ältere Entscheidung verdecken. Kapitel als aufgelöste IDs, Figuren als Namen,
 *  Seitenanker als IDs. */
function _priorIssues(bookIdInt, email) {
  const rows = db.prepare(`
    SELECT ci.id, ci.check_id, ci.typ, ci.stelle_a, ci.stelle_b, ci.page_a_id, ci.page_b_id, ci.dismissed, ci.dismissed_at
      FROM continuity_issues ci
      JOIN (SELECT id, checked_at FROM continuity_checks
             WHERE book_id = ? AND user_email IS ?
             ORDER BY checked_at DESC, id DESC LIMIT ${PRIOR_CHECKS_LIMIT}) cc ON cc.id = ci.check_id
     WHERE ci.discard_reason IS NULL
     ORDER BY cc.checked_at DESC, cc.id DESC, ci.id DESC
  `).all(bookIdInt, email);
  if (!rows.length) return [];
  const ids = rows.map(r => r.id);
  const byId = new Map(rows.map(r => [r.id, { ...r, figuren: [], chapter_ids: [] }]));
  // In Häppchen, damit die Platzhalter-Zahl unter dem SQLite-Limit bleibt.
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const ph = chunk.map(() => '?').join(',');
    for (const f of db.prepare(`SELECT issue_id, figur_name FROM continuity_issue_figures WHERE issue_id IN (${ph})`).all(...chunk)) {
      if (f.figur_name) byId.get(f.issue_id).figuren.push(f.figur_name);
    }
    for (const c of db.prepare(`SELECT issue_id, chapter_id FROM continuity_issue_chapters WHERE issue_id IN (${ph})`).all(...chunk)) {
      if (c.chapter_id != null) byId.get(c.issue_id).chapter_ids.push(c.chapter_id);
    }
  }
  return rows.map(r => byId.get(r.id));
}

/** Offene Befunde des jüngsten Checks (Kandidaten zum Mitführen): weder erledigt noch
 *  „kein Fehler" noch Pipeline-Verwurf; ohne Faktenfehler — die hängt der Faktencheck
 *  bei jedem Lauf selbst wieder an. Form wie _priorIssues. */
function _openIssuesOfCheck(checkId) {
  if (checkId == null) return [];
  const rows = db.prepare(`
    SELECT ci.id, ci.typ, ci.stelle_a, ci.stelle_b, ci.page_a_id, ci.page_b_id
      FROM continuity_issues ci
     WHERE ci.check_id = ? AND ci.resolved = 0 AND ci.dismissed = 0
       AND ci.discard_reason IS NULL AND COALESCE(ci.typ, '') <> 'faktenfehler'
     ORDER BY ci.sort_order, ci.id
  `).all(checkId);
  if (!rows.length) return [];
  const byId = new Map(rows.map(r => [r.id, { ...r, figuren: [], chapter_ids: [] }]));
  for (const f of db.prepare(`SELECT cif.issue_id, cif.figur_name FROM continuity_issue_figures cif
                               JOIN continuity_issues ci ON ci.id = cif.issue_id WHERE ci.check_id = ?`).all(checkId)) {
    if (f.figur_name && byId.has(f.issue_id)) byId.get(f.issue_id).figuren.push(f.figur_name);
  }
  for (const c of db.prepare(`SELECT cic.issue_id, cic.chapter_id FROM continuity_issue_chapters cic
                               JOIN continuity_issues ci ON ci.id = cic.issue_id WHERE ci.check_id = ?`).all(checkId)) {
    if (c.chapter_id != null && byId.has(c.issue_id)) byId.get(c.issue_id).chapter_ids.push(c.chapter_id);
  }
  return rows.map(r => byId.get(r.id));
}

// Issues auflösen, Triage übernehmen, speichern. Läuft innerhalb der Aufrufer-Transaktion.
// Kapitel der verankerten Abschnitte aller Befunde in einem Lookup.
function _anchorChapters(issuesArr) {
  const ids = new Set();
  for (const it of issuesArr) for (const pid of [it?.page_a_id, it?.page_b_id]) if (Number.isInteger(pid)) ids.add(pid);
  return pageChapters([...ids]);
}

function _persistIssues(cid, bookIdInt, email, issuesArr, sortStart, figNameToId, chNameToId) {
  const figIdToRowId = _figIdToRowIdMap(bookIdInt, email);
  const anchors = _anchorChapters(issuesArr);
  const refsList = issuesArr.map(it => _resolveRefs(it || {}, figNameToId, figIdToRowId, chNameToId, anchors));
  const resolvedIssues = issuesArr.map((it, i) => ({ ...(it || {}), ...refsList[i] }));
  const statuses = carryOverStatus(resolvedIssues, _priorIssues(bookIdInt, email));
  const persisted = issuesArr.map((it, i) =>
    _persistOneContinuityIssue(cid, bookIdInt, email, it || {}, refsList[i], statuses[i], sortStart + i));
  return { persisted, resolvedIssues };
}

/** Speichert einen Kontinuitäts-Check mit allen Issues als eigene Zeilen.
 *  Offene Befunde des vorigen Checks, die dieser Lauf nicht wiedererkennt
 *  (lib/continuity-carryover.js#unmatchedPrior), wandern mit `missing_since` in den neuen
 *  Check („nicht mehr gemeldet") — ein Lauf, der einen Befund zufällig nicht findet,
 *  lässt ihn sonst ungeprüft verschwinden. Sie bleiben, bis der Autor sie triagiert.
 *  issues: [{schwere, typ, beschreibung, stelle_a, stelle_b, empfehlung, quelle?,
 *            page_a_id?, page_b_id?, figuren:[Namen], kapitel:[Namen]}]
 *  figNameToId / chNameToId: Auflösungs-Maps (Name → fig_id / chapter_id).
 *  discarded: von der Pipeline verworfene Befunde in derselben Form plus
 *    `discard: { reason: 'entwarnung'|'zitat'|'verify', detail? }` — hinter den offenen
 *    einsortiert, ohne Triage-Übernahme.
 *  Gibt { checkId, normalizedIssues, discardedIssues, missingCount } zurück (Frontend-Form
 *  mit fig_ids/chapter_ids und übernommenem Triage-Status; die mitgeführten nur gezählt). */
function saveContinuityCheck(bookId, userEmail, summary, model, issues, figNameToId, chNameToId, discarded = []) {
  const bookIdInt = parseInt(bookId);
  const email = userEmail || null;
  let normalizedIssues = [];
  let discardedIssues = [];
  let missingCount = 0;
  let checkId = null;
  db.transaction(() => {
    const prevCheckId = db.prepare(
      'SELECT id FROM continuity_checks WHERE book_id = ? AND user_email IS ? ORDER BY checked_at DESC, id DESC LIMIT 1'
    ).get(bookIdInt, email)?.id ?? null;
    const { lastInsertRowid: cid } = _insContinuityCheck.run(
      bookIdInt, email, summary || '', model || null,
    );
    checkId = cid;
    const issuesArr = Array.isArray(issues) ? issues : [];
    const { persisted, resolvedIssues } = _persistIssues(cid, bookIdInt, email, issuesArr, 0, figNameToId, chNameToId);
    normalizedIssues = persisted.map(({ id, ...rest }) => rest);
    const missing = unmatchedPrior(resolvedIssues, _openIssuesOfCheck(prevCheckId));
    missing.forEach((old, i) => {
      const { lastInsertRowid: newId } = _copyMissingIssue.run(cid, issuesArr.length + i, old.id);
      _copyMissingIssueFigs.run(newId, old.id);
      _copyMissingIssueChs.run(newId, old.id);
    });
    missingCount = missing.length;
    const discArr = (Array.isArray(discarded) ? discarded : []).filter(d => d && typeof d === 'object');
    if (discArr.length) {
      const figIdToRowId = _figIdToRowIdMap(bookIdInt, email);
      const anchors = _anchorChapters(discArr);
      discardedIssues = discArr.map((it, i) => _persistOneContinuityIssue(
        cid, bookIdInt, email, it,
        _resolveRefs(it, figNameToId, figIdToRowId, chNameToId, anchors),
        null, issuesArr.length + missingCount + i, it.discard || { reason: 'verify' },
      )).map(({ id, ...rest }) => rest);
    }
  })();
  return { checkId, normalizedIssues, discardedIssues, missingCount };
}

// Faktencheck-Befunde (typ='faktenfehler') an den NEUESTEN Kontinuitäts-Check anhängen,
// statt einen konkurrierenden Check anzulegen (getLatestContinuityCheck zeigt nur den
// neuesten → ein eigener Check würde die Kontinuitäts-Befunde verdecken). Idempotent:
// vorhandene faktenfehler-Zeilen dieses Checks werden zuerst gelöscht (Bridges via CASCADE),
// dann die neuen eingefügt. Gibt es noch keinen Check (Faktencheck vor jeder Komplettanalyse),
// wird einer angelegt. summaryFallback nur für diesen Neuanlage-Fall. Die Kontinuitäts-Befunde
// (andere typ) des Checks bleiben unberührt. */
function saveFaktencheckIssues(bookId, userEmail, model, issues, figNameToId, chNameToId, summaryFallback = '') {
  const bookIdInt = parseInt(bookId);
  const email = userEmail || null;
  const issuesArr = Array.isArray(issues) ? issues : [];
  let normalizedIssues = [];
  db.transaction(() => {
    let row = db.prepare(
      'SELECT id FROM continuity_checks WHERE book_id = ? AND user_email IS ? ORDER BY checked_at DESC, id DESC LIMIT 1'
    ).get(bookIdInt, email);
    let cid = row?.id;
    if (!cid) {
      ({ lastInsertRowid: cid } = _insContinuityCheck.run(bookIdInt, email, summaryFallback || '', model || null));
    }
    // Die zu ersetzenden faktenfehler-Zeilen bleiben bis nach der Triage-Übernahme
    // stehen (sie sind deren Quelle) und fallen erst danach.
    const stale = row?.id
      ? db.prepare("SELECT id FROM continuity_issues WHERE check_id = ? AND typ = 'faktenfehler'").all(cid).map(r => r.id)
      : [];
    // Neue faktenfehler ans Ende einsortieren (sort_order nach den bestehenden Issues).
    const maxSort = db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM continuity_issues WHERE check_id = ?').get(cid).m;
    normalizedIssues = _persistIssues(cid, bookIdInt, email, issuesArr, maxSort + 1, figNameToId, chNameToId)
      .persisted.map(({ id, ...rest }) => rest);
    if (stale.length) {
      db.prepare(`DELETE FROM continuity_issues WHERE id IN (${stale.map(() => '?').join(',')})`).run(...stale);
    }
  })();
  return { normalizedIssues };
}

/** Lädt den letzten Kontinuitäts-Check eines Buchs in Frontend-Form
 *  ({id, checked_at, issues:[{...}], summary, model}) oder null. */
function getLatestContinuityCheck(bookId, userEmail) {
  const bookIdInt = parseInt(bookId);
  const email = userEmail || null;
  const row = db.prepare(`
    SELECT id, checked_at, summary, model
    FROM continuity_checks
    WHERE book_id = ? AND user_email IS ?
    ORDER BY checked_at DESC, id DESC LIMIT 1
  `).get(bookIdInt, email);
  if (!row) return null;
  // `changed`: eine der beiden Stellen wurde nach dem Bezugspunkt (issueBaselineSql) gespeichert — Anlass,
  // den Befund nachzuprüfen (Job kontinuitaet-recheck). Reiner Zeitvergleich, kein KI-Call.
  const issueRows = db.prepare(`
    SELECT ci.id, ci.schwere, ci.typ, ci.beschreibung, ci.stelle_a, ci.stelle_b, ci.empfehlung, ci.quelle,
           ci.resolved, ci.dismissed, ci.page_a_id, ci.page_b_id, ci.discard_reason, ci.discard_detail,
           ci.recheck_verdict, ci.recheck_reason, ci.recheck_beleg, ci.recheck_at, ci.missing_since,
           ${issuePagesChangedSql(issueBaselineSql('@checkedAt'))} AS changed
    FROM continuity_issues ci
    LEFT JOIN pages pa ON pa.page_id = ci.page_a_id
    LEFT JOIN pages pb ON pb.page_id = ci.page_b_id
    WHERE ci.check_id = @checkId
    ORDER BY ci.sort_order, ci.id
  `).all({ checkedAt: row.checked_at, checkId: row.id });
  const figRows = db.prepare(`
    SELECT cif.issue_id, f.fig_id, cif.figur_name
    FROM continuity_issue_figures cif
    LEFT JOIN figures f ON f.id = cif.figure_id
    WHERE cif.issue_id IN (SELECT id FROM continuity_issues WHERE check_id = ?)
    ORDER BY cif.issue_id, cif.sort_order
  `).all(row.id);
  const chRows = db.prepare(`
    SELECT cic.issue_id, cic.chapter_id, c.chapter_name
    FROM continuity_issue_chapters cic
    LEFT JOIN chapters c ON c.chapter_id = cic.chapter_id
    WHERE cic.issue_id IN (SELECT id FROM continuity_issues WHERE check_id = ?)
    ORDER BY cic.issue_id, cic.sort_order
  `).all(row.id);
  const figByIssue = new Map();
  for (const r of figRows) {
    if (!figByIssue.has(r.issue_id)) figByIssue.set(r.issue_id, { figuren: [], fig_ids: [] });
    const bucket = figByIssue.get(r.issue_id);
    if (r.figur_name) bucket.figuren.push(r.figur_name);
    if (r.fig_id) bucket.fig_ids.push(r.fig_id);
  }
  const chByIssue = new Map();
  for (const r of chRows) {
    if (!chByIssue.has(r.issue_id)) chByIssue.set(r.issue_id, { kapitel: [], chapter_ids: [] });
    const bucket = chByIssue.get(r.issue_id);
    if (r.chapter_name) bucket.kapitel.push(r.chapter_name);
    if (r.chapter_id != null) bucket.chapter_ids.push(r.chapter_id);
  }
  const toIssue = (r) => ({
    id: r.id,
    resolved: !!r.resolved,
    dismissed: !!r.dismissed,
    schwere: r.schwere, typ: r.typ, beschreibung: r.beschreibung,
    stelle_a: r.stelle_a, stelle_b: r.stelle_b, empfehlung: r.empfehlung,
    quelle: r.quelle || null,
    page_a_id: r.page_a_id ?? null, page_b_id: r.page_b_id ?? null,
    changed: !!r.changed,
    missing_since: r.missing_since || null,
    recheck: r.recheck_verdict
      ? { verdict: r.recheck_verdict, reason: r.recheck_reason || '', beleg: r.recheck_beleg || '', at: r.recheck_at }
      : null,
    figuren: figByIssue.get(r.id)?.figuren || [],
    fig_ids: figByIssue.get(r.id)?.fig_ids || [],
    kapitel: chByIssue.get(r.id)?.kapitel || [],
    chapter_ids: chByIssue.get(r.id)?.chapter_ids || [],
  });
  // `issues` = was der Check als Befund führt (offen, erledigt, „kein Fehler"); die
  // Pipeline-Verwürfe getrennt in `discarded` — jeder Leser von `issues` sieht sie so nie.
  const issues = issueRows.filter(r => !r.discard_reason).map(toIssue);
  const discarded = issueRows.filter(r => r.discard_reason).map(r => ({
    ...toIssue(r), dismissed: false, discarded: true,
    discard_reason: r.discard_reason, discard_detail: r.discard_detail || null,
  }));
  return { id: row.id, checked_at: row.checked_at, issues, discarded, summary: row.summary, model: row.model };
}

/** book_id eines Issues (fuer ACL/Log-Context vor der Mutation). null wenn unbekannt. */
function getContinuityIssueBookId(issueId) {
  const id = parseInt(issueId);
  if (!id) return null;
  const row = db.prepare('SELECT book_id FROM continuity_issues WHERE id = ?').get(id);
  return row ? row.book_id : null;
}

/** Besitz-Achse eines Issues (`{ book_id, user_email }`) oder null wenn unbekannt.
 *  Kontinuitaets-Checks sind pro (Buch, User) gefuehrt — die Triage-Routen pruefen
 *  darum neben der Buch-Rolle auch, dass das Issue zum Check des anfragenden Users gehoert. */
function getContinuityIssueScope(issueId) {
  const id = parseInt(issueId);
  if (!id) return null;
  return db.prepare('SELECT book_id, user_email FROM continuity_issues WHERE id = ?').get(id) || null;
}

/** Setzt das resolved-Flag eines Kontinuitaets-Issues. resolved_at = jetzt bzw.
 *  null beim Wiederoeffnen. Gibt true zurueck, wenn eine Zeile betroffen war. */
function setContinuityIssueResolved(issueId, resolved) {
  const id = parseInt(issueId);
  if (!id) return false;
  const now = resolved ? new Date().toISOString() : null;
  const info = db.prepare(
    'UPDATE continuity_issues SET resolved = ?, resolved_at = ? WHERE id = ?'
  ).run(resolved ? 1 : 0, now, id);
  return info.changes > 0;
}

/** Markiert ein Issue als „kein Fehler" (Fehlalarm) bzw. hebt das auf. Der Status wird
 *  von späteren Läufen übernommen (carryOverStatus). Beides macht aus einem Pipeline-
 *  Verwurf eine Autoren-Entscheidung: Aufheben = „doch ein Fehler" (wieder offen),
 *  Setzen = „kein Fehler" mit Übernahme. `discard_reason` fällt darum in beiden Fällen. */
function setContinuityIssueDismissed(issueId, dismissed) {
  const id = parseInt(issueId);
  if (!id) return false;
  const now = dismissed ? new Date().toISOString() : null;
  const info = db.prepare(
    'UPDATE continuity_issues SET dismissed = ?, dismissed_at = ?, discard_reason = NULL, discard_detail = NULL WHERE id = ?'
  ).run(dismissed ? 1 : 0, now, id);
  return info.changes > 0;
}

/** Alles, was der Nachprüf-Job über ein Issue braucht: Befund, Stellen, Zeitpunkt
 *  des Prüflaufs (ab dann gelten Abschnitte als «seither geändert») und die
 *  beteiligten Figuren (figures.id + Steckbrief-Geburtstag für die Altersrechnung).
 *  null wenn unbekannt. */
function getContinuityIssueForRecheck(issueId) {
  const id = parseInt(issueId);
  if (!id) return null;
  const issue = db.prepare(`
    SELECT ci.id, ci.book_id, ci.user_email, ci.typ, ci.beschreibung, ci.stelle_a, ci.stelle_b,
           ci.empfehlung, ci.page_a_id, ci.page_b_id, ci.resolved, ci.dismissed, ci.discard_reason,
           ci.recheck_at, cc.checked_at
      FROM continuity_issues ci
      JOIN continuity_checks cc ON cc.id = ci.check_id
     WHERE ci.id = ?`).get(id);
  if (!issue) return null;
  issue.figuren = db.prepare(`
    SELECT f.id, f.name, f.geburtstag
      FROM continuity_issue_figures cif
      JOIN figures f ON f.id = cif.figure_id
     WHERE cif.issue_id = ?
     ORDER BY cif.sort_order`).all(id);
  return issue;
}

/** Urteil des Nachprüf-Jobs am Issue ablegen. `resolve` = mit Beleg behoben → das
 *  Issue gilt als erledigt (wie der Knopf; zurücknehmbar). */
function saveContinuityIssueRecheck(issueId, { verdict, reason, beleg, resolve }) {
  const id = parseInt(issueId);
  if (!id) return false;
  const info = db.prepare(`
    UPDATE continuity_issues
       SET recheck_verdict = ?, recheck_reason = ?, recheck_beleg = ?, recheck_at = ${NOW_ISO_SQL},
           resolved = CASE WHEN ? THEN 1 ELSE resolved END,
           resolved_at = CASE WHEN ? THEN ${NOW_ISO_SQL} ELSE resolved_at END
     WHERE id = ?`).run(verdict, reason || null, beleg || null, resolve ? 1 : 0, resolve ? 1 : 0, id);
  return info.changes > 0;
}

module.exports = {
  getContinuityIssueForRecheck,
  saveContinuityIssueRecheck,
  saveContinuityCheck,
  saveFaktencheckIssues,
  getLatestContinuityCheck,
  getContinuityIssueBookId,
  getContinuityIssueScope,
  setContinuityIssueResolved,
  setContinuityIssueDismissed,
  DISCARD_REASONS,
  issueBaselineSql,
  issuePagesChangedSql,
};
