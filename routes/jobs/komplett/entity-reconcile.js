'use strict';
// KI-Urteil für den Graubereich des Entitäten-Matchings (Figuren · Schauplätze · Szenen).
//
// Arbeitsteilung mit der deterministischen Schicht (lib/entity-match.js):
//   * Die Regel entscheidet, was sie sicher entscheiden kann — gleicher Name, Token-
//     Teilmenge mit Indizien, Qualifizierer-/Land-/Datums-Widerspruch.
//   * Was übrig bleibt, ist echter Graubereich («Schulhaus Frohheim» vs.
//     «Frohheim-Schule Olten», «Bahnhof» vs. «Bahnhof (Solothurn)»). Dort ist jede
//     Schwelle eine Münze: nur der Text weiss es. Diese Paare — und NUR sie — bekommt
//     das Modell vorgelegt.
// Der Nutzen dieser Aufteilung ist der Preis: eine Handvoll Paare mit je zwei Namen und
// zwei Kurzbeschreibungen kostet einen Bruchteil eines Gesamtlisten-Konsolidierungs-
// Calls, und die Regel bleibt für die klaren Fälle zuständig (kein Token für Fälle, die
// ohnehin entschieden sind).
//
// Ablauf pro Gattung (`matchHintFor`), immer in dieser Reihenfolge:
//   0. Katalog-Anker (katalog-anker.js): was die Extraktion selbst zugeordnet hat, ist entschieden
//   1. `plan*Match` (NUR LESEND, aus db/ bzw. szenen-save.js) → { matchOf, unsure }
//   2. `judgeEntityPairs` beurteilt `unsure` → Hint-Map der bestätigten Paare
//   3. `save*` mit `opts.matchHint` — die Schreibfunktion plant erneut, diesmal mit Hint
// Schritt 3 plant absichtlich neu statt den Plan aus Schritt 1 zu übernehmen: der Plan
// ist nur eine Vorschau, die Schreibfunktion bleibt die einzige Autorität über ihren
// eigenen Zustand (und ist ohne Job-Kontext weiterhin allein benutzbar).
//
// **Non-critical:** Kein Claude, Setting aus, Call gescheitert oder Antwort unbrauchbar
// → keine Hints, und das Matching bleibt exakt das der Regel. Ein ausgefallener Judge
// darf nie einen Merge erzwingen und nie den Job kippen.

const { updateJob, i18nErrText } = require('../shared');
const { locationHintKey, figureHintKey, sceneHintKey } = require('../../../lib/entity-match');
const { isJudgeEnabled, askPairs, judgePairs } = require('./paar-urteil');
const { ankerHints, mergeHints } = require('./katalog-anker');

// Paare pro Call und Calls pro Gattung. Der Graubereich ist bei Figuren und Orten meist
// klein; bei Szenen paart der Planer innerhalb eines Kapitels jede neue mit jeder
// bestehenden Szene (bei ~200 Szenen weit über tausend Paare). Darum zählt die Auswahl
// mehr als der Deckel: pro Incoming nur die JUDGE_RANKS stärksten Kandidaten, und
// zuerst der beste Kandidat JEDES Incomings, bevor ein Zweitkandidat drankommt — sonst
// belegen wenige Incomings mit vielen ähnlichen Kandidaten den ganzen Deckel. Mehrere
// kleine Calls statt eines grossen: ein Paar kostet wenig, ein gescheiterter Call
// verliert nur seinen Teil. Der Gesamtdeckel (600 Paare) legt bei ~250 Szenen Erst- UND
// Zweitkandidaten jedes Incomings vor; was er abschneidet, bleibt getrennt und kehrt
// beim nächsten Lauf als stale-Dublette wieder. Ein Call kostet Cent-Beträge — die
// Trefferquote der vorgelegten Szenen-Paare lag bei gut einem Drittel, ein
// abgeschnittenes Paar kostet also eher eine Szenen-ID als ein vorgelegtes Geld.
const JUDGE_PAIR_CAP = 24;
const JUDGE_MAX_CALLS = 25;
const JUDGE_RANKS = 2;

