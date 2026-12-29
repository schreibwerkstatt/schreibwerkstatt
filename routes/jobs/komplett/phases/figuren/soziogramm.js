'use strict';
// Phase 2, Schritt «Soziogramm»: Sozialschicht und Machtverhältnisse. Grundlage sind die
// Werte der Figurenliste; die Cloud-Klasse verfeinert sie im Multi-Pass mit einem Call.
const { updateFigurenSoziogramm } = require('../../../../../db/schema');
const { i18nError, updateJob } = require('../../../shared');
const { warnDegraded } = require('../../ausfall');
const { komplettMaxTokens } = require('../tokens');
const { providerClass } = require('../../../../../lib/ai');
const { COST_LABEL, costTier } = require('../../cost-labels');
const { PHASE_END } = require('../../../../../lib/komplett-scope');

const MIN_FIGUREN = 4;

async function speichereSoziogramm(ctx, figuren, { isSinglePass }) {
  if (figuren.length < MIN_FIGUREN) return;
  const { jobId, bookIdInt, bookName, email, call, tok, log, prompts, sys, effectiveProvider } = ctx;
  let sozFiguren = figuren.map(f => ({ fig_id: f.id, sozialschicht: f.sozialschicht || 'andere' }));
  let sozBeziehungen = figuren.flatMap(f =>
    (f.beziehungen || [])
      .filter(bz => bz.machtverhaltnis && bz.figur_id)
      .map(bz => ({ from_fig_id: f.id, to_fig_id: bz.figur_id, machtverhaltnis: bz.machtverhaltnis }))
  );

  // Cloud-Klasse + Multi-Pass: holistische Soziogramm-Konsolidierung (sozialschicht + machtverhaltnis)
  // Bei Single-Pass hat das Modell das ganze Buch gesehen → preliminary-Werte sind bereits
  // holistisch, der Refine-Call fügt nichts hinzu und kostet ~3K Tokens extra.
  if (providerClass(effectiveProvider) === 'cloud' && !isSinglePass) {
    updateJob(jobId, { progress: 40, statusText: 'job.phase.refiningSoziogramm' });
    try {
      const sozResult = await call(jobId, tok,
        prompts.buildSoziogrammConsolidationPrompt(bookName, figuren, sys.BUCH_KONTEXT || ''),
        sys.SYSTEM_FIGUREN_BLOCKS, 40, 43, undefined, 0.2, komplettMaxTokens(effectiveProvider), prompts.SCHEMA_SOZIOGRAMM_KONSOL,
        costTier(COST_LABEL.figuren),
      );
      if (!Array.isArray(sozResult?.figuren)) throw i18nError('job.error.soziogrammMissing');
      const validIds = new Set(figuren.map(f => f.id));
      const prelimSchichtById = Object.fromEntries(sozFiguren.map(s => [s.fig_id, s.sozialschicht]));
      const prelimPairs = new Set(sozBeziehungen.map(bz => `${bz.from_fig_id}|${bz.to_fig_id}`));
      const schichtOverride = {};
      for (const f of sozResult.figuren) {
        if (f && validIds.has(f.id) && f.sozialschicht) schichtOverride[f.id] = f.sozialschicht;
      }
      sozFiguren = figuren.map(f => ({
        fig_id: f.id,
        sozialschicht: schichtOverride[f.id] || prelimSchichtById[f.id] || 'andere',
      }));
      const refinedBz = (sozResult?.beziehungen || [])
        .filter(bz => bz && validIds.has(bz.from_fig_id) && validIds.has(bz.to_fig_id)
          && bz.from_fig_id !== bz.to_fig_id
          && Number.isFinite(bz.machtverhaltnis)
          && prelimPairs.has(`${bz.from_fig_id}|${bz.to_fig_id}`));
      if (refinedBz.length > 0) sozBeziehungen = refinedBz;
      const changedSchichten = Object.keys(schichtOverride).filter(id => schichtOverride[id] !== prelimSchichtById[id]).length;
      log.info(`Soziogramm-Konsolidierung: ${changedSchichten} Schicht-Korrekturen, ${refinedBz.length}/${prelimPairs.size} Machtbeziehungen verfeinert.`);
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      log.warn(`Soziogramm-Konsolidierung fehlgeschlagen, nutze preliminary-Werte: ${e.message}`);
      warnDegraded(ctx, 'job.warn.soziogrammDegraded');
      updateJob(jobId, { progress: PHASE_END.figurenConsolidate });
    }
  }

  updateFigurenSoziogramm(bookIdInt, sozFiguren, sozBeziehungen, email);
  log.info(`Soziogramm: ${sozFiguren.length} Figuren, ${sozBeziehungen.length} Machtbeziehungen.`);
}

module.exports = { speichereSoziogramm };
