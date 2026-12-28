'use strict';
// «Plan gegen Text» (docs/plot.md): prüft jeden Beat, der im Buch stehen soll, am
// Volltext — erzählt ein Abschnitt das geplante Ereignis, und was ist anders als
// geplant? Ergebnis je Beat in `plot_beat_abgleich` (db/plot/abgleich.js); es geht dem
// Ähnlichkeits-Index der Beat-Verankerung vor, denn der findet Thema und Figuren,
// nicht das Ereignis.
//
// Drei Stufen:
//   1. Orten — ein Call über alle Inhaltsangaben: höchstens zwei Abschnitte je Beat
//      (bis zu vier, wenn der Plan mehrere Punkte hat),
//      dazu der beste Treffer der Verankerung. Fehlt eine Angabe oder ist sie älter
//      als der Text, geht der Abschnitt mit seinem Text in den Call. Ohne Inhaltsangaben (oder wenn sie
//      nicht ins Kontextfenster passen) allein die Treffer der Verankerung.
//   2. Abgleich — ein Call je Abschnitt mit Volltext und allen Beats, die dort
//      stehen könnten. Ein Zitat, das nicht im Abschnitt steht, zählt nicht als Beleg.
//      Ein Beat ohne Beschreibung bekommt nie einen Abweichungssatz.
//   3. Bündeln — steht ein Beat in mehreren Abschnitten und in keinem ganz nach Plan,
//      kennt jeder Satz nur seinen Abschnitt: ein Call macht daraus je Beat einen, der
//      für alle Stellen gilt (oder keinen).
//
// «Nicht gefunden» gilt nur, wenn die Ortung jeden Abschnitt vor sich hatte und jeder
// Kandidat gelesen wurde; sonst bleibt der Beat offen.
//
// Geprüft werden die Beats «im Buch» oder, als eigener Lauf (`geplant`), die geplanten:
// dort heisst ein Fund «steht schon im Text».
//
// Delta: ein Beat, dessen Plan und Abschnittstext seit der letzten Prüfung gleich
// geblieben sind, wird übersprungen. Jeder fertige Beat wird sofort gespeichert, ein
// Abbruch verliert nur die offenen Calls.

const express = require('express');
const {
  makeJobLogger, updateJob, completeJob, failJob, i18nError,
  aiCall, getPrompts, tps, jsonBody, startBookJob, settledAll, throwIfCancelled, jobAbortSignal,
  _modelName, applyEffortSetting, chunkLimitsFor,
} = require('./shared');
const { readSections } = require('./shared/section-reader');
const { resolveProvider } = require('../../lib/ai');
const { normalizeForQuoteMatch, quoteFoundIn } = require('../../lib/quote-verify');
const { loadHandlungsverlauf } = require('../../lib/handlungsverlauf');
const { anchorReadOpts } = require('../../lib/plot-anchor-opts');
const { getBookLocale } = require('../../db/book-settings');
const { textSig } = require('./page-summaries');
const plotDb = require('../../db/plot');

const plotAbgleichRouter = express.Router();

const ORTEN_MAX_PER_BEAT = 2;
const ORTEN_MAX_MEHRTEILIG = 4;
const MEHRTEILIG_AB_PUNKTEN = 3;
const ANKER_HINWEISE = 3;
// Ein Abschnitt, der länger ist, wird in Teilen geprüft (Schnitt am Absatz, mit
// Überlappung, damit eine Stelle am Schnitt in einem Teil ganz steht).
const PART_MAX_CHARS = 60000;
const PART_OVERLAP = 1500;
const CONCURRENCY = 4;
// So viel Abschnittstext geht statt fehlender/veralteter Inhaltsangaben in die Ortung.
const ORTEN_TEXT_MAX_CHARS = 120000;
// Denken zählt gegen max_tokens; der Deckel kostet nichts, bezahlt wird die Ausgabe.
const ORTEN_MAX_TOKENS = 24000;
const ABGLEICH_MAX_TOKENS = 16000;
const BUENDELN_BATCH = 30;
const SATZ_MAX = 600;
const ZITAT_MAX = 500;

