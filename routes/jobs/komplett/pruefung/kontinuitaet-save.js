'use strict';
// Ergebnis der Kontinuitätsprüfung härten, belegen und speichern. Aufrufer: ./job-kontinuitaet.js.
const { saveContinuityCheck, saveFaktencheckIssues, faktenfehlerIssues } = require('../../../../db/schema');
const { effectiveCallSig } = require('../signatures');
const { COST_LABEL, costTier } = require('../cost-labels');
const { _refToString } = require('../namen');
const { _stelleQuote } = require('./beleg-zitat');
const { buildPageIndex, buildFactIndex, locateStelle, quotesFabricated } = require('../../../../lib/continuity-evidence');
const { ATTR_SOURCE } = require('./attribute-check');

// Server-Spiegel von KONTINUITAET_TYPEN (public/js/prompts/komplett/schema-strings.js,
// ESM — hier kein Import möglich) plus `faktenfehler` (Faktencheck-Job). Ein unbekannter
// typ (Freitext-Pfad ohne Schema-Zwang) wird beim Speichern zu `sonstiges` — sonst
// rendert die Karte einen rohen Key ohne Label. Drift-Test:
// tests/unit/kontinuitaet-typen-drift.test.mjs.
const KONTINUITAET_TYPEN = [
  'figur', 'name', 'zeitlinie', 'zeitluecke', 'ort', 'objekt', 'verhalten',
  'soziolekt', 'erzaehlform', 'anachronismus', 'sonstiges', 'faktenfehler',
];
const _TYP_SET = new Set(KONTINUITAET_TYPEN);
function _normTyp(typ) {
  const t = typeof typ === 'string' ? typ.trim().toLowerCase() : '';
  return _TYP_SET.has(t) ? t : 'sonstiges';
}

// Form-Härtung: das Modell liefert gelegentlich einen String statt einer Liste, null-
// Einträge oder eine Nicht-URL als Quelle. Nichts davon darf den Save werfen lassen
// oder als Müll in der Karte landen.
function _asList(v) {
  if (Array.isArray(v)) return v;
  if (typeof v === 'string' && v.trim()) return [v];
  return [];
}
function _str(v) {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object') return _refToString(v) || '';
  return v == null ? '' : String(v);
}
function _httpUrl(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  return /^https?:\/\//i.test(s) ? s : null;
}

// Selbst-Entwarnung: massgeblich ist ausschliesslich das Pflichtfeld `entwarnung`
// (SCHEMA_KONTINUITAET_PROBLEME, PROBLEME_RULES in public/js/prompts/komplett/schema-
// strings.js). Kein Text-Fallback über die Prosa: ein Muster wie «bis Kapitel 5 konsistent»
// steht genauso in echten Befunden, und ein verworfener Befund ist jetzt sichtbar
// (Karte «Verworfen») — ein übersehenes Feld kostet einen Klick, ein falscher Regex-
// Treffer kostete einen echten Fehler. Der String «true» zählt mit: Provider-Pfade ohne
// Schema-Zwang liefern Booleans gelegentlich als Text.
function _isEntwarnung(p) {
  return p?.entwarnung === true || (typeof p?.entwarnung === 'string' && p.entwarnung.trim().toLowerCase() === 'true');
}

