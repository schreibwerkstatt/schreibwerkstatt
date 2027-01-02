'use strict';
// Innenleben der Figuren aus dem Buchtext (Job `figur-innenleben`): Muster unter Druck,
// Wissensstand mit Beginn und Ende, gerichtete Sichten mit Verlauf. Full-Replace über
// db/figure-inner.js, Leser: Figurenkarte, Abschnitts-Chat, get_figure_profile.
//
// EIGENER JOB neben der Komplettanalyse: er liest das ganze Buch noch einmal und kostet
// entsprechend, darum nur auf Knopfdruck. Das Modell ordnet jeden Eintrag einem Abschnitt
// zu; was sein Zitat dort nicht hat, wird verworfen.

const express = require('express');
const {
  makeJobLogger, updateJob, completeJob, failJob, i18nError, jsonBody, aiCall, getPrompts, getBookPrompts, tps,
  applyTierAiOverrides, startBookJob, komplettRunningPrecheck, jobAbortSignal, bundleBlocks, bookTextOpts,
  loadOrderedBookContents, loadPageContents, chunkLimitsFor, splitGroupsIntoChunks,
} = require('./shared');
const { groupByChapter } = require('./shared/loader');
const { formatAbschnitt, wrapKapitel } = require('./shared/book-text-format');
const { figureNameLookup, askInBundles } = require('./shared/figure-bundles');
const { resolveProvider, effectiveProviderClass } = require('../../lib/ai');
const { db } = require('../../db/connection');
const { activeFigureSql } = require('../../db/figures/active');
const { listRelationsForNaehe } = require('../../db/figures/naehe');
const { MUSTER_ARTEN, WISSEN_ARTEN, replaceFigureInner } = require('../../db/figure-inner');
const { foldWord } = require('../../lib/figure-age');
const { normNaehe } = require('../../lib/relation-naehe');
const { normalizeForQuoteMatch, quoteFoundIn } = require('../../lib/quote-verify');
const { throwIfAborted: throwIfSignalAborted } = require('../../lib/abort.js');

// Randfiguren tragen kein Innenleben, das sich am Text zeigen liesse.
const TYPEN = ['hauptfigur', 'antagonist', 'mentor', 'nebenfigur'];
// Geschätzte Antwort je Figur (Tokens) und Deckel je Aufruf; das Denken zählt mit.
const OUT_EST = { nebenfigur: 1000 };
const OUT_EST_TRAGEND = 4000;
const OUT_BUDGET = 16000;
const MAX_OUT_TOKENS = 32000;
const MIN_ZITAT_CHARS = 12;
const TEXT_MAX = 400;
const MAX_MUSTER = 6, MAX_WISSEN = 10, MAX_VERLAUF = 6;

const _text = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, TEXT_MAX) : '');
const _pageId = (v) => { const m = /^A(\d+)$/.exec(String(v ?? '').trim()); return m ? Number(m[1]) : null; };

function loadInnenlebenFiguren(bookId, userEmail) {
  return db.prepare(`
    SELECT f.id, f.name, f.kurzname, f.typ, f.beschreibung FROM figures f
     WHERE f.book_id = ? AND f.user_email IS ? AND ${activeFigureSql('f')}
       AND f.typ IN (${TYPEN.map(() => '?').join(',')})
     ORDER BY f.sort_order, f.id`).all(bookId, userEmail || null, ...TYPEN);
}

/** Buchteile für je einen gecachten System-Block: das ganze Buch, sonst Kapitel gepackt. */
function buildTeile(pageContents, limit) {
  const { groups, groupOrder } = groupByChapter(pageContents);
  const { chunkOrder, chunks } = splitGroupsIntoChunks(groups, groupOrder, limit);
  const teile = [];
  let cur = null;
  for (const key of chunkOrder) {
    const g = chunks.get(key);
    const block = wrapKapitel(g.name, g.pages.map(p => formatAbschnitt(p, { id: `A${p.id}` })).join('\n\n'));
    if (!cur || cur.chars + block.length > limit) { cur = { chars: 0, blocks: [] }; teile.push(cur); }
    cur.blocks.push(block);
    cur.chars += block.length;
  }
  return teile.map(t => t.blocks.join('\n\n'));
}