/** Langen Abschnitt in Teile schneiden. Pure, unit-getestet. */
function splitText(text, { max = PART_MAX_CHARS, overlap = PART_OVERLAP } = {}) {
  const parts = [];
  let start = 0;
  while (text.length - start > max) {
    const cut = text.lastIndexOf('\n', start + max);
    const end = cut > start + max / 2 ? cut : start + max;
    parts.push(text.slice(start, end));
    start = end - overlap;
  }
  parts.push(text.slice(start));
  return parts;
}

/** Antwort eines Abgleich-Calls → Map beat → { deckung, zitat, abweichung }. Unbekannte
 *  Beats und Deckungen fallen weg; ein Beleg ohne auffindbares Zitat kommt als
 *  `unbelegt` zurück. Pure, unit-getestet. */
function parseAbgleich(result, beatIds, text) {
  const known = new Set(beatIds);
  const hay = normalizeForQuoteMatch(text);
  const out = new Map();
  for (const r of result.beats) {
    const id = Number(r?.beat);
    if (!known.has(id) || out.has(id) || !['erzaehlt', 'angedeutet', 'nein'].includes(r.deckung)) continue;
    if (r.deckung === 'nein') { out.set(id, { deckung: 'nein' }); continue; }
    const zitat = String(r.zitat || '').trim();
    if (!quoteFoundIn(zitat, hay, { strict: true })) { out.set(id, { deckung: 'unbelegt' }); continue; }
    out.set(id, {
      deckung: r.deckung, zitat: zitat.slice(0, ZITAT_MAX),
      abweichung: String(r.abweichung || '').replace(/\s+/g, ' ').trim().slice(0, SATZ_MAX),
    });
  }
  return out;
}

// Mehrere Kandidaten, ein Ergebnis: erzählt ohne Abweichung vor erzählt mit
// Abweichung vor bloss angedeutet; bei Gleichstand der wahrscheinlichere Abschnitt.
// `null` = keine Aussage (ein Call fiel aus, die Antwort liess den Beat aus oder der
// Beleg war erfunden) — der Beat bleibt offen statt als «nicht gefunden» zu gelten.
function chooseErgebnis(funde) {
  const rang = (f) => (f.deckung === 'erzaehlt' ? (f.abweichung ? 1 : 0) : 2);
  const belegt = funde.filter(f => f && (f.deckung === 'erzaehlt' || f.deckung === 'angedeutet'));
  if (belegt.length) {
    const best = belegt.reduce((a, b) => (rang(b) < rang(a) ? b : a));
    const ergebnis = best.deckung === 'angedeutet' ? 'angedeutet' : (best.abweichung ? 'abweichung' : 'passt');
    return { ergebnis, pageId: best.pageId, pageSig: best.pageSig, satz: best.abweichung || null, zitat: best.zitat };
  }
  return funde.every(f => f?.deckung === 'nein') ? { ergebnis: 'nicht_gefunden' } : null;
}

/** Plan mit mehreren Punkten (Zeilen)? Er verteilt sich oft über mehrere Abschnitte. */
function istMehrteilig(beat) {
  return String(beat.beschreibung || '').split('\n').filter(z => z.trim()).length >= MEHRTEILIG_AB_PUNKTEN;
}

/** Eintrag der Ortung → page_ids: die Hauptnennungen zuerst, dann die der Planpunkte.
 *  Pure, unit-getestet. */
function ortenAbschnitte(o, items, max) {
  const liste = (x) => (Array.isArray(x?.abschnitte) ? x.abschnitte : []);
  const nrs = [...liste(o), ...(Array.isArray(o?.punkte) ? o.punkte : []).flatMap(liste)];
  return [...new Set(nrs.map(nr => items[Number(nr) - 1]?.page_id).filter(Boolean))].slice(0, max);
}

