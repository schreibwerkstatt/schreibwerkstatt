'use strict';
// Gemeinsame Handler-Bausteine der Plot-Routen (routes/plot.js): Besitz-/ACL-
// Vorspann, Eingabe-Parser und die Anker-Anreicherung der Beat-Antworten. Kein
// Router — reine Funktionen, die die Fehler-Response bei Bedarf selbst senden.

const plotDb = require('../db/plot');
const { toIntId } = require('../lib/validate');
const { resolveChapterBookId } = require('../lib/content-ownership');
const { guardBook, sessionEmail } = require('../lib/acl');
const { timeKeyOf } = require('../lib/time-key');
const { anchorReadOpts } = require('../lib/plot-anchor-opts');
const { parseDatum } = require('../lib/datum-parse');
const { parseActAgeRange } = require('../lib/plot-act-age');
const { computeFigureYears } = require('../lib/figure-years');
const { listAnalysedBirthYears } = require('../db/figure-ages');
const { listDatedEventsForPages } = require('../db/zeitstrahl');
const { getBookSettings } = require('../db/book-settings');

// Entity per :id laden + Owner (user_email) + Buch-ACL prüfen. Gibt die Entity
// zurück oder null (die passende Fehler-Response wurde dann bereits gesendet).
// SSoT für die sonst in jedem :id-Handler (Akt/Beat/Thread/Run) wiederholte
// Login-/ID-/Owner-/Guard-Kette.
// Der Login-Check steht VOR dem Guard, weil der Besitz über die E-Mail geprüft
// wird — ohne ihn erschiene „nicht angemeldet" als 404. Gleicher Code wie der Guard.
function _loadOwned(req, res, getFn, notFoundCode) {
  const userEmail = sessionEmail(req);
  if (!userEmail) { res.status(401).json({ error_code: 'NOT_LOGGED_IN' }); return null; }
  const id = toIntId(req.params.id);
  if (!id) { res.status(400).json({ error_code: 'INVALID_ID' }); return null; }
  const row = getFn(id);
  if (!row || row.user_email !== userEmail) { res.status(404).json({ error_code: notFoundCode }); return null; }
  if (!guardBook(req, res, row.book_id, 'editor')) return null;
  return row;
}

// Book-skopierte Collection-Handler (kein :id): Login + book_id + ACL-Guard in
// einem Schritt. Gibt { userEmail, bookId } zurück oder null (die passende
// Fehler-Response wurde dann bereits gesendet). Pendant zu _loadOwned für die
// :id-Handler — SSoT für die sonst in jedem GET-Collection-Handler wiederholte
// book_id-/Guard-Kette (den Login prüft der Guard). Der Guard läuft VOR handler-spezifischen
// Zusatz-Validierungen (z.B. draft_id) — kein Leak an nicht-autorisierte Aufrufer.
function _requireBook(req, res) {
  const bookId = toIntId(req.query.book_id);
  if (!bookId) { res.status(400).json({ error_code: 'INVALID_ID' }); return null; }
  if (!guardBook(req, res, bookId, 'editor')) return null;
  return { userEmail: sessionEmail(req), bookId };
}

// chapter_id muss zum Buch gehören, sonst NULL (kein Fremd-Verweis).
function _validChapterId(bookId, chapterId) {
  if (!chapterId) return null;
  return resolveChapterBookId(chapterId) === bookId ? parseInt(chapterId, 10) : null;
}

// Spannungswert (1–5) für den Spannungsbogen. undefined = ungültig (→ 400
// INVALID_INTENSITAET), null = leeren. Ganzzahl oder Ziffern-String, sonst nichts.
function _parseIntensitaet(raw) {
  if (raw === null || raw === '') return null;
  const n = typeof raw === 'number' ? raw
    : (typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? parseInt(raw, 10) : NaN);
  return (Number.isInteger(n) && n >= 1 && n <= 5) ? n : undefined;
}

// 0/1-Flag (verworfen, archiviert): nur true/false/0/1 — alles andere ist ein
// Client-Fehler (→ 400 INVALID_FLAG), kein stilles truthy-Casting ("false" → 1).
function _parseFlag(raw) {
  if (raw === true || raw === 1) return 1;
  if (raw === false || raw === 0) return 0;
  return undefined;
}

// Anker-Felder (occ_count, occ_top) wie im Board-Payload — derselbe Lese-Filter
// (Score-Floor + nur anspringbare Fundstellen), damit das Drift-Badge nach
// POST/PATCH dieselbe Zahl zeigt wie nach dem nächsten GET /plot. Dazu das
// abgeleitete Zeitfenster `zeit_key` (lib/time-key.js) — zur Lesezeit aus dem
// Freitext gerechnet, nie gespeichert, damit es nicht neben `zeit` driftet.
const _anchorOpts = anchorReadOpts;
function _withAnchor(beat, occ) {
  if (!beat) return beat;
  const e = occ || plotDb.beatOccurrenceEntry(beat.id, { ..._anchorOpts(beat.user_email || null), includeHidden: true });
  return {
    ...beat, occ_count: e ? e.count : 0, occ_top: e ? e.top : [],
    occ_hidden: e?.hidden || [], occ_hidden_count: e?.hiddenCount || 0,
    occ_best_rerank: e ? e.bestRerank : null, zeit_key: timeKeyOf(beat.zeit),
  };
}

