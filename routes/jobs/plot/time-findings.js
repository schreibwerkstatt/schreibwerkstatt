'use strict';
// Zeit-Messung der Plot-Werkstatt — ein Ort für GET /plot/time-check (Zeit-Panel)
// und den Consistency-Job: deterministische Rechnung (lib/plot-time-consistency.js)
// mit derselben Eingabe (Lesereihenfolge pro Lane, geerbte Strang-Hauptfigur, Akt-Altersspanne,
// Geburtsjahre/Stand aus routes/plot-helpers.js). Der Prompt bekommt die Befunde
// als «bereits gemessen» — die Autorin sieht sie schon im Zeit-Panel, die KI soll
// sie nicht ein zweites Mal (und ohne Rechnung) melden.
//
// Best-effort: ein Fehler hier lässt den Block weg, der Check läuft weiter.

const plotDb = require('../../../db/plot');
const { computeTimeFindings } = require('../../../lib/plot-time-consistency');
const { bookYearSpan } = require('../../../lib/figure-years');
const { timeKeyOf } = require('../../../lib/time-key');
const { locationParentMap } = require('../../../db/locations-read');
const { beatsInReadingOrder } = require('../../../lib/plot-reading-order');
const { _figureTimeMap, _actAgeMap, _threadFigMap } = require('../../plot-helpers');
const logger = require('../../../logger');

// Eingabe für computeTimeFindings aus Akten, Strängen und Beats (roh oder angereichert).
function timeCheckBeats({ acts, threads, beats }) {
  const threadFig = _threadFigMap(threads);
  const actAges = _actAgeMap(acts);
  return beatsInReadingOrder({ acts, threads, beats }).map(b => {
    const strandFig = b.thread_id != null ? threadFig.get(b.thread_id) || null : null;
    const figIds = strandFig && !(b.fig_ids || []).includes(strandFig) ? [...(b.fig_ids || []), strandFig] : (b.fig_ids || []);
    return { ...b, fig_ids: figIds, strandFig, actAge: actAges.get(b.act_id) || null, key: timeKeyOf(b.zeit) };
  });
}

// Befunde + ob überhaupt ein Beat eine lesbare Zeit trägt. Wirft — die Route
// GET /plot/time-check antwortet dann mit 500; der Job nimmt loadTimeFindings.
function computeBoardTimeFindings(bookId, userEmail, { acts = null, beats = null } = {}) {
  const a = acts || plotDb.listActs(bookId, userEmail);
  const threads = plotDb.listThreads(bookId, userEmail);
  const tb = timeCheckBeats({ acts: a, threads, beats: beats || plotDb.listBeats(bookId, userEmail) });
  const scanned = tb.some(b => b.key);
  if (!scanned) return { befunde: [], scanned };
  return {
    befunde: computeTimeFindings({
      beats: tb, figures: _figureTimeMap(bookId, userEmail),
      bookSpan: bookYearSpan(bookId, userEmail), locParents: locationParentMap(bookId, userEmail),
    }),
    scanned,
  };
}

function loadTimeFindings(bookId, userEmail, opts = {}) {
  try {
    return computeBoardTimeFindings(bookId, userEmail, opts).befunde;
  } catch (e) {
    logger.warn(`[plot-consistency] Zeit-Messung übersprungen: ${e.message}`);
    return [];
  }
}

module.exports = { timeCheckBeats, computeBoardTimeFindings, loadTimeFindings };