// Belegte Stellen eines Beats, die gebündelt werden müssen, sonst null. Bei einem
// mehrteiligen Plan genügt EINE Abweichung: ein Abschnitt, der einen anderen Planpunkt
// wie geplant erzählt, hebt sie nicht auf.
function buendelStellen(funde, mehrteilig) {
  const erzaehlt = funde.filter(f => f.deckung === 'erzaehlt');
  const abweichend = mehrteilig ? erzaehlt.some(f => f.abweichung) : erzaehlt.length > 0 && erzaehlt.every(f => f.abweichung);
  if (!abweichend) return null;
  const belegt = funde.filter(f => f.deckung === 'erzaehlt' || f.deckung === 'angedeutet');
  return belegt.length > 1 ? belegt : null;
}

/** Antwort des Bündel-Calls für einen Beat → Ergebnis; `null` = keine brauchbare Aussage.
 *  Pure, unit-getestet. */
function buendelErgebnis(antwort, stellen) {
  if (typeof antwort?.abweichung !== 'string') return null;
  const satz = antwort.abweichung.replace(/\s+/g, ' ').trim().slice(0, SATZ_MAX);
  const genannt = stellen[Number(antwort.stelle) - 1];
  const s = genannt?.deckung === 'erzaehlt' ? genannt : stellen.find(f => f.deckung === 'erzaehlt');
  return { ergebnis: satz ? 'abweichung' : 'passt', pageId: s.pageId, pageSig: s.pageSig, satz: satz || null, zitat: s.zitat };
}

/** Abschnitte neben dem gezeigten, an denen ein Ergebnis hängt: alle verglichenen, denn
 *  jeder könnte es nach einer Änderung kippen. Ausnahme: ein einteiliger Plan, den ein
 *  Abschnitt ganz erzählt — daran ändern die anderen nichts. Pure, unit-getestet. */
function weitereStellen(erg, funde, mehrteilig) {
  if (erg?.pageId == null || (erg.ergebnis === 'passt' && !mehrteilig)) return [];
  const sigs = new Map(funde.map(f => [f.pageId, f.pageSig]));
  sigs.delete(erg.pageId);
  return [...sigs].map(([pageId, pageSig]) => ({ pageId, pageSig }));
}

function _figurNamen(bookId, userEmail) {
  return new Map(plotDb.listFigureIdentities(bookId, userEmail).map(f => [f.fig_id, f.kurzname || f.name]));
}

// Beats, deren Prüfung noch gilt: Plan gleich und jede ihrer Stellen seither nicht oder ohne
// Textänderung gespeichert (dann rückt nur der Stand nach).
async function _skipUnchanged(bookId, userEmail, beats, geprueftAt, signal) {
  const rows = plotDb.abgleichRows(bookId, userEmail);
  const gleicherPlan = beats.filter(b => rows.has(b.id) && !rows.get(b.id).beat_neu);
  const neuGespeichert = gleicherPlan.filter(b => rows.get(b.id).text_neu && rows.get(b.id).stellen.length);
  const sigs = new Map();
  if (neuGespeichert.length) {
    const { sections } = await readSections(bookId, { pageIds: [...new Set(neuGespeichert.flatMap(b => rows.get(b.id).stellen.map(s => s.page_id)))], userEmail, signal });
    for (const s of sections) sigs.set(s.id, textSig(s.text));
  }
  const skip = new Set();
  for (const b of gleicherPlan) {
    const r = rows.get(b.id);
    if (!r.text_neu) { skip.add(b.id); continue; }
    if (r.stellen.length && r.stellen.every(s => sigs.get(s.page_id) === s.page_sig)) { plotDb.touchAbgleich(b.id, geprueftAt); skip.add(b.id); }
  }
  return skip;
}

