'use strict';
// Phase 1, Claude Single-Pass: die Pässe über die finale Figurenliste — E (Lebensereignisse)
// und A2 (Beziehungen). Beide lesen den gecachten Buchtext-Block und laufen nach den
// Completeness-Gaps (../extraktion.js#extractSinglePassSplit).
const { settledAll, retryOnTransientAi, toSystemBlocks } = require('../../../shared');
const appSettings = require('../../../../../lib/app-settings');
const { relationKey } = require('../../../../../db/figures/refs');
const { mergeBeziehungenIntoFiguren, logAbgelehnteBeziehungen } = require('../../figuren-merge');

/** Teilt ein Array in Gruppen der Grösse `size` (≥1). */
function _chunkArray(arr, size) {
  const n = Math.max(1, size | 0);
  const out = [];
  for (let i = 0; i < (arr || []).length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

// Erwartete Ereignis-Menge je Figur, relativ: nur fürs Ausgleichen der Pakete.
const PRAESENZ_GEWICHT = { zentral: 8, regelmaessig: 3, punktuell: 1.5, randfigur: 1 };
// Höchstens so viele Hauptfiguren bekommen ein eigenes Paket — die übrigen laufen mit
// ihrem Gewicht im Ausgleich mit (ein Buch mit «nur zentralen» Figuren darf nicht je
// Figur einen Call auslösen).
const MAX_EIGENE_PAKETE = 3;
// Ab dieser Buchlänge (Zeichen je Teil) wird eine Hauptfigur zusätzlich nach Kapiteln
// geteilt. Gemessen an «Ohne Geld»: 154K Zeichen → 25.6K Output-Token für den Ich-Erzähler
// allein in seinem Paket; das Output-Limit (128K) risse so ab ~750K Zeichen. 400K lässt Luft.
const EVENTS_SPLIT_CHARS = 400000;

const _gewicht = (f) => PRAESENZ_GEWICHT[f?.praesenz] || 1;
const _istHaupt = (f) => f?.praesenz === 'zentral' || f?.ist_erzaehler === true;

/** Kapitel in `parts` zusammenhängende, etwa gleich lange Abschnitte (nach der Mitte
 *  jedes Kapitels zugeordnet). `kapitel`: [{ name, chars }] in Buchreihenfolge. */
function _kapitelTeile(kapitel, parts) {
  const total = kapitel.reduce((s, k) => s + (k.chars || 0), 0);
  const target = total / parts;
  const buckets = Array.from({ length: parts }, () => []);
  let cum = 0;
  for (const k of kapitel) {
    const mid = cum + (k.chars || 0) / 2;
    buckets[Math.min(parts - 1, Math.floor(mid / (target || 1)))].push(k.name);
    cum += k.chars || 0;
  }
  return buckets.filter(b => b.length);
}

/**
 * Pakete des E-Passes. Ein Paket = `{ figuren, nurKapitel }` (`nurKapitel` null = ganzes Buch).
 *  - Kleiner Cast (≤ batchSize) in einem Buch unter EVENTS_SPLIT_CHARS: ein Paket wie bisher.
 *  - Sonst bekommt jede Hauptfigur (zentral oder Ich-Erzählstimme, höchstens
 *    MAX_EIGENE_PAKETE) ein eigenes Paket; ist das Buch länger als EVENTS_SPLIT_CHARS, wird
 *    es zusätzlich nach Kapitelabschnitten geteilt.
 *  - Die übrigen Figuren verteilen sich nach Präsenz-Gewicht auf ceil(n / batchSize) Pakete
 *    (schwerste zuerst ins leichteste Paket mit Platz); je Paket bleibt die Listenreihenfolge.
 * Rein. `kapitel`: [{ name, chars }] in Buchreihenfolge.
 */
function planEventBatches(figuren, { batchSize = 20, kapitel = [] } = {}) {
  const all = (figuren || []).filter(Boolean);
  if (!all.length) return [];
  const size = Math.max(1, batchSize | 0);
  const total = kapitel.reduce((s, k) => s + (k.chars || 0), 0);
  const parts = kapitel.length >= 2 ? Math.min(kapitel.length, Math.ceil(total / EVENTS_SPLIT_CHARS)) : 1;
  if (all.length <= size && parts <= 1) return [{ figuren: all, nurKapitel: null }];

  const haupt = all.filter(_istHaupt).slice(0, MAX_EIGENE_PAKETE);
  const rest = all.filter(f => !haupt.includes(f));
  const out = [];
  const teile = parts > 1 ? _kapitelTeile(kapitel, parts) : [null];
  for (const h of haupt) for (const t of teile) out.push({ figuren: [h], nurKapitel: t });

  if (rest.length) {
    const n = Math.ceil(rest.length / size);
    const bins = Array.from({ length: n }, () => ({ figuren: [], load: 0 }));
    const order = rest.map((f, i) => ({ f, i })).sort((a, b) => _gewicht(b.f) - _gewicht(a.f) || a.i - b.i);
    for (const { f } of order) {
      let best = null;
      for (const b of bins) if (b.figuren.length < size && (!best || b.load < best.load)) best = b;
      best.figuren.push(f);
      best.load += _gewicht(f);
    }
    for (const b of bins) {
      if (!b.figuren.length) continue;
      b.figuren.sort((a, c) => all.indexOf(a) - all.indexOf(c));
      out.push({ figuren: b.figuren, nurKapitel: null });
    }
  }
  return out;
}

function _phase1Concurrency() {
  return Math.max(1, parseInt(appSettings.get('ai.claude.phase1_concurrency'), 10) || 4);
}

/**
 * E-Pass (Lebensereignisse) über die finale Figurenliste. Pakete nach planEventBatches:
 * kleiner Cast in kurzem Buch → 1 Call; sonst Hauptfiguren einzeln (bei langem Buch nach
 * Kapitelabschnitten geteilt) und der Rest nach Präsenz-Gewicht ausgeglichen — sonst trüge
 * das erste Paket alle wichtigen Figuren und hielte als langsamstes den Lauf auf bzw. risse
 * das Output-Limit. Alle Pakete lesen denselben gecachten Buchtext-Block. Non-fatal:
 * gescheiterte Pakete → `failed=true` (Cache-Skip), erfolgreiche werden trotzdem angewendet
 * (kein Totalverlust); die Teile einer geteilten Figur vereinigt remap.js#remapAssignments.
 * Gibt `{ assignments, failed, batches }`.
 */
async function runEventsPassBatched(ctx, { bookSystemBlock, claudeExtractCap, stammFiguren }) {
  const { jobId, bookName, call, tok, log, prompts, sys, extractTier } = ctx;
  const kapitel = (ctx.groupOrder || []).map(key => {
    const g = ctx.groups?.get(key);
    return { name: g?.name, chars: (g?.pages || []).reduce((n, p) => n + (p.text || '').length, 0) };
  }).filter(k => k.name);
  const batches = planEventBatches(stammFiguren, { batchSize: ctx.figureBatchSize || 20, kapitel });
  const multi = batches.length > 1;
  const settled = await settledAll(batches.map((batch, bi) => () => retryOnTransientAi(() => call(jobId, tok,
    prompts.buildExtraktionEventsPassPrompt(bookName, batch.figuren, null,
      { erzaehler: ctx.erzaehler, nurKapitel: batch.nurKapitel }),
    [bookSystemBlock, ...toSystemBlocks(sys.SYSTEM_KOMPLETT_EVENTS_PASS_BLOCKS, '1h')],
    null, null, claudeExtractCap, 0.2, null, prompts.SCHEMA_KOMPLETT_EVENTS, extractTier,
  ), { log, label: `Single-Pass Lebensereignisse (E)${multi ? ` Batch ${bi + 1}/${batches.length}` : ''}`
    + `${batch.nurKapitel ? ` [${batch.figuren[0]?.name}: ${batch.nurKapitel.length} Kap.]` : ''}` })),
    (multi ? { concurrency: _phase1Concurrency() } : {}));
  const assignments = [];
  let failed = false;
  for (const r of settled) {
    // Ohne assignments-Feld ist die Antwort nicht die verlangte — als Teilfehler werten,
    // sonst gälte der Batch als «Figuren ohne Ereignisse» und würde gecacht.
    if (r.status === 'fulfilled' && Array.isArray(r.value?.assignments)) assignments.push(...r.value.assignments);
    else failed = true;
  }
  return { assignments, failed, batches: batches.length };
}

/**
 * A2-Pass (Beziehungen) über die finale Figurenliste. ≤ batchSize → 1 Call mit voller Liste
 * (heutiges Verhalten). Grössere Casts: per «von»-Scope batchen – jeder Call sieht die VOLLE
 * Figurenliste (damit «zu» auflösbar bleibt), gibt aber nur Beziehungen aus, deren «von» im
 * Batch liegt → kleinerer Output pro Call. Paar-Dedup übernimmt mergeBeziehungenIntoFiguren
 * (unabhängig von der Batch-Reihenfolge). Non-fatal (Cache-Skip bei Teilfehler). Gibt
 * `{ flatBz, failed, batches }`.
 */
async function runRelationsPassBatched(ctx, { bookSystemBlock, claudeExtractCap, stammFiguren }) {
  const { jobId, bookName, call, tok, log, prompts, sys, extractTier } = ctx;
  const batchSize = Math.max(1, ctx.figureBatchSize || 20);
  const single = stammFiguren.length <= batchSize;
  const batches = single ? [stammFiguren] : _chunkArray(stammFiguren, batchSize);
  const settled = await settledAll(batches.map((batch, bi) => () => retryOnTransientAi(() => call(jobId, tok,
    prompts.buildFigurenBeziehungenExtraktionPrompt(
      bookName, single ? batch : stammFiguren, null, single ? null : batch.map(f => f.name).filter(Boolean),
      { erzaehler: ctx.erzaehler }),
    [bookSystemBlock, ...toSystemBlocks(sys.SYSTEM_FIGUREN_BLOCKS, '1h')],
    // Extraktions-Tier wie A1/B/C/E: der Cache ist pro Modell, und ein anderer Effort
    // kann je nach Modell den System-Cache brechen — auf einem eigenen Tier schriebe
    // jeder A2-Batch das ganze Buch neu in den 1h-Cache, statt ihn zu lesen.
    null, null, claudeExtractCap, 0.2, null, prompts.SCHEMA_BEZIEHUNGEN, extractTier,
  ), { log, label: `Single-Pass Beziehungen (A2)${single ? '' : ` Batch ${bi + 1}/${batches.length}`}` })),
    (batches.length > 1 ? { concurrency: _phase1Concurrency() } : {}));
  const flatBz = [];
  let failed = false;
  for (const r of settled) {
    if (r.status === 'fulfilled' && Array.isArray(r.value?.beziehungen)) flatBz.push(...r.value.beziehungen);
    else failed = true;
  }
  return { flatBz, failed, batches: batches.length };
}

/** Beziehungen aus A2 an die Figuren hängen; was nicht übernommen wird, kommt ins Log.
 *  Dieselbe Aussage aus einem anderen Batch oder von der anderen Seite verliert nichts. */
function foldRelations(log, figuren, flatBz) {
  const abgelehnt = [];
  const key = (b) => relationKey(b.von, b.zu, b.typ);
  const out = mergeBeziehungenIntoFiguren(figuren, flatBz, {
    onDrop: (bz, grund, da) => { if (!da || key(da) !== key(bz)) abgelehnt.push({ von: bz?.von, zu: bz?.zu, typ: bz?.typ, grund }); },
  });
  logAbgelehnteBeziehungen(log, 'Single-Pass Beziehungs-Pass (A2)', abgelehnt, figuren);
  return out;
}

module.exports = { foldRelations, runEventsPassBatched, runRelationsPassBatched, planEventBatches };