/** Antworten prüfen und je Figur sammeln. `pages`: Map page_id → { index, text }. */
function createCollector({ lookup, pairs, pages }) {
  const byFig = new Map();
  const verworfen = { figur: 0, zitat: 0, angabe: 0 };
  const norm = new Map();
  const imAbschnitt = (pageId, zitat) => {
    if (!norm.has(pageId)) norm.set(pageId, normalizeForQuoteMatch(pages.get(pageId).text));
    return quoteFoundIn(zitat, norm.get(pageId));
  };
  const indexOf = (pageId) => pages.get(pageId)?.index ?? Infinity;

  const fakt = (f, x, arten) => {
    const text = _text(x?.text);
    const pageId = _pageId(x?.abschnitt);
    if (!arten.includes(x?.art) || !text || !pages.has(pageId)) { verworfen.angabe++; return; }
    const zitat = _text(x.zitat);
    if (zitat.length < MIN_ZITAT_CHARS || !imAbschnitt(pageId, zitat)) { verworfen.zitat++; return; }
    const bis = _pageId(x.bis_abschnitt);
    f.fakten.push({
      art: x.art, text, zitat, page_id: pageId,
      bis_page_id: pages.has(bis) && indexOf(bis) >= indexOf(pageId) ? bis : null,
    });
  };
  const sicht = (f, figId, s) => {
    const other = lookup.get(foldWord(s?.auf));
    const text = _text(s?.sicht);
    if (!other || !text || !pairs.has(`${figId}:${other.id}`)) { verworfen.angabe++; return; }
    const verlauf = (Array.isArray(s.verlauf) ? s.verlauf : [])
      .map(v => ({ page_id: _pageId(v?.abschnitt), naehe: normNaehe(v?.naehe), was: _text(v?.was) }))
      .filter(v => v.was && pages.has(v.page_id));
    // Buch in Teilen: der spätere Teil gibt den Endstand, der Verlauf wächst weiter.
    const prev = f.sichten.get(other.id);
    f.sichten.set(other.id, {
      other_id: other.id, naehe: normNaehe(s.naehe), sicht: text, verlauf: [...(prev?.verlauf || []), ...verlauf],
    });
  };
  return {
    verworfen,
    add(antwort) {
      for (const a of antwort) {
        const fig = lookup.get(foldWord(a?.figur));
        if (!fig) { verworfen.figur++; continue; }
        if (!byFig.has(fig.id)) byFig.set(fig.id, { fakten: [], sichten: new Map() });
        const f = byFig.get(fig.id);
        for (const x of (Array.isArray(a.muster) ? a.muster : []).slice(0, MAX_MUSTER)) fakt(f, x, MUSTER_ARTEN);
        for (const x of (Array.isArray(a.wissen) ? a.wissen : []).slice(0, MAX_WISSEN)) fakt(f, x, WISSEN_ARTEN);
        for (const s of Array.isArray(a.sichten) ? a.sichten : []) sicht(f, fig.id, s);
      }
    },
    /** Je Figur in Lesereihenfolge. */
    figuren() {
      const sorted = (list) => [...list].sort((a, b) => indexOf(a.page_id) - indexOf(b.page_id));
      return [...byFig].map(([figure_id, f]) => ({
        figure_id,
        fakten: sorted(f.fakten),
        sichten: [...f.sichten.values()].map(s => ({ ...s, verlauf: sorted(s.verlauf).slice(-MAX_VERLAUF) })),
      }));
    },
  };
}