// Abschnitte ohne geltende Inhaltsangabe → Map page_id → Text, kürzeste zuerst, bis zum
// Deckel. `lueckig` = mindestens einer mit Text blieb draussen (oder war nicht lesbar).
async function _textStattAngabe(bookId, userEmail, items, maxChars, signal) {
  const pageIds = items.filter(it => !it.inhalt || it.stale).map(it => it.page_id);
  const texte = new Map();
  if (!pageIds.length) return { texte, lueckig: false };
  const { sections, missing } = await readSections(bookId, { pageIds, userEmail, signal });
  let lueckig = missing.length > 0;
  let rest = maxChars;
  for (const s of sections.map(x => ({ id: x.id, text: String(x.text || '').trim() })).sort((a, b) => a.text.length - b.text.length)) {
    if (s.text.length > rest) { lueckig = true; continue; }
    texte.set(s.id, s.text);
    rest -= s.text.length;
  }
  return { texte, lueckig };
}

async function runPlotAbgleichJob(jobId, bookId, userEmail, { geplant = false } = {}) {
  const logger = makeJobLogger(jobId);
  try {
    const signal = jobAbortSignal(jobId);
    const provider = resolveProvider({ userEmail });
    applyEffortSetting('ai.claude.effort.plot', provider, logger, 'Plot');
    const {
      buildPlotAbgleichSystemPrompt, buildPlotOrtenPrompt, SCHEMA_PLOT_ORTEN,
      buildPlotAbgleichPrompt, SCHEMA_PLOT_ABGLEICH, buildPlotBuendelnPrompt, SCHEMA_PLOT_BUENDELN,
    } = await getPrompts(userEmail);
    const system = buildPlotAbgleichSystemPrompt();
    const model = _modelName(provider);
    const locale = getBookLocale(bookId, userEmail);

    updateJob(jobId, { progress: 2, statusText: 'job.plot.abgleich.orten' });
    // Stand VOR dem Lesen: wer während des Laufs speichert, liegt danach.
    const geprueftAt = new Date().toISOString();
    const alle = plotDb.listBeats(bookId, userEmail).filter(b => b.status === (geplant ? 'geplant' : 'im_buch') && !b.verworfen);
    if (!alle.length) throw i18nError(geplant ? 'job.error.plot.abgleichNoGeplant' : 'job.error.plot.abgleichNoBeats');
    const skip = await _skipUnchanged(bookId, userEmail, alle, geprueftAt, signal);
    const todo = alle.filter(b => !skip.has(b.id));
    if (!todo.length) {
      logger.info(`Plan gegen Text: book=${bookId} alle ${alle.length} Beats unverändert — kein KI-Call.`);
      completeJob(jobId, { geprueft: 0, unveraendert: skip.size, offen: 0, zaehler: {}, tokensIn: 0, tokensOut: 0 }, null, 'nichts zu prüfen');
      return;
    }

    // ── Stufe 1: orten ───────────────────────────────────────────────────────
    const verlauf = await loadHandlungsverlauf(bookId);
    const nrById = new Map(verlauf.items.map((it, i) => [it.page_id, i + 1]));
    const occ = plotDb.beatOccurrenceMap(bookId, userEmail, anchorReadOpts(userEmail));
    const anker = (b) => [...new Set((occ.get(b.id)?.top || []).filter(o => !o.geprueft && nrById.has(o.page_id)).map(o => o.page_id))].slice(0, ANKER_HINWEISE);
    const mitAngabe = verlauf.total - verlauf.missing;
    if (!mitAngabe && !todo.some(b => anker(b).length)) throw i18nError('job.error.plot.abgleichNoBasis');

    const figName = _figurNamen(bookId, userEmail);
    const threads = new Map(plotDb.listThreads(bookId, userEmail).map(t => [t.id, t]));
    const beatFor = (b, extra = {}) => {
      const t = b.thread_id != null ? threads.get(b.thread_id) : null;
      const figIds = [...new Set([...(b.fig_ids || []), ...(t?.fig_id ? [t.fig_id] : [])])];
      return {
        id: b.id, titel: b.titel, beschreibung: b.beschreibung, zeit: b.zeit || null, strang: t?.name || null,
        figuren: figIds.map(id => figName.get(id)).filter(Boolean), ...extra,
      };
    };
    const { texte, lueckig } = mitAngabe
      ? await _textStattAngabe(bookId, userEmail, verlauf.items, Math.min(ORTEN_TEXT_MAX_CHARS, chunkLimitsFor(provider).perChunk), signal)
      : { texte: new Map(), lueckig: true };
    logger.info(`Plan gegen Text Start: book=${bookId} umfang=${geplant ? 'geplant' : 'im_buch'} beats=${todo.length}/${alle.length} abschnitte=${verlauf.total} mit_angabe=${mitAngabe} mit_text=${texte.size} lueckig=${lueckig} locale=${locale}`);

    const tok = { in: 0, out: 0, ms: 0, inflight: new Map() };
    const orte = new Map();
    const maxOrte = new Map(todo.map(b => [b.id, istMehrteilig(b) ? ORTEN_MAX_MEHRTEILIG : ORTEN_MAX_PER_BEAT]));
    if (mitAngabe) {
      try {
        const res = await aiCall(jobId, tok, buildPlotOrtenPrompt({
          beats: todo.map(b => beatFor(b, { maxAbschnitte: maxOrte.get(b.id), hinweis: anker(b).map(id => `[${nrById.get(id)}]`) })),
          abschnitte: verlauf.items.map((it, i) => ({ nr: i + 1, titel: it.page_name, pfad: it.path, inhalt: it.inhalt, text: texte.get(it.page_id) || null })),
        }), system, 3, 20, todo.length * 100, 0.1, ORTEN_MAX_TOKENS, provider, SCHEMA_PLOT_ORTEN,
        { effort: 'low', label: 'orten' }, null, 'orten');
        if (!Array.isArray(res?.orte)) throw i18nError('job.error.plot.abgleichInvalid');
        for (const o of res.orte) {
          orte.set(Number(o?.beat), ortenAbschnitte(o, verlauf.items, maxOrte.get(Number(o?.beat)) || ORTEN_MAX_PER_BEAT));
        }
      } catch (e) {
        if (e.code !== 'AI_CONTEXT_OVERFLOW') throw e;
        logger.warn(`Plan gegen Text: Inhaltsangaben passen nicht ins Kontextfenster — orte nur über die Verankerung. book=${bookId}`);
      }
    }
    throwIfCancelled(jobId);

    // Kandidaten je Beat: Ortung zuerst, danach der beste Anker-Treffer (ohne Ortung
    // alle Hinweise).
    const kandidaten = new Map(todo.map(b => {
      const a = anker(b);
      return [b.id, [...new Set(orte.size ? [...(orte.get(b.id) || []), ...a.slice(0, 1)] : a)]];
    }));
    const pageIds = verlauf.items.map(it => it.page_id).filter(id => todo.some(b => kandidaten.get(b.id).includes(id)));
    const { sections, missing } = pageIds.length ? await readSections(bookId, { pageIds, userEmail, signal }) : { sections: [], missing: [] };
    const ungelesen = new Set(missing.map(m => m.page_id));
    if (ungelesen.size) logger.warn(`Plan gegen Text: ${ungelesen.size} Abschnitt(e) nicht ladbar book=${bookId}: ${missing.map(m => `${m.page_id} (${m.error})`).join(', ')}`);

    // ── Stufe 2: abgleichen ──────────────────────────────────────────────────
    const calls = [];
    const funde = new Map(todo.map(b => [b.id, []]));   // beat → Slots, je Call einer
    const offenJeBeat = new Map(todo.map(b => [b.id, 0]));
    for (const s of sections) {
      const beats = todo.filter(b => kandidaten.get(b.id).includes(s.id));
      const sig = textSig(s.text);
      const teile = splitText(String(s.text || ''));
      teile.forEach((text, i) => {
        if (!text.trim()) return;
        calls.push({ s, beats, sig, text, teil: i + 1, teile: teile.length });
        for (const b of beats) offenJeBeat.set(b.id, offenJeBeat.get(b.id) + 1);
      });
    }
    const zaehler = { passt: 0, abweichung: 0, angedeutet: 0, nicht_gefunden: 0 };
    let offen = 0, unbelegt = 0;
    const speichere = (b, erg) => {
      if (!erg) { offen++; return; }
      const weitere = weitereStellen(erg, funde.get(b.id), istMehrteilig(b));
      if (plotDb.saveAbgleich({ beatId: b.id, ...erg, weitere, beatSig: plotDb.beatSig(b), model, geprueftAt })) zaehler[erg.ergebnis]++;
    };
    const buendeln = [];   // { b, stellen } — Beats für Stufe 3
    const fertig = (b) => {
      const plan = kandidaten.get(b.id);
      const list = funde.get(b.id).sort((x, y) => plan.indexOf(x.pageId) - plan.indexOf(y.pageId));
      const stellen = buendelStellen(list, istMehrteilig(b));
      if (stellen) { buendeln.push({ b, stellen: stellen.sort((x, y) => nrById.get(x.pageId) - nrById.get(y.pageId)) }); return; }
      const erg = chooseErgebnis(list);
      // «Kein Kandidat» sagt nur etwas über das Buch, wenn die Ortung den Beat beantwortet
      // und dabei jeden Abschnitt vor sich hatte — und jeder Kandidat gelesen wurde.
      const keineAussage = lueckig || !orte.has(b.id) || plan.some(id => ungelesen.has(id));
      speichere(b, erg?.ergebnis === 'nicht_gefunden' && keineAussage ? null : erg);
    };
    for (const b of todo) if (!offenJeBeat.get(b.id)) fertig(b);

    let done = 0;
    const melde = () => updateJob(jobId, {
      progress: 20 + Math.round((done / Math.max(1, calls.length)) * 78),
      statusText: 'job.plot.abgleich.pruefen', statusParams: { done, total: calls.length },
    });
    if (calls.length) melde();
    const settled = await settledAll(calls.map((c) => async () => {
      let map = null;
      try {
        throwIfCancelled(jobId);
        const label = `abgleich ${c.s.id}${c.teile > 1 ? ` ${c.teil}/${c.teile}` : ''}`;
        const res = await aiCall(jobId, tok, buildPlotAbgleichPrompt({
          beats: c.beats.map(b => beatFor(b)), locale,
          abschnitt: { titel: c.s.title, pfad: [c.s.chapterPath], text: c.text, teil: c.teil, teile: c.teile },
        }), system, null, null, c.beats.length * 300, 0.05, ABGLEICH_MAX_TOKENS, provider, SCHEMA_PLOT_ABGLEICH,
        { label: 'abgleich' }, null, label);
        if (!Array.isArray(res?.beats)) throw i18nError('job.error.plot.abgleichInvalid');
        map = parseAbgleich(res, c.beats.map(b => b.id), c.text);
      } finally {
        // Auch ein gescheiterter Call schliesst seine Beats ab (Slot ohne Aussage) —
        // nur ein Abbruch speichert nichts mehr.
        if (!signal?.aborted) {
          for (const b of c.beats) {
            const f = map?.get(b.id) || { deckung: 'offen' };
            if (f.abweichung && !String(b.beschreibung || '').trim()) f.abweichung = '';
            if (f.deckung === 'unbelegt') unbelegt++;
            funde.get(b.id).push({ ...f, pageId: c.s.id, pageSig: c.sig });
            offenJeBeat.set(b.id, offenJeBeat.get(b.id) - 1);
            if (!offenJeBeat.get(b.id)) fertig(b);
          }
          done++;
          melde();
        }
      }
    }), { concurrency: CONCURRENCY });
    throwIfCancelled(jobId);
    const fehler = settled.filter(r => r.status === 'rejected');
    // Kein einziger Call gelang: der Grund gehört vor den User, nicht «0 geprüft».
    if (fehler.length && fehler.length === calls.length) throw fehler[0].reason;
    for (const f of fehler) logger.warn(`Plan gegen Text: ein Abschnitt nicht geprüft book=${bookId}: ${f.reason?.message}`);

    // ── Stufe 3: bündeln ─────────────────────────────────────────────────────
    const titel = new Map(sections.map(s => [s.id, s.title]));
    let buendelCalls = 0;
    for (let i = 0; i < buendeln.length; i += BUENDELN_BATCH) {
      const batch = buendeln.slice(i, i + BUENDELN_BATCH);
      let antworten = new Map();
      updateJob(jobId, { progress: 98, statusText: 'job.plot.abgleich.buendeln' });
      buendelCalls++;
      try {
        const res = await aiCall(jobId, tok, buildPlotBuendelnPrompt({
          beats: batch.map(({ b, stellen }) => beatFor(b, { stellen: stellen.map(f => ({ ...f, ort: titel.get(f.pageId) })) })), locale,
        }), system, null, null, batch.length * 150, 0.05, ABGLEICH_MAX_TOKENS, provider, SCHEMA_PLOT_BUENDELN,
        { label: 'buendeln' }, null, 'buendeln');
        if (!Array.isArray(res?.beats)) throw i18nError('job.error.plot.abgleichInvalid');
        antworten = new Map(res.beats.map(r => [Number(r?.beat), r]));
      } catch (e) {
        // Lieber offen (der nächste Lauf prüft neu) als ein Satz, der nur für einen
        // der Abschnitte stimmt.
        throwIfCancelled(jobId);
        if (e.name === 'AbortError') throw e;
        logger.warn(`Plan gegen Text: Bündeln gescheitert, ${batch.length} Beats offen book=${bookId}: ${e.message}`);
      }
      for (const { b, stellen } of batch) speichere(b, buendelErgebnis(antworten.get(b.id), stellen));
    }

    const geprueft = todo.length - offen;
    logger.info(`Plan gegen Text: book=${bookId} geprueft=${geprueft} ${Object.entries(zaehler).map(([k, n]) => `${k}=${n}`).join(' ')} offen=${offen} erfundene_zitate=${unbelegt} gebuendelt=${buendeln.length} calls=${calls.length + (mitAngabe ? 1 : 0) + buendelCalls} fehler=${fehler.length} unveraendert=${skip.size}`);
    completeJob(jobId, { geprueft, unveraendert: skip.size, offen, zaehler, tokensIn: tok.in, tokensOut: tok.out },
      tps(tok), `${geprueft} geprüft, ${zaehler.abweichung} abweichend, ${offen} offen`);
  } catch (e) {
    if (e.name !== 'AbortError') logger.error(`Plan-gegen-Text-Fehler book=${bookId}: ${e.message}`, { stack: e.stack });
    failJob(jobId, e);
  }
}

plotAbgleichRouter.post('/plot-abgleich', jsonBody, (req, res) => startBookJob(req, res, {
  type: 'plot-abgleich', minRole: 'editor', label: 'job.label.plotAbgleich', labelParams: {},
  run: (jobId, { bookId, userEmail }) => runPlotAbgleichJob(jobId, bookId, userEmail, { geplant: req.body?.geplant === true }),
}));

module.exports = { plotAbgleichRouter, runPlotAbgleichJob, splitText, parseAbgleich, chooseErgebnis, buendelErgebnis, ortenAbschnitte, buendelStellen, weitereStellen };
