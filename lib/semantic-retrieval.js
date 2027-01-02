'use strict';
// Zentraler Freitext-Query-Pfad der semantischen Suche — eine Stelle für alle
// Qualitäts-Stufen, geteilt von der Such-Route und dem Buch-Chat-Tool
// `search_similar`:
//
//   1. Retrieval   — Embedding-Cosinus (embed.min_score als Long-Tail-Floor)
//   2. Hybrid      — optionale Fusion mit der FTS5/bm25-Rangliste via RRF
//                    (embed.hybrid) → exakte Begriffe/Eigennamen kommen zurück
//   3. Reranking   — optionale Cross-Encoder-Nachordnung des Kandidatenpools
//                    (rerank.*) → schärfere Relevanz als Retrieval allein
//
// Rein rückwärtsgewandt (findet Bestehendes, schreibt nie in den Buchtext).
//
// Drei Einstiege:
//   - semanticQuery()    — Freitext-Anfrage (Retrieval → Hybrid → Rerank).
//   - similarToEntity()  — „ähnliche Stellen zu Figur/Szene/Seite": Retrieval über
//                          den gemittelten Entitäts-Vektor (kein Hybrid — kein
//                          Anfragetext), Rerank optional gegen den Entitäts-TEXT.
//   - passagesInEntity() — „was steht in DIESEM Dokument zu X": mehrere Passagen
//                          innerhalb EINER Entität (langes Recherche-PDF).
// rerankOrder() ist das generische Reorder-Primitiv für Pfade mit eigenem
// Retrieval (z.B. die FTS-Literalsuche des Buch-Chats).
// indexReady() sagt, ob für das Buch ein VOLLSTÄNDIGER Index unter dem aktiven
// Modell existiert — Pflicht-Vorprüfung für jeden Konsumenten, der „kein Treffer"
// als „kommt nicht vor" wertet. withNeighbors() erweitert Treffer um die
// benachbarten Chunks derselben Entität (Chat-Kontexte).

const appSettings = require('./app-settings');
const embed = require('./embed');
const rerank = require('./rerank');
const semanticChunks = require('../db/semantic-chunks');
const sourceSemanticChunks = require('../db/source-semantic-chunks');
const searchIndex = require('./search');
const { fuseCandidates } = require('./semantic-fusion');
const logger = require('../logger');

// Passagen je Entität für die Passagen-Suchen (Such-Karte, Buch-Chat-RAG,
// search_similar) — siehe semanticQuery#perEntity.
const PASSAGES_PER_ENTITY = 3;

function _hybridEnabled() {
  return appSettings.get('embed.hybrid') !== false;
}
// Vollständiger Index für das Buch unter dem aktiven Modell vorhanden? Ein
// abgebrochener oder nie gelaufener Index-Lauf → false. Ohne aktives Backend
// gibt es keine Anfrage-Vektoren → ebenfalls false.
function indexReady(bookId) {
  if (!embed.isEnabled() || !bookId) return false;
  return semanticChunks.isIndexed(bookId, embed.getConfig().model);
}

// Wie indexReady, plus Zeitpunkt des letzten vollständigen Laufs (ISO, Beginn des
// Laufs: was danach geändert wurde, steht nicht oder alt im Index). Für Konsumenten,
// die frische Inhalte neben dem Index ergänzen oder dem Modell sagen müssen, dass
// der Index unvollständig ist.
function indexState(bookId) {
  if (!embed.isEnabled() || !bookId) return { ready: false, lastIndexedAt: null };
  const lastIndexedAt = semanticChunks.lastIndexedAt(bookId, embed.getConfig().model);
  return { ready: lastIndexedAt != null, lastIndexedAt };
}

