// Plot-Werkstatt, Reiter «Prüfen»: Kopfzeile je Prüfung (partials/plot-check-head.html).
// Jede Prüfung hat denselben Kopf: Name, Stand in Worten, bei den KI-Läufen der Knopf.
// Der Stand steht auch zugeklappt da, darum gibt es keine Zähler-Plakette daneben.

import { formatRunDate } from '../../run-history.js';

export function checksState() {
  return {
    // Welche Prüfung aufgeklappt ist. Zu Beginn keine: die fünf Köpfe sind die Übersicht.
    checksOpen: { strang: false, zeit: false, figuren: false, abgleich: false, konsistenz: false },
  };
}

/** Teile «was offen ist» → Kopfzeilen-Stand. Ohne offene Teile gilt `sonst`. */
export function checkStatus(teile, sonst) {
  const offen = teile.filter(Boolean);
  return { text: offen.join(', ') || sonst, open: offen.length > 0 };
}

const KOPF = {
  strang(ctx, app) {
    const n = ctx.threadGapCount();
    return {
      title: app.t('plot.strang.title'),
      ...checkStatus([n && app.tn('plot.checks.strang.luecken', n, { total: ctx.threads.length })], app.t('plot.checks.strang.ok')),
    };
  },
  zeit(ctx, app) {
    const befunde = ctx.timeChecks.length;
    const vorschlaege = ctx.zeitReviewList().length;
    // Ein Beat ohne Zeitangabe ist ungeprüft, nicht widerspruchsfrei.
    const datiert = ctx.beats.some(b => b.zeit);
    return {
      title: app.t('plot.zeit.title'),
      ...checkStatus([
        befunde && app.tn('plot.checks.zeit.widerspruch', befunde),
        vorschlaege && app.tn('plot.checks.zeit.vorschlag', vorschlaege),
      ], app.t(datiert ? 'plot.checks.zeit.ok' : 'plot.checks.zeit.leer')),
    };
  },
  figuren(ctx, app) {
    const { developedNoPlot, inPlotNoArc } = ctx.figureCoverage();
    return {
      title: app.t('plot.figcoverage.title'),
      ...checkStatus([
        developedNoPlot.length && app.t('plot.checks.figuren.ohneBeat', { n: developedNoPlot.length }),
        inPlotNoArc.length && app.t('plot.checks.figuren.ohneBogen', { n: inPlotNoArc.length }),
      ], app.t('plot.checks.figuren.ok')),
    };
  },
  abgleich(ctx, app) {
    const a = ctx.abgleichInfo();
    return {
      title: app.t('plot.abgleich.title'),
      ...checkStatus([
        a.befunde.length && app.t('plot.checks.abgleich.anders', { n: a.befunde.length }),
        a.schonImText.length && app.tn('plot.checks.abgleich.schonImText', a.schonImText.length),
        a.geprueft && a.offen && app.t('plot.checks.abgleich.offen', { n: a.offen }),
      ], app.t(a.geprueft ? 'plot.checks.abgleich.ok' : 'plot.checks.abgleich.nie')),
      runLabel: app.t('plot.abgleich.confirmStart'),
      disabled: ctx.abgleichLoading || !a.alle.length,
      run: () => ctx.confirmRunAbgleich(),
    };
  },
  konsistenz(ctx, app) {
    const last = ctx.consistencyRuns[0];
    return {
      title: app.t('plot.consistency.runLabel'),
      // Stand eines Laufs, nicht des Boards: nie als offen hervorgehoben.
      open: false,
      text: last
        ? app.t('plot.checks.konsistenz.letzte', { date: formatRunDate(last.created_at), befunde: app.tn('plot.consistency.konfliktCount', last.konflikt_count) })
        : app.t('plot.checks.konsistenz.nie'),
      runLabel: app.t('plot.consistency.confirmStart'),
      disabled: ctx.consistencyLoading || !ctx.beats.length,
      run: () => ctx.confirmRunConsistency(),
    };
  },
};

export const checksMethods = {
  plotCheck(id) { return KOPF[id](this, window.__app); },

  // Reiter «Prüfen»: offene Befunde am Reiter. Zeitvorschläge zählen nicht mit (Angebote,
  // keine Befunde), KI-Konflikte auch nicht (Stand eines Laufs, nicht des Boards).
  plotCheckCount() { return this.timeChecks.length + this.abgleichInfo().befunde.length; },
};
