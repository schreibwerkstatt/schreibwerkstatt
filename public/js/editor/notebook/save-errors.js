// Fehlerklassen eines gescheiterten Page-Saves (Notebook-Editor). Rein, ohne
// Imports — auch die Statuszeile des Roots (app/app-ui.js#saveIndicatorText)
// liest daraus, ob ein Fehler auf einen neuen Versuch wartet oder hängt.
//
// contentRepo (repo/content.js#_httpError) hängt `status`/`code`/`body` an den
// Fehler. Ohne Status kam keine Antwort → Netz.

export function classifySaveError(e) {
  const s = e?.status;
  if (typeof s !== 'number') return 'network';
  if (s === 423) return 'locked';
  if (s === 401) return 'auth';
  if (s === 403) return 'forbidden';
  if (s === 404) return 'notFound';
  if (s === 429 || s >= 500) return 'server';
  return 'rejected';
}

// Ein neuer Versuch lohnt nur, wenn sich der Grund von selbst erledigen kann:
// Netz zurück, Server wieder da, nach dem Neu-Anmelden (401 → Session-Banner).
// Gesperrt/kein Recht/gelöscht/abgewiesen ändert sich durch Wiederholen nicht —
// dort hielte der Online-/Fokus-Retry die Seite in einer Endlosschleife. Die
// Sperre (`locked`) versucht allein der Timer erneut (save-timing.js).
//
// 'conflict' setzen die Konfliktpfade selbst (classifySaveError liefert es nie):
// der Server hat geantwortet und den Save wegen eines neueren Stands
// abgewiesen. Wiederholbar, weil der nächste Save erneut prüft und mergt — ein
// eigener verspäteter Save (sent-saves.js) löst sich dort von selbst. Die
// Statuszeile sagt aber «Konflikt», nicht «Offline»: die Verbindung steht.
const RETRYABLE = new Set(['network', 'server', 'auth', 'conflict']);

export function isRetryableSaveError(kind) {
  return !kind || RETRYABLE.has(kind);
}
