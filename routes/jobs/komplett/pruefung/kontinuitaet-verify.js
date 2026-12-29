'use strict';
// Verify-Stufe der Kontinuitätsprüfung (Multi-Pass): False-Positive-Filter gegen den
// Originaltext. Aufrufer: ./job-kontinuitaet.js.
const appSettings = require('../../../../lib/app-settings');
const { updateJob, settledAll, jobAbortControllers, i18nErrText } = require('../../shared');
const { _refToString } = require('../namen');
const { _stelleQuote } = require('./beleg-zitat');
const { COST_LABEL, costTier } = require('../cost-labels');
const rerank = require('../../../../lib/rerank');
const retrieval = require('../../../../lib/semantic-retrieval');
const { bestLivePassage } = require('../../../../lib/live-passage');
const { buildPageIndex, buildFactIndex, locateStelle, excerptOnPage, excerptAround } = require('../../../../lib/continuity-evidence');

// ── Verify-Stufe für den Multi-Pass-Kontinuitätscheck ────────────────────────
// Der Fakten-basierte Check sieht nur extrahierte Fakten, nicht den Volltext –
// auflösender Kontext (Rückblende, Ironie, Konjunktiv, indirekte Rede) ist dort
// schon weg und erzeugt systematisch False-Positives. Pro gemeldetem Problem
// laden wir die Original-Textstellen nach und lassen das Modell den Widerspruch
// mit echtem Kontext bestätigen oder verwerfen. Single-Pass braucht das nicht
// (hat den Volltext bereits beim Check).
const _VERIFY_RADIUS = 1500;
// Ausgabe-Deckel des Verify-Urteils. Adaptives Thinking zählt gegen max_tokens — ein
// knapper Deckel schneidet das Urteil ab, der Befund bliebe dann ungeprüft (keep).
// Effort 'low' hält das Denken kurz; ausserhalb Claudes ignorieren die Provider den
// Effort (lib/ai/core.js), auf Modellen ohne Effort klemmt _claudeOutputConfigParams.
const _VERIFY_MAX_TOKENS = 4000;
const _VERIFY_EFFORT = 'low';

// Kapitelnamen eines Befunds als Set blanker Strings — das Modell liefert gelegentlich
// Objekte ({ name: … }) statt Strings; ein roher Vergleich mit g.name träfe dann nie.
function _kapNameSet(kapitelNames) {
  return new Set((kapitelNames || []).map(_refToString).filter(Boolean));
}

// Textfenster rund um das Zitat aus den im Problem referenzierten Kapiteln.
// Abgleich normalisiert (lib/continuity-evidence.js#excerptAround: Anführungs-/Strich-/
// Leerraum-Varianten, unsichtbare Zeichen, Auslassungen) und ±_VERIFY_RADIUS Zeichen
// ausgeschnitten. Rückgabe { text, located }: located=true nur bei Zitat-Treffer, sonst
// Kapitel-Anfang als Notnagel (located=false) — das Signal steuert den semantischen
// Fallback unten.
function _verifyExcerpt(groups, groupOrder, kapitelNames, quote) {
  const names = _kapNameSet(kapitelNames);
  const texts = [];
  for (const key of groupOrder) {
    const g = groups.get(key);
    if (g && names.has(g.name)) texts.push(g.pages.map(p => p.text).join('\n'));
  }
  if (!texts.length) return { text: '', located: false };
  const full = texts.join('\n\n');
  if (quote) {
    const ex = excerptAround(full, quote, _VERIFY_RADIUS);
    if (ex.located) return ex;
  }
  return { text: full.replace(/\s+/g, ' ').slice(0, _VERIFY_RADIUS * 2), located: false };
}

