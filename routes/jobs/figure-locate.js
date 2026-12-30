'use strict';
// Stelle einer Figur ohne Eigennamen vorschlagen (docs/komplett.md «Namenlose Figuren»).
//
// «Kellnerin im Rumpel» steht so nicht im Text; ohne Szene, Ereignis oder Analyse-Beleg
// kennt der Katalog nur ihr Kapitel. Die Bedeutungssuche vergleicht ihren Steckbrief mit den
// Abschnitten dieses Kapitels und nennt den besten, wenn er klar vor dem zweiten liegt.
// Kein KI-Call: beide Vektoren liegen im Index. Läuft am Ende jedes Index-Laufs
// (./embed-index.js) und ersetzt die Vorschläge des Buchs.
//
// Why nur im bekannten Kapitel und nur EIN Abschnitt: buchweit oder als Liste aller Auftritte
// trifft die Suche ähnliche Szenen mit anderen Leuten. Gemessen am grössten Buch: 34 von 36
// Vorschlägen richtig bei MIN_ABSTAND 0.02; ohne den Abstand sind es 40 von 43.
const semanticChunks = require('../../db/semantic-chunks');
const { listUnlocatedFigures, replaceSemanticBelege } = require('../../db/figures/page-belege');
const { chapterSubtrees } = require('../../db/first-mentions');
const { listChaptersForBook, listPageNamesForBook } = require('../../db/content-names');
const { isDescribedFigure } = require('../../public/js/shared/figure-described.js');
const { createPacer } = require('../../lib/yield-loop');

const MIN_SCORE = 0.5;
const MIN_ABSTAND = 0.02;

/** Bester Abschnitt aus den Treffern (nach Score sortiert) oder null. `kandidaten`: Zahl der
 *  Abschnitte zur Wahl; bei einem einzigen steht die Stelle fest. */
function waehleAbschnitt(treffer, kandidaten) {
  const [erster, zweiter] = treffer;
  if (!erster) return null;
  if (kandidaten === 1) return erster.entity_id;
  if (erster.score < MIN_SCORE) return null;
  if (zweiter && erster.score - zweiter.score < MIN_ABSTAND) return null;
  return erster.entity_id;
}

/** Vorschläge eines Buchs neu bestimmen → { gesucht, gefunden }. */
async function locateDescribedFigures(bookId, model) {
  const figuren = listUnlocatedFigures(bookId).filter(isDescribedFigure);
  const treffer = [];
  if (figuren.length) {
    const subtrees = chapterSubtrees(listChaptersForBook(bookId));
    const seiten = listPageNamesForBook(bookId);
    // Vektoren in Stücken laden: die erste Suche läse sie sonst am Stück.
    await semanticChunks.warmBookVectors(bookId, model);
    const pace = createPacer();
    for (const f of figuren) {
      await pace();
      const vec = semanticChunks.getEntityVector('figure', f.id, model);
      const kapitel = new Set(f.kapitel.flatMap(c => [...(subtrees.get(c) || [])]));
      const pageIds = seiten.filter(p => kapitel.has(p.chapter_id)).map(p => p.page_id);
      if (!vec || !pageIds.length) continue;
      const hits = semanticChunks.searchSimilar(bookId, model, vec, { kinds: ['page'], restrictTo: { page: pageIds }, topK: 2 });
      const page = waehleAbschnitt(hits, pageIds.length);
      if (page != null) treffer.push({ figure_id: f.id, page_id: page });
    }
  }
  replaceSemanticBelege(bookId, treffer);
  return { gesucht: figuren.length, gefunden: treffer.length };
}

module.exports = { locateDescribedFigures, waehleAbschnitt, MIN_SCORE, MIN_ABSTAND };
