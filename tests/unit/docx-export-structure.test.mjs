// Word-Export: Buch-ID aus dem echten Bundle-Format, Seitenumbrueche ohne
// Leerabsaetze, Verzeichnisse, echte Word-Listen, Tabellen-Profil, Bildformate.
// Die Builder-Grundfaelle stehen in docx-export.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

// Seitenbilder ohne DB: der Mock antwortet nur, wenn die Buch-ID stimmt —
// genau wie db/page-images#getBookPageImage.
const sharp = require('sharp');
const png = await sharp({ create: { width: 40, height: 20, channels: 3, background: '#c00' } }).png().toBuffer();
const webp = await sharp({ create: { width: 40, height: 20, channels: 3, background: '#0c0' } }).webp().toBuffer();
const imgPath = require.resolve('../../db/page-images.js');
require.cache[imgPath] = {
  id: imgPath, filename: imgPath, loaded: true,
  exports: {
    getBookPageImage: (id, bookId) => (id === 7 && Number(bookId) === 1
      ? { id: 7, image: png, mime: 'image/png', width: 40, height: 20 } : null),
  },
};

// Buch-Einstellungen fuer den Querverweis-Kontext: Tabellen-Nummerierung an,
// aber nur fuer das Buch 1 — so zeigt der Test, dass die Buch-ID ankommt.
const schema = require('../../db/schema.js');
schema.getBookSettings = (bid) => (bid === 1 ? { language: 'de', table_numbering: 1, figure_numbering: 1 } : null);

const { buildDocxProfile } = require('../../lib/export-builders/docx.js');
const { validateConfig } = require('../../lib/docx-export-defaults.js');
const JSZip = require('jszip');

// Bundle in der Form von lib/load-contents (book.id, nicht book.book_id).
function bundleWith(html, extra = {}) {
  return {
    scope: 'book',
    book: { id: 1, name: 'Der Process', slug: 'process' },
    groups: [
      { chapterId: 10, chapter: { id: 10, name: 'Verhaftung', parent_chapter_id: null }, pages: [
        { p: { id: 1, name: 'Szene 1' }, pd: { html } },
        { p: { id: 2, name: 'Szene 2' }, pd: { html: '<p>Zweite Szene.</p>' } },
      ] },
      { chapterId: 20, chapter: { id: 20, name: 'Anhang', parent_chapter_id: null }, pages: [
        { p: { id: 3, name: 'A' }, pd: { html: '<p>Text.</p>' } },
      ] },
    ],
    ...extra,
  };
}

async function unzip(html, { config = {}, opts = {}, bundle } = {}) {
  const buf = await buildDocxProfile(bundle || bundleWith(html), {
    author: 'Franz Kafka', lang: 'de', meta: { dedication: 'Für F.' }, config, ...opts,
  });
  const zip = await JSZip.loadAsync(buf);
  const read = (name) => zip.file(name)?.async('string') ?? Promise.resolve('');
  return {
    zip,
    doc: await read('word/document.xml'),
    styles: await read('word/styles.xml'),
    numbering: await read('word/numbering.xml'),
    headers: await Promise.all(zip.file(/word\/header\d*\.xml/).map(f => f.async('string'))),
  };
}

const paragraphs = (doc) => doc.match(/<w:p>[\s\S]*?<\/w:p>|<w:p [\s\S]*?<\/w:p>/g) || [];
const textOf = (p) => (p.match(/<w:t[^>]*>[^<]*/g) || []).map(s => s.replace(/<w:t[^>]*>/, '')).join('');
const isEmptyBreak = (p) => /w:pageBreakBefore/.test(p) && !/<w:r>|<w:r /.test(p);