// Stärke eines Kandidaten je Gattung. Figuren und Orte: Namens-Ähnlichkeit zuerst — dort
// ist der Name das Hauptsignal, die Indizien sind dünn. Szenen: Indizien zuerst (gleicher
// Abschnitt, gemeinsame Figuren und Orte). Szenentitel sind Freitext, ein gemeinsames
// Titelwort ist oft nur ein Figurenname («Renate», «Mario»); nach Titel-Ähnlichkeit
// sortiert, verdrängten solche Paare das echte Gegenstück auf demselben Abschnitt aus den
// vorgelegten Rängen (gemessen am Lauf vom 2026-11-07, «Der Amoklauf»).
const _bySim = (a, b) => (b.sim - a.sim) || (b.evidence - a.evidence);
const _byEvidence = (a, b) => (b.evidence - a.evidence) || (b.sim - a.sim);
const STRENGTH = { figur: _bySim, ort: _bySim, szene: _byEvidence };

/** Ordnet die unsicheren Paare für den Judge: ohne Dubletten, je Incoming höchstens
 *  JUDGE_RANKS Kandidaten, Rang vor Stärke (alle Erstkandidaten zuerst), innerhalb eines
 *  Rangs nach der Stärke der Gattung (STRENGTH). Rein. */
function rankJudgePairs(unsure, kind = 'figur') {
  const byIndex = new Map();
  const seen = new Set();
  for (const u of (unsure || [])) {
    const key = `${u.index}|${u.existingId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!byIndex.has(u.index)) byIndex.set(u.index, []);
    byIndex.get(u.index).push(u);
  }
  const strength = STRENGTH[kind] || _bySim;
  const ranked = [];
  for (const list of byIndex.values()) {
    list.sort(strength).slice(0, JUDGE_RANKS).forEach((u, rank) => ranked.push({ u, rank }));
  }
  ranked.sort((x, y) => (x.rank - y.rank) || strength(x.u, y.u));
  return { ranked: ranked.map(r => r.u), total: seen.size };
}

// Je Gattung: Hint-Schlüssel, Präfix der Katalog-Kennung, Name im Log.
const GATTUNG = {
  figur: { keyOf: figureHintKey, prefix: 'K', name: 'Figuren' },
  ort: { keyOf: locationHintKey, prefix: 'O', name: 'Orte' },
  szene: { keyOf: sceneHintKey, prefix: 'S', name: 'Szenen' },
};

// Vergleichs-Steckbrief einer Seite für den Prompt. Bewusst knapp: Name, Typ, ein paar
// Zeilen Beschreibung, Kapitel/Seite/Figuren — mehr braucht die Entscheidung nicht, und
// jedes Zeichen zählt gegen das Budget.
function _sideOfIncoming(kind, e, ctx) {
  if (kind === 'figur') {
    return {
      name: e.name, typ: e.typ, beruf: e.beruf, geburtstag: e.geburtstag,
      kapitel: (e.kapitel || []).map(k => k?.name ?? k).filter(Boolean).slice(0, 4).join(', '),
      beschreibung: (e.beschreibung || '').slice(0, 220),
    };
  }
  if (kind === 'ort') {
    return {
      name: e.name, typ: e.typ, land: e.land,
      kapitel: (e.kapitel || []).map(k => (typeof k === 'object' && k ? k.name : k)).filter(Boolean).slice(0, 4).join(', '),
      figuren: (e.figuren_namen || []).slice(0, 5).join(', '),
      beschreibung: (e.beschreibung || '').slice(0, 220),
    };
  }
  return {
    name: e.titel, kapitel: e.kapitel, seite: e.seite,
    figuren: (e.figuren_namen || []).slice(0, 5).join(', '),
    beschreibung: (e.kommentar || '').slice(0, 220),
  };
}

// Steckbrief einer Bestands-Zeile. Die Felder heissen je Gattung anders (name/titel,
// beschreibung/kommentar) — hier normalisiert, damit der Prompt eine Form sieht.
function _sideOfExisting(kind, row) {
  if (kind === 'szene') {
    return { name: row.titel, beschreibung: (row.kommentar || '').slice(0, 220) };
  }
  return {
    name: row.name, typ: row.typ, land: row.land,
    beruf: row.beruf, geburtstag: row.geburtstag,
    beschreibung: (row.beschreibung || '').slice(0, 220),
  };
}

/** Beurteilt die unsicheren Paare einer Gattung und gibt die Hint-Map zurück
 *  (Map hintKey → existingId). `unsure` und `existing` kommen aus dem Planer,
 *  `incoming` ist die Liste, auf der geplant wurde (Index-Referenz!).
 *  Leere Map, wenn der Judge aus ist, es nichts zu urteilen gibt oder der Call scheitert. */
async function judgeEntityPairs(ctx, kind, { incoming, existing, unsure }) {
  const { jobId, bookName, call, tok, log, prompts, sys, effectiveProvider } = ctx;
  const hints = new Map();
  if (!isJudgeEnabled(effectiveProvider)) return hints;
  if (!unsure?.length) return hints;

  const exById = new Map(existing.map(r => [r.id, r]));
  const { ranked, total } = rankJudgePairs(unsure, kind);
  const pairs = [];
  for (const u of ranked) {
    const inc = incoming[u.index];
    const ex = exById.get(u.existingId);
    if (!inc || !ex) continue;
    pairs.push({ nr: pairs.length + 1, u, a: _sideOfIncoming(kind, inc, ctx), b: _sideOfExisting(kind, ex) });
    if (pairs.length >= JUDGE_PAIR_CAP * JUDGE_MAX_CALLS) break;
  }
  if (!pairs.length) return hints;

  updateJob(jobId, { statusText: 'job.phase.entityMatchJudge' });
  const { bestaetigt, ausgefallen } = await judgePairs(pairs, {
    frage: (teil) => askPairs({ call, jobId, tok, sys, prompts, provider: effectiveProvider },
      prompts.buildEntityMatchJudgePrompt(bookName, kind, teil.map(p => ({ nr: p.nr, a: p.a, b: p.b })))),
    proCall: JUDGE_PAIR_CAP, maxCalls: JUDGE_MAX_CALLS, log, warnings: ctx.warnings, name: `Entitäten-Judge (${kind})`,
    total, auswahl: `je Eintrag höchstens ${JUDGE_RANKS} Kandidaten, `,
  });
  if (ausgefallen) return hints;

  const { keyOf } = GATTUNG[kind];
  const usedExisting = new Set();
  let confirmed = 0;
  for (const p of bestaetigt) {
    const k = keyOf(incoming[p.u.index]);
    // Ein Incoming darf nur EIN Ziel bekommen und eine Bestands-Zeile nur EIN Incoming —
    // sagt das Modell bei einem ambigen Fall zweimal «gleich», gilt das erste Urteil
    // (stärkster Kandidat, die Liste ist danach sortiert).
    if (!k || hints.has(k) || usedExisting.has(p.u.existingId)) continue;
    hints.set(k, p.u.existingId);
    usedExisting.add(p.u.existingId);
    confirmed++;
  }
  log.info(`Entitäten-Judge (${kind}): ${confirmed}/${pairs.length} Verdachtsfälle als dieselbe Entität bestätigt.`);
  return hints;
}

/** Zuordnung Lauf-Eintrag → Bestandszeile VOR dem Speichern: Katalog-Anker zuerst, dann das
 *  Urteil für den Rest-Graubereich. `plan(hint)` ist der lesende Planer der Gattung,
 *  `validIds` die Bestands-IDs (fehlt = kein Bestand gezeigt). → Hint-Map für `save*`
 *  oder null; ein gescheitertes Urteil lässt das Matching regelbasiert. */
async function matchHintFor(ctx, kind, { incoming, validIds, plan }) {
  const { log } = ctx;
  const { keyOf, prefix, name } = GATTUNG[kind];
  const anker = validIds ? ankerHints(incoming, { prefix, validIds, keyOf }) : { hint: new Map(), conflicts: 0 };
  if (anker.hint.size || anker.conflicts) {
    log.info(`Katalog-Anker ${name}: ${anker.hint.size} verankert${anker.conflicts ? `, ${anker.conflicts} doppelt beanspruchte Katalog-IDs der Regel überlassen` : ''}.`);
  }
  let hint = anker.hint;
  try {
    const { unsure, existing } = plan(hint.size ? hint : null);
    if (unsure.length) hint = mergeHints(anker.hint, await judgeEntityPairs(ctx, kind, { incoming, existing, unsure }));
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    log.warn(`${name}-Match-Judge übersprungen (${i18nErrText(e)}) – Matching bleibt regelbasiert.`);
  }
  return hint.size ? hint : null;
}

module.exports = { matchHintFor, judgeEntityPairs, isJudgeEnabled, rankJudgePairs, JUDGE_PAIR_CAP, JUDGE_MAX_CALLS };
