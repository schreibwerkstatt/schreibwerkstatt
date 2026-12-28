'use strict';
// Plot-Werkstatt (Beat-Board): CRUD für Akte (Spalten) + Beats (Karten) +
// Drag-&-Drop-Reordering. Pro Buch + User skopiert; ACL-Guard via
// guardBook('editor') — planendes Welt-/Plot-Werkzeug, kein Lesezugang.
//
// KI-Assistenz (Brainstorm + Consistency) läuft separat über die Job-Queue
// (routes/jobs/plot.js), nicht hier.

const express = require('express');
const { getDraftFigure } = require('../db/schema');
const plotDb = require('../db/plot');
const { toIntId } = require('../lib/validate');
const { recordUsageEvent } = require('../lib/usage-events');
const appSettings = require('../lib/app-settings');
const { computeBoardTimeFindings } = require('./jobs/plot/time-findings');
const { computeZeitVorschlaege } = require('../lib/plot-zeit-vorschlag');
const { parseActAgeRange } = require('../lib/plot-act-age');
const logger = require('../logger');
const {
  _loadOwned, _requireBook, _requireBodyBook, _validChapterId, _parseIntensitaet, _parseFlag,
  _parseText, _parseFarbe, _requiredText, _resolveThreadId, _resolveChapterId,
  _anchorOpts, _withAnchor, _resolveThreadFigure, _resolveThreadDraftFigure,
  _figureTimeMap, _zeitVorschlagInput,
} = require('./plot-helpers');

const router = express.Router();
const jsonBody = express.json();

// Status der Plot-Chat-Vorschläge (übernommen/verworfen) — PATCH /plot/chat-proposal.
router.use('/', require('./plot-chat-proposals').plotChatProposalsRouter);
// Lauf-Historien der KI-Jobs (Konsistenz, Brainstorm) — nur Lesen + Löschen.
router.use('/', require('./plot-runs'));
router.use('/', require('./plot-abgleich'));
router.use('/', require('./plot-candidates'));

// Status ist die binäre Realisierungsachse (Idee ↔ eingearbeitet). „Verworfen" ist
// ein eigenes Flag (verworfen 0/1), keine Status-Stufe. Auf Akt-Ebene gibt es
// dazu archiviert (0/1) — abgeschlossen/eingearbeitet, nicht ausgemustert.
const STATUSES = ['geplant', 'im_buch'];
const { PLOT_LIMITS } = require('../lib/plot-limits');
const MAX_TITEL = PLOT_LIMITS.beatTitel;
const MAX_BESCHREIBUNG = PLOT_LIMITS.beschreibung;
// `zeit` ist Freitext wie `figure_events.datum` — ein Plan traegt „Sommer 1987"
// so oft wie ein Datum. Das Zeitfenster zieht derselbe Parser heraus wie fuer
// Zeitstrahl-Ereignisse (lib/datum-parse.js → lib/time-key.js); validiert wird
// hier nur die Laenge.
const MAX_ZEIT = PLOT_LIMITS.zeit;
const MAX_ACT_NAME = PLOT_LIMITS.actName;
const MAX_THREAD_NAME = PLOT_LIMITS.threadName;
// Validierungsfehler der Reorder-Transaktionen (db/plot/structure.js + beats.js) —
// geworfen VOR jedem Schreibzugriff, die Transaktion rollt komplett zurück.
const _ORDER_ERR = new Set(['ORDER_INVALID', 'ACT_MISMATCH', 'ACT_THREAD_MISMATCH', 'ACT_SCOPE_MIXED']);

