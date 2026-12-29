'use strict';
// Phase 2: Figuren. Zusammenführen → Bereinigen → Speichern → Soziogramm (./figuren/),
// danach die Namens-Karte für alles, was Figuren beim Klarnamen nennt.
const { buildFigNameLookup } = require('../namen');
const { fuehreFigurenZusammen } = require('./figuren/zusammenfuehren');
const { bereinigeFiguren } = require('./figuren/bereinigen');
const {
  speichereFiguren, assertFigurenNichtKollabiert, KOLLAPS_MIN_BESTAND, KOLLAPS_MIN_ANTEIL,
} = require('./figuren/speichern');
const { speichereSoziogramm } = require('./figuren/soziogramm');

async function runPhase2(ctx, chapterFiguren, chapterAssignments, chapterSzenen) {
  const { log, effectiveProvider } = ctx;
  const isSinglePass = chapterFiguren.length === 1 && chapterFiguren[0].kapitel === 'Gesamtbuch';

  const { figuren: roh, aliasMap } = await fuehreFigurenZusammen(ctx, chapterFiguren, { isSinglePass });
  const { figuren, namenFuersLog } = await bereinigeFiguren(roh, {
    log, effectiveProvider, bookText: ctx.fullBookText, chapterFiguren, chapterSzenen, chapterAssignments,
  });
  await speichereFiguren(ctx, figuren, { namenFuersLog });
  await speichereSoziogramm(ctx, figuren, { isSinglePass });

  return {
    figuren, isSinglePass,
    figNamen: buildFigNameLookup(figuren, { chapterFiguren, chapterAssignments, chapterSzenen, aliasMap }, log),
    figurenKompakt: figuren.map(f => ({ id: f.id, name: f.name, typ: f.typ || 'andere' })),
  };
}

module.exports = { runPhase2, assertFigurenNichtKollabiert, KOLLAPS_MIN_BESTAND, KOLLAPS_MIN_ANTEIL };