// ── Buch-ID ──────────────────────────────────────────────────────────────────
test('Seitenbild wird eingebettet, wenn das Bundle book.id traegt (Form von loadContents)', async () => {
  const { zip } = await unzip('<p>Vor dem Bild.</p><img src="/content/page-image/7"><p>Danach.</p>');
  assert.ok(zip.file(/word\/media\//).length >= 1, 'kein Bild in word/media');
});

test('Querverweis-Kontext bekommt die Buch-ID: Tabellen-Nummer + Tabellenverzeichnis', async () => {
  const html = '<table data-bid="abcdef12"><caption>Zeugen</caption><tr><td>A</td></tr></table><p>Text.</p>';
  const { doc } = await unzip(html);
  assert.match(doc, /Tab\.?\s*1/);
  assert.ok(doc.includes('Tabellenverzeichnis'), 'Tabellenverzeichnis fehlt');
});

test('Export-Builder lesen die Buch-ID nie als book.book_id', () => {
  const dirs = [join(ROOT, 'lib', 'export-builders'), join(ROOT, 'lib', 'export-builders', 'epub')];
  const hits = [];
  for (const d of dirs) {
    // shared.js traegt bookIdOf selbst (liest dort beide Formen).
    for (const f of readdirSync(d).filter(n => n.endsWith('.js') && n !== 'shared.js')) {
      const src = readFileSync(join(d, f), 'utf8');
      if (/book\??\.book_id/.test(src)) hits.push(f);
    }
  }
  assert.deepEqual(hits, [], `book.book_id gelesen in: ${hits.join(', ')} — bookIdOf() aus shared.js nehmen`);
});

// ── Verzeichnisse ────────────────────────────────────────────────────────────
test('Tabellenverzeichnis erscheint auch ohne Quellenverzeichnis, auf eigener Seite als Heading 1', async () => {
  const html = '<table data-bid="abcdef12"><caption>Zeugen</caption><tr><td>A</td></tr></table>';
  const { doc } = await unzip(html, { opts: { bibliography: null } });
  const head = paragraphs(doc).find(p => textOf(p) === 'Tabellenverzeichnis');
  assert.ok(head, 'Ueberschrift fehlt');
  assert.match(head, /w:pStyle w:val="Heading1"/);
  assert.match(head, /w:pageBreakBefore/);
});

test('Tabellenverzeichnis nicht beim Kapitel-Export', async () => {
  const html = '<table data-bid="abcdef12"><caption>Zeugen</caption><tr><td>A</td></tr></table>';
  const { doc } = await unzip(html, { bundle: bundleWith(html, { scope: 'chapter' }), opts: { scope: 'chapter' } });
  assert.equal(doc.includes('Tabellenverzeichnis'), false);
});

test('Leseprobe: Titelseite ja, Widmung/Verzeichnisse nein (lib/leseprobe.js)', async () => {
  const { leseprobeDocxConfig } = require('../../lib/leseprobe.js');
  const { validateConfig } = require('../../lib/docx-export-defaults.js');
  const html = '<table data-bid="abcdef12"><caption>Zeugen</caption><tr><td>A</td></tr></table>';
  const config = leseprobeDocxConfig(validateConfig({
    title: { mode: 'generated' }, frontmatter: { dedication: true }, toc: { mode: 'field' },
  }));
  const { doc } = await unzip(html, { config, opts: { scope: 'leseprobe' } });
  const texts = paragraphs(doc).map(textOf);
  assert.ok(texts.includes('Der Process'), 'Titelseite fehlt');
  assert.equal(texts.includes('Für F.'), false, 'Widmung gehört nicht in die Leseprobe');
  assert.equal(doc.includes('TOCHeading'), false, 'kein Inhaltsverzeichnis');
  assert.equal(doc.includes('Tabellenverzeichnis'), false, 'kein Tabellenverzeichnis');
});

// ── Seitenumbrueche ──────────────────────────────────────────────────────────
test('Titelseite + Widmung + Verzeichnis: kein leerer Umbruch-Absatz, Verzeichnis auf eigener Seite', async () => {
  const { doc } = await unzip('<p>Text.</p>', {
    config: { title: { mode: 'generated' }, frontmatter: { dedication: true }, toc: { mode: 'field' } },
  });
  const ps = paragraphs(doc);
  assert.deepEqual(ps.filter(isEmptyBreak), [], 'leerer Absatz traegt einen Seitenumbruch');
  const ded = ps.find(p => textOf(p) === 'Für F.');
  const idx = ps.indexOf(ded);
  // Die Widmung beginnt auf neuer Seite (Umbruch am ersten Absatz ihrer Seite).
  assert.ok(ps.slice(0, idx + 1).some((p, i) => i > 0 && /w:pageBreakBefore/.test(p)));
  const tocHead = ps.find(p => /w:pStyle w:val="TOCHeading"/.test(p));
  assert.ok(tocHead, 'Verzeichnis-Ueberschrift ohne eigenen Style');
  assert.match(tocHead, /w:pageBreakBefore/);
});

test('Ohne Titelseite: erste Matter-Seite erzeugt keine Leerseite vorne', async () => {
  const { doc } = await unzip('<p>Text.</p>', {
    config: { title: { mode: 'none' }, frontmatter: { dedication: true } },
  });
  const first = paragraphs(doc).find(p => textOf(p) || /w:pageBreakBefore/.test(p));
  assert.equal(/w:pageBreakBefore/.test(first), false, 'erster Absatz bricht die Seite um');
});

test('Erstes Kapitel nach Verzeichnis beginnt nicht mit einem Leerabsatz', async () => {
  const { doc } = await unzip('<p>Text.</p>', { config: { title: { mode: 'none' }, toc: { mode: 'static' } } });
  const ps = paragraphs(doc);
  const ch = ps.findIndex(p => textOf(p) === 'Verhaftung' && /Heading1/.test(p));
  assert.ok(ch > 0);
  assert.match(ps[ch], /w:pageBreakBefore/);
  assert.equal(textOf(ps[ch - 1]) === '' && !/w:sdt/.test(ps[ch - 1]), false, 'Leerabsatz vor dem Kapitel');
});

test('Verzeichnis-Ueberschrift steht nicht im TOC-Feld (eigener Style, kein Heading 1)', async () => {
  const { doc, styles } = await unzip('<p>Text.</p>', { config: { toc: { mode: 'field' } } });
  assert.ok(styles.includes('w:styleId="TOCHeading"'));
  const head = paragraphs(doc).find(p => textOf(p) === 'Inhalt');
  assert.ok(head);
  assert.equal(/Heading1/.test(head), false);
});

test('Leerseite (hr.blankpage) erzeugt eine echte leere Seite', async () => {
  const { doc } = await unzip('<p>Vor.</p><hr class="blankpage"><p>Nach.</p>');
  const ps = paragraphs(doc);
  const i = ps.findIndex(p => textOf(p) === 'Nach.');
  // Leerer Absatz auf eigener Seite (die Leerseite), danach der Folgetext auf
  // der naechsten Seite.
  assert.ok(isEmptyBreak(ps[i - 1]), 'keine Leerseite vor dem Folgetext');
  assert.equal(textOf(ps[i - 2]), 'Vor.');
  assert.match(ps[i], /w:pageBreakBefore/);
});

// ── Titelseite / Kopfzeile ───────────────────────────────────────────────────
test('Wortzahl im Format der Buchsprache', async () => {
  const words = Array.from({ length: 1300 }, () => 'Wort').join(' ');
  const en = await unzip(`<p>${words}</p>`, { opts: { lang: 'en' }, config: { title: { mode: 'generated', wordCount: true } } });
  assert.ok(en.doc.includes('approx. 1,300 words'), 'englisches Tausender-Format fehlt');
});

test('Deutsche Titelseite zählt Normseiten und Zeichen statt Wörter', async () => {
  // 3000 × «Wort » = 15'000 Zeichen = 10 Normseiten (lib/normseite.js).
  const words = Array.from({ length: 3000 }, () => 'Wort').join(' ');
  const de = await unzip(`<p>${words}</p>`, { opts: { lang: 'de', region: 'CH' }, config: { title: { mode: 'generated', wordCount: true } } });
  assert.ok(de.doc.includes('ca. 10 Normseiten (15&apos;000 Zeichen)'), 'Normseiten-Zeile fehlt');
  assert.equal(de.doc.includes('Wörter'), false, 'deutsche Titelseite zählt noch Wörter');
});

test('Titelseite trägt den Kontaktblock oben links, abschaltbar', async () => {
  const contact = { name: 'Cora Muster', address: 'Gasse 1\n8000 Zürich', email: 'cora@example.org', phone: '', website: '' };
  const on = await unzip('<p>Text.</p>', { opts: { author: 'C. M.', contact }, config: { title: { mode: 'generated', contact: true } } });
  for (const line of ['Cora Muster', 'Gasse 1', '8000 Zürich', 'cora@example.org']) {
    assert.ok(on.doc.includes(line), `Kontaktzeile fehlt: ${line}`);
  }
  assert.ok(on.doc.indexOf('Cora Muster') < on.doc.indexOf('w:val="Title"'), 'Kontakt steht nicht vor dem Titel');
  const off = await unzip('<p>Text.</p>', { opts: { contact }, config: { title: { mode: 'generated', contact: false } } });
  assert.equal(off.doc.includes('Gasse 1'), false, 'Kontakt trotz abgeschaltetem Schalter');
  // Ohne gepflegte Kontaktdaten kein Block — auch nicht der Autorname allein.
  const empty = await unzip('<p>Text.</p>', { opts: { author: 'C. M.', contact: {} }, config: { title: { mode: 'generated', contact: true } } });
  assert.ok(empty.doc.indexOf('w:val="Title"') < empty.doc.indexOf('C. M.'), 'Block ohne Kontaktdaten');
});

test('Manuskript-Kopfzeile ohne Autor beginnt nicht mit « / »', async () => {
  const { headers } = await unzip('<p>Text.</p>', {
    opts: { author: '' }, config: { header: { mode: 'manuscript', pageNumber: 'headerRight' } },
  });
  const text = headers.map(h => (h.match(/<w:t[^>]*>[^<]*/g) || []).map(s => s.replace(/<w:t[^>]*>/, '')).join('')).join('|');
  assert.equal(/(^|\|)\s*\//.test(text), false, `Kopfzeile: ${text}`);
  assert.ok(text.includes('Process'));
});

// ── Listen ───────────────────────────────────────────────────────────────────
test('Listen sind echte Word-Listen mit Ebenen', async () => {
  const { doc, numbering } = await unzip('<ul><li>a<ul><li>b</li></ul></li></ul><ol start="3"><li>c</li></ol>');
  assert.ok(numbering.includes('w:abstractNum'), 'keine numbering.xml-Definition');
  const pa = paragraphs(doc).find(p => textOf(p) === 'a');
  const pb = paragraphs(doc).find(p => textOf(p) === 'b');
  const pc = paragraphs(doc).find(p => textOf(p) === 'c');
  assert.match(pa, /<w:numPr><w:ilvl w:val="0"\/>/);
  assert.match(pb, /<w:numPr><w:ilvl w:val="1"\/>/);
  assert.match(pc, /<w:numPr>/);
  assert.equal(/•/.test(textOf(pa)), false, 'Text-Praefix statt Word-Liste');
  // Startwert der nummerierten Liste
  assert.match(numbering, /w:start w:val="3"/);
});

// ── Tabellen-Profil ──────────────────────────────────────────────────────────
test('validateConfig behaelt den Tabellen-Block', () => {
  const c = validateConfig({ table: { borders: 'none', zebra: true, captionPosition: 'above', bogus: 1 } });
  assert.equal(c.table.borders, 'none');
  assert.equal(c.table.zebra, true);
  assert.equal(c.table.captionPosition, 'above');
  assert.equal('bogus' in c.table, false);
});

test('Tabellen-Profil wirkt: Beschriftung oben', async () => {
  const html = '<table data-bid="abcdef12"><caption>Zeugen</caption><tr><td>Zelle</td></tr></table>';
  const { doc } = await unzip(html, { config: { table: { captionPosition: 'above' } } });
  assert.ok(doc.indexOf('Zeugen') < doc.indexOf('Zelle'), 'Beschriftung steht nicht ueber der Tabelle');
});

// ── Bilder ───────────────────────────────────────────────────────────────────
test('WebP-Bild wird als PNG eingebettet, nicht als JPG-Etikett mit WebP-Bytes', async () => {
  const src = `data:image/webp;base64,${webp.toString('base64')}`;
  const { zip } = await unzip(`<p>x</p><img src="${src}">`);
  const media = zip.file(/word\/media\//);
  assert.equal(media.length, 1);
  assert.match(media[0].name, /\.png$/);
  const bytes = await media[0].async('nodebuffer');
  assert.equal(bytes.subarray(1, 4).toString('latin1'), 'PNG');
});

test('Hohes Bild wird auf die Satzspiegelhoehe begrenzt', async () => {
  const tall = await sharp({ create: { width: 100, height: 5000, channels: 3, background: '#00c' } }).png().toBuffer();
  const { doc } = await unzip(`<img src="data:image/png;base64,${tall.toString('base64')}">`);
  const cy = Number((doc.match(/<wp:extent cx="\d+" cy="(\d+)"/) || [])[1]);
  // A4 297 mm minus 2×25 mm Rand = 247 mm = 8 892 000 EMU
  assert.ok(cy > 0 && cy <= 247 * 36000, `Bildhoehe ${cy} EMU ueber dem Satzspiegel`);
});
