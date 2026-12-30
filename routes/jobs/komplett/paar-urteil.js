'use strict';
// KI-Urteil über Verdachtspaare: «sind A und B dasselbe?». Gemeinsamer Kern von Volllauf
// (./entity-reconcile.js) und Delta-Lauf (./delta/dubletten.js): Schalter, Call, Aufteilung,
// Pflichtfeld, Ausfall, Deckel. Welche Paare vorgelegt werden und was ein «gleich» bewirkt,
// entscheidet jeder Lauf selbst.
//
// Nicht-kritisch: ein ausgefallener Call lässt seine Paare getrennt und steht als Warnung
// im Job-Ergebnis. Nur ein Abbruch schlägt durch.
const appSettings = require('../../../lib/app-settings');
const { providerClass } = require('../../../lib/ai');
const { i18nErrText, settledAll } = require('../shared');
const { komplettMaxTokens } = require('./phases/tokens');
const { COST_LABEL, costTier } = require('./cost-labels');

const CONCURRENCY = 3;

function isJudgeEnabled(effectiveProvider) {
  if (providerClass(effectiveProvider) !== 'cloud') return false;
  const v = appSettings.get('ai.komplett.entity_match_judge');
  return v === undefined || v === null || v === '' ? true : v === true || v === 'true' || v === 1 || v === '1';
}

/** Ein Urteils-Call; `prompt` baut der Aufrufer aus seinen Paaren. */
function askPairs({ call, jobId, tok, sys, prompts, provider }, prompt) {
  return call(jobId, tok, prompt, sys.SYSTEM_ORTE_BLOCKS, null, null, undefined, 0.2,
    komplettMaxTokens(provider), prompts.SCHEMA_ENTITY_MATCH, costTier(COST_LABEL.match));
}

/**
 * @param {Array<{ nr }>} paare  nach Dringlichkeit geordnet, `nr` eindeutig
 * @param {Function} o.frage     async (teil) → { paare: [{ nr, gleich }] }
 * @param {number}   o.proCall, o.maxCalls  was darüber liegt, bleibt getrennt und wird geloggt
 * @param {string}   o.name      Kopf der Log-Zeilen
 * @param {Array}    [o.warnings]  Warnungen des Laufs; je Lauf steht der Ausfall einmal darin
 * @param {number}   [o.total]   Verdachtsfälle vor der Auswahl des Aufrufers
 * @param {string}   [o.auswahl] dessen Auswahlregel, für die Log-Zeile
 * @param {string}   [o.ohneUrteil] was mit einem Paar ohne Urteil geschieht, für die Log-Zeile
 * @returns {{ bestaetigt: Array, verneint: Array, vorgelegt: number, ausgefallen: boolean }}
 *   `bestaetigt` («gleich») und `verneint` (ausdrücklich «nicht gleich») in der Reihenfolge von `paare`; `ausgefallen`: kein einziger Call lieferte ein Urteil
 */
async function judgePairs(paare, { frage, proCall, maxCalls, log, name, warnings = null, total = paare.length, auswahl = '', ohneUrteil = 'bleiben getrennt' }) {
  const dran = paare.slice(0, proCall * maxCalls);
  if (!dran.length) return { bestaetigt: [], verneint: [], vorgelegt: 0, ausgefallen: false };
  if (total > dran.length) {
    log.info(`${name}: ${total - dran.length} von ${total} Verdachtsfällen nicht vorgelegt (${auswahl}Deckel ${proCall}×${maxCalls}) – sie ${ohneUrteil}.`);
  }
  // Mehrere kleine Calls: ein gescheiterter verliert nur seinen Teil.
  const teile = [];
  for (let i = 0; i < dran.length; i += proCall) teile.push(dran.slice(i, i + proCall));
  const settled = await settledAll(teile.map(teil => async () => frage(teil)), teile.length > 1 ? { concurrency: CONCURRENCY } : {});
  const abbruch = settled.find(r => r.status === 'rejected' && r.reason?.name === 'AbortError');
  if (abbruch) throw abbruch.reason;
  const gleich = new Set(), verschieden = new Set();
  let failed = 0;
  settled.forEach((r, i) => {
    const teil = teile.length > 1 ? ` Teil ${i + 1}/${teile.length}` : '';
    if (r.status === 'fulfilled' && Array.isArray(r.value?.paare)) {
      for (const v of r.value.paare) {
        if (v?.gleich === true) gleich.add(Number(v.nr));
        else if (v?.gleich === false) verschieden.add(Number(v.nr));
      }
      return;
    }
    failed++;
    const grund = r.status === 'rejected' ? `übersprungen (${i18nErrText(r.reason)})` : 'Antwort ohne paare-Array';
    log.warn(`${name}${teil}: ${grund} – diese Paare ${ohneUrteil}.`);
  });
  const key = 'job.warn.entityMatchDegraded';
  if (failed && warnings && !warnings.some(w => w.key === key)) warnings.push({ key });
  return {
    bestaetigt: dran.filter(p => gleich.has(p.nr)),
    verneint: dran.filter(p => verschieden.has(p.nr) && !gleich.has(p.nr)),
    vorgelegt: dran.length, ausgefallen: failed === teile.length,
  };
}

module.exports = { isJudgeEnabled, askPairs, judgePairs };
