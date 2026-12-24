// Einstellung der Live-Stilmarkierungen schreiben (Toolbar-Menü des Notebook-
// Editors, «Kategorie ausblenden» im Marken-Tooltip). Optimistisch: der Store
// ändert sich sofort, der Request läuft dahinter; scheitert er, fällt der Store
// auf den alten Stand zurück. Alle Wege normalisieren mit
// shared/style-analysis.js#normalizeStyleMarkPrefs, wie der Server.
//
// Wohin geschrieben wird (writing-aids.js): übersteuert das offene Buch den
// betroffenen Teil (Stilmarkierungen bzw. Lesbarkeit je Absatz), gilt die
// Änderung diesem Buch — sonst sähe man nach dem Klick keine Wirkung, und ein
// anderes Buch änderte sich still. Sonst die Benutzereinstellung (global).
// Die Werkzeugleiste sperrt ihre Schalter in einem übersteuerten Buch ohnehin;
// den Buch-Weg erreicht nur «Kategorie ausblenden». Der Reiter «Regeln»
// in «Mein Profil» schaltet ausgeblendete Kategorien gezielt global bzw. je
// Buch wieder ein (saveGlobalStyleMarkPrefs / saveBookStyleMarkPrefs).

import { sendJson } from '../../utils.js';
import { normalizeStyleMarkPrefs } from '../../shared/style-analysis.js';
import { normalizeWritingAids } from '../../shared/writing-aids.js';
import { setGlobalWritingPrefs, saveBookWritingAids, bookOverrides } from '../../writing-aids.js';

function _merge(before, patch) {
  return normalizeStyleMarkPrefs({
    ...before, ...patch,
    cats: { ...before.cats, ...(patch?.cats || {}) },
  });
}

/** Teil-Änderung anwenden (`{ enabled }`, `{ cats: { repeat: false } }`, `{ readability }`). */
export async function saveStyleMarkPrefs(patch) {
  const shell = window.Alpine?.store('shell');
  if (!shell) return;
  const isReadability = patch && 'readability' in patch;
  const bookId = window.Alpine.store('nav')?.selectedBookId;
  if (bookId && bookOverrides(isReadability ? 'readability' : 'styleMarks')) {
    const aids = normalizeWritingAids(shell.writingAids);
    if (isReadability) await saveBookWritingAids(bookId, { ...aids, readability: !!patch.readability });
    else await saveBookStyleMarkPrefs(bookId, aids, patch);
    return;
  }
  await saveGlobalStyleMarkPrefs(patch);
}

/** Benutzereinstellung (global) ändern, unabhängig vom offenen Buch. */
export async function saveGlobalStyleMarkPrefs(patch) {
  const shell = window.Alpine?.store('shell');
  if (!shell) return;
  const before = normalizeStyleMarkPrefs(shell.styleMarksGlobal);
  const next = _merge(before, patch);
  setGlobalWritingPrefs({ styleMarks: next });
  try {
    const data = await sendJson('/me/settings', 'PATCH', { style_marks: next });
    if (data?.style_marks) setGlobalWritingPrefs({ styleMarks: data.style_marks });
  } catch (e) {
    setGlobalWritingPrefs({ styleMarks: before });
    throw e;
  }
}

/** Stilmarkierungen eines Buchs ändern, dessen Übersteuerung sie schon trägt.
 *  `aids` = ganzer Stand der Übersteuerung dieses Buchs (es muss nicht das
 *  offene sein). Liefert den gespeicherten, normalisierten Stand. */
export function saveBookStyleMarkPrefs(bookId, aids, patch) {
  const a = normalizeWritingAids(aids);
  return saveBookWritingAids(bookId, { ...a, styleMarks: _merge(a.styleMarks, patch) });
}
