'use strict';
const appSettings = require('../../../lib/app-settings');
const { providerClass } = require('../../../lib/ai');
const { updateJob, i18nError, i18nErrText } = require('../shared');
const { _refToString } = require('./namen');
const { COST_LABEL, costTier } = require('./cost-labels');
const { nameKey } = require('../../../public/js/shared/fold-sharp-s.js');

// ── Remap-Rescue: unauflösbare Figuren-/Ort-Klarnamen dem Katalog zuordnen ────
// remapSzenen/remapAssignments verwerfen Klarnamen aus Szenen/Events, die sich weder exakt
// noch per lowercase einem konsolidierten Eintrag zuordnen lassen. Bei Figuren sind das
// Spitznamen, Teilnamen, Epitheta, Schreibvarianten; bei Orten benennt die Orte-
// Konsolidierung um («Rumpel-Restaurant» → «Rumpel», «Schützi» → «Schützenmatte (Schützi)»),
// und die Alias-Brücke (phases/orte/orte-merge.js#ortAliasesFromSources) kennt nur die
// Kapitel-Orte (Quellnamen der Konsolidierung, sonst SAME-Paare), nicht die Namen der Szenen. Bevor sie gedroppt werden,
// mappt ein billiger Auflösungs-Call (Kandidaten + Katalognamen → Zuordnung oder «») sie –
// gefundene Treffer werden der Namens-Karte ergänzt (./namens-karte.js), sodass der
// anschliessende Remap sie auflöst. Nur Cloud-Klasse (der Call urteilt über Namensvarianten
// und braucht ein faehiges Modell, keine Anthropic-API-Faehigkeit — SSoT
// lib/ai/config.js#providerClass), nur wenn es überhaupt unauflösbare Namen gibt. Non-fatal
// (AbortError propagiert). Mutiert die Karte; gibt die Anzahl neu aufgelöster
// Namen zurück.
const _RESCUE_KIND = {
  figur: { sysKey: 'SYSTEM_FIGUREN_BLOCKS', logLabel: 'Namen' },
  ort:   { sysKey: 'SYSTEM_ORTE_BLOCKS',    logLabel: 'Ort-Namen' },
};

async function _rescueNames(ctx, kind, rawNames, catalog, namen) {
  const { call, prompts, sys, jobId, tok, bookName, log, effectiveProvider } = ctx;
  if (providerClass(effectiveProvider) !== 'cloud') return 0;
  if (appSettings.get('ai.komplett.remap_rescue') === false) return 0;

  const isResolved = (name) => !name || !!namen.finde(name);
  const unknown = new Map(); // nameKey → Anzeige-Name
  for (const raw of rawNames) {
    const name = _refToString(raw);
    if (!name || isResolved(name)) continue;
    const k = nameKey(name);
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
  const catalogByKey = new Map((catalog || []).map(e => [nameKey(e.name), e.id]));
  let added = 0;
  for (const z of res.zuordnungen) {
    const name = _refToString(z?.name);
    const treffer = _refToString(z?.treffer);
    if (!name || !treffer) continue;
    const id = namen.finde(treffer) || catalogByKey.get(nameKey(treffer));
    if (!id) continue;
    if (namen.ergaenzeVariante(name, id)) added++;
  }
  if (added) log.info(`Remap-Rescue: ${added}/${unknownList.length} unauflösbare ${logLabel} dem Katalog zugeordnet.`);
  return added;
}

/** Figuren-Klarnamen aus Szenen + Events; ergänzt `figNamen`. */
async function resolveRemapNames(ctx, { chapterSzenen, chapterAssignments, figuren, figNamen }) {
  const names = [];
  for (const { szenen } of (chapterSzenen || []))
    for (const s of (szenen || [])) names.push(...(s?.figuren_namen || []));
  for (const { assignments } of (chapterAssignments || []))
    for (const a of (assignments || [])) names.push(a?.figur_name);
  return _rescueNames(ctx, 'figur', names, figuren, figNamen);
}

/** Ort-Klarnamen aus Szenen; ergänzt `ortNamen`. */
async function resolveRemapOrtNames(ctx, { chapterSzenen, orte, ortNamen }) {
  const names = [];
  for (const { szenen } of (chapterSzenen || []))
    for (const s of (szenen || [])) names.push(...(s?.orte_namen || []));
  return _rescueNames(ctx, 'ort', names, orte, ortNamen);
}

module.exports = {
  resolveRemapNames, resolveRemapOrtNames,
};
