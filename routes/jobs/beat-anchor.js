'use strict';
// Beat-Verankerung (Plot-Werkstatt, Ist-Index): findet die tatsächlichen Fund-
// stellen der geplanten Beats im Buchtext und legt sie in plot_beat_occurrences
// ab (Full-Replace pro Beat). Rein rückwärtsgewandt — liest bestehende Inhalte,
// schreibt NIE in den Buchtext. Kein KI-Prompt/callAI: die Erkennung nutzt den
// bereits vorhandenen Embedding-Index (semantische Ähnlichkeit zu titel+
// beschreibung; die Freitext-Pipeline fusioniert intern schon FTS dazu) — fehlt
// das Backend, fällt der Anchor auf reine FTS über den Beat-Titel zurück.
//
// Der Soll-Ist-Abgleich (beat.status vs. Fundstellen-Dichte) treibt das Drift-
// Badge auf der Beat-Karte. Pendant zur Motiv-Werkstatt (routes/jobs/motif-scan.js).

const express = require('express');
const {
  makeJobLogger, updateJob, completeJob, failJob,
  createJob, enqueueJob, findActiveJobId, jsonBody, startBookJob, i18nError, setJobModel, EMBED_PROVIDER, jobAbortSignal } = require('./shared');
const plotDb = require('../../db/plot');
const appSettings = require('../../lib/app-settings');
const embed = require('../../lib/embed');
const retrieval = require('../../lib/semantic-retrieval');
const { getSceneTitleForUser } = require('../../db/book-chat/figures');
const searchIndex = require('../../lib/search');
const logger = require('../../logger');
const { decorateSemanticHits, learningPayload } = require('../../lib/semantic-learning/runtime');
const rerank = require('../../lib/rerank');
const { beatQuery } = require('../../lib/beat-search');
const { ALL_PASSAGES, bestPerEntity, withSummaryScope, splitSummaries, orderWithSummaries } = require('../../lib/anchor-passages');

const beatAnchorRouter = express.Router();

// Fund-Kinds im Text (Seiten + Szenen — genau die, die plot_beat_occurrences via
// CHECK erlaubt; Figuren-Chunks des Embedding-Index sind für Beats nicht sinnvoll).
const SCAN_KINDS = ['page', 'scene'];
// Fundstellen je Beat (Abschnitte/Szenen, nicht Passagen).
const TOP_K = 25;

const { plainSnippet: _plainSnippet, makeLiveSnippets, pickSnippets } = require('../../lib/anchor-snippet');
const { throwIfAborted: throwIfSignalAborted } = require('../../lib/abort.js');

function _occKey(kind, entityId) { return `${kind}:${entityId}`; }
function _toOcc(kind, entityId, score, snippet, source, rerankScore = null, learning = null) {
  const isPage = kind === 'page';
  return { kind, pageId: isPage ? entityId : null, sceneId: isPage ? null : entityId, score, snippet, source, rerankScore, learning };
}

