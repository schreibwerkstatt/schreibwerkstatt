// Bücher als Ziel einer Aktion («In anderes Buch …»): fremd, nicht archiviert, mit
// Schreibrecht. Die Rolle prüft der Server ohnehin; hier geht es darum, kein Ziel
// anzubieten, das erst mit 403 scheitert. `role` fehlt in alten Offline-Kopien der
// Bücherliste — dann anbieten.
export function writableBookOptions(books, currentId) {
  return (books || [])
    .filter((b) => String(b.id) !== String(currentId) && !b.archived
      && (b.role == null || b.role === 'owner' || b.role === 'editor'))
    .map((b) => ({ value: b.id, label: b.name || ('#' + b.id) }));
}