// Semantischer Beleg-Fallback: findet die wörtliche Suche das Zitat nicht
// (Paraphrase, vom Modell rekonstruiertes Zitat, Umformulierung desselben Fakts),
// sucht die Freitext-Pipeline (`semanticQuery`: Cosinus + FTS-Hybrid, der auch
// fast-wörtliche Zitate trägt, + optional Rerank) die nächste Passage — aber nur
// auf den Seiten der Kapitel, die der Befund nennt, und nur oberhalb einer
// Konfidenz-Schwelle. Ein unverwandter Absatz aus einem fremden Kapitel wäre für
// die Verify-Stufe ein falscher Beleg, der einen echten Widerspruch „auflöst".
//
// Der Chunk ist nur Wegweiser: der Ausschnitt kommt aus dem LIVE-Text der Seite
// (`pageTexts`, derselbe Stand wie der Keyword-Pfad), nicht aus dem Index.
// Rückgabe { text, located: true } oder null (nichts Belastbares gefunden).
// Rein rückwärtsgewandt. Ein Backend-Ausfall ist NICHT „nichts gefunden": dann
// { failed: true } — der Aufrufer lässt den Befund ungeprüft stehen, statt ihn mit
// nur einer belegten Seite prüfen (und womöglich verwerfen) zu lassen. Abbruch wirft.
// background: Hintergrund-Lauf (bis zu zwei Anfragen je Befund) — Retries mit
// Backoff, ohne den 30-s-Breaker der interaktiven Suche (lib/embed.js#embedQuery).
const _SEMANTIC_VERIFY_TOPK = 20;
function _verifyFloors() {
  const minCos = Number(appSettings.get('embed.min_score'));
  const rr = rerank.isEnabled() ? rerank.getConfig() : null;
  return {
    minCos: Number.isFinite(minCos) && minCos > 0 ? minCos : 0,
    minRerank: rr && rr.minScore > 0 ? rr.minScore : null,
  };
}
// Konfidenz-Tor eines Treffers. Hat der Cross-Encoder den Treffer bewertet
// (`rerankScore` gesetzt) und ist ein Rerank-Tor konfiguriert, entscheidet allein
// dieses. Ohne Rerank-Wert (Reranker aus/ausgefallen) gilt der rohe Cosinus gegen
// embed.min_score — `score` wäre dann ein RRF-Wert und mit dem Rerank-Tor nicht
// vergleichbar.
function _passesVerifyFloor(h, { minCos, minRerank }) {
  if (minRerank != null && h.rerankScore != null) return h.rerankScore >= minRerank;
  return h.semScore != null && h.semScore >= minCos;
}
async function _semanticExcerpt(bookId, query, pageTexts, signal) {
  const q = String(query || '').trim();
  if (!q || !pageTexts || !pageTexts.size) return null;
  // Suchraum VOR dem topK-Schnitt einschränken (`restrictTo`): ein Nachfiltern
  // auf die Befund-Seiten liesse bei einem langen Buch leere Hände zurück, wenn
  // die besten Treffer buchweit in fremden Kapiteln liegen.
  const pageIds = [...pageTexts.keys()];
  let hits;
  try {
    hits = await retrieval.semanticQuery(bookId, q, {
      kinds: ['page'], topK: _SEMANTIC_VERIFY_TOPK, signal, restrictTo: { page: pageIds }, background: true,
    });
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    return { text: '', located: false, failed: true }; // Backend down → Befund ungeprüft lassen
  }
  const floors = _verifyFloors();
  for (const h of (hits || [])) {
    if (h.kind !== 'page') continue;
    const live = pageTexts.get(Number(h.entity_id));
    if (live == null) continue;                      // Seite ausserhalb der Befund-Kapitel
    if (!_passesVerifyFloor(h, floors)) continue;
    const ex = bestLivePassage(live, h.text, { maxChars: _VERIFY_RADIUS * 2 });
    if (ex && ex.text) return { text: ex.text, located: true };
  }
  return null;
}

// Live-Seitentexte (id → Text) der Kapitel, die ein Befund nennt — Suchraum und
// Textquelle des semantischen Fallbacks.
function _chapterPageTexts(groups, groupOrder, kapitelNames) {
  const names = _kapNameSet(kapitelNames);
  const out = new Map();
  for (const key of groupOrder) {
    const g = groups.get(key);
    if (!g || !names.has(g.name)) continue;
    for (const pg of g.pages || []) if (pg.id != null && pg.text) out.set(Number(pg.id), pg.text);
  }
  return out;
}