// Treffer um die Nachbar-Chunks (chunk_ix ± radius) derselben Entität erweitern,
// Überlappungsnähte entfernt. Treffer ohne chunk_ix (nur-FTS, Entität nicht
// indiziert) bleiben, wie sie sind. Sync — liest nur die liegenden Chunks.
function withNeighbors(hits, { radius = 1 } = {}) {
  if (!(radius > 0)) return hits;
  const { model } = embed.getConfig();
  return (hits || []).map(h => {
    if (!Number.isInteger(h.chunk_ix)) return h;
    const text = semanticChunks.neighborText(h.kind, h.entity_id, model, h.chunk_ix, radius);
    return text ? { ...h, text } : h;
  });
}

function minScoreFloor() {
  const v = Number(appSettings.get('embed.min_score'));
  return Number.isFinite(v) && v > 0 ? v : 0;
}

// Cross-Encoder-Nachordnung, geteilt von allen drei Retrieval-Pfaden
// (Freitext im Buch, „ähnliche Stellen", Freitext in der Quellen-Bibliothek).
// Sie unterschieden sich nur in der Form ihrer Treffer — die Mechanik
// (topN-Ausschnitt, minScore-Filter, Abort-Weiterreichen, stiller Fallback auf
// die eigene Reihenfolge) ist dieselbe und lag dreimal fast gleich im Modul.
//
// Rückgabe: [{ cand, score, scored }] in finaler Reihenfolge (`scored` = der
// Cross-Encoder hat diesen Kandidaten bewertet), oder `null` wenn Rerank
// aus, ohne Kandidaten oder der Endpunkt nicht erreichbar ist — dann behält der
// Aufrufer seine eigene Reihenfolge. Der Aufrufer mappt `cand` in seine Form.
//
// Der Cross-Encoder bewertet nur die Spitze (`rerank.top_n`). Ohne
// `rerank.min_score` (0) ordnet er bloss: Kandidaten dahinter hängen ungeprüft in
// Retrieval-Reihenfolge an (score 0, unter jedem Rerank-Wert), bis `topK` voll
// ist — wie bei `rerankOrder`; sonst deckelte er jede Anfrage auf top_n Treffer.
// Mit `rerank.min_score` > 0 ist er ein Tor: nur bewertete Kandidaten über der
// Schwelle kommen durch, ungeprüfte nicht. Darum bewertet er mit Tor den Pool bis
// `topK` (in Paketen zu rerank.batch_size), nicht nur `top_n` — sonst deckelte das
// Tor jeden Aufrufer auf top_n Treffer (Motiv-Scan fragt bis zu 500 an). Auf Prod-Daten (bge-m3) war der
// Cosinus allein kein Relevanzmass — Motiv-Fundstellen mit Cosinus 0.45–0.55
// waren zu ~90 % für den Cross-Encoder irrelevant, unabhängig vom Band.
//
// `strict`: ist das Tor konfiguriert (min_score > 0) und der Reranker weg, wirft
// der Aufruf statt still ungefiltert zurückzufallen. Für Konsumenten, die das
// Ergebnis per Full-Replace speichern (Motiv-Scan, Beat-/Figuren-Anker) — ein
// Lauf ohne Tor schrieb dort das Zehnfache an Fundstellen, fast alle Rauschen.
// Ohne Tor ordnet der Reranker nur; der Fallback liefert dann dieselbe Art
// Ergebnis und bleibt auch im strikten Modus still.
//
// `background`: Hintergrund-Job — Reranker mit den Retries des Index-Laufs und
// eigenem Breaker (lib/rerank.js#rerank), wie embedQuery({ background }).
//
// `timings` (optional): Messobjekt des Aufrufers — trägt `rerank` (ms), `reranked`
// (Grösse des bewerteten Pools) und `rerankDeepest` (tiefste Pool-Position, 1-basiert,
// unter den ersten zehn bewerteten Treffern). Liegt die oft am Pool-Ende, hätte ein
// grösserer Pool weitere gute Kandidaten gebracht.
async function _rerankCandidates(queryText, cands, { topK, signal, label, strict = false, gate: gateOpt = true, background = false, timings = null }) {
  if (!rerank.isEnabled()) return null;
  const q = String(queryText == null ? '' : queryText).trim();
  if (!q || !cands.length) return null;
  const rr = rerank.getConfig();
  // gateOpt false: Aufrufer will nur ordnen (Chat, Such-Karte), auch wenn das Tor
  // gesetzt ist — siehe semanticQuery#rerankGate.
  const gate = rr.minScore > 0 && gateOpt !== false;
  const pool = cands.slice(0, gate ? Math.max(rr.topN, topK) : rr.topN);
  let order = null;
  const t0 = performance.now();
  try {
    order = await rerank.rerank(q, pool.map(c => c.text), { signal, background });
  } catch (e) {
    if (timings) timings.rerank = Math.round(performance.now() - t0);
    if (e?.name === 'AbortError') throw e;
    if (strict && gate) throw e;
    // Bei offenem Breaker ist der Ausfall schon einmal geloggt.
    if (!e?.breakerOpen) {
      logger.warn(`[semantic] Reranker (${label}) nicht erreichbar, Fallback auf die Retrieval-Reihenfolge: ${e.message}`);
    }
  }
  if (timings) {
    timings.rerank = Math.round(performance.now() - t0);
    timings.reranked = pool.length;
    if (order?.length) timings.rerankDeepest = Math.max(...order.slice(0, 10).map(o => o.index + 1));
  }
  if (!order || !order.length) return null;
  // Tor nur bei min_score > 0. Ohne Tor wird nichts verworfen — auch kein
  // negativer Wert: Backends, die rohe Logits liefern, bewerten Irrelevantes
  // negativ, und „ordnen" darf dann keine Kandidaten verschlucken.
  const seen = new Set();
  const ranked = [];
  for (const o of order) {
    if (!pool[o.index] || seen.has(o.index)) continue;
    seen.add(o.index);
    if (gate && !(o.score >= rr.minScore)) continue;
    ranked.push({ cand: pool[o.index], score: o.score, scored: true });
  }
  if (gate) return ranked.slice(0, topK);
  // Kandidaten, die der Reranker nicht zurückgab (top_n des Backends kleiner als
  // der Pool), und alle hinter dem Pool hängen ungeprüft in Retrieval-Reihenfolge
  // an. Score: unter jedem bewerteten Wert, damit die Reihenfolge lesbar bleibt.
  const floor = ranked.reduce((m, r) => Math.min(m, r.score), 0);
  const tailScore = Number.isFinite(floor) ? Math.min(0, floor) : 0;
  for (let i = 0; i < cands.length && ranked.length < topK; i++) {
    if (i < pool.length && seen.has(i)) continue;
    ranked.push({ cand: cands[i], score: tailScore, scored: false });
  }
  return ranked.slice(0, topK);
}