// ── Board laden ──────────────────────────────────────────────────────────────
// Board-Payload eines Buchs (GET /plot). Geteilt mit der gebündelten
// Übersicht (routes/overview.js), die dieselbe Antwort braucht.
function buildPlotBoard(bookId, userEmail) {
  // Ist-Index der Beat-Verankerung an jeden Beat hängen (count + Top-Fundstellen)
  // → Drift-Badge + Fundstellen-Popover im Frontend (Soll `status` vs. Ist). Kein
  // Extra-Call. navigableOnly: nur anspringbare Fundstellen (Szene ohne Seite fällt
  // raus); minScore: Score-Floor; includeHidden: vom Lernmodell Ausgeblendete fürs Popover.
  const occMap = plotDb.beatOccurrenceMap(bookId, userEmail, { ..._anchorOpts(userEmail), includeHidden: true });
  const beats = plotDb.listBeats(bookId, userEmail)
    .map(b => _withAnchor(b, occMap.get(b.id) || { count: 0, top: [], bestRerank: null }));
  // Geplante Beats werden nur verankert, wenn die Promotion-Erkennung an ist — dann
  // zählen sie auch für die Stale-Heuristik (sonst würde ein geänderter geplanter
  // Beat fälschlich zum „Verankerung aktualisieren"-Angebot führen).
  const promoteOn = (Number(appSettings.get('plot.anchor.promote_min_score')) || 0) > 0;
  const staleStatuses = promoteOn ? ['im_buch', 'geplant'] : ['im_buch'];
  // Geburtsjahre (fig_id → Jahr) für den Alters-Chip an der Karte; dieselbe
  // Quelle wie die Alters-Befunde der Zeit-Messung. `geburtsjahrAusText` nennt
  // die fig_ids, deren Jahr aus der Alters-Analyse statt dem Steckbrief kommt.
  const geburtsjahre = {};
  const geburtsjahrAusText = [];
  for (const [figId, f] of _figureTimeMap(bookId, userEmail, { stand: false })) {
    if (f.geburtsjahr == null) continue;
    geburtsjahre[figId] = f.geburtsjahr;
    if (f.geburtsjahr_herkunft === 'analyse') geburtsjahrAusText.push(figId);
  }
  return {
    geburtsjahre,
    geburtsjahrAusText,
    // `alter` = Altersspanne aus dem Aktnamen (lib/plot-act-age.js) — zusammen
    // mit dem Geburtsjahr der Strang-Figur zeigt das Board daraus das Zeitfenster
    // einer Zelle an (zeit.js#aktFenster). Abgeleitet, nie gespeichert.
    acts: plotDb.listActs(bookId, userEmail).map(a => ({ ...a, alter: parseActAgeRange(a.name) })),
    threads: plotDb.listThreads(bookId, userEmail),
    beats,
    relations: plotDb.listBeatRelations(bookId, userEmail),
    beatAnchor: {
      ...plotDb.beatAnchorState(bookId, userEmail, staleStatuses),
      // Schwelle der abgestuften Bestätigung (classifyBeatAnchor): bester Rerank-
      // Wert unter ihr → «schwacher Beleg» statt grün. Reist mit dem Board, damit
      // die Klassifikation ohne /config-Roundtrip auskommt; POST/PATCH-Antworten
      // nutzen denselben Wert aus dem geladenen Board-State.
      confirmRerankFloor: Number(appSettings.get('plot.anchor.confirm_min_rerank')) || 0,
    },
  };
}

router.get('/', (req, res) => {
  const ctx = _requireBook(req, res);
  if (!ctx) return;
  res.json(buildPlotBoard(ctx.bookId, ctx.userEmail));
});

// ── Zeit-Messung ────────────────────────────────────────────────────────────
// Datierte Beats gegen Geburtsjahre, Buchspanne und Board-Reihenfolge — pure
// Rechnung in lib/plot-time-consistency.js, kein Job, kein callAI. Der KI-Check
// verlässt sich darauf, dass die App das selbst nachrechnet (prompts/plot.js).
// Reihenfolge PRO LANE (lib/plot-reading-order.js): die Chronologie wird nur
// innerhalb eines Strangs gemessen, parallele Stränge sind kein Rückschritt.
// Die Katalog-Hauptfigur des Strangs gilt in jedem Beat der Lane als beteiligt
// (Live-Vererbung). Geburtsjahr aus Steckbrief bzw. Alters-Analyse (_figureTimeMap), Stand im Manuskript aus
// lib/figure-years.js (routes/plot-helpers.js#_figureTimeMap); die Altersspanne
// des Akts aus seinem Namen (lib/plot-act-age.js).
// `scanned` = mindestens ein Beat trägt eine verstandene Zeitangabe — undatiert
// ist ungeprüft, nicht in Ordnung.
router.get('/time-check', (req, res) => {
  const ctx = _requireBook(req, res);
  if (!ctx) return;
  res.json(computeBoardTimeFindings(ctx.bookId, ctx.userEmail));
});

// ── Zeitvorschlag aus dem Text ──────────────────────────────────────────────
// Für Beats IM BUCH ohne Zeitangabe: die datierten Zeitstrahl-Ereignisse ihrer
// besten Fundstelle (derselbe Lese-Filter wie das Drift-Badge). Pure Rechnung in
// lib/plot-zeit-vorschlag.js, kein Job, kein callAI, kein Schreibzugriff — der
// Autor übernimmt einzeln oder über die Durchsicht (PATCH /beats/:id). Eingabe
// (Fundstellen, Konkurrentinnen, Akt-Fenster): plot-helpers.js#_zeitVorschlagInput.
router.get('/zeit-vorschlaege', (req, res) => {
  const ctx = _requireBook(req, res);
  if (!ctx) return;
  res.json({ vorschlaege: computeZeitVorschlaege(_zeitVorschlagInput(ctx.bookId, ctx.userEmail)) });
});

