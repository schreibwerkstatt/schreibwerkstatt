'use strict';
// Geteilte Bausteine der beiden Kontinuitäts-tragenden Jobs (Komplettanalyse +
// Standalone-Kontinuitätscheck): Verify-Stufe (False-Positive-Filter gegen den
// Originaltext), Anachronismus-Datenbasis, Per-Job-Claude-Overrides.

const { db, getBookSettings } = require('../../../db/schema');
const { activeFigureSql } = require('../../../db/figures/active');
const appSettings = require('../../../lib/app-settings');
const { getContext } = require('../../../lib/log-context');
const { providerClass } = require('../../../lib/ai');
const { updateJob, settledAll, jobAbortControllers, i18nError, i18nErrText, bookTextOpts } = require('../shared');
const { _stelleQuote, _refToString } = require('./utils');
const { COST_LABEL, costTier } = require('./cost-labels');
const rerank = require('../../../lib/rerank');
const retrieval = require('../../../lib/semantic-retrieval');
const { bestLivePassage } = require('../../../lib/live-passage');
const { buildPageIndex, buildFactIndex, locateStelle, excerptOnPage, excerptAround } = require('../../../lib/continuity-evidence');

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
  // Verworfene mit Grund weiterreichen — saveKontinuitaetResult (remap.js) speichert sie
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

