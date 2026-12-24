'use strict';
// Kleine Helfer, die sich mehrere Plot-Module teilen (Facade: db/plot.js).

// Fehler mit .code für die Route (400 + error_code). Ein Wurf innerhalb einer
// db.transaction rollt die ganze Transaktion zurück — es wird nichts geschrieben.
function _codedError(code) {
  const e = new Error(code);
  e.code = code;
  return e;
}

// Effektives Kapitel eines Beats: eigenes `chapter_id`, sonst das Zielkapitel
// seines Strangs (`plot_threads.chapter_id`, Live-Vererbung — nie auf den Beat
// geschrieben). EINE Formulierung für jede SQL-Abfrage, die Beats einem Kapitel
// zuordnet (Kapitel-/Abschnitts-Zähler, Figuren-Beteiligung). Erwartet den Beat
// unter dem Alias `b`; der Join bringt den Strang als `bt` dazu, auf (Buch, User)
// skopiert. Das JS-Pendant für bereits geladene Beats ist dieselbe Regel
// (eigenes Kapitel vor Strang-Kapitel).
const BEAT_THREAD_JOIN = `LEFT JOIN plot_threads bt ON bt.id = b.thread_id AND bt.book_id = b.book_id AND bt.user_email = b.user_email`;
const BEAT_EFFECTIVE_CHAPTER = 'COALESCE(b.chapter_id, bt.chapter_id)';

module.exports = { _codedError, BEAT_THREAD_JOIN, BEAT_EFFECTIVE_CHAPTER };
