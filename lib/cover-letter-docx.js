'use strict';
// Anschreiben einer Einreichung als Word-Dokument
// (GET /submissions/:book_id/:id/cover-letter/docx). Derselbe Weg wie das
// Exposé (lib/expose-docx.js#proseDocx): ein kapitelloser Abschnitt durch den
// Manuskript-Builder — hier als Brief: ohne Überschrift (leerer Titel), ohne
// Kopf- und Fusszeile, einzeilig mit Abstand zwischen den Absätzen.

const { proseDocx, paragraphsHtml, contactHtml, EXPOSE_DOCX_CONFIG } = require('./expose-docx');
const { escapeUtil } = require('./esm-bridge');

const LETTER_CONFIG = {
  ...EXPOSE_DOCX_CONFIG,
  font: { ...EXPOSE_DOCX_CONFIG.font, sizePt: 11, lineSpacing: 'single' },
  header: { mode: 'none', pageNumber: 'none', skipFirstPage: false },
};

/** Liefert { buffer, mime }. `text` = der gespeicherte Brief. `contact` =
 *  Kontaktdaten des Kontos: als Briefkopf über dem Brief (der Entwurf selbst
 *  schreibt bewusst keine Adresszeilen, prompts/anschreiben.js). */
async function buildCoverLetterDocx({ text, locale, author = '', contact = null }) {
  const { escHtml } = await escapeUtil();
  const html = [contactHtml(escHtml, contact, author), paragraphsHtml(escHtml, text)].filter(Boolean).join('\n');
  return proseDocx({ title: '', html, locale, author, config: LETTER_CONFIG });
}

module.exports = { buildCoverLetterDocx, LETTER_CONFIG };
