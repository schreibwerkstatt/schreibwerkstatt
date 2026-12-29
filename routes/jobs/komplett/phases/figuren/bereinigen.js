'use strict';
// Phase 2, Schritt «Bereinigen»: regelbasierte Korrekturen an der zusammengeführten
// Figurenliste, ohne KI-Call. REGELN läuft von oben nach unten; `weil` nennt, was die Stelle
// in der Reihenfolge festlegt. Eine neue Regel gehört hier hinein, nicht in den Ablauf.
const { providerClass } = require('../../../../../lib/ai');
const { relationTypes } = require('../../../../../lib/esm-bridge');
const {
  applySozialschichtModeVote, mergeDuplicateFiguren, validateBeziehungenDescriptions, backfillFiguren,
  dropPseudoFiguren, ensureUniqueFigIds, dropCopiedRelations, verifySchluesselzitate, logAbgelehnteBeziehungen,
} = require('../../figuren-merge');

// Jede Regel bekommt `stand` ({ figuren, namenFuersLog }), ändert ihn und schreibt ihre Logzeile.
// `kontext`: { log, effectiveProvider, bookText, chapterFiguren, chapterSzenen, chapterAssignments }.
const REGELN = [
  {
    name: 'dubletten',
    weil: 'zuerst: erst danach stehen die ids fest, auf die Beziehungen zeigen',
    laufe(stand, { log }) {
      const r = mergeDuplicateFiguren(stand.figuren);
      if (r.mergedCount > 0) log.info(`${r.mergedCount} Figuren-Duplikate zusammengeführt (exakt: ${r.stage1Saved}, Teilname+Indizien bzw. Namensvetter-Rest: ${r.stage2Saved}).`);
      stand.figuren = r.figuren;
      logAbgelehnteBeziehungen(log, 'Phase 2 (Zusammenführen)', r.abgelehnteBeziehungen);
    },
  },
  {
    // Hilft jedem Provider: auch die Cloud-Klasse schreibt eine Beschreibung gelegentlich
    // der falschen Figur zu.
    name: 'beziehungs-beschreibungen',
    weil: 'vor den Kopien: verschiebt Beschreibungen an die genannte Figur',
    laufe({ figuren }, { log }) {
      const { moved, suspicious } = validateBeziehungenDescriptions(figuren);
      if (moved > 0 || suspicious > 0) log.info(`Beziehungs-Beschreibungen geprüft – ${moved} an die genannte Figur verschoben, ${suspicious} fraglich (unverändert gelassen).`);
    },
  },
  {
    // Kopien an Namensvettern (gleiche Beschreibung, gleicher Typ, zwei Ziele): die
    // Konsolidierung trennt «Herr Koch» in zwei Figuren mit Zusatz, eine Kante trägt noch
    // den Rohnamen.
    name: 'kopierte-beziehungen',
    weil: 'nach den Dubletten (ids final), vor den Typen (vergleicht den Typ, wie ihn das Modell schrieb)',
    laufe({ figuren }, { log }) {
      const kopien = [];
      dropCopiedRelations(figuren, (b) => kopien.push(b));
      logAbgelehnteBeziehungen(log, 'Phase 2 (Namensvettern)', kopien);
    },
  },
  {
    // Typ auf genau einen Listenwert: Modelle schreiben das «a|b»-Schema-Beispiel ab oder
    // erfinden Typen («tante»), die der Graph weder färbt noch übersetzt.
    name: 'beziehungstypen',
    weil: 'nach den Kopien',
    async laufe({ figuren }, { log }) {
      const { normalizeRelationTypes } = await relationTypes();
      const n = figuren.reduce((sum, f) => sum + normalizeRelationTypes(f.beziehungen), 0);
      if (n > 0) log.info(`${n} Beziehungstypen auf die Typenliste abgebildet.`);
    },
  },
  {
    // Nur lokale Modelle: die Cloud-Klasse läuft durch den holistischen Soziogramm-Call
    // (./soziogramm.js) und braucht das nicht.
    name: 'sozialschicht-votum',
    weil: 'vor dem Nachtrag: nachgetragene Figuren haben keine Stimmen aus den Kapiteln',
    gilt: ({ effectiveProvider }) => !!effectiveProvider && providerClass(effectiveProvider) !== 'cloud',
    laufe({ figuren }, { log, chapterFiguren }) {
      const n = applySozialschichtModeVote(chapterFiguren, figuren);
      if (n > 0) log.info(`Sozialschicht per Mehrheitsvotum korrigiert (${n} Figuren).`);
    },
  },
  {
    // Schlüsselzitate nur, wenn sie wörtlich im Buch stehen (lib/quote-verify.js).
    name: 'schluesselzitate',
    weil: 'vor dem Nachtrag: nachgetragene Figuren tragen keine Zitate',
    laufe({ figuren }, { log, bookText }) {
      const n = verifySchluesselzitate(figuren, bookText);
      if (n > 0) log.info(`${n} Schlüsselzitat(e) verworfen (nicht wörtlich im Text).`);
    },
  },
  {
    name: 'nachtrag',
    weil: 'nach den Dubletten: trägt nur Namen nach, die wirklich keine Figur haben',
    laufe({ figuren }, { log, bookText, chapterSzenen, chapterAssignments }) {
      const n = backfillFiguren(figuren, chapterSzenen, chapterAssignments, log, { bookText });
      if (n > 0) log.info(`${n} Figur(en) aus Szenen/Events nachgetragen (Phase-1-Recall-Lücke).`);
    },
  },
  {
    name: 'pseudo-figuren',
    weil: 'nach dem Nachtrag: der brächte sonst eine «(implizit)»-Figur aus Szenen zurück',
    laufe(stand, { log }) {
      stand.namenFuersLog = stand.figuren.map(({ id, name }) => ({ id, name }));
      const { figuren, dropped } = dropPseudoFiguren(stand.figuren);
      stand.figuren = figuren;
      if (dropped > 0) log.info(`${dropped} Pseudo-Figur(en) verworfen (allgemein/implizit/Metapher).`);
    },
  },
  {
    name: 'eindeutige-ids',
    weil: 'zuletzt: schützt das Speichern vor UNIQUE-Verletzungen',
    laufe({ figuren }, { log }) {
      const n = ensureUniqueFigIds(figuren, log);
      if (n > 0) log.warn(`${n} kollidierende/leere Figuren-IDs neu vergeben (Schutz vor UNIQUE-Verletzung beim Speichern).`);
    },
  },
];

/** @returns {Promise<{ figuren: object[], namenFuersLog: {id,name}[] }>} `namenFuersLog` enthält
 *  auch die verworfenen Pseudo-Figuren. */
async function bereinigeFiguren(figuren, kontext) {
  const stand = { figuren, namenFuersLog: [] };
  for (const regel of REGELN) {
    if (!regel.gilt || regel.gilt(kontext)) await regel.laufe(stand, kontext);
  }
  return stand;
}

module.exports = { bereinigeFiguren, REGELN };