// Map page_id → Anzahl nicht-verworfener Beats im Kapitel der Seite. Speist den
// Plot-Verknüpfungs-Indikator im Notebook-Editor (wie /ideen/counts,
// /research/page-counts). Pro Buch + User skopiert.
router.get('/page-beat-counts', (req, res) => {
  const ctx = _requireBook(req, res);
  if (!ctx) return;
  res.json(plotDb.pageBeatCounts(ctx.bookId, ctx.userEmail));
});

// Plot-Beteiligung einer Werkstatt-Figur: Anzahl Beats (gesamt + aktiv) + die
// Stränge, an die die Figur als Hauptfigur gebunden ist. Speist das „in N Beats
// geplant"-Badge in der Figuren-Werkstatt (Navigation Werkstatt → Plot). draft_id
// Pflicht; die Katalog-Quellfigur (source_figure_id) wird serverseitig aus dem
// Owner-geprüften Draft gezogen, nicht vom Client geliefert (kein Cross-Figur-Leak).
router.get('/figure-usage', (req, res) => {
  const ctx = _requireBook(req, res);
  if (!ctx) return;
  const { userEmail, bookId } = ctx;
  const draftId = toIntId(req.query.draft_id);
  if (!draftId) return res.status(400).json({ error_code: 'DRAFT_ID_REQ' });
  const draft = getDraftFigure(draftId);
  if (!draft || draft.user_email !== userEmail || draft.book_id !== bookId) {
    return res.json({ beatCount: 0, activeBeatCount: 0, threads: [] });
  }
  const usage = plotDb.figurePlotUsage(bookId, userEmail, {
    draftFigureId: draft.id, sourceFigureId: draft.source_figure_id,
  });
  res.json({
    beatCount: usage.beats.length,
    activeBeatCount: usage.beats.filter(b => !b.verworfen).length,
    threads: usage.threads,
  });
});

// Gegenrichtung der Beat-Brücken: Map Ziel-ID → nicht-verworfene Beats für EINE
// Achse (figure = fig_id inkl. Strang-Vererbung, location = loc_id, scene =
// figure_scenes.id aus der Beat-Verankerung). Speist die Plot-Referenzen in den
// Detailansichten von Figuren-, Orte- und Szenen-Karte (read-only, Sprung aufs
// Board). Editor+ wie das ganze Board; ein Reader bekommt 403 und die Karte
// bleibt ohne Referenzen.
const _LINK_KINDS = new Set(['figure', 'location', 'scene']);
router.get('/links', (req, res) => {
  const ctx = _requireBook(req, res);
  if (!ctx) return;
  const kind = String(req.query.kind || '');
  if (!_LINK_KINDS.has(kind)) return res.status(400).json({ error_code: 'KIND_INVALID' });
  res.json({ links: plotDb.plotEntityLinks(ctx.bookId, ctx.userEmail, kind, { minScore: _anchorOpts().minScore }) });
});

// Map chapter_id → Anzahl nicht-verworfener Beats im Kapitel. Speist den
// Plot-Verknüpfungs-Indikator in der Kapitelansicht.
router.get('/chapter-beat-counts', (req, res) => {
  const ctx = _requireBook(req, res);
  if (!ctx) return;
  res.json(plotDb.chapterBeatCounts(ctx.bookId, ctx.userEmail));
});

// ── Akte ─────────────────────────────────────────────────────────────────────
router.post('/acts', jsonBody, (req, res) => {
  const ctx = _requireBodyBook(req, res);
  if (!ctx) return;
  const { userEmail, bookId } = ctx;
  const name = _requiredText(res, req.body?.name, MAX_ACT_NAME, 'NAME_REQ', 'NAME_TOO_LONG');
  if (name == null) return;
  const farbe = typeof req.body?.farbe === 'undefined' ? null : _parseFarbe(req.body.farbe);
  if (farbe === undefined) return res.status(400).json({ error_code: 'INVALID_FIELD' });
  // thread_id optional: gesetzt → strang-eigener Akt (Hybrid); fehlt/null/'' →
  // geteilter Akt; unbekannt/fremd → THREAD_NOT_FOUND. Nur für Stränge, die schon
  // eigene Akte haben — die eigene Struktur entsteht per Fork (Klon aller
  // geteilten Akte), nie durch einen einzelnen Akt.
  const threadId = typeof req.body?.thread_id === 'undefined' ? null : _resolveThreadId(bookId, userEmail, req.body.thread_id);
  if (threadId === undefined) return res.status(400).json({ error_code: 'THREAD_NOT_FOUND' });
  if (threadId != null && !plotDb.threadHasOwnActs(bookId, userEmail, threadId)) {
    return res.status(400).json({ error_code: 'THREAD_NOT_FORKED' });
  }
  const act = plotDb.createAct(bookId, userEmail, { name, farbe, threadId });
  logger.info(`[plot] act create id=${act.id} book=${bookId} thread=${threadId ?? '-'}`);
  res.json(act);
});