/** Speichert Kontinuitätsprüfung in die DB (eine Zeile pro Issue + Bridge-Tabellen
 *  für Figuren-/Kapitel-Referenzen). Gibt normalizedIssues (die offenen Befunde)
 *  zurück, oder null bei ungültiger Antwort.
 *
 *  Verworfen wird nie still: Selbst-Entwarnungen (`entwarnung`), Befunde mit erfundenem
 *  Zitat und die von der Verify-Stufe abgelehnten (`kontResult.verworfen`, siehe
 *  pruefung/kontinuitaet-verify.js#verifyKontinuitaetProbleme) landen mit Grund als verworfene Zeilen im
 *  selben Check (db/continuity.js, `discard_reason`).
 *
 *  opts.pageContents: geladene Seiten ({id,title,chapter,chapter_id,text}) — Basis der
 *    Beleg-Prüfung und der Seiten-Anker (page_a_id/page_b_id).
 *  opts.requireQuoteEvidence: Zitate sind wörtliche Buchsätze (Single-Pass) → ein
 *    Befund mit einem im Buch nicht auffindbaren Zitat gilt als erfunden. Satzzeichen-
 *    Abweichungen zählen nicht (quote-verify `ignorePunctuation`).
 *  opts.chapterFacts: Multi-Pass-Fakten ({kapitel,fakten[{fakt,seite}]}) — dort zitiert
 *    das Modell Fakten statt Buchsätzen; der Seitenname des Fakts liefert den Anker.
 *  opts.stats: optionales Objekt, in das `discarded` (Anzahl verworfener Befunde dieses
 *    Laufs) geschrieben wird — fürs Job-Result. */
// Modell, das die Kontinuitäts-Calls dieses Jobs tatsächlich fahren (Komplett-Override aus
// dem ALS-Job-Bag, Tier der Kontinuität) — nicht das globale Modell.
function _checkModelName(provider) {
  return effectiveCallSig(provider, costTier(COST_LABEL.kontinuitaet)).model;
}

