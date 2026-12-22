// Korrektur-Prüfung der Lektorat-Eval: landet der Vorschlag eines Befunds so im
// Text, wie ein Lektor ihn setzen würde?
//
// Gefunden ≠ richtig korrigiert: ein Befund kann die Stelle treffen und trotzdem
// eine falsche Korrektur tragen (Komma vor statt nach dem Anführungszeichen,
// Punkt stehen gelassen). Geprüft wird darum am Ergebnis der echten Übernahme:
// derselbe Ersetzungs-Kern (replaceInHtml) und dieselbe Anführungszeichen-
// Normalisierung auf den Buch-Stil (normalizeQuotesInHtml) wie «Übernehmen» in
// der Leseansicht (public/js/editor/lektorat.js#_loadApplyAndSave).
//
// Gold-Fälle setzen dafür `fixed` an einem `mustCatch`-Eintrag: ein Ausschnitt
// des korrigierten Texts, der nach dem Übernehmen GENAU SO dastehen muss.
// Verglichen wird mit kollabiertem Whitespace, Anführungszeichen zeichengenau.

import { parseHTML } from 'linkedom';

const { window } = parseHTML('<!doctype html><html><body></body></html>');
globalThis.document ??= window.document;
globalThis.Node ??= window.Node;
globalThis.HTMLElement ??= window.HTMLElement;

const { replaceInHtml } = await import('../../public/js/utils/html-find.js');
const { normalizeQuotesInHtml, resolveQuoteStyle } = await import('../../public/js/editor/shared/quote-normalize.js');

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const ws = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** Falltext (Absätze durch Leerzeile getrennt) als Seiten-HTML. */
export function textToHtml(text) {
  return text.split(/\n{2,}/).map(p => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
}

function htmlToText(html) {
  const div = document.createElement('div');
  div.innerHTML = html;
  return [...div.querySelectorAll('p')].map(p => p.textContent).join('\n\n');
}

/**
 * Text nach dem Übernehmen eines Befunds, oder null, wenn die Übernahme
 * nichts ändert (Stelle nicht gefunden, Grenze, wirkungsloser Vorschlag).
 * @param {string} text  Falltext
 * @param {{original:string, korrektur:string}} finding
 * @param {string} [locale]  Buch-Locale, z.B. 'de-CH' (Default wie die Eval)
 */
export function applyFinding(text, finding, locale = 'de-CH') {
  if (!finding?.original || !finding?.korrektur) return null;
  const html = textToHtml(text);
  const next = replaceInHtml(html, finding.original, finding.korrektur);
  if (next === html) return null;
  const [language, region] = locale.split('-');
  return htmlToText(normalizeQuotesInHtml(next, resolveQuoteStyle(language, region)));
}

/** Steht `fixed` nach dem Übernehmen von `finding` im Text? */
export function korrekturOk(text, finding, fixed, locale) {
  const out = applyFinding(text, finding, locale);
  return { ok: out != null && ws(out).includes(ws(fixed)), result: out };
}
