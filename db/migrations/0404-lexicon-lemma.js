'use strict';
// Wortschatz-Analyse: Grundformen (docs/wortschatz.md#grundformen).
//
//   book_lexicon.lemma_mattr / lemma_mtld  dieselben Masse wie mattr/mtld, über die
//                    Folge der Grundformen statt der Wortformen. Zusätzlich, nicht
//                    ersetzend: der Verlauf (book_stats_history) und die
//                    Vergleichs-Mediane bleiben auf den Wortformen, ein Wechsel
//                    wäre ein Bruch in jeder Kurve.
//   lexicon_terms.forms_json  die häufigsten Wortformen einer Grundform
//                    (`[[form, count], …]`) — „gehen 70×" sagt erst mit „geht,
//                    ging, gegangen", was gezählt wurde.
//   lexicon_terms.first_form  Wortform der ersten Fundstelle: das Sprungziel sucht
//                    den Text, und die Grundform („gehen") steht dort oft nicht.
//
// Alle Spalten nullable: englische Bücher haben keine Grundformen, und Scans
// älterer Versionen füllen sie nicht (die Karte rechnet ohnehin neu, sobald
// LEXICON_VERSION nicht passt).

module.exports = {
  version: 404,
  up(db) {
    db.exec(`
      ALTER TABLE book_lexicon ADD COLUMN lemma_mattr REAL;
      ALTER TABLE book_lexicon ADD COLUMN lemma_mtld REAL;
      ALTER TABLE lexicon_terms ADD COLUMN forms_json TEXT;
      ALTER TABLE lexicon_terms ADD COLUMN first_form TEXT;
    `);
  },
};