// ── Anachronismus-Datenbasis für die Kontinuitätsprüfung ─────────────────────
// Nur bei Romanen mit echter Zeitlinie (book_settings.zeitlinie_real). Liefert die
// globale Erzählzeit-Spanne aus sicher datierten Figuren-/Zeitstrahl-Ereignissen plus
// die im Buch erwähnten Songs und Welt-Fakten (Technik/Historie/Ereignis/Kultur). Jeder
// Eintrag bekommt – soweit ableitbar – das Erzähljahr SEINER Erwähnung: Entität → Kapitel
// (song_chapters / world_fact_chapters) → in diesem Kapitel datierte Ereignisse. So
// vergleicht das Modell das reale Entstehungs-/Veröffentlichungsjahr (Eigenwissen) gegen
// die lokale Szenen-Zeit statt nur gegen die Gesamtspanne (präzise bei Rückblenden/
// Mehr-Epochen-Büchern). Auch Single-Pass-Fakten haben einen Kapitel-Link, weil
// saveFaktenToDb dort über den Seitennamen (f.seite → page → chapter) backfillt. Fakten
// ohne auflösbaren Kapitel-Link oder in undatierten Kapiteln tragen kein Per-Eintrag-Jahr
// → Fallback auf die Gesamtspanne.
// null, wenn die Zeitlinie aus ist, keine datierten Ereignisse vorliegen oder es nichts
// Prüfbares gibt → der Prompt-Builder lässt die Anachronismus-Prüfung dann ganz weg.
// Jahres-Spannen kommen kanonisch aus dem konsolidierten zeitstrahl_events (Fallback
// figure_events, wenn noch nicht konsolidiert). Lesepfad-sicher in beiden Aufrufern: der
// Komplett-Job ruft erst nach der Zeitstrahl-Konsolidierung (P6) auf, der Standalone-
// Kontinuitätscheck gegen einen früher konsolidierten Zeitstrahl; songs (runPhase3Songs)
// und world_facts (saveFaktenToDb) sind vor P8 ebenfalls persistiert.
function buildAnachronismusData(bookIdInt, email) {
  const { zeitlinie_real } = getBookSettings(bookIdInt, email);
  if (!zeitlinie_real) return null;
  // Kanonische Quelle ist der konsolidierte Zeitstrahl (zeitstrahl_events) — dieselbe
  // Menge, aus der Ereignisse-Karte und Figuren-Jahr ableiten. Nur wenn (noch) kein
  // Zeitstrahl konsolidiert wurde, Fallback auf die rohen figure_events, damit ein reiner
  // Kontinuitäts-Lauf ohne vorherige Komplettanalyse nicht leer ausgeht — dort nur Ereignisse
  // aktiver Figuren (db/figures/active.js): eine ausgemusterte Figur spannt keine Erzählzeit.
  const hasZeitstrahl = !!db.prepare(
    'SELECT 1 FROM zeitstrahl_events WHERE book_id = ? AND user_email IS ? LIMIT 1'
  ).get(bookIdInt, email);
  // Globale Spanne (Header + Fallback) aus allen datierten Ereignissen – auch ohne Kapitel-Link.
  const yearRow = hasZeitstrahl
    ? db.prepare(`
        SELECT MIN(datum_year) AS minY, MAX(COALESCE(datum_ende_year, datum_year)) AS maxY
          FROM zeitstrahl_events
         WHERE book_id = ? AND user_email IS ? AND datum_unsicher = 0 AND datum_year IS NOT NULL
      `).get(bookIdInt, email)
    : db.prepare(`
        SELECT MIN(fe.datum_year) AS minY, MAX(COALESCE(fe.datum_ende_year, fe.datum_year)) AS maxY
          FROM figure_events fe JOIN figures f ON f.id = fe.figure_id
         WHERE f.book_id = ? AND f.user_email IS ? AND ${activeFigureSql('f')}
           AND fe.datum_unsicher = 0 AND fe.datum_year IS NOT NULL
      `).get(bookIdInt, email);
  if (!yearRow || yearRow.minY == null) return null;
  const minYear = yearRow.minY, maxYear = yearRow.maxY;
  // Kapitel → {minY, maxY} aus den datierten Ereignissen dieses Kapitels (Per-Eintrag-Jahr).
  const chapterRows = hasZeitstrahl
    ? db.prepare(`
        SELECT zec.chapter_id AS chapter_id, MIN(ze.datum_year) AS minY,
               MAX(COALESCE(ze.datum_ende_year, ze.datum_year)) AS maxY
          FROM zeitstrahl_events ze JOIN zeitstrahl_event_chapters zec ON zec.event_id = ze.id
         WHERE ze.book_id = ? AND ze.user_email IS ? AND ze.datum_unsicher = 0
           AND ze.datum_year IS NOT NULL AND zec.chapter_id IS NOT NULL
         GROUP BY zec.chapter_id
      `).all(bookIdInt, email)
    : db.prepare(`
        SELECT fe.chapter_id AS chapter_id, MIN(fe.datum_year) AS minY,
               MAX(COALESCE(fe.datum_ende_year, fe.datum_year)) AS maxY
          FROM figure_events fe JOIN figures f ON f.id = fe.figure_id
         WHERE f.book_id = ? AND f.user_email IS ? AND ${activeFigureSql('f')} AND fe.datum_unsicher = 0
           AND fe.datum_year IS NOT NULL AND fe.chapter_id IS NOT NULL
         GROUP BY fe.chapter_id
      `).all(bookIdInt, email);
  const chMap = new Map(chapterRows.map(r => [r.chapter_id, { minY: r.minY, maxY: r.maxY }]));

  // Erzähljahr-Spanne über eine Menge Kapitel-IDs → "1985" | "1985–1986" | null.
  const jahrFor = (chapterIds) => {
    let lo = null, hi = null;
    for (const cid of chapterIds) {
      const ce = chMap.get(cid);
      if (!ce) continue;
      if (lo == null || ce.minY < lo) lo = ce.minY;
      if (hi == null || ce.maxY > hi) hi = ce.maxY;
    }
    if (lo == null) return null;
    return lo === hi ? String(lo) : `${lo}–${hi}`;
  };
  // Mehrere Bridge-Zeilen pro Entität (1 je Kapitel) zu {…, chapterIds[]} gruppieren.
  const groupByEntity = (rows, baseOf) => {
    const byId = new Map();
    for (const r of rows) {
      let e = byId.get(r.id);
      if (!e) { e = { ...baseOf(r), chapterIds: [] }; byId.set(r.id, e); }
      if (r.chapter_id != null) e.chapterIds.push(r.chapter_id);
    }
    return [...byId.values()];
  };

  const songRows = db.prepare(`
    SELECT s.id, s.titel, s.interpret, sc.chapter_id
      FROM songs s LEFT JOIN song_chapters sc ON sc.song_id = s.id
     WHERE s.book_id = ? AND s.user_email IS ? ORDER BY s.sort_order
  `).all(bookIdInt, email);
  const songs = groupByEntity(songRows, s => ({ titel: s.titel, interpret: s.interpret || '' }))
    .map(s => ({ titel: s.titel, interpret: s.interpret, jahr: jahrFor(s.chapterIds) }));

  const factRows = db.prepare(`
    SELECT wf.id, wf.kategorie, wf.subjekt, wf.fakt, wfc.chapter_id
      FROM world_facts wf LEFT JOIN world_fact_chapters wfc ON wfc.fact_id = wf.id
     WHERE wf.book_id = ? AND wf.user_email IS ?
       AND wf.kategorie IN ('technik','historie','ereignis','kultur')
     ORDER BY wf.sort_order
  `).all(bookIdInt, email);
  const facts = groupByEntity(factRows, f => ({
    kategorie: f.kategorie,
    text: `${f.subjekt ? f.subjekt + ': ' : ''}${f.fakt}`,
  })).map(f => ({ kategorie: f.kategorie, text: f.text, jahr: jahrFor(f.chapterIds) }));
  const technik = facts.filter(f => f.kategorie === 'technik').map(({ text, jahr }) => ({ text, jahr }));
  const ereignisse = facts.filter(f => f.kategorie !== 'technik').map(({ text, jahr }) => ({ text, jahr }));

  if (!songs.length && !technik.length && !ereignisse.length) return null;
  return { minYear, maxYear, songs, technik, ereignisse };
}