// Zeitdaten der Katalog-Figuren für die Plot-Zeit (Zeit-Messung, Zeitvorschlag,
// Alters-Chip): fig_id → { name, geburtsjahr, geburtsjahr_quelle, stand }.
//   geburtsjahr — Steckbrief (figures.geburtstag), sonst das Geburtsjahr der
//     Alters-Analyse (db/figure-ages.js#listAnalysedBirthYears: aus dem Text
//     sicher belegt, ohne zweites Geburtsjahr im Text). `geburtsjahr_quelle` sagt welches
//     ('steckbrief' | 'text'). Ein nur aus Zeitstrahl-Ereignissen abgeleitetes
//     Jahr zählt nicht — „Geburt von X" hängt oft an der falschen Figur.
//   stand — wo der Text bei der Figur steht: ihr spätestes eigenes, sicher
//     datiertes Ereignis (lib/figure-years.js, nur bei echter Zeitlinie). Ohne
//     eigenes Ereignis null, nicht der Buch-Fallback.
// `stand: false` spart die Zeitlinien-Rechnung, wo nur Name + Geburtsjahr
// gebraucht werden (Board-Load: Alters-Chip und Akt-Fenster).
function _figureTimeMap(bookId, userEmail, { stand = true } = {}) {
  const years = stand ? computeFigureYears(bookId, userEmail) : null;
  const analysed = listAnalysedBirthYears(bookId, userEmail);
  const out = new Map();
  for (const f of plotDb.listFigureIdentities(bookId, userEmail)) {
    const p = f.geburtstag ? parseDatum(f.geburtstag) : null;
    const steckbrief = p && Number.isInteger(p.year) ? p.year : null;
    const text = analysed.has(f.id) ? analysed.get(f.id) : null;
    const fy = years && years.get(f.id);
    out.set(f.fig_id, {
      name: f.kurzname || f.name,
      geburtsjahr: steckbrief ?? text,
      geburtsjahr_quelle: steckbrief != null ? 'steckbrief' : (text != null ? 'text' : null),
      stand: fy && fy.anchor_ereignis != null && fy.jahr_im_roman != null
        ? { jahr: fy.jahr_im_roman, ereignis: fy.anchor_ereignis } : null,
    });
  }
  return out;
}

// act_id → { name, von, bis } für Akte, deren Name eine Altersspanne trägt.
function _actAgeMap(acts) {
  const out = new Map();
  for (const a of acts || []) {
    const r = parseActAgeRange(a.name);
    if (r) out.set(a.id, { name: a.name, ...r });
  }
  return out;
}

// thread_id → fig_id der Katalog-Hauptfigur (Werkstatt-Figuren haben kein Geburtsjahr).
function _threadFigMap(threads) {
  return new Map((threads || []).filter(t => t.fig_id).map(t => [t.id, t.fig_id]));
}

// Figuren-Bindung eines Strangs auflösen + aufs (Buch, User)-Subset validieren.
// figure_id kommt als TEXT-fig_id (Frontend-Identität) → INTEGER figures.id;
// draft_figure_id ist bereits INTEGER draft_figures.id. Fremd/leer → null.
function _resolveThreadFigure(bookId, userEmail, rawFigId) {
  return rawFigId ? (plotDb.resolveFigureIds(bookId, userEmail, [rawFigId])[0] || null) : null;
}
function _resolveThreadDraftFigure(bookId, userEmail, rawDraftId) {
  return rawDraftId ? (plotDb.resolveDraftFigureIds(bookId, userEmail, [rawDraftId])[0] || null) : null;
}

// Eingabe für lib/plot-zeit-vorschlag.js (GET /plot/zeit-vorschlaege): Beats im
// Buch ohne Zeit, je Beat die beste anspringbare Fundstelle (derselbe Lese-
// Filter wie das Drift-Badge) plus die übrigen als Konkurrentinnen, die
// datierten Ereignisse ALLER dieser Abschnitte und das Jahresfenster des Akts
// für die Strang-Figur (Altersspanne im Aktnamen + Geburtsjahr; bis obere
// Grenze + 1 wie public/js/book/plot/zeit.js#aktFenster).
function _zeitVorschlagInput(bookId, userEmail) {
  const beats = plotDb.listBeats(bookId, userEmail)
    .filter(b => b.status === 'im_buch' && !b.verworfen && !(b.zeit || '').trim());
  const occMap = plotDb.beatOccurrenceMap(bookId, userEmail, _anchorOpts());
  const actAges = _actAgeMap(plotDb.listActs(bookId, userEmail));
  const threadFig = _threadFigMap(plotDb.listThreads(bookId, userEmail));
  const births = actAges.size ? _figureTimeMap(bookId, userEmail, { stand: false }) : new Map();
  const topPage = new Map(), rivals = new Map(), aktFenster = new Map();
  const pageIds = new Set();
  for (const b of beats) {
    const occ = (occMap.get(b.id)?.top || []).filter(o => o.page_id);
    if (!occ.length) continue;
    const [top, ...rest] = occ.map(o => ({ page_id: o.page_id, page_name: o.page_name, score: o.score }));
    topPage.set(b.id, top);
    rivals.set(b.id, rest);
    for (const o of occ) pageIds.add(o.page_id);
    const age = actAges.get(b.act_id);
    const geb = age && b.thread_id != null ? births.get(threadFig.get(b.thread_id))?.geburtsjahr : null;
    if (Number.isInteger(geb)) aktFenster.set(b.id, { name: age.name, from: geb + age.von, to: geb + age.bis + 1 });
  }
  return {
    beats, topPage, rivals, aktFenster,
    eventsByPage: listDatedEventsForPages(bookId, userEmail, [...pageIds]),
    lang: getBookSettings(bookId, userEmail)?.language || 'de',
  };
}

module.exports = {
  _loadOwned, _requireBook, _validChapterId, _parseIntensitaet, _parseFlag,
  _anchorOpts, _withAnchor, _resolveThreadFigure, _resolveThreadDraftFigure,
  _figureTimeMap, _actAgeMap, _threadFigMap, _zeitVorschlagInput,
};