// Freitext-Semantiksuche. bookId + query Pflicht. kinds default = alle indizierten
// Kinds. Rückgabe: [{ kind, entity_id, chunk_ix, text, score, semScore }] in
// finaler Reihenfolge (score-Bedeutung: Rerank-Relevanz > RRF-Score > Cosinus,
// je nachdem welche Stufe aktiv ist). Fällt der Reranker aus → RRF/Cosinus.
// user: optionaler User-Scope für die Analyse-Kinds (Szene/Figur/Schauplatz/Fakt),
// greift VOR jedem topK-Schnitt — im Retrieval (searchSimilar) und auf der
// Fusionsliste (die FTS-Seite ist nur buch-skopiert). undefined = kein Filter.
// perEntity/minChunkGap: an searchSimilar durchgereicht. Default 1 = ein Treffer
// (bester Chunk) pro Entität; Passagen-Suchen (Such-Karte, Buch-Chat-RAG,
// search_similar) erlauben mehrere getrennte Passagen derselben Entität — sonst
// fände ein Roman mit einem Abschnitt pro Kapitel höchstens eine Stelle je Kapitel.
// strictRerank: Reranker-Ausfall bei gesetztem Tor wirft (siehe _rerankCandidates).
// background: Hintergrund-Job — Query-Embedding und Reranker mit Index-Retries, ohne den
// Breaker des Anfrage-Pfads (lib/embed.js#embedQuery, lib/rerank.js#rerank).
// restrictTo: { [kind]: entityIds[] } — nur in diesen Entitäten suchen (auch die
// FTS-Seite), vor jedem topK-Schnitt (siehe searchSimilar).
// rerankGate: false = der Reranker ordnet nur, auch wenn rerank.min_score gesetzt ist.
// Für Chat- und Suchwege, die eine Liste zum Lesen liefern: ein leeres Ergebnis läse
// der Chat als «kommt im Buch nicht vor», und auf echten Buch-Chat-Fragen fielen
// mit Tor Treffer weg, ohne dass sich die Reihenfolge besserte (eval/retrieval).
// Default true: Scans und Komplettanalyse filtern mit dem Tor Rauschen weg.
// rerankQuery: optionaler, kürzerer Prüftext nur für den Cross-Encoder. Retrieval
// und Hybrid bleiben bei `query` (Recall), das Reranking bewertet die Kernaussage.
// Jeder Treffer trägt `rerankScore`: Cross-Encoder-Wert, wenn er bewertet wurde,
// sonst null (Reranker aus/ausgefallen/Kandidat hinter dem Pool). Wer gegen das
// Rerank-Tor prüft, prüft rerankScore — `score` ist je nach Stufe RRF oder Cosinus.
// timings: optionales Objekt, das die Stufen in ms mitschreibt (embed, vectors, fts,
// fill, rerank) samt Poolgrössen — für das Zeit-Log der Such-Route. Ändert nichts.
async function semanticQuery(bookId, query, { kinds = null, topK = 20, signal, user, perEntity = 1, minChunkGap, strictRerank = false, restrictTo = null, background = false, rerankQuery = null, rerankGate = true, timings = null } = {}) {
  const q = String(query == null ? '' : query).trim();
  if (!q) return [];

  const { model } = embed.getConfig();
  const useHybrid = _hybridEnabled();
  const useRerank = rerank.isEnabled();
  const rr = useRerank ? rerank.getConfig() : null;

  // Kandidatenpool grösser ziehen als topK, damit Fusion/Rerank Spielraum haben —
  // aber nie kleiner als topK (der Motiv-Scan fragt bis zu 500 Fundstellen an).
  const pool = Math.max(topK, Math.min(100, Math.max(useRerank ? rr.topN : 0, useHybrid ? 30 : 0)));

  const tm = timings || {};
  let t = performance.now();
  const lap = (key) => { const now = performance.now(); tm[key] = Math.round(now - t); t = now; };
  const qVec = await embed.embedQuery(q, { signal, background });
  lap('embed');
  await semanticChunks.warmBookVectors(bookId, model);
  const semHits = semanticChunks.searchSimilar(bookId, model, qVec, {
    kinds, topK: pool, minScore: minScoreFloor(), user, perEntity, minChunkGap, restrictTo,
  });
  lap('vectors');
  tm.semHits = semHits.length;

  let ftsHits = [];
  if (useHybrid) {
    try {
      // anyTerms: ODER statt UND über die Wörter (ohne Füllwörter). Anfragen sind
      // hier meist ganze Sätze (Chat-Frage, Motiv-/Beat-Beschreibung); mit UND
      // träfe die Wortsuche fast nie, und die Stufe holte genau die Eigennamen
      // nicht zurück, für die es sie gibt. bm25 rankt Seiten mit mehr seltenen
      // Treffern ohnehin nach oben.
      const ftsKinds = restrictTo ? Object.keys(restrictTo).filter(k => !kinds || kinds.includes(k)) : kinds;
      const r = ftsKinds && !ftsKinds.length ? { hits: [] } : searchIndex.query(q, { bookId, kinds: ftsKinds, limit: pool, anyTerms: true, user, ...(restrictTo ? { restrictTo } : {}) });
      ftsHits = (r.hits || []).filter(h => (!kinds || kinds.includes(h.kind))
        && (!restrictTo || (restrictTo[h.kind] || []).map(Number).includes(Number(h.entity_id))));
    } catch (e) {
      logger.warn(`[semantic] Hybrid-FTS fehlgeschlagen ("${q}"): ${e.message}`);
    }
  }
  lap('fts');
  tm.ftsHits = ftsHits.length;

  let fused = fuseCandidates(semHits, ftsHits);
  if (user !== undefined && fused.length) {
    const owned = semanticChunks.ownedEntityFilter(bookId, user);
    fused = fused.filter(c => owned(c.kind, c.entity_id));
  }
  tm.fused = fused.length;
  if (!fused.length) return [];
  _fillLexicalOnly(fused, model, qVec);
  lap('fill');

  const ranked = await _rerankCandidates(rerankQuery == null ? q : rerankQuery, fused, { topK, signal, label: 'Freitext', strict: strictRerank, gate: rerankGate, background, timings });
  if (ranked) {
    return ranked.map(({ cand, score, scored }) => ({
      kind: cand.kind, entity_id: cand.entity_id, chunk_ix: cand.chunk_ix, text: cand.text,
      score, semScore: cand.semScore, rerankScore: scored ? score : null,
    }));
  }
  // sonst: still auf die Fusions-Reihenfolge zurückfallen

  return fused.slice(0, topK).map(c => ({
    kind: c.kind,
    entity_id: c.entity_id,
    chunk_ix: c.chunk_ix,
    text: c.text,
    // Hybrid: RRF-Score (listen-intern vergleichbar). Reine Semantik: Cosinus.
    score: useHybrid ? c.rrf : (c.semScore != null ? c.semScore : c.rrf),
    // Roher Cosinus (0–1, oder null für reine FTS-Fusions-Kandidaten). Stabil und
    // absolut interpretierbar, unabhängig von Hybrid/Rerank — Aufrufer, die eine
    // Konfidenz brauchen (Motiv-Ist-Index), lesen semScore statt score.
    semScore: c.semScore,
    rerankScore: null,
  }));
}