// Attribut-Widerspruchs-Detektor (F4): ./attribute-check.js (hier re-exportiert).
const { buildAttributeContradictions, runAttributeContradictionCheck } = require('./attribute-check');

// ── Remap-Rescue: unauflösbare Figuren-/Ort-Klarnamen dem Katalog zuordnen ────
// remapSzenen/remapAssignments verwerfen Klarnamen aus Szenen/Events, die sich weder exakt
// noch per lowercase einem konsolidierten Eintrag zuordnen lassen. Bei Figuren sind das
// Spitznamen, Teilnamen, Epitheta, Schreibvarianten; bei Orten benennt die Orte-
// Konsolidierung um («Rumpel-Restaurant» → «Rumpel», «Schützi» → «Schützenmatte (Schützi)»),
// und die Alias-Brücke (phases/orte/orte-merge.js#ortAliasesFromSources) kennt nur die
// Kapitel-Orte (Quellnamen der Konsolidierung, sonst SAME-Paare), nicht die Namen der Szenen. Bevor sie gedroppt werden,
// mappt ein billiger Auflösungs-Call (Kandidaten + Katalognamen → Zuordnung oder «») sie –
// gefundene Treffer werden als lowercase-Aliase in die Lower-Map eingespeist, sodass der
// anschliessende Remap sie auflöst. Nur Cloud-Klasse (der Call urteilt über Namensvarianten
// und braucht ein faehiges Modell, keine Anthropic-API-Faehigkeit — SSoT
// lib/ai/config.js#providerClass), nur wenn es überhaupt unauflösbare Namen gibt. Non-fatal
// (AbortError propagiert). Mutiert die Lower-Map in place; gibt die Anzahl neu aufgelöster
// Namen zurück.
const _RESCUE_KIND = {
  figur: { sysKey: 'SYSTEM_FIGUREN_BLOCKS', logLabel: 'Namen' },
  ort:   { sysKey: 'SYSTEM_ORTE_BLOCKS',    logLabel: 'Ort-Namen' },
};