router.patch('/acts/:id', jsonBody, (req, res) => {
  const act = _loadOwned(req, res, plotDb.getAct, 'ACT_NOT_FOUND');
  if (!act) return;
  const id = act.id;
  const name = typeof req.body?.name === 'undefined' ? act.name
    : _requiredText(res, req.body.name, MAX_ACT_NAME, 'NAME_REQ', 'NAME_TOO_LONG');
  if (name == null) return;
  const farbe = typeof req.body?.farbe === 'undefined' ? act.farbe : _parseFarbe(req.body.farbe);
  if (farbe === undefined) return res.status(400).json({ error_code: 'INVALID_FIELD' });
  // archiviert (0/1): Akt abgeschlossen (Beats eingearbeitet) → raus aus dem
  // Board-Alltag. Eigene Achse, kein Status: die Beats bleiben unangetastet und
  // zaehlen weiter in allen Kennzahlen (siehe db/plot.js).
  const archiviert = typeof req.body?.archiviert !== 'undefined'
    ? _parseFlag(req.body.archiviert)
    : (act.archiviert ? 1 : 0);
  if (archiviert === undefined) return res.status(400).json({ error_code: 'INVALID_FLAG' });
  if (archiviert !== (act.archiviert ? 1 : 0)) {
    logger.info(`[plot] act ${archiviert ? 'archiviert' : 'reaktiviert'} id=${id}`);
  }
  res.json(plotDb.updateAct(id, { name, farbe, archiviert }));
});

router.delete('/acts/:id', (req, res) => {
  const act = _loadOwned(req, res, plotDb.getAct, 'ACT_NOT_FOUND');
  if (!act) return;
  plotDb.deleteAct(act.id);
  logger.info(`[plot] act delete id=${act.id} book=${act.book_id}`);
  res.json({ ok: true });
});

router.put('/acts/order', jsonBody, (req, res) => {
  const ctx = _requireBodyBook(req, res);
  if (!ctx) return;
  const order = Array.isArray(req.body?.order) ? req.body.order : null;
  if (!order) return res.status(400).json({ error_code: 'ORDER_REQ' });
  try {
    plotDb.reorderActs(ctx.bookId, ctx.userEmail, order);
  } catch (e) {
    if (_ORDER_ERR.has(e.code)) return res.status(400).json({ error_code: e.code });
    throw e;
  }
  res.json({ ok: true });
});

// ── Handlungsstränge (Swimlanes) ───────────────────────────────────────────
router.post('/threads', jsonBody, (req, res) => {
  const ctx = _requireBodyBook(req, res);
  if (!ctx) return;
  const { userEmail, bookId } = ctx;
  const name = _requiredText(res, req.body?.name, MAX_THREAD_NAME, 'NAME_REQ', 'NAME_TOO_LONG');
  if (name == null) return;
  const farbe = typeof req.body?.farbe === 'undefined' ? null : _parseFarbe(req.body.farbe);
  if (farbe === undefined) return res.status(400).json({ error_code: 'INVALID_FIELD' });
  // Figurenbindung exklusiv: Katalog ODER Werkstatt, nie beides. Angegeben,
  // aber unbekannt/fremd → FIGURE_NOT_FOUND bzw. CHAPTER_NOT_FOUND (kein stilles Leeren).
  if (req.body?.figure_id && req.body?.draft_figure_id) return res.status(400).json({ error_code: 'THREAD_FIGURE_CONFLICT' });
  const figureId = _resolveThreadFigure(bookId, userEmail, req.body?.figure_id);
  const draftFigureId = _resolveThreadDraftFigure(bookId, userEmail, req.body?.draft_figure_id);
  if (figureId === undefined || draftFigureId === undefined) return res.status(400).json({ error_code: 'FIGURE_NOT_FOUND' });
  const chapterId = typeof req.body?.chapter_id === 'undefined' ? null : _resolveChapterId(bookId, req.body.chapter_id);
  if (chapterId === undefined) return res.status(400).json({ error_code: 'CHAPTER_NOT_FOUND' });
  const thread = plotDb.createThread(bookId, userEmail, { name, farbe, figureId, draftFigureId, chapterId });
  logger.info(`[plot] thread create id=${thread.id} book=${bookId}`);
  res.json(thread);
});

