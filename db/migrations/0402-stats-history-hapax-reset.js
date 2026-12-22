'use strict';
// Wortschatz-Verlauf: `hapax_ratio` war bis LEXICON_VERSION 7 die Quote der
// Einmalwörter über den GANZEN Text. Die fällt mit jedem weiteren Wort, weil aus
// Einmalwörtern Zweimalwörter werden — der Verlauf eines wachsenden Buchs zeigte
// einen stetigen „Rückgang" (Prod: 0,72 → 0,57, während MATTR gleich blieb), der
// nur die Länge misst. Ab Version 8 rechnet der Scan im 1000er-Fenster wie MATTR
// (lib/lexicon/measures.js#hapaxRatio).
//
// Alte Tage lassen sich nicht nachrechnen, der Text von damals ist weg; ein
// Verlauf, der beim nächsten Scan von der alten auf die neue Definition springt,
// sähe wie eine Stiländerung aus. Darum leer statt falsch — dieselbe Abwägung wie
// in 0353. Die Kennzahl im Verlauf beginnt mit dem ersten Scan der Version 8.
module.exports = {
  version: 402,
  up(db) {
    db.exec('UPDATE book_stats_history SET hapax_ratio = NULL');
  },
};