async function _rescueNames(ctx, kind, rawNames, catalog, nameToId, nameToIdLower) {
  const { call, prompts, sys, jobId, tok, bookName, log, effectiveProvider } = ctx;
  if (providerClass(effectiveProvider) !== 'cloud') return 0;
  if (appSettings.get('ai.komplett.remap_rescue') === false) return 0;

  const isResolved = (name) => !name || !!(nameToId[name] || nameToIdLower[name.toLowerCase()]);
  const unknown = new Map(); // lowerKey → Anzeige-Name
  for (const raw of rawNames) {
    const name = _refToString(raw);
    if (!name || isResolved(name)) continue;
    const k = name.toLowerCase();
    if (!unknown.has(k)) unknown.set(k, name);
  }
  const unknownList = [...unknown.values()];
  const catalogNames = (catalog || []).map(e => e.name).filter(Boolean);
  if (!unknownList.length || !catalogNames.length) return 0;

  const { sysKey, logLabel } = _RESCUE_KIND[kind];
  updateJob(jobId, { statusText: 'job.phase.resolveNames' });
  let res;
  try {
    res = await call(jobId, tok,
      prompts.buildNameResolutionPrompt(bookName, unknownList, catalogNames, kind),
      sys[sysKey], null, null, 800, 0.2, null, prompts.SCHEMA_NAME_RESOLUTION,
      costTier(COST_LABEL.match));
    // Pflichtfeld: ohne `zuordnungen`-Array hat das Modell nicht wie verlangt geantwortet
    // — als Fehler melden (gleicher non-fataler Ausgang unten), nicht still als
    // «nichts zuzuordnen» weiterlaufen.
    if (!Array.isArray(res?.zuordnungen)) throw i18nError('job.error.nameResolutionMissing');
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    log.warn(`Remap-Rescue ${logLabel} fehlgeschlagen (ignoriert): ${i18nErrText(e)}`);
    return 0;
  }
  const catalogByLower = new Map((catalog || []).map(e => [String(e.name || '').toLowerCase(), e.id]));
  let added = 0;
  for (const z of res.zuordnungen) {
    const name = _refToString(z?.name);
    const treffer = _refToString(z?.treffer);
    if (!name || !treffer) continue;
    const id = nameToId[treffer] || nameToIdLower[treffer.toLowerCase()] || catalogByLower.get(treffer.toLowerCase());
    if (!id) continue;
    const lk = name.toLowerCase();
    if (!nameToIdLower[lk]) { nameToIdLower[lk] = id; added++; }
  }
  if (added) log.info(`Remap-Rescue: ${added}/${unknownList.length} unauflösbare ${logLabel} dem Katalog zugeordnet.`);
  return added;
}

/** Figuren-Klarnamen aus Szenen + Events; mutiert figNameToIdLower. */
async function resolveRemapNames(ctx, { chapterSzenen, chapterAssignments, figuren, figNameToId, figNameToIdLower }) {
  const names = [];
  for (const { szenen } of (chapterSzenen || []))
    for (const s of (szenen || [])) names.push(...(s?.figuren_namen || []));
  for (const { assignments } of (chapterAssignments || []))
    for (const a of (assignments || [])) names.push(a?.figur_name);
  return _rescueNames(ctx, 'figur', names, figuren, figNameToId, figNameToIdLower);
}

/** Ort-Klarnamen aus Szenen; mutiert ortNameToIdLower. */
async function resolveRemapOrtNames(ctx, { chapterSzenen, orte, ortNameToId, ortNameToIdLower }) {
  const names = [];
  for (const { szenen } of (chapterSzenen || []))
    for (const s of (szenen || [])) names.push(...(s?.orte_namen || []));
  return _rescueNames(ctx, 'ort', names, orte, ortNameToId, ortNameToIdLower);
}

// ── Per-Job-Overrides für die Komplettanalyse-Familie ─────────────────────────
// Claude: Modell, Kontextfenster und Output-Cap kommen aus der Modellstufe des Jobs
// (routes/jobs/shared/model-tier.js, gebunden beim Job-Start; Default «stark» =
// globale Werte). Dazu kommen hier der Effort (`ai.claude.effort.komplett`) und der
// Hard-Timeout (`ai.claude.timeout_ms.komplett`), die an der Pipeline hängen, nicht
// am Modell.
// openai-compat: eigener Satz `ai.openai-compat.{model,context_window,max_tokens_out,
// timeout_ms}.komplett` (leer/0 = folgt global) — ein gehostetes Frontier-Modell hat
// dieselbe Trennung zwischen Alltags- und Analyse-Konfiguration, und die Analyse fuhr
// dort sonst zwangsläufig mit dem Lektorat-Fenster.
// Gemischt in den bestehenden Bag (lib/ai/config.js#jobOverride liest ihn für alle
// Calls dieses Jobs, ohne globale Calls zu beeinflussen).
//
// Per-Call-Timeout-Default, wenn die Analyse auf eigenem Modell läuft (Claude: Stufe
// ≠ stark; openai-compat: Komplett-Satz gesetzt), aber kein expliziter
// timeout_ms.komplett: 30 Min. Begründung: (a) die globalen 10 Min sind für
// Single-Pass-Calls über ein ganzes Buch zu knapp; (b) 30 Min < 1h-Prompt-Cache-TTL —
// aufeinanderfolgende Claude-Calls (P1…P8, alle auf demselben gecachten 1h-Buchtext-
// Block) stossen den Cache so stets vor Ablauf neu an.
const KOMPLETT_DEFAULT_TIMEOUT_MS = 1800000; // 30 min