router.patch('/threads/:id', jsonBody, (req, res) => {
  const thread = _loadOwned(req, res, plotDb.getThread, 'THREAD_NOT_FOUND');
  if (!thread) return;
  const id = thread.id;
  const userEmail = thread.user_email;
  const name = typeof req.body?.name === 'undefined' ? thread.name
    : _requiredText(res, req.body.name, MAX_THREAD_NAME, 'NAME_REQ', 'NAME_TOO_LONG');
  if (name == null) return;
  const farbe = typeof req.body?.farbe === 'undefined' ? thread.farbe : _parseFarbe(req.body.farbe);
  if (farbe === undefined) return res.status(400).json({ error_code: 'INVALID_FIELD' });
  // Bindung nur ändern, wenn der Key explizit mitkommt — sonst Bestand behalten.
  // Exklusiv: eine gesetzte Katalog-Bindung leert die Werkstatt-Bindung und
  // umgekehrt; beide zugleich zu setzen ist ein Client-Fehler. null/'' löst die
  // Bindung, eine unbekannte/fremde ID ist 400 (FIGURE_NOT_FOUND/CHAPTER_NOT_FOUND).
  if (req.body?.figure_id && req.body?.draft_figure_id) return res.status(400).json({ error_code: 'THREAD_FIGURE_CONFLICT' });
  let figureId = thread.figure_id;
  let draftFigureId = thread.draft_figure_id;
  if (typeof req.body?.figure_id !== 'undefined') {
    figureId = _resolveThreadFigure(thread.book_id, userEmail, req.body.figure_id);
    if (figureId === undefined) return res.status(400).json({ error_code: 'FIGURE_NOT_FOUND' });
    if (figureId != null) draftFigureId = null;
  }
  if (typeof req.body?.draft_figure_id !== 'undefined') {
    draftFigureId = _resolveThreadDraftFigure(thread.book_id, userEmail, req.body.draft_figure_id);
    if (draftFigureId === undefined) return res.status(400).json({ error_code: 'FIGURE_NOT_FOUND' });
    if (draftFigureId != null) figureId = null;
  }
  // Kapitel-Bindung nur ändern, wenn der Key explizit mitkommt — sonst Bestand.
  let chapterId = thread.chapter_id;
  if (typeof req.body?.chapter_id !== 'undefined') {
    chapterId = _resolveChapterId(thread.book_id, req.body.chapter_id);
    if (chapterId === undefined) return res.status(400).json({ error_code: 'CHAPTER_NOT_FOUND' });
  }
  res.json(plotDb.updateThread(id, { name, farbe, figureId, draftFigureId, chapterId }));
});

router.delete('/threads/:id', (req, res) => {
  const thread = _loadOwned(req, res, plotDb.getThread, 'THREAD_NOT_FOUND');
  if (!thread) return;
  plotDb.deleteThread(thread.id);
  logger.info(`[plot] thread delete id=${thread.id} book=${thread.book_id}`);
  res.json({ ok: true });
});

router.put('/threads/order', jsonBody, (req, res) => {
  const ctx = _requireBodyBook(req, res);
  if (!ctx) return;
  const order = Array.isArray(req.body?.order) ? req.body.order : null;
  if (!order) return res.status(400).json({ error_code: 'ORDER_REQ' });
  try {
    plotDb.reorderThreads(ctx.bookId, ctx.userEmail, order);
  } catch (e) {
    if (_ORDER_ERR.has(e.code)) return res.status(400).json({ error_code: e.code });
    throw e;
  }
  res.json({ ok: true });
});

// Eigene Aktstruktur für einen Strang aktivieren (Hybrid-Akte): die geteilten Akte
// werden in den Strang geklont, dessen Beats wandern auf die Klone. Braucht ≥1
// geteilten Akt (sonst NO_SHARED_ACTS). Idempotent (schon geforkt → ok).
router.post('/threads/:id/fork-acts', (req, res) => {
  const thread = _loadOwned(req, res, plotDb.getThread, 'THREAD_NOT_FOUND');
  if (!thread) return;
  try {
    plotDb.forkThreadActs(thread.book_id, thread.user_email, thread.id);
  } catch (e) {
    if (e.code === 'NO_SHARED_ACTS') return res.status(400).json({ error_code: 'NO_SHARED_ACTS' });
    throw e;
  }
  logger.info(`[plot] thread fork-acts id=${thread.id} book=${thread.book_id}`);
  res.json({ ok: true });
});