// Fundstellen eines Beats sammeln. Query = titel + beschreibung. Semantisch (mit
// interner FTS-Fusion) wenn das Embedding-Backend läuft, sonst reine FTS über den
// Titel. Dedup pro (kind, entity) — ein Ort zählt einmal.
//
// Konfidenz ist der ROHE COSINUS (`semScore`, 0–1), nicht `score`: bei Hybrid ist
// `score` der RRF-Wert (Rang-Fusion, max. ~0.03), mit Rerank die Rerank-Relevanz —
// beides nicht gegen eine absolute Schwelle vergleichbar. Reine FTS-Fusions-
// Kandidaten (semScore null) sind semantisch nicht belegt und werden übersprungen
// (Muster routes/jobs/motif-scan.js). Gespeichert wird semScore.
//
// minScore: Cosinus-Untergrenze fürs Speichern. Für „im Buch"-Beats die Bestätigungs-
// Schwelle (plot.anchor.confirm_min_score) — ohne sie liefert die Nächster-Nachbar-
// Suche für JEDEN Beat Treffer, und „confirmed" hiesse nichts. Für „geplant"-Beats die
// höhere Promotion-Schwelle (sonst Vorschlags-Flut). Ist der Beat geplant (minScore
// = Promotion), wird der reine FTS-Fallback übersprungen: ein wörtlicher Titel-
// Treffer ist ohne Semantik ein zu schwaches Promotion-Signal.
//
// `userEmail` (gesetzt = Besitz-Filter): Szenen sind Analyse-Daten pro User, der
// Embedding-/FTS-Index hängt nur am Buch — Szenen eines Mitautors fallen weg. Der
// User-Scope greift schon in der Suche (vor dem topK-Schnitt, semantisch wie
// FTS); `own` bleibt als zweite Schicht.
//
// `opts.snippetFor` (hit → Passage | null): Live-Passage (lib/anchor-snippet.js),
// null = Stelle steht so nicht mehr auf der Seite → Treffer verworfen. Default:
// Chunk-Text. Den Auszug schneidet pickSnippets an der passenden Stelle heraus.
//
// `opts.restrictTo` ({ page:[ids], scene:[ids] } | null): Figuren-Scope aus
// db/plot#anchorFigureScope — gesucht wird nur, wo die Figur des Beats vorkommt,
// und zwar VOR dem topK-Schnitt (semanticQuery#restrictTo), damit der Filter keine
// Belege kostet. Bewusst nicht über Figurennamen im Suchtext: der Name träfe jede
// Stelle mit der Figur, Cosinus und Rerank stiegen für jeden Beat (gemessen am
// Buch «Der Amoklauf»: geplante Beats mit Rerank 0.8–0.9) — Drift und Promotion
// verlören ihre Aussage.
//
// `opts.rerankFloor` (nur Promotion): Untergrenze des Cross-Encoder-Werts. Der
// Cosinus allein trennt «dasselbe Thema» nicht von «dieses Ereignis»; ein Treffer
// ohne Rerank-Wert (Reranker aus) fällt auf das reine Cosinus-Tor zurück.
// `opts.rerankMargin` (nur Promotion, zusammen mit rerankFloor): Mindestabstand des
// besten zum zweitbesten Rerank-Wert. Der Cross-Encoder prüft dafür nur den Titel
// als Kernaussage; Retrieval + Hybrid nutzen weiterhin Titel + Beschreibung. Die
// so gefundene beste Passage muss `rerankFloor` danach auch gegen Titel +
// Beschreibung erreichen: ein kurzer Titel passt sonst auf eine Stelle, die der
// Rest des Plans widerlegt.
//
// Je Abschnitt gehen alle Passagen an die Suche, die beste zählt (lib/anchor-
// passages.js). Bei „im Buch"-Beats suchen die Inhaltsangaben mit; sie bestimmen
// nur die Reihenfolge der Rückgabe, nie einen Treffer oder Wert.
async function _anchorBeat(bookId, beat, useSemantic, signalFn, minScore = 0, opts = {}) {
  const { promote = minScore > 0, snippetFor = null, restrictTo = null, rerankFloor = 0, rerankMargin = 0 } = opts;
  const inScope = h => !restrictTo || (restrictTo[h.kind] || []).includes(Number(h.entity_id));
  const scoped = Object.prototype.hasOwnProperty.call(opts, 'userEmail');
  const own = h => !scoped || h.kind !== 'scene' || getSceneTitleForUser(h.entity_id, opts.userEmail ?? null) != null;
  const found = new Map();
  const query = beatQuery(beat);
  if (!query) return [];

  if (useSemantic) {
    const hits = await retrieval.semanticQuery(bookId, query, {
      kinds: promote ? SCAN_KINDS : [...SCAN_KINDS, 'summary'], ...ALL_PASSAGES,
      signal: signalFn(), strictRerank: true, background: true,
      ...(scoped ? { user: opts.userEmail ?? null } : {}),
      ...(restrictTo ? { restrictTo: promote ? restrictTo : withSummaryScope(restrictTo) } : {}),
      // Die Beschreibung erweitert den Suchraum; die Promotion darf aber nur die
      // Kernaussage des Titels belegen, nicht einen beliebigen Nebenaspekt davon.
      ...(promote && beat.titel ? { rerankQuery: beat.titel } : {}),
    });
    const { text, summaries } = splitSummaries(hits);
    const usable = text.filter(h => h.semScore != null && own(h) && inScope(h)
      && !(minScore > 0 && h.semScore < minScore));
    let candidates = await bestPerEntity(usable, snippetFor || (h => _plainSnippet(h.text, Infinity)), TOP_K);
    candidates = await pickSnippets(candidates, query, { signal: signalFn(), background: true });
    const bestPassage = candidates[0]?.h;
    // Lernmetadaten beziehen sich auf denselben Live-Auszug, den der Autor später
    // bewertet. Ohne aktives, validiertes Konto-Modell ist learningAccepted null.
    candidates = decorateSemanticHits(candidates.map(c => ({ ...c.h, text: c.snippet })), {
      task: 'beat', userEmail: scoped ? opts.userEmail : null, bookId, queryText: query,
      extra: { description: beat.beschreibung ? 1 : 0, figureScoped: restrictTo ? 1 : 0 },
    }).map(h => ({ h, snippet: h.text }));
    // Erst alle Cosinus-tauglichen Kandidaten kennen, dann die Rerank-Tore anwenden:
    // auch ein Zweittreffer UNTER rerankFloor beweist, dass der beste Treffer nicht
    // dominiert. Die Dominanz wird VOR dem gelernten Gate bestimmt — sonst könnte
    // ein modellseitig verworfener Zweittreffer eine falsche Promotion erzeugen.
    const scored = promote && rerankFloor > 0 && rerankMargin > 0
      ? candidates.filter(c => c.h.rerankScore != null).sort((a, b) => b.h.rerankScore - a.h.rerankScore)
      : [];
    const ambiguous = scored.length > 1
      && scored[0].h.rerankScore - scored[1].h.rerankScore < rerankMargin;
    if (promote && rerankFloor > 0 && !ambiguous && bestPassage?.rerankScore >= rerankFloor
      && !(await _planMatches(query, beat, bestPassage.text, rerankFloor, signalFn()))) return [];
    for (const { h, snippet } of orderWithSummaries(candidates, summaries)) {
      if (promote && h.rerankScore != null
        && ((rerankFloor > 0 && h.rerankScore < rerankFloor) || ambiguous)) continue;
      // Zusätzliches kontospezifisches Gate NACH den Fachfiltern. Ein positiv
      // bewerteter Treffer ist nur vor diesem Modellfilter geschützt. Verworfen
      // heisst ausgeblendet, nicht weg: die Fundstelle wird gespeichert, zählt
      // nie als Beleg und bleibt im Popover korrigierbar — sonst sähe das Modell
      // seine falsch Negativen nie.
      const hidden = h.learningAccepted === false && h.feedback?.label !== 1;
      found.set(_occKey(h.kind, h.entity_id), {
        ..._toOcc(h.kind, h.entity_id, h.semScore, snippet, 'semantic', h.rerankScore ?? null, learningPayload(h)),
        ...(hidden ? { hidden: true } : {}),
      });
    }
  } else {
    if (promote) return []; // Promotion nur mit Semantik — FTS-Titel-Treffer zu schwach.
    // Ohne Embedding-Backend: wörtliche FTS über den Beat-Titel (kürzer, präziser
    // als die ganze Beschreibung als Textblob).
    let r;
    try { r = searchIndex.query(beat.titel || '', { bookId, kinds: SCAN_KINDS, limit: TOP_K, ...(scoped ? { user: opts.userEmail ?? null } : {}) }); }
    // Weiterwerfen statt []: ein leeres Ergebnis ersetzte die Fundstellen des Beats
    // per Full-Replace durch nichts (Drift-Badge). Der Fehler-Zweig je Beat lässt
    // die bisherigen stehen — wie im Motiv-Scan.
    catch (e) { logger.warn(`[beat-anchor] FTS "${beat.titel}" fehlgeschlagen: ${e.message}`); throw e; }
    for (const h of (r.hits || [])) {
      if (!own(h) || !inScope(h)) continue;
      found.set(_occKey(h.kind, h.entity_id), _toOcc(h.kind, h.entity_id, null, _plainSnippet(h.snippet || h.title), 'trigger'));
    }
  }

  return [...found.values()];
}