// Provider mit eigenem Komplett-Override. Ollama fehlt bewusst: dort ist das Modell an
// das lokal geladene Gewicht gebunden, ein zweites Analyse-Modell danebenzustellen
// hiesse VRAM-Tausch mitten im Job.
const KOMPLETT_OVERRIDE_PROVIDERS = new Set(['claude', 'openai-compat']);

// Liefert `{ aiJob: <gemischter Bag> }` zum Setzen per setContext, oder null.
// `jobType`: Stufe, die ausserhalb der Queue nachgebunden wird (Prognose); im Job
// ist sie schon gebunden und der Aufruf idempotent.
function _komplettAiOverrides(effectiveProvider, jobType = null) {
  const p = effectiveProvider;
  if (!KOMPLETT_OVERRIDE_PROVIDERS.has(p)) return null;
  const fields = {};
  let ownModel = false;
  if (p === 'claude') {
    const { bindJobTier } = require('../shared/model-tier');
    bindJobTier(jobType || getContext().job || 'komplett-analyse', p);
    const cur = getContext().aiJob;
    ownModel = !!(cur && cur.provider === 'claude' && cur.model);
    // Effort greift für ALLE Claude-Calls des Jobs (P1–P8 + Kontinuität); ungültige Werte
    // mappt _resolveClaudeEffort still auf null. Auf Nicht-Effort-Modellen (Sonnet 4.5/Haiku)
    // klemmt _claudeOutputConfigParams selbst (kein 400).
    const effort = String(appSettings.get('ai.claude.effort.komplett') || '').trim().toLowerCase();
    if (effort) fields.effort = effort;
  } else {
    const model = String(appSettings.get(`ai.${p}.model.komplett`) || '').trim();
    const contextWindow = parseInt(appSettings.get(`ai.${p}.context_window.komplett`), 10) || 0;
    const maxTokensOut = parseInt(appSettings.get(`ai.${p}.max_tokens_out.komplett`), 10) || 0;
    if (model) fields.model = model;
    if (contextWindow > 0) fields.contextWindow = contextWindow;
    if (maxTokensOut > 0) fields.maxTokensOut = maxTokensOut;
    ownModel = !!(model || contextWindow > 0 || maxTokensOut > 0);
  }
  const timeoutMs = parseInt(appSettings.get(`ai.${p}.timeout_ms.komplett`), 10) || 0;
  if (timeoutMs > 0) {
    fields.timeoutMs = timeoutMs;
  } else if (ownModel) {
    // Nie unter einen expliziten Stufen- bzw. globalen Wert senken.
    const cur = getContext().aiJob;
    const tierTimeout = cur && cur.provider === p ? Number(cur.timeoutMs) || 0 : 0;
    const globalTimeoutMs = parseInt(appSettings.get(`ai.${p}.timeout_ms`), 10) || 600000;
    fields.timeoutMs = Math.max(KOMPLETT_DEFAULT_TIMEOUT_MS, tierTimeout || globalTimeoutMs);
  }
  const cur = getContext().aiJob;
  const base = cur && cur.provider === p ? cur : { provider: p };
  const bag = { ...base, ...fields };
  // Nur `provider` im Bag = nichts überschrieben → gar keinen Bag setzen.
  return Object.keys(bag).length > 1 ? { aiJob: bag } : null;
}

// Text-Optionen fuer jeden Seitenlader der Komplettanalyse (loader.js#loadPageContents)
// und den Delta-Vergleich: Nachrichtenverlaeufe mit Zeilenart, Marken in der
// Buchsprache (docs/nachrichtenverlauf.md). Ein Ort, damit Lauf und Delta denselben
// Text sehen — sonst zaehlte jede Seite mit Verlauf als geaendert.
function komplettTextOpts(bookId, userEmail) {
  return { msgRows: true, ...bookTextOpts(bookId, userEmail || null) };
}

module.exports = {
  komplettTextOpts,
  _semanticExcerpt,
  _verifyExcerpt, verifyKontinuitaetProbleme,
  buildAnachronismusData, _komplettAiOverrides,
  buildAttributeContradictions, runAttributeContradictionCheck,
  resolveRemapNames,
  resolveRemapOrtNames,
};