// Eigene Aktstruktur auflösen: Beats zurück auf die geteilten Akte umhängen
// (positionsweise) und die strang-eigenen Akte löschen.
router.delete('/threads/:id/fork-acts', (req, res) => {
  const thread = _loadOwned(req, res, plotDb.getThread, 'THREAD_NOT_FOUND');
  if (!thread) return;
  plotDb.unforkThreadActs(thread.book_id, thread.user_email, thread.id);
  logger.info(`[plot] thread unfork-acts id=${thread.id} book=${thread.book_id}`);
  res.json({ ok: true });
});

// ── Beats ──────────────────────────────────────────────────────────────────
router.post('/beats', jsonBody, (req, res) => {
  const ctx = _requireBodyBook(req, res);
  if (!ctx) return;
  const { userEmail, bookId } = ctx;
  const actId = toIntId(req.body?.act_id);
  if (!actId) return res.status(400).json({ error_code: 'ACTID_REQ' });
  const titel = _requiredText(res, req.body?.titel, MAX_TITEL, 'TITEL_REQ', 'TITEL_TOO_LONG');
  if (titel == null) return;

  const act = plotDb.getAct(actId);
  if (!act || act.book_id !== bookId || act.user_email !== userEmail) {
    return res.status(400).json({ error_code: 'ACT_MISMATCH' });
  }
  const rawBeschreibung = _parseText(req.body?.beschreibung);
  if (rawBeschreibung === undefined) return res.status(400).json({ error_code: 'INVALID_FIELD' });
  const beschreibung = rawBeschreibung.slice(0, MAX_BESCHREIBUNG) || null;
  const status = typeof req.body?.status === 'undefined' ? 'geplant' : req.body.status;
  if (!STATUSES.includes(status)) return res.status(400).json({ error_code: 'INVALID_STATUS' });
  const verworfen = typeof req.body?.verworfen === 'undefined' ? 0 : _parseFlag(req.body.verworfen);
  if (verworfen === undefined) return res.status(400).json({ error_code: 'INVALID_FLAG' });
  const chapterId = _validChapterId(bookId, toIntId(req.body?.chapter_id));
  const intensitaet = typeof req.body?.intensitaet === 'undefined' ? null : _parseIntensitaet(req.body.intensitaet);
  if (intensitaet === undefined) return res.status(400).json({ error_code: 'INVALID_INTENSITAET' });
  const zeit = req.body?.zeit ? String(req.body.zeit).trim().slice(0, MAX_ZEIT) || null : null;
  // thread_id: fehlt/null/'' → „ohne Strang"; unbekannt/fremd → THREAD_NOT_FOUND.
  const threadId = typeof req.body?.thread_id === 'undefined' ? null : _resolveThreadId(bookId, userEmail, req.body.thread_id);
  if (threadId === undefined) return res.status(400).json({ error_code: 'THREAD_NOT_FOUND' });
  if (!plotDb.actFitsThread(act, threadId)) return res.status(400).json({ error_code: 'ACT_THREAD_MISMATCH' });
  const figureIds = plotDb.resolveFigureIds(bookId, userEmail, req.body?.figure_ids);
  const draftFigureIds = plotDb.resolveDraftFigureIds(bookId, userEmail, req.body?.draft_figure_ids);
  const motifIds = plotDb.resolveMotifIds(bookId, userEmail, req.body?.motif_ids);
  const locationIds = plotDb.resolveLocationIds(bookId, req.body?.location_ids);

  const beat = plotDb.createBeat(bookId, actId, userEmail, { titel, beschreibung, status, verworfen, chapterId, intensitaet, zeit, threadId, figureIds, draftFigureIds, motifIds, locationIds });
  logger.info(`[plot] beat create id=${beat.id} act=${actId} book=${bookId}`);
  recordUsageEvent({ userEmail, event: 'content.created', bookId, meta: { kind: 'beat' } });
  res.json(_withAnchor(beat));
});