// Trägt die Passage auch den ganzen Plan (Titel + Beschreibung)? Ohne Beschreibung
// oder ohne Reranker gibt es nichts zusätzlich zu prüfen.
async function _planMatches(query, beat, passage, floor, signal) {
  if (!String(beat.beschreibung || '').trim() || !rerank.isEnabled()) return true;
  const [r] = await rerank.rerank(query, [passage], { signal, background: true });
  const ok = !!r && r.score >= floor;
  if (!ok) logger.info(`[beat-anchor] Beat ${beat.id}: Titel belegt, ganzer Plan nicht (Rerank ${r ? r.score.toFixed(3) : '–'} < ${floor}) — keine Promotion.`);
  return ok;
}

async function runBeatAnchorJob(jobId, bookId, userEmail) {
  const log = makeJobLogger(jobId);
  try {
    const signal = () => jobAbortSignal(jobId);
    const throwIfAborted = () => {
      throwIfSignalAborted(signal());
    };

    const useSemantic = embed.isEnabled();
    setJobModel(jobId, useSemantic ? EMBED_PROVIDER : null, useSemantic ? embed.getConfig().model : null);
    if (useSemantic && !retrieval.indexReady(bookId)) {
      // Backend da, Index aber noch nicht vollständig (Erstindex, Modellwechsel):
      // die Suche fände nichts, ein Full-Replace mit [] hiesse „nicht im Text" →
      // Drift-Badges auf jedem Beat. Nichts anfassen. Fehler statt `done`: ein
      // `done`-Lauf in job_runs zählt als „verankert" (beatAnchorLastRun).
      throw i18nError('job.error.anchorNoIndex');
    }
    // Promotion-Schwelle für GEPLANTE Beats (hoch, sonst Vorschlags-Flut). 0 = aus.
    const promoteFloor = Number(appSettings.get('plot.anchor.promote_min_score')) || 0;
    // Bestätigungs-Schwelle für „im Buch"-Beats (Cosinus). 0 = jeder semantische Treffer.
    const confirmFloor = Number(appSettings.get('plot.anchor.confirm_min_score')) || 0;
    // Zweites Promotion-Tor: Cross-Encoder-Wert (nur wenn der Reranker läuft). 0 = aus.
    const rerankFloor = Number(appSettings.get('plot.anchor.promote_min_rerank')) || 0;
    // Drittes Promotion-Tor: der beste Titel-Beleg muss den Zweittreffer dominieren.
    const rerankMargin = Number(appSettings.get('plot.anchor.promote_min_rerank_margin')) || 0;
    // Verankert werden nicht-verworfene Beats beider Status:
    //   - „im Buch": Treffer ≥ confirmFloor (Soll-Ist-Drift — ist das laut Plan
    //     Geschriebene wirklich im Text?).
    //   - „geplant": nur Treffer ≥ promoteFloor (Promotion-Erkennung — offenbar schon
    //     geschrieben? → Vorschlag „auf im Buch setzen"). Bei promoteFloor = 0 werden
    //     geplante Beats nicht gescannt (Feature aus).
    // Verworfene Beats haben kein Soll „im Text"; ihre evtl. vorhandenen Alt-Fundstellen
    // werden geleert (kein Stale-Index nach Rückstufung/Verwerfen).
    const allBeats = plotDb.listBeatsForAnchor(bookId, userEmail);
    const beats = allBeats.filter(b => !b.verworfen
      && (b.status === 'im_buch' || (b.status === 'geplant' && promoteFloor > 0)));
    const anchoredIds = new Set(beats.map(b => b.id));
    for (const b of allBeats) {
      if (!anchoredIds.has(b.id)) plotDb.replaceBeatOccurrences(b.id, bookId, []);
    }
    updateJob(jobId, { statusText: 'job.phase.beatAnchor', statusParams: { done: 0, total: beats.length }, progress: 5 });

    let totalOcc = 0, totalHidden = 0;
    let failed = 0;
    const snippetFor = makeLiveSnippets(bookId);
    for (let i = 0; i < beats.length; i++) {
      throwIfAborted();
      const beat = beats[i];
      const promote = beat.status !== 'im_buch';
      const minScore = promote ? promoteFloor : confirmFloor;
      // Ein Fehler (Embedding-/Rerank-Endpunkt weg, kaputte Query) kostet nur diesen Beat:
      // geloggt, übersprungen, seine bisherigen Fundstellen bleiben stehen (kein
      // Full-Replace mit [] — ein Ausfall ist keine Aussage „nicht im Text"). Auch der
      // Schreibschritt gehört dazu: verschwindet eine Seite/Szene zwischen Suche und
      // Write (FK-Fehler), kostet das nur diesen Beat, nicht den Lauf.
      try {
        const rows = await _anchorBeat(bookId, beat, useSemantic, signal, minScore, {
          promote, userEmail, snippetFor, rerankFloor, rerankMargin,
          restrictTo: plotDb.anchorFigureScope(beat.figure_ids),
        });
        // false = Beat während des Laufs gelöscht → nichts zu schreiben.
        if (plotDb.replaceBeatOccurrences(beat.id, bookId, rows)) {
          totalOcc += rows.filter(r => !r.hidden).length;
          totalHidden += rows.filter(r => r.hidden).length;
        }
      } catch (e) {
        if (e.name === 'AbortError') throw e;
        failed++;
        log.warn(`Beat-Anchor: Beat ${beat.id} übersprungen: ${e.message}`);
      }
      updateJob(jobId, {
        statusText: 'job.phase.beatAnchor', statusParams: { done: i + 1, total: beats.length },
        progress: 5 + Math.round(((i + 1) / Math.max(beats.length, 1)) * 90),
      });
    }

    log.info(`Beat-Anchor ${bookId}: ${beats.length} Beats, ${totalOcc} Fundstellen, ${totalHidden} vom Lernmodell ausgeblendet, ${failed} fehlgeschlagen (semantisch=${useSemantic}).`);
    // Kein Beat durchgekommen → Fehler statt `done`: ein `done`-Lauf zählt als
    // „verankert" (beatAnchorLastRun), obwohl nichts gesucht wurde.
    if (beats.length && failed === beats.length) throw i18nError('job.error.anchorSearchDown');
    completeJob(jobId, { beats: beats.length, occurrences: totalOcc, failed, semantic: useSemantic }, null,
      `${beats.length} Beats, ${totalOcc} Fundstellen`);
  } catch (e) {
    if (e.name !== 'AbortError') log.error(`Beat-Anchor Fehler: ${e.message}`, { stack: e.stack });
    failJob(jobId, e);
  }
}