// Nur-FTS-Kandidaten (exakter Begriff, aber kein semantischer Top-Treffer) tragen
// aus der Fusion nur Titel + ein ~12-Wort-Snippet. Genau diese Eigennamen-Treffer
// sind der Grund für die Hybrid-Stufe — als Fragment wären sie für Reranker und
// Chat-Kontext fast wertlos. Ist die Entität indiziert, bekommt sie hier ihren
// besten Chunk (Text, chunk_ix und echten Cosinus als semScore). Nicht indizierte
// Kinds (Kapitel, Ideen, Songs) behalten das Snippet.
const _SEM_KINDS = new Set(['page', 'scene', 'figure', 'research', 'location', 'fact']);
function _fillLexicalOnly(cands, model, qVec) {
  for (const c of cands) {
    if (c.semRank != null || !_SEM_KINDS.has(c.kind)) continue;
    const best = semanticChunks.searchInEntity(c.kind, c.entity_id, model, qVec, { topK: 1 })[0];
    if (!best) continue;
    c.text = best.text;
    c.chunk_ix = best.chunk_ix;
    c.semScore = best.score;
  }
}

// Obergrenze für den synthetischen Rerank-Query-Text einer Entität. bge-reranker
// verträgt lange Eingaben; 2000 Zeichen decken Figuren-Beschreibung / Szenen-Text
// repräsentativ ab, ohne den Cross-Encoder mit einer ganzen Seite zu fluten.
const ENTITY_QUERY_MAXCHARS = 2000;

