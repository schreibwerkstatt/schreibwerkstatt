// Aufrufer-Seite: Buch-Locale laden, passende Normalize-Variante fahren.
// Zieht neben den Anführungszeichen auch Bindestriche als Gedankenstriche
// (../dash-normalize.js, Regel in shared/dash-rule.js) und fasst sichtbare doppelte
// Leerzeichen zusammen (../space-normalize.js, Regel in shared/space-rule.js).
// Gemeinsam genutzt von Notebook-Slash, Bubble-Selection und Focus-Topbar.

import { resolveQuoteStyle } from './styles.js';
import { normalizeQuotes, normalizeQuotesInRange, detectBookQuoteStyle } from './walk.js';
import { normalizeDashes } from '../dash-normalize.js';
import { normalizeSpaces } from '../space-normalize.js';
import { resolveDashStyle } from '../../../shared/dash-rule.js';

async function _loadStyle(bookId) {
  const r = await fetch(`/booksettings/${bookId}`, { credentials: 'same-origin' });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const data = await r.json();
  return {
    quote: resolveQuoteStyle(data.language, data.region),
    dash: resolveDashStyle(data.language, data.region),
  };
}

// Übernahme von KI-Text: Anführungszeichen und Gedankenstriche eines HTML-Strings
// off-DOM ziehen. Striche nur, wo die Textlänge gleich bleibt (`sameLength`):
// offene Befunde finden ihre Stelle über Text und Position, und die Fundstellen-
// Suche faltet Strich-Zeichen (utils/text-match.js), aber keine Leerzeichen weg.
// Doppelte Leerzeichen dürfen schrumpfen: die Suche zählt einen Lauf als eines.
export function normalizeTypoInHtml(html, typoStyle) {
  if (!html || !typoStyle) return html;
  const div = document.createElement('div');
  div.innerHTML = html;
  normalizeQuotes(div, detectBookQuoteStyle(div, typoStyle.quote));
  normalizeDashes(div, typoStyle.dash, { sameLength: true });
  normalizeSpaces(div);
  return div.innerHTML;
}

// Stil des Buchs für einen späteren synchronen `normalizeTypoInHtml`-Aufruf
// (Abschnitts-Chat im Notebook-Edit-Modus, chat/page-chat-apply.js). null bei
// Fehler — der Ersatz bleibt dann unnormalisiert, wie bei `runQuoteNormalizeHtml`.
// Bewusst nicht über die Facade quote-normalize.js exportiert (Bundle-Fläche).
export async function loadTypoStyle(bookId) {
  if (!bookId) return null;
  try {
    return await _loadStyle(bookId);
  } catch (e) {
    console.error('[quote-normalize] booksettings fetch failed', e);
    return null;
  }
}

// `beforeApply` (optional) läuft synchron zwischen Laden und Umsetzen; `false`
// bricht ab, ohne den Text anzufassen.
export async function runQuoteNormalize({ bookId, rootEl, range = null, beforeApply = null }) {
  if (!bookId || !rootEl) return { ok: false, count: 0 };
  let typo;
  try {
    typo = await _loadStyle(bookId);
  } catch (e) {
    console.error('[quote-normalize] booksettings fetch failed', e);
    return { ok: false, count: 0 };
  }
  if (beforeApply?.() === false) return { ok: false, count: 0 };
  // Buch-Stil vor Region: der ganze Abschnitt entscheidet, auch bei einer Selection.
  const style = detectBookQuoteStyle(rootEl, typo.quote);
  const count = range
    ? normalizeQuotesInRange(range, style)
    : normalizeQuotes(rootEl, style) + normalizeDashes(rootEl, typo.dash) + normalizeSpaces(rootEl);
  return { ok: true, count };
}

export async function runQuoteNormalizeHtml({ bookId, html }) {
  if (!bookId || !html) return { ok: false, html };
  try {
    const style = await _loadStyle(bookId);
    return { ok: true, html: normalizeTypoInHtml(html, style) };
  } catch (e) {
    console.error('[quote-normalize] booksettings fetch failed', e);
    return { ok: false, html };
  }
}
