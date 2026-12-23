// Einstellung der Live-Stilmarkierungen schreiben (Toolbar-Menü des Notebook-
// Editors). Optimistisch: der Store `$store.shell.styleMarks` ändert sich
// sofort, PATCH /me/settings läuft dahinter; scheitert er, fällt der Store auf
// den alten Stand zurück. Die Benutzereinstellungen speichern dasselbe Feld
// über ihr Formular (user-settings.js) — beide Wege normalisieren mit
// shared/style-analysis.js#normalizeStyleMarkPrefs, wie der Server.

import { sendJson } from '../../utils.js';
import { normalizeStyleMarkPrefs } from '../../shared/style-analysis.js';

/** Teil-Änderung anwenden (`{ enabled }`, `{ cats: { repeat: false } }` …). */
export async function saveStyleMarkPrefs(patch) {
  const shell = window.Alpine?.store('shell');
  if (!shell) return;
  const before = normalizeStyleMarkPrefs(shell.styleMarks);
  const next = normalizeStyleMarkPrefs({
    ...before, ...patch,
    cats: { ...before.cats, ...(patch?.cats || {}) },
  });
  shell.styleMarks = next;
  try {
    const data = await sendJson('/me/settings', 'PATCH', { style_marks: next });
    if (data?.style_marks) shell.styleMarks = normalizeStyleMarkPrefs(data.style_marks);
  } catch (e) {
    shell.styleMarks = before;
    throw e;
  }
}