// „Ähnliche Stellen zu Entität" (Button an Figuren/Szenen/Seiten). Retrieval über
// den gemittelten Entitäts-Vektor — kein Score-Floor, hier zählt Recall (der
// gemittelte Vektor rankt tendenziell tiefer als eine Freitext-Anfrage). Bei
// aktivem Reranker wird der Kandidatenpool anschliessend per Cross-Encoder gegen
// den Entitäts-TEXT geschärft (behebt die schwache Reine-Vektor-Präzision dieses
// Pfads). Der Reranker ordnet hier nur, auch mit rerank.min_score > 0: beide
// Konsumenten (Such-Karte «Ähnliche Stellen», Recherche-Vorschläge/-Abgleich über
// lib/research-retrieval.js) lesen eine Liste — wie semanticQuery mit rerankGate:false.
// Rückgabe: { notIndexed, hits:[{ kind, entity_id, text, score }] }.
// user/restrictTo: wie bei semanticQuery. timings: wie bei semanticQuery (vectors, rerank).
async function similarToEntity(bookId, likeKind, likeId, { kinds = null, topK = 20, signal, user, restrictTo = null, timings = null } = {}) {
  const { model } = embed.getConfig();
  const qVec = semanticChunks.getEntityVector(likeKind, likeId, model);
  if (!qVec) return { notIndexed: true, hits: [] };

  const useRerank = rerank.isEnabled();
  const rr = useRerank ? rerank.getConfig() : null;
  const pool = useRerank ? Math.min(100, Math.max(topK, rr.topN)) : topK;

  const t0 = performance.now();
  await semanticChunks.warmBookVectors(bookId, model);
  const cands = semanticChunks.searchSimilar(bookId, model, qVec, {
    kinds, topK: pool, excludeKind: likeKind, excludeEntityId: likeId, user, restrictTo,
  });
  if (timings) { timings.vectors = Math.round(performance.now() - t0); timings.semHits = cands.length; }
  if (!cands.length) return { notIndexed: false, hits: [] };

  if (useRerank) {
    const qText = semanticChunks.getEntityText(likeKind, likeId, model, ENTITY_QUERY_MAXCHARS);
    const ranked = await _rerankCandidates(qText, cands, { topK, signal, label: 'ähnliche Stellen', gate: false, timings });
    if (ranked) {
      return {
        notIndexed: false,
        hits: ranked.map(({ cand, score, scored }) => ({
          kind: cand.kind, entity_id: cand.entity_id, chunk_ix: cand.chunk_ix, text: cand.text, score,
          semScore: cand.score, rerankScore: scored ? score : null,
        })),
      };
    }
    // sonst: still auf die Cosinus-Reihenfolge zurückfallen
  }

  return {
    notIndexed: false,
    hits: cands.slice(0, topK).map(c => ({
      kind: c.kind, entity_id: c.entity_id, chunk_ix: c.chunk_ix, text: c.text, score: c.score,
      semScore: c.score, rerankScore: null,
    })),
  };
}