async function runFigurInnenlebenJob(jobId, bookId, userEmail) {
  const logger = makeJobLogger(jobId);
  try {
    const { buildFigurInnenlebenSystemPrompt, buildFigurInnenlebenPrompt, SCHEMA_FIGUR_INNENLEBEN } = await getPrompts(userEmail);
    const provider = resolveProvider({ userEmail });
    const model = applyTierAiOverrides(jobId, 'figur-innenleben', provider, logger);
    const signal = jobAbortSignal(jobId);
    const throwIfAborted = () => throwIfSignalAborted(signal);

    updateJob(jobId, { statusText: 'job.phase.figurInnenlebenCollect', progress: 3 });
    // Stand des Laufs = vor dem Lesen: was danach geschrieben wird, macht ihn veraltet.
    const gelesenAm = new Date().toISOString();
    const figuren = loadInnenlebenFiguren(bookId, userEmail);
    if (!figuren.length) throw i18nError('job.error.figurInnenlebenNoFiguren');
    const { chMap, pages } = await loadOrderedBookContents(bookId);
    const pageContents = await loadPageContents(pages, chMap, 1, null, signal, bookTextOpts(bookId, userEmail));
    if (!pageContents.length) throw i18nError('job.error.figurInnenlebenNoText');

    // Beziehungen gelten in beide Richtungen; jede Seite wird für sich befragt.
    const lookup = figureNameLookup(figuren);
    const beziehungen = new Map(figuren.map(f => [f.id, []]));
    const pairs = new Set();
    for (const r of listRelationsForNaehe(bookId, userEmail, { nurOffen: false })) {
      const a = lookup.get(foldWord(r.from_name));
      const b = lookup.get(foldWord(r.to_name));
      if (!a || !b || a === b) continue;
      for (const [x, y] of [[a, b], [b, a]]) {
        if (pairs.has(`${x.id}:${y.id}`)) continue;
        pairs.add(`${x.id}:${y.id}`);
        beziehungen.get(x.id).push(y.name);
      }
    }

    const { BUCH_KONTEXT } = await getBookPrompts(bookId, userEmail);
    const teile = buildTeile(pageContents, chunkLimitsFor(provider).singlePass);
    const bundles = bundleBlocks(figuren.map(f => ({
      name: f.name, kurzname: f.kurzname, typ: f.typ, beschreibung: f.beschreibung, beziehungen: beziehungen.get(f.id),
      chars: 0, outEst: OUT_EST[f.typ] ?? OUT_EST_TRAGEND,
    })), { charBudget: Infinity, outBudget: OUT_BUDGET });
    const collector = createCollector({
      lookup, pairs, pages: new Map(pageContents.map((p, index) => [p.id, { index, text: p.text }])),
    });
    const tok = { in: 0, out: 0, ms: 0 };
    logger.info(`Innenleben Start: book=${bookId} figuren=${figuren.length} sichtpaare=${pairs.size} teile=${teile.length} buendel=${bundles.length}`);

    for (let t = 0; t < teile.length; t++) {
      const span = 88 / teile.length;
      const system = [
        { text: `BUCHTEXT:\n\n${teile[t]}`, ttl: '1h' },
        { text: buildFigurInnenlebenSystemPrompt() },
      ];
      await askInBundles([...bundles], {
        jobId, statusText: 'job.phase.figurInnenlebenAsk', logLabel: 'Innenleben', logger, throwIfAborted,
        aiFrom: Math.round(6 + t * span), aiTo: Math.round(6 + (t + 1) * span),
        ask: (bundle, from, to) => aiCall(jobId, tok,
          buildFigurInnenlebenPrompt(bundle, {
            buchKontext: BUCH_KONTEXT, teil: teile.length > 1 ? { nr: t + 1, von: teile.length } : null,
          }),
          system, from, to, bundle.reduce((n, b) => n + b.outEst, 0) * 3, 0.01, MAX_OUT_TOKENS, undefined, SCHEMA_FIGUR_INNENLEBEN),
        consume: (result) => {
          if (!Array.isArray(result?.figuren)) throw i18nError('job.error.figurInnenlebenMissing');
          collector.add(result.figuren);
        },
      });
    }

    throwIfAborted();
    const n = replaceFigureInner(bookId, userEmail, {
      figuren: collector.figuren(),
      scan: { scanned_at: gelesenAm, model, figuren_total: figuren.length },
    });
    const { verworfen } = collector;
    logger.info(`Innenleben fertig: book=${bookId} fakten=${n.fakten} sichten=${n.sichten} verworfen(zitat=${verworfen.zitat} figur=${verworfen.figur} angabe=${verworfen.angabe})`);
    completeJob(jobId, {
      figuren: figuren.length, ...n, verworfen, tokensIn: tok.in, tokensOut: tok.out,
    }, tps(tok), `${n.fakten} Einträge, ${n.sichten} Sichten`);
  } catch (e) {
    if (e.name !== 'AbortError') logger.error(`Innenleben Fehler book=${bookId}: ${e.message}`, { stack: e.cause?.stack || e.stack });
    failJob(jobId, e);
  }
}

const figurInnenlebenRouter = express.Router();

// Nur Cloud-Klasse: das Urteil braucht das ganze Buch im Fenster.
figurInnenlebenRouter.post('/figur-innenleben', jsonBody, (req, res) => startBookJob(req, res, {
  type: 'figur-innenleben', minRole: 'editor', label: 'job.label.figurInnenleben',
  precheck: (bookId, userEmail) => (effectiveProviderClass({ userEmail }) !== 'cloud'
    ? 'FIGUR_INNENLEBEN_PROVIDER_UNSUPPORTED' : komplettRunningPrecheck(bookId, userEmail)),
  run: (jobId, { bookId, userEmail }) => runFigurInnenlebenJob(jobId, bookId, userEmail),
}));

module.exports = { figurInnenlebenRouter, runFigurInnenlebenJob, buildTeile, createCollector };