router.patch('/beats/:id', jsonBody, (req, res) => {
  const beat = _loadOwned(req, res, plotDb.getBeatMeta, 'BEAT_NOT_FOUND');
  if (!beat) return;
  const id = beat.id;
  const userEmail = beat.user_email;

  const fields = {};
  if (typeof req.body?.titel !== 'undefined') {
    const t = _requiredText(res, req.body.titel, MAX_TITEL, 'TITEL_REQ', 'TITEL_TOO_LONG');
    if (t == null) return;
    fields.titel = t;
  }
  if (typeof req.body?.beschreibung !== 'undefined') {
    const d = _parseText(req.body.beschreibung);
    if (d === undefined) return res.status(400).json({ error_code: 'INVALID_FIELD' });
    fields.beschreibung = d.slice(0, MAX_BESCHREIBUNG) || null;
  }
  if (typeof req.body?.status !== 'undefined') {
    if (!STATUSES.includes(req.body.status)) return res.status(400).json({ error_code: 'INVALID_STATUS' });
    fields.status = req.body.status;
  }
  if (typeof req.body?.verworfen !== 'undefined') {
    fields.verworfen = _parseFlag(req.body.verworfen);
    if (fields.verworfen === undefined) return res.status(400).json({ error_code: 'INVALID_FLAG' });
  }
  if (typeof req.body?.chapter_id !== 'undefined') {
    fields.chapter_id = _validChapterId(beat.book_id, toIntId(req.body.chapter_id));
  }
  if (typeof req.body?.intensitaet !== 'undefined') {
    fields.intensitaet = _parseIntensitaet(req.body.intensitaet);
    if (fields.intensitaet === undefined) return res.status(400).json({ error_code: 'INVALID_INTENSITAET' });
  }
  if (typeof req.body?.zeit !== 'undefined') {
    const z = req.body.zeit == null ? '' : String(req.body.zeit).trim();
    fields.zeit = z ? z.slice(0, MAX_ZEIT) : null;
  }
  // act_id-Move ohne Reorder (z.B. Detail-Edit): act muss zum Buch gehören.
  if (typeof req.body?.act_id !== 'undefined') {
    const act = plotDb.getAct(toIntId(req.body.act_id));
    if (!act || act.book_id !== beat.book_id || act.user_email !== userEmail) {
      return res.status(400).json({ error_code: 'ACT_MISMATCH' });
    }
    fields.act_id = act.id;
  }
  // thread_id-Zuordnung (Strang) — null/'' → „ohne Strang"-Lane, unbekannt/fremd → 400.
  if (typeof req.body?.thread_id !== 'undefined') {
    fields.thread_id = _resolveThreadId(beat.book_id, userEmail, req.body.thread_id);
    if (fields.thread_id === undefined) return res.status(400).json({ error_code: 'THREAD_NOT_FOUND' });
  }
  // Akt-Strang-Kompatibilität des RESULTIERENDEN Paars prüfen (Hybrid-Akte).
  if (typeof fields.act_id !== 'undefined' || typeof fields.thread_id !== 'undefined') {
    const effActId = typeof fields.act_id !== 'undefined' ? fields.act_id : beat.act_id;
    const effThreadId = typeof fields.thread_id !== 'undefined' ? fields.thread_id : (beat.thread_id ?? null);
    const effAct = plotDb.getAct(effActId);
    if (effAct && !plotDb.actFitsThread(effAct, effThreadId)) {
      return res.status(400).json({ error_code: 'ACT_THREAD_MISMATCH' });
    }
  }
  const figureIds = Array.isArray(req.body?.figure_ids)
    ? plotDb.resolveFigureIds(beat.book_id, userEmail, req.body.figure_ids)
    : undefined;
  const draftFigureIds = Array.isArray(req.body?.draft_figure_ids)
    ? plotDb.resolveDraftFigureIds(beat.book_id, userEmail, req.body.draft_figure_ids)
    : undefined;
  const motifIds = Array.isArray(req.body?.motif_ids)
    ? plotDb.resolveMotifIds(beat.book_id, userEmail, req.body.motif_ids)
    : undefined;
  const locationIds = Array.isArray(req.body?.location_ids)
    ? plotDb.resolveLocationIds(beat.book_id, req.body.location_ids)
    : undefined;

  if (!Object.keys(fields).length && typeof figureIds === 'undefined' && typeof draftFigureIds === 'undefined'
      && typeof motifIds === 'undefined' && typeof locationIds === 'undefined') {
    return res.status(400).json({ error_code: 'NO_FIELDS' });
  }
  const updated = plotDb.updateBeat(id, fields, figureIds, draftFigureIds, motifIds, locationIds);
  if (fields.status && fields.status !== beat.status) {
    logger.info(`[plot] beat status id=${id} ${beat.status}→${fields.status}`);
  }
  if (typeof fields.verworfen !== 'undefined' && fields.verworfen !== beat.verworfen) {
    logger.info(`[plot] beat ${fields.verworfen ? 'verworfen' : 'reaktiviert'} id=${id}`);
  }
  res.json(_withAnchor(updated));
});