// Generisches Reorder-Primitiv für Pfade mit eigenem Retrieval (z.B. die FTS-
// Literalsuche des Buch-Chats): ordnet die Index-Reihenfolge von docs per Cross-
// Encoder gegen queryText neu. Rückgabe: Array der Original-Indizes (absteigende
// Relevanz), gefolgt von den nicht gerankten Rest-Indizes (Recall bleibt voll —
// es wird nichts verworfen). null wenn Rerank aus, docs < 2 oder Endpunkt nicht
// erreichbar → der Aufrufer behält seine eigene Reihenfolge. Filtert bewusst NICHT
// nach minScore (der Aufrufer entscheidet, ob Kandidaten wegfallen dürfen).
async function rerankOrder(queryText, docs, { signal } = {}) {
  if (!rerank.isEnabled()) return null;
  const q = String(queryText == null ? '' : queryText).trim();
  const list = Array.isArray(docs) ? docs : [];
  if (!q || list.length < 2) return null;

  const rr = rerank.getConfig();
  const poolN = Math.min(list.length, rr.topN);
  let order;
  try {
    order = await rerank.rerank(q, list.slice(0, poolN).map(d => String(d == null ? '' : d)), { signal });
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    if (!e?.breakerOpen) logger.warn(`[semantic] Reranker (Reorder) nicht erreichbar, Reihenfolge unverändert: ${e.message}`);
    return null;
  }
  if (!order || !order.length) return null;

  // Indizes prüfen wie in _rerankCandidates: ein Backend, das ausserhalb des Pakets
  // oder doppelt verweist, darf keinen undefined-Platz in die Reihenfolge schreiben.
  const seen = new Set();
  const ranked = [];
  for (const o of order) {
    const i = o?.index;
    if (!Number.isInteger(i) || i < 0 || i >= poolN || seen.has(i)) continue;
    seen.add(i);
    ranked.push(i);
  }
  if (!ranked.length) return null;
  const rest = [];
  for (let i = 0; i < list.length; i++) if (!seen.has(i)) rest.push(i);
  return ranked.concat(rest);
}