// Filtert die Probleme des Fakten-Checks: verwirft nur explizit als unecht
// eingestufte (bestaetigt=false) — sie gehen mit `grund` als `result.verworfen` zurück
// und werden als verworfene Befunde gespeichert; nicht lokalisierbare/fehlgeschlagene
// bleiben konservativ erhalten. Nur Cloud-Klasse (lokale Provider: zu kleines Kontextfenster
// für zuverlässige Verify-Urteile, Mutex serialisiert zudem jeden Call).
// `chapterFacts` (Multi-Pass-Fakten mit Seitennamen) + `ctx.pageContents`: das Modell
// zitiert im Multi-Pass Fakt-Aussagen, keine Buchsätze — der wörtliche Treffer bleibt
// darum meist aus. Der zitierte Fakt trägt aber seine Seite; deren Text ist der
// richtige Suchraum (lib/continuity-evidence.js), noch vor dem semantischen Fallback.
//
// Typabhängig: eine Zeitlücke ist kein Widerspruch zweier Aussagen, sondern ein
// unmarkierter Sprung zwischen zwei Stellen — ob er markiert ist, entscheidet nur der
// Text auf BEIDEN Seiten. Fehlt einer der beiden Ausschnitte, wird sie nicht geprüft
// und bleibt stehen. Beim Anachronismus ist stelle_b die Erzählzeit (Klartext-Jahr,
// kein Buchzitat) — dort gibt es keinen Ausschnitt B zu suchen.
async function verifyKontinuitaetProbleme(ctx, result, fromPct, toPct, { chapterFacts = null } = {}) {
  const { call, prompts, sys, jobId, tok, bookName, groups, groupOrder, log, bookIdInt } = ctx;
  const probleme = Array.isArray(result?.probleme) ? result.probleme : [];
  if (!probleme.length) return result;
  const pageIdx = buildPageIndex(ctx.pageContents);
  const factIdx = chapterFacts ? buildFactIndex(chapterFacts) : null;
  // Fakt-Seite: liegt das Zitat dort wörtlich, ist das der Beleg (located). Sonst merkt
  // sich der Ausschnitt die Seite (pageId) als engsten Suchraum für die Semantik; ohne
  // Semantik bleibt deren Anfang der Notnagel (located=false, wie der Kapitel-Anfang).
  const viaFact = (ex, stelle, quote, kap) => {
    if (ex.located || !factIdx?.length || !pageIdx.length) return ex;
    const page = locateStelle(_refToString(stelle) || '', quote, pageIdx, { kapitel: kap, facts: factIdx });
    if (!page) return ex;
    const hit = excerptOnPage(page, quote, _VERIFY_RADIUS);
    if (hit.located) return hit;
    return { text: String(page.text || '').replace(/\s+/g, ' ').slice(0, _VERIFY_RADIUS * 2), located: false, pageId: page.id };
  };
  updateJob(jobId, { progress: fromPct, statusText: 'job.phase.verifyContradictions' });
  // Semantischer Beleg-Fallback nur, wenn das Embed-Backend konfiguriert ist UND
  // dieses Buch einen vollständigen Index unter dem aktiven Modell hat. Sonst
  // reiner keyword-Pfad.
  const semanticOn = bookIdInt != null && retrieval.indexReady(bookIdInt);
  const signal = jobAbortControllers.get(jobId)?.signal;
  // Concurrency-Cap wie Phase 1 (settledAll + ai.claude.phase1_concurrency, Warmup gegen den
  // gecachten Buchtext-Block): bei 40-60 Befunden würde Promise.all sonst Dutzende Claude-Calls
  // gleichzeitig feuern → TPM-Burst (429/overloaded, auch auf andere Pipeline-Calls).
  const claudeConcurrency = Math.max(1, parseInt(appSettings.get('ai.claude.phase1_concurrency'), 10) || 4);
  const settled = await settledAll(probleme.map((p) => async () => {
    const kap = (Array.isArray(p.kapitel) ? p.kapitel : []).map(_refToString).filter(Boolean);
    if (!kap.length) return { p, keep: true };
    const typ = String(p.typ || '').trim().toLowerCase();
    const noExcerptB = typ === 'anachronismus';
    const qA = _stelleQuote(p.stelle_a, { kapitel: kap });
    const qB = noExcerptB ? '' : _stelleQuote(p.stelle_b, { kapitel: kap });
    let exA = viaFact(_verifyExcerpt(groups, groupOrder, kap, qA), p.stelle_a, qA, kap);
    let exB = noExcerptB ? { text: '', located: false }
      : viaFact(_verifyExcerpt(groups, groupOrder, kap, qB), p.stelle_b, qB, kap);
    // Zitat wörtlich nicht gefunden → semantisch die nächste Passage holen
    // (Paraphrase): zuerst auf der Fakt-Seite, sonst in den Befund-Kapiteln. Query =
    // Zitat, sonst der Stellen-Text. Findet auch die Semantik nichts Belastbares,
    // bekommt die Verify-Stufe für diese Stelle KEINEN Ausschnitt („im Text nicht
    // gefunden") statt eines Seiten-/Kapitel-Anfangs — der wäre ein unverwandter
    // Pseudo-Beleg.
    if (semanticOn && (!exA.located || (!noExcerptB && !exB.located))) {
      const pageTexts = _chapterPageTexts(groups, groupOrder, kap);
      const semantic = async (ex, q, stelle) => {
        const query = q || _refToString(stelle);
        if (!query) return { text: '', located: false };
        if (ex.pageId != null && pageTexts.has(Number(ex.pageId))) {
          const onPage = await _semanticExcerpt(bookIdInt, query,
            new Map([[Number(ex.pageId), pageTexts.get(Number(ex.pageId))]]), signal);
          if (onPage) return onPage;
        }
        return (await _semanticExcerpt(bookIdInt, query, pageTexts, signal)) || { text: '', located: false };
      };
      if (!exA.located) exA = await semantic(exA, qA, p.stelle_a);
      if (!noExcerptB && !exB.located) exB = await semantic(exB, qB, p.stelle_b);
      // Suche ausgefallen: „im Text nicht gefunden" wäre eine Behauptung, die keiner
      // geprüft hat — der Befund bleibt ungeprüft stehen.
      if (exA.failed || exB.failed) return { p, keep: true };
    }
    if (typ === 'zeitluecke' && !(exA.located && exB.located)) return { p, keep: true };
    if (!exA.text && !exB.text) return { p, keep: true };
    try {
      const v = await call(jobId, tok,
        prompts.buildKontinuitaetVerifyPrompt(bookName, p, exA.text, exB.text),
        sys.SYSTEM_KONTINUITAET_BLOCKS, null, null, 400, 0.3, _VERIFY_MAX_TOKENS, prompts.SCHEMA_KONTINUITAET_VERIFY,
        { ...costTier(COST_LABEL.kontinuitaet), effort: _VERIFY_EFFORT });
      const keep = v?.bestaetigt !== false;
      if (!keep) {
        const grund = String(v?.grund || '').replace(/\s+/g, ' ').trim().slice(0, 300);
        log.info(`Kontinuität Verify verwirft «${String(p.beschreibung || '').slice(0, 120)}»: ${grund || '(kein Grund angegeben)'}`);
        return { p, keep, grund };
      }
      return { p, keep };
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      log.warn(`Kontinuität Verify übersprungen: ${i18nErrText(e)}`);
      return { p, keep: true };
    }
  }), { concurrency: claudeConcurrency, warmup: true });
  // Abbruch (AbortError in einem Verify-Call) muss den Job stoppen — settledAll fängt
  // Rejects ab, darum gezielt re-raisen. Übrige Rejects konservativ als keep behandeln.
  const aborted = settled.find(r => r.status === 'rejected' && r.reason?.name === 'AbortError');
  if (aborted) throw aborted.reason;
  const verdicts = settled.map((r, i) => r.status === 'fulfilled' ? r.value : { p: probleme[i], keep: true });
  const kept = verdicts.filter(v => v.keep).map(v => v.p);
  // Verworfene mit Grund weiterreichen — saveKontinuitaetResult (pruefung/kontinuitaet-save.js) speichert sie
  // als verworfene Befunde, statt sie still fallen zu lassen. Frühere Verwürfe desselben
  // Ergebnisses (falls schon gesetzt) bleiben erhalten.
  const verworfen = [
    ...(Array.isArray(result?.verworfen) ? result.verworfen : []),
    ...verdicts.filter(v => !v.keep).map(v => ({ problem: v.p, grund: v.grund || '' })),
  ];
  const dropped = probleme.length - kept.length;
  if (dropped > 0) log.info(`Kontinuität Verify: ${dropped}/${probleme.length} False-Positive(s) verworfen.`);
  updateJob(jobId, { progress: toPct });
  return { ...result, probleme: kept, verworfen };
}

module.exports = {
  _semanticExcerpt, _verifyExcerpt, verifyKontinuitaetProbleme,
};
