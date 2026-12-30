'use strict';
// Phase 2, Schritt «Speichern»: Figuren mit dem Bestand abgleichen und schreiben, danach
// bestätigte Aliasse anhängen und die Nennungen neu zählen.
const { saveFigurenToDb } = require('../../../../../db/schema');
const { planFigurenMatch, countActiveFigures, listFigureAliasesByFigure } = require('../../../../../db/figures');
const { matchHintFor } = require('../../entity-reconcile');
const { refreshFigureMentions } = require('../../../../../lib/figure-mentions');
const { i18nError } = require('../../../shared');
const { rufnamenZurueck } = require('../../namensvettern');
const { skippedChapterIds } = require('../../ausfall');
const { logAbgelehnteBeziehungen } = require('../../figuren-merge');

// Riegel gegen einen kollabierten Figuren-Katalog. Der Reconcile mustert jede nicht
// wiedergefundene Bestandsfigur aus (`onMissing: 'stale'`) — liefert die
// Konsolidierung bei einem gewachsenen Katalog (fast) nichts (leeres `figuren: []`,
// ein Modell, das nur die Hauptfiguren nennt), würde ein einziger Lauf den ganzen
// Katalog als «nicht mehr im Text» markieren und alle KI-Kontexte leeren. Ab
// KOLLAPS_MIN_BESTAND aktiven Figuren muss der Lauf mindestens KOLLAPS_MIN_ANTEIL
// davon (nach Merge + Nachtrag aus Szenen/Ereignissen) wiederbringen, sonst bricht
// der Job ab, bevor etwas geschrieben ist. Ein Buch, das wirklich so stark
// geschrumpft ist, räumt der Autor in der Danger-Zone auf (verwaiste löschen).
// Abbruch statt «Bestand bleibt» wie bei Orten/Songs (phases/orte.js): die Figuren-IDs
// dieses Laufs tragen alles danach — Szenen, Beziehungen, Ereignisse, Zeitstrahl. Liefe
// der Job mit dem alten Bestand weiter, hingen diese Schritte an Figuren, die der Lauf
// gar nicht kennt. Orte und Songs sind Blätter: ihr Bestand kann stehen bleiben.
const KOLLAPS_MIN_BESTAND = 5;
const KOLLAPS_MIN_ANTEIL = 0.3;
function assertFigurenNichtKollabiert(aktiv, neu) {
  if (aktiv >= KOLLAPS_MIN_BESTAND && neu < Math.ceil(aktiv * KOLLAPS_MIN_ANTEIL)) {
    throw i18nError('job.error.figurenKollaps', { neu, aktiv });
  }
}

/** Schreibt die bereinigte Liste. `namenFuersLog`: Namen samt verworfener Pseudo-Figuren
 *  (./bereinigen.js), damit das Log auch deren Beziehungen benennt. */
async function speichereFiguren(ctx, figuren, { namenFuersLog = [] } = {}) {
  const { bookIdInt, email, log, idMaps } = ctx;
  rufnamenZurueck(figuren);
  // Reconcile statt Full-Replace: bestehende figures.id per Name/Indizien-Match
  // beibehalten, damit FK-Referenzen (Plot-Beats, Recherche, manuell editierte
  // Events …) die Re-Analyse überleben. Verschwundene Figuren werden stale-markiert,
  // nicht gelöscht.
  // Graubereich des Cross-Run-Matchings vom Judge beurteilen lassen, BEVOR gespeichert
  // wird: die Schreibfunktion darf keinen KI-Call machen, und ohne Urteil bliebe eine
  // Namensvariante als zweiter Eintrag stehen (und die alte Zeile als stale-Dublette).
  const matchHint = await matchHintFor(ctx, 'figur', {
    incoming: figuren, validIds: ctx.katalogAnker?.figIds,
    plan: (hint) => planFigurenMatch(bookIdInt, figuren, email, hint),
  });
  const aktivVorher = countActiveFigures(bookIdInt, email);
  try {
    assertFigurenNichtKollabiert(aktivVorher, figuren.length);
  } catch (e) {
    log.error(`Figuren-Konsolidierung kollabiert: ${figuren.length} Figuren gegen ${aktivVorher} aktive im Katalog – Abbruch vor dem Speichern.`);
    throw e;
  }
  const { rowIdByFigId, abgelehnteBeziehungen } = saveFigurenToDb(bookIdInt, figuren, email, idMaps, {
    onMissing: 'stale',
    keepChapterIds: skippedChapterIds(ctx),
    matchHint,
    // Teil-Lauf ohne «Beziehungen»: bestehende KI-Kanten (auch die kapitelübergreifenden
    // aus P3b) bleiben stehen, statt mit den Figuren neu aufgebaut zu werden.
    keepKiRelations: ctx.scope ? ctx.scope.beziehungen === false : false,
  });
  log.info(`${figuren.length} Figuren gespeichert (reconciled, id-stabil).`);
  logAbgelehnteBeziehungen(log, 'Phase 2 (Speichern)', abgelehnteBeziehungen, [...namenFuersLog, ...figuren]);
  // Vom Autor beim Zusammenführen bestätigte Namen (figure_aliases) der gematchten
  // Bestandsfiguren an die Namens-Auflösung der Szenen/Ereignisse hängen
  // (buildFigNameLookup liest `__aliasNamen` nachrangig zu Vollnamen).
  try {
    const aliasesByRow = listFigureAliasesByFigure(bookIdInt, email);
    if (aliasesByRow.size) {
      for (const f of figuren) {
        const al = aliasesByRow.get(rowIdByFigId?.[f.id]);
        if (al?.length) f.__aliasNamen = [...(f.__aliasNamen || []), ...al];
      }
    }
  } catch (e) {
    log.warn(`Figuren-Aliasse für den Remap nicht geladen: ${e.message}`);
  }
  try {
    const { figures: figCount, pagesProcessed } = await refreshFigureMentions(bookIdInt, email);
    log.info(`Figuren-Mentions aktualisiert (${figCount} Figuren × ${pagesProcessed} Seiten).`);
  } catch (e) {
    log.warn(`Figuren-Mentions-Neuberechnung fehlgeschlagen: ${e.message}`);
  }
}

module.exports = { speichereFiguren, assertFigurenNichtKollabiert, KOLLAPS_MIN_BESTAND, KOLLAPS_MIN_ANTEIL };