// Nacht-Cron: hält den Ist-Index aller Bücher/User frisch (nach dem embed-Reindex).
// Ein Anchor pro (Buch, User) mit Beats; Dedup gegen laufende Jobs.
const { db } = require('../../db/schema');
const { hasBookRole } = require('../../db/book-access');
async function anchorAllBooks() {
  const scopes = db.prepare('SELECT DISTINCT book_id, user_email FROM plot_beats').all();
  let enqueued = 0, skipped = 0;
  const semantic = embed.isEnabled();
  for (const { book_id, user_email } of scopes) {
    // Zugriff entzogen → kein Lauf (gleiche Mindestrolle wie der manuelle Start).
    if (!hasBookRole(book_id, user_email, 'editor')) { skipped++; continue; }
    // Ohne fertigen Index würde der Lauf nur mit anchorNoIndex scheitern.
    if (semantic && !retrieval.indexReady(book_id)) { skipped++; continue; }
    if (findActiveJobId('beat-anchor', book_id, user_email)) { skipped++; continue; }
    const jobId = createJob('beat-anchor', book_id, user_email, 'job.label.beatAnchor', null, book_id);
    enqueueJob(jobId, () => runBeatAnchorJob(jobId, book_id, user_email));
    enqueued++;
  }
  logger.info(`Beat-Anchor (Cron): ${enqueued} Scope(s) eingereiht, ${skipped} übersprungen (läuft bereits, kein Index oder kein Zugriff).`);
  return { enqueued, skipped };
}

beatAnchorRouter.post('/beat-anchor', jsonBody, (req, res) => startBookJob(req, res, {
  type: 'beat-anchor',
  minRole: 'editor',
  label: 'job.label.beatAnchor',
  run: (jobId, { bookId, userEmail }) => runBeatAnchorJob(jobId, bookId, userEmail),
}));

module.exports = { beatAnchorRouter, runBeatAnchorJob, anchorAllBooks, _anchorBeat };