router.delete('/beats/:id', (req, res) => {
  const beat = _loadOwned(req, res, plotDb.getBeatMeta, 'BEAT_NOT_FOUND');
  if (!beat) return;
  plotDb.deleteBeat(beat.id);
  logger.info(`[plot] beat delete id=${beat.id} book=${beat.book_id}`);
  res.json({ ok: true });
});

router.put('/beats/order', jsonBody, (req, res) => {
  const ctx = _requireBodyBook(req, res);
  if (!ctx) return;
  const order = Array.isArray(req.body?.order) ? req.body.order : null;
  if (!order) return res.status(400).json({ error_code: 'ORDER_REQ' });
  try {
    plotDb.reorderBeats(ctx.bookId, ctx.userEmail, order);
  } catch (e) {
    if (_ORDER_ERR.has(e.code)) return res.status(400).json({ error_code: e.code });
    throw e;
  }
  res.json({ ok: true });
});

// ── Beat-Beziehungen (Kausalität + Setup/Payoff) ────────────────────────────
// Gerichtete Kante from_beat --typ--> to_beat. Beide Beats werden serverseitig aufs
// (Buch, User)-Subset validiert; Selbst-Kanten + Fremd-Verweise sind unmöglich.
// Nur die Validierungs-Codes aus db/plot/relations.js werden 400; jeder andere
// Fehler (DB, Programmierfehler) läuft als 500 an den finalen Fehler-Handler.
router.post('/beat-relations', jsonBody, (req, res) => {
  const ctx = _requireBodyBook(req, res);
  if (!ctx) return;
  const { userEmail, bookId } = ctx;
  let rel;
  try {
    rel = plotDb.createBeatRelation(bookId, userEmail, {
      fromBeatId: toIntId(req.body?.from_beat_id),
      toBeatId: toIntId(req.body?.to_beat_id),
      typ: req.body?.typ,
    });
  } catch (e) {
    if (plotDb.REL_ERROR_CODES.has(e.code)) return res.status(400).json({ error_code: e.code });
    throw e;
  }
  if (!rel) return res.status(400).json({ error_code: 'REL_FAILED' });
  logger.info(`[plot] beat-relation create id=${rel.id} from=${rel.from_beat_id} to=${rel.to_beat_id} book=${bookId}`);
  res.json(rel);
});

// Typ und/oder Richtung einer Kante aendern (statt loeschen + neu anlegen: die ID
// bleibt, Undo-Records behalten ihr Ziel). 409, wenn es die Zielkante schon gibt.
router.patch('/beat-relations/:id', jsonBody, (req, res) => {
  const rel = _loadOwned(req, res, plotDb.getBeatRelation, 'REL_NOT_FOUND');
  if (!rel) return;
  const has = (k) => Object.prototype.hasOwnProperty.call(req.body || {}, k);
  let updated;
  try {
    updated = plotDb.updateBeatRelation(rel, {
      fromBeatId: has('from_beat_id') ? toIntId(req.body.from_beat_id) : undefined,
      toBeatId: has('to_beat_id') ? toIntId(req.body.to_beat_id) : undefined,
      typ: has('typ') ? req.body.typ : undefined,
    });
  } catch (e) {
    if (plotDb.REL_ERROR_CODES.has(e.code)) return res.status(400).json({ error_code: e.code });
    throw e;
  }
  if (!updated) return res.status(409).json({ error_code: 'RELATION_EXISTS' });
  logger.info(`[plot] beat-relation update id=${rel.id} typ=${updated.typ} from=${updated.from_beat_id} to=${updated.to_beat_id} book=${rel.book_id}`);
  res.json(updated);
});

router.delete('/beat-relations/:id', (req, res) => {
  const rel = _loadOwned(req, res, plotDb.getBeatRelation, 'REL_NOT_FOUND');
  if (!rel) return;
  plotDb.deleteBeatRelation(rel.id, rel.user_email);
  logger.info(`[plot] beat-relation delete id=${rel.id} book=${rel.book_id}`);
  res.json({ ok: true });
});

// Router + benannter Export. Der Cast laesst das Import-Gate den Export am
// ungetypten Router auch unter TypeScript 7 sehen (dort greift die Expando-Form nicht).
module.exports = Object.assign(/** @type {Function} */ (router), { buildPlotBoard });
