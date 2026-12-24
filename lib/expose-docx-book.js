'use strict';
// Exposé eines Buchs als Word, mit allen live gelesenen Angaben (Eckdaten,
// Figuren-/Kapitelnamen, Klappentext, Vita, Kontaktdaten des Buch-Owners). Ein Weg
// für den Download im Reiter (routes/expose.js) und das Einreichungs-Paket
// (routes/jobs/submission-package.js). Doku: docs/expose.md.

const { normseiten } = require('./normseite');
const exposeDb = require('../db/expose');
const { getBookSettings } = require('../db/schema');
const { getMeta: getPublication } = require('../db/book-publication');
const { bookContact } = require('./book-contact');
const contentStore = require('./content-store');
const { buchtypLabel } = require('./buchtyp');
const { buildExposeDocx, proseDocx, paragraphsHtml } = require('./expose-docx');
const { escapeUtil, esmSync } = require('./esm-bridge');
const { tServer } = require('./i18n-server');

/** Eckdaten + Namen + Texte, die das Exposé-Dokument live liest. */
async function _inputs({ bookId, email, run, ctx }) {
  const book = await contentStore.loadBook(bookId, ctx);
  const settings = getBookSettings(bookId, email);
  const pub = getPublication(bookId);
  const chapters = run.profil === 'sachlich' ? await contentStore.listChapters(bookId, ctx) : [];
  // Erzählperspektive wie in den Eckdaten des Reiters (nur Roman-Exposé).
  const povKey = run.profil === 'narrativ'
    ? esmSync('public/js/book/narrative-options.js').povKey(settings?.erzaehlperspektive) : null;
  return {
    book,
    locale: settings?.language || 'de',
    args: {
      title: book.name,
      run,
      eckdaten: {
        untertitel: pub.subtitle,
        autor: [pub.author_name, ...(pub.co_authors || []).map(c => c.name)].filter(Boolean).join(', '),
        genre: buchtypLabel(settings?.buchtyp, settings?.language),
        erzaehlperspektive: povKey ? tServer(povKey, settings?.language || 'de') : '',
        normseiten: normseiten(exposeDb.bookChars(bookId)),
        zielgruppe: pub.zielgruppe,
        vergleichstitel: pub.vergleichstitel,
      },
      figurNamen: new Map(exposeDb.listExposeFiguren(bookId, email).map(f => [f.id, f.name])),
      kapitelNamen: new Map(chapters.map(c => [Number(c.id), c.name])),
      klappentext: pub.description,
      vita: pub.author_bio,
      locale: settings?.language || 'de',
      contact: bookContact(bookId),
    },
  };
}

/** Exposé-Lauf `run` des Kontos `email` als Word. Liefert { buffer, mime, book }. */
async function exposeDocxForBook({ bookId, email, run, ctx }) {
  const { book, args } = await _inputs({ bookId, email, run, ctx });
  const { buffer, mime } = await buildExposeDocx(args);
  return { buffer, mime, book };
}

/**
 * Synopse als eigenes Dokument (Einreichungs-Unterlage «Synopsis»): beim
 * erzählenden Profil die Synopse mit Ende, beim sachlichen die Gliederung.
 * Liefert { buffer, mime } oder null, wenn der Lauf keine trägt.
 */
async function synopsisDocxForBook({ bookId, email, run, ctx }) {
  const { book, args, locale } = await _inputs({ bookId, email, run, ctx });
  const text = run.edited || run.result || {};
  const { escHtml } = await escapeUtil();
  let html = '';
  if (run.profil === 'sachlich') {
    html = (text.gliederung || []).filter(g => args.kapitelNamen.has(g.chapter_id))
      .map(g => `<p><strong>${escHtml(args.kapitelNamen.get(g.chapter_id))}:</strong> ${escHtml(g.text)}</p>`).join('\n');
  } else {
    html = paragraphsHtml(escHtml, text.synopse);
  }
  if (!html) return null;
  const title = `${tServer(run.profil === 'sachlich' ? 'expose.field.gliederung' : 'expose.field.synopse', locale)}: ${book.name}`;
  return proseDocx({ title, html, locale, author: args.eckdaten.autor });
}

module.exports = { exposeDocxForBook, synopsisDocxForBook };
