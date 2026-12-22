// Fehlertext der PDF-Export-Karte aus einer Server-Antwort `{ error_code, params }`.
//
// Reihenfolge: karteneigener Namespace `pdfExport.error.<CODE>`, dann der
// globale `error.<CODE>` (z. B. RESULT_EXPIRED), sonst der Fallback-Key des
// Vorgangs. Ein fehlender Key käme sonst als roher Key-String ins UI — `t()`
// liefert bei unbekanntem Key den Key selbst zurück (public/js/i18n.js).
// Reine Funktion, ohne Alpine testbar.

import { fontRoleLabel } from '../pdf-export-warnings.js';

/**
 * @param {(key: string, params?: object) => string} t
 * @param {{ error_code?: string, params?: object }|null|undefined} d
 * @param {string} fallbackKey
 */
export function pdfErrorText(t, d, fallbackKey) {
  const code = d?.error_code;
  // Schriftrolle (FONT_NOT_ALLOWED: `tocTitle`, `body` …) als Label statt Rollenname.
  const params = d?.params && typeof d.params === 'object' && typeof d.params.role === 'string'
    ? { ...d.params, role: fontRoleLabel(t, d.params.role) }
    : d?.params;
  if (code) {
    for (const key of ['pdfExport.error.' + code, 'error.' + code]) {
      const msg = t(key, params);
      if (msg !== key) return msg;
    }
  }
  return t(fallbackKey, params);
}

/** HEAD liefert keinen Body: Status → error_code für pdfErrorText. */
export function downloadErrorCode(status) {
  if (status === 410) return 'RESULT_EXPIRED';
  if (status === 403) return 'FORBIDDEN';
  if (status === 404) return 'JOB_NOT_FOUND';
  if (status === 409) return 'JOB_NOT_READY';
  return null;
}