function saveKontinuitaetResult(bookIdInt, email, kontResult, figNameToId, chNameToId, effectiveProvider, log, opts = {}) {
  const { pageContents = null, requireQuoteEvidence = false, chapterFacts = null, stats = null } = opts;
  if (typeof kontResult?.zusammenfassung === 'undefined') return null;
  const isObj = (p) => p && typeof p === 'object' && !Array.isArray(p);
  const rawProbleme = (Array.isArray(kontResult.probleme) ? kontResult.probleme : []).filter(isObj);
  const discarded = [];
  // Verify-Verwürfe (Multi-Pass) kommen vom Aufrufer mit Grund.
  for (const v of (Array.isArray(kontResult.verworfen) ? kontResult.verworfen : [])) {
    if (isObj(v?.problem)) discarded.push({ p: v.problem, reason: 'verify', detail: _str(v.grund) || null });
  }
  let filtered = [];
  for (const p of rawProbleme) {
    if (_isEntwarnung(p)) discarded.push({ p, reason: 'entwarnung', detail: null });
    else filtered.push(p);
  }
  const selfCancelled = discarded.filter(d => d.reason === 'entwarnung').length;
  if (selfCancelled > 0) log.warn(`Kontinuität: ${selfCancelled} Selbst-Entwarnung(en) verworfen (als «verworfen» gespeichert).`);
  const kapOf = (p) => _asList(p.kapitel).map(_refToString).filter(Boolean);

  const pages = buildPageIndex(pageContents);
  // Beleg-Prüfung NUR für Single-Pass-Pfade (voller Buchtext im Prompt, Zitat-Pflicht
  // ist wörtlich). Der Multi-Pass-Fakten-Pfad zitiert Fakt-Aussagen, nicht den Buchtext
  // → dort hat die separate Verify-Stufe den Originaltext geprüft.
  if (requireQuoteEvidence && pages.length) {
    const hayNorm = pages.map(p => p.norm).join(' ');
    const hayLoose = pages.map(p => p.loose).join(' ');
    // Befunde des Attribut-Detektors (F4, pruefung/attribute-check.js, `_source: 'attr'`) tragen
    // synthetische Stellen («Geburtsjahr: 1952 (Kapitel 3)», Szenentitel, Attributwerte
    // mit Anführungszeichen) — kein Buchzitat, also auch nichts, was erfunden sein könnte.
    // Ein Zitat unter der Mindestgrösse (_stelleQuote) gilt als «kein Zitat»: weder
    // Beleg noch Fabrikations-Nachweis.
    const kept = [];
    let evDropped = 0;
    for (const p of filtered) {
      const kapitel = kapOf(p);
      const fabricated = p._source !== ATTR_SOURCE && quotesFabricated(
        [_stelleQuote(_str(p.stelle_a), { kapitel }), _stelleQuote(_str(p.stelle_b), { kapitel })],
        hayNorm, { hayLoose });
      if (fabricated) { discarded.push({ p, reason: 'zitat', detail: null }); evDropped++; }
      else kept.push(p);
    }
    filtered = kept;
    if (evDropped > 0) log.warn(`Kontinuität: ${evDropped} Problem(e) mit erfundenem Beleg-Zitat (nicht im Buchtext) verworfen (als «verworfen» gespeichert).`);
  }

  const facts = chapterFacts ? buildFactIndex(chapterFacts) : null;
  const anchor = (stelle, kapitel) => {
    const page = locateStelle(_refToString(stelle) || '', _stelleQuote(stelle, { kapitel }), pages, { kapitel, facts });
    return page ? page.id : null;
  };
  // F4-Befunde bringen ihre Abschnitte mit: ihre Stellen sind keine Zitate, im Text ist
  // nichts zu finden. Gilt nur für geladene Abschnitte.
  const geladen = new Set(pages.map(p => p.id));
  const eigenerAnker = (p, id) => (p._source === ATTR_SOURCE && geladen.has(id) ? id : null);
  const toIssue = (p) => {
    const kapitel = kapOf(p);
    const stelleA = _str(p.stelle_a);
    const stelleB = _str(p.stelle_b);
    return {
      schwere: p.schwere, typ: _normTyp(p.typ), beschreibung: _str(p.beschreibung),
      stelle_a: stelleA, stelle_b: stelleB, empfehlung: _str(p.empfehlung),
      quelle: _httpUrl(p.quelle),
      page_a_id: eigenerAnker(p, p.page_a_id) ?? anchor(stelleA, kapitel),
      page_b_id: eigenerAnker(p, p.page_b_id) ?? anchor(stelleB, kapitel),
      figuren: _asList(p.figuren).map(_refToString).filter(Boolean),
      kapitel,
    };
  };
  const issues = filtered.map(toIssue);
  const discardedIssues = discarded.map(d => ({ ...toIssue(d.p), discard: { reason: d.reason, detail: d.detail } }));
  const { normalizedIssues, missingCount } = saveContinuityCheck(
    bookIdInt, email, kontResult.zusammenfassung || '',
    _checkModelName(effectiveProvider), issues, figNameToId, chNameToId, discardedIssues,
  );
  if (stats && typeof stats === 'object') stats.discarded = (stats.discarded || 0) + discardedIssues.length;
  const carried = normalizedIssues.filter(i => i.resolved || i.dismissed).length;
  log.info(`Kontinuitätsprüfung gespeichert (${normalizedIssues.length} Probleme${carried ? `, Triage von ${carried} übernommen` : ''}${discardedIssues.length ? `, ${discardedIssues.length} verworfen` : ''}${missingCount ? `, ${missingCount} nicht mehr gemeldet mitgeführt` : ''}).`);
  // Faktencheck-Befunde aus dem Urteils-Cache in den neuen Check nachziehen — sonst
  // verdeckte jeder Kontinuitätslauf (Komplettanalyse wie Standalone) die belegten
  // Abweichungen bis zum nächsten Faktencheck. Kein KI-Call, keine Web-Suche.
  const faktenfehler = faktenfehlerIssues(bookIdInt, email);
  if (faktenfehler.length) {
    const { normalizedIssues: ff } = saveFaktencheckIssues(
      bookIdInt, email, _checkModelName(effectiveProvider), faktenfehler, {}, chNameToId);
    normalizedIssues.push(...ff);
    log.info(`${ff.length} Faktenfehler aus dem Faktencheck übernommen.`);
  }
  return normalizedIssues;
}

module.exports = {
  saveKontinuitaetResult, _isEntwarnung, KONTINUITAET_TYPEN,
};
