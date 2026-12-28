// Gewählter Suchtreffer (Enter oder Klick) ins Server-Log — geteilt von der Command-
// Palette und der Suchkarte (POST /search/chosen, routes/search.js). Die Suche selbst
// loggt jeden entprellten Zwischenstand; erst diese Zeile sagt, mit welchem Suchtext
// der User fündig wurde und auf welchem Rang. Best-Effort, Fehler fallen still.
//
// log: { q, mode 'fts'|'semantic', via 'palette'|'suche', kind, id, rank, shown,
//        book_id, like_kind? } — `like_kind` statt `q` bei «ähnliche Stellen zu …».
export function logSearchChoice(log) {
  try {
    fetch('/search/chosen', {
      method: 'POST',
      credentials: 'same-origin',
      keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(log),
    }).catch(() => {});
  } catch { /* Logging ist Best-Effort */ }
}