// Passagen INNERHALB einer indizierten Entität (Anwendungsfall: langes Recherche-
// PDF). `semanticQuery` gibt pro Entität nur wenige, verstreute Chunks zurück — für die
// Frage „was steht in DIESEM Dokument zu X" ist das zu wenig. Hier wird der
// Anfragetext einmal embeddet, gegen die bereits liegenden Chunk-Vektoren der
// Entität verglichen und der Kandidatenpool optional per Cross-Encoder geschärft
// (non-fatal). Rückgabe: [{ chunk_ix, text, score }] in finaler Reihenfolge.
async function passagesInEntity(kind, entityId, query, { topK = 5, signal } = {}) {
  const q = String(query == null ? '' : query).trim();
  if (!q) return [];

  const { model } = embed.getConfig();
  const useRerank = rerank.isEnabled();
  const pool = useRerank ? Math.min(30, Math.max(topK, rerank.getConfig().topN)) : topK;

  const qVec = await embed.embedQuery(q, { signal });
  const cands = semanticChunks.searchInEntity(kind, entityId, model, qVec, { topK: pool, minScore: minScoreFloor() });
  if (!cands.length) return [];

  const order = await rerankOrder(q, cands.map(c => c.text), { signal });
  const ranked = order ? order.map(i => cands[i]) : cands;
  return ranked.slice(0, topK);
}

// Freitext-Semantiksuche über die Quellen-PDFs eines Users (Pool-Scope). Pendant
// zu `semanticQuery`, aber **user-skopiert** statt buchskopiert: Quellen gehören
// dem User, nicht einem Buch → kein `bookId`, keine FTS5-Hybridfusion (Quellen
// liegen nicht in `search_index`, dessen ACL buchbasiert ist). Score-Floor +
// optionales Cross-Encoder-Reranking, das nur ordnet (kein Tor): Quellen-Suche und
// Belegvorschlag sind Listen zum Auswählen, wie semanticQuery mit rerankGate:false. Rückgabe:
// [{ source_id, text, title, citekey, score, semScore }] in finaler Reihenfolge.
async function semanticSourceQuery(userEmail, query, { topK = 20, signal } = {}) {
  const q = String(query == null ? '' : query).trim();
  if (!q) return [];

  const { model } = embed.getConfig();
  const useRerank = rerank.isEnabled();
  const pool = Math.min(100, Math.max(topK, useRerank ? rerank.getConfig().topN : 0));

  const qVec = await embed.embedQuery(q, { signal });
  const hits = sourceSemanticChunks.searchSimilarSources(userEmail, model, qVec, {
    topK: pool, minScore: minScoreFloor(),
  });
  if (!hits.length) return [];

  const ranked = await _rerankCandidates(q, hits, { topK, signal, label: 'Quellen', gate: false });
  if (ranked) {
    return ranked.map(({ cand, score, scored }) => ({
      source_id: cand.source_id, text: cand.text, title: cand.title,
      citekey: cand.citekey, score, semScore: cand.score, rerankScore: scored ? score : null,
    }));
  }

  return hits.slice(0, topK).map(c => ({
    source_id: c.source_id, text: c.text, title: c.title, citekey: c.citekey,
    score: c.score, semScore: c.score, rerankScore: null,
  }));
}

module.exports = {
  semanticQuery, similarToEntity, passagesInEntity, rerankOrder, semanticSourceQuery,
  indexReady, indexState, minScoreFloor, withNeighbors, PASSAGES_PER_ENTITY,
};
