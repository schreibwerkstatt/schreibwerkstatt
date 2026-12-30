// Abbildungs- und Tabellenverzeichnis in den echten Exporten: wann es
// erscheint, was ein Eintrag traegt und wohin er fuehrt. Die reine Listenlogik
// steht in anchor-directory.test.mjs, die Nummern in xref-render.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useTmpDb } from './_helpers/tmp-db.js';

useTmpDb('anchor-dir-export');
const require = createRequire(import.meta.url);
const schema = require('../../db/schema.js');
const { buildHtml } = require('../../lib/export-builders/html.js');
const { buildMd } = require('../../lib/export-builders/md.js');
const { buildTxt } = require('../../lib/export-builders/txt.js');
const { buildDocx } = require('../../lib/export-builders/docx.js');
const { buildEpub } = require('../../lib/export-builders/epub/build.js');
const { renderPdfBuffer } = require('../../lib/pdf-render.js');
const { defaultConfig } = require('../../lib/pdf-export-defaults.js');
const { buildEndnotes } = require('../../lib/endnotes.js');
const { buildXrefContext, applyXrefsInGroups } = require('../../lib/xref-render.js');
const JSZip = require('jszip');
const sharp = require('sharp');

const BOOK = 940;
schema.upsertBookByName(BOOK, 'Verzeichnis-Export');
schema.db.prepare(`INSERT INTO chapters (chapter_id, book_id, chapter_name, position)
                   VALUES (7400, ${BOOK}, 'Anfang', 0)`).run();
schema.setBookXrefSettings(BOOK, { figure_numbering: 1, table_numbering: 1 });

const PNG = `data:image/png;base64,${(await sharp({ create: { width: 60, height: 30, channels: 3, background: '#888' } }).png().toBuffer()).toString('base64')}`;
const A = 'aaaaaaaaaaaaaaaa', B = 'bbbbbbbbbbbbbbbb', C = 'cccccccccccccccc';
const FIG = (bid, cap, src = PNG) => `<figure data-bid="${bid}"><img src="${src}" alt="">${cap == null ? '' : `<figcaption>${cap}</figcaption>`}</figure>`;
const TBL = (bid, cap) => `<table data-bid="${bid}">${cap == null ? '' : `<caption>${cap}</caption>`}<tbody><tr><td>1</td></tr></tbody></table>`;
const CITE = '<span class="cite" data-src="5">(alt)</span>';

const groups = (html) => [{
  chapterId: 7400,
  chapter: { id: 7400, name: 'Anfang', chapter_name: 'Anfang', parent_chapter_id: null },
  pages: [{ p: { id: 1, name: 'S1' }, pd: { html: `<p>Text davor.</p>${html}` } }],
}];
const bundle = (html, scope = 'book') => ({ scope, book: { id: BOOK, name: 'Probe' }, chapter: groups('')[0].chapter, groups: groups(html) });
const SRC = { id: 5, csl_type: 'book', title: 'Werk', authors: [{ family: 'Meier', given: 'A' }], year: '2001' };
const bib = (notesMode) => ({
  enabled: false, title: 'Quellen', entries: [], style: 'apa7', lang: 'de', notesMode,
  suffixes: new Map(), numbers: new Map(), sourcesById: new Map([[5, SRC]]),
});

async function zipText(buf, re) {
  const zip = await JSZip.loadAsync(buf);
  let out = '';
  for (const n of Object.keys(zip.files)) if (re.test(n)) out += await zip.file(n).async('string');
  return out;
}
const BUILD = {
  html: async (b, o) => String(await buildHtml(b, o)),
  md: async (b, o) => String(await buildMd(b, o)),
  txt: async (b, o) => String(await buildTxt(b, o)),
  epub: async (b, o) => zipText(await buildEpub(b, o), /\.xhtml$/),
  docx: async (b, o) => zipText(await buildDocx(b, o), /word\/document\.xml$/),
};

for (const [fmt, build] of Object.entries(BUILD)) {
  test(`${fmt}: Verzeichnisse erscheinen ohne Quellenverzeichnis, aber nur beim ganzen Buch`, async () => {
    const html = FIG(A, 'Der Kaefer') + TBL(B, 'Umsatz');
    const book = await build(bundle(html), { lang: 'de' });
    assert.ok(book.includes('Abbildungsverzeichnis'));
    assert.ok(book.includes('Tabellenverzeichnis'));
    const chapter = await build(bundle(html, 'chapter'), { lang: 'de' });
    assert.ok(!chapter.includes('Abbildungsverzeichnis'), 'ein Kapitel hat keinen eigenen Apparat');
  });
}

test('ohne Legende keine Nummer, kein Eintrag, keine Luecke', async () => {
  const g = groups(FIG(A, 'Erste') + FIG(B, null) + FIG('dddddddddddddddd', ' ') + FIG(C, 'Zweite') + TBL('eeeeeeeeeeeeeeee', null));
  const ctx = await buildXrefContext({ bookId: BOOK, groups: g });
  assert.equal(ctx.figure.get(A).number, '1.1');
  assert.equal(ctx.figure.get(B).number, null);
  assert.equal(ctx.figure.get('dddddddddddddddd').number, null);
  assert.equal(ctx.figure.get(C).number, '1.2');
  assert.equal(ctx.table.get('eeeeeeeeeeeeeeee').number, null);
});

test('Legende behaelt Auszeichnung und Fussnote; die Notenziffer fehlt im Verzeichnis', async () => {
  const noted = await buildEndnotes(groups(FIG(A, `H<sub>2</sub>O im <em>Glas</em>${CITE}`)), bib('footnotes'), { markerAttr: true });
  const ctx = await buildXrefContext({ bookId: BOOK, groups: noted.groups });
  assert.equal(ctx.figure.get(A).title, 'H2O im Glas');
  const out = (await applyXrefsInGroups(noted.groups, ctx)).groups[0].pages[0].pd.html;
  assert.match(out, /<figcaption>Abb\. 1\.1: H<sub>2<\/sub>O im <em>Glas<\/em>/);
  assert.match(out, /<sup data-fn="1">1<\/sup>/);
});

test('Legende in einem Absatz: Nummer steht im Absatz, nicht davor', async () => {
  const g = groups(FIG(A, '\n<p>Der Kaefer</p>'));
  const ctx = await buildXrefContext({ bookId: BOOK, groups: g });
  const out = (await applyXrefsInGroups(g, ctx)).groups[0].pages[0].pd.html;
  assert.match(out, /<p>Abb\. 1\.1: Der Kaefer<\/p>/);
});

test('Word: Fussnote in nummerierter Bild- und Tabellenlegende bleibt eine Fussnote', async () => {
  const doc = await BUILD.docx(bundle(FIG(A, `Kurve${CITE}`) + TBL(B, `Umsatz${CITE}`)), { lang: 'de', bibliography: bib('footnotes') });
  assert.equal((doc.match(/<w:footnoteReference /g) || []).length, 2);
});

test('Word: Eintrag holt die Seitenzahl ueber ein Feld auf das Lesezeichen der Legende', async () => {
  const doc = await BUILD.docx(bundle(FIG(A, 'Der Kaefer') + TBL(B, 'Umsatz')), { lang: 'de' });
  for (const bid of [A, B]) {
    const ref = doc.match(new RegExp(`PAGEREF (\\S*${bid})`));
    assert.ok(ref, `kein Seitenzahl-Feld fuer ${bid}`);
    assert.equal(doc.split(`w:name="${ref[1]}"`).length - 1, 1, 'genau ein Lesezeichen');
  }
});

test('HTML: Eintrag springt zur Abbildung und zur Tabelle', async () => {
  const html = await BUILD.html(bundle(FIG(A, 'Der Kaefer') + TBL(B, 'Umsatz').replace('<table', '<table id="alt"')), { lang: 'de' });
  const hrefs = [...html.matchAll(/class="anchor-dir__item"><a href="#([^"]+)"/g)].map(m => m[1]);
  assert.equal(hrefs.length, 2);
  for (const id of hrefs) assert.equal(html.split(` id="${id}"`).length - 1, 1, `Ziel ${id} fehlt`);
  assert.ok(hrefs.includes('alt'), 'eine vorhandene id bleibt und wird benutzt');
});

test('HTML: kopierte Abbildung — die id steht einmal, der Eintrag führt zur ersten', async () => {
  const html = await BUILD.html(bundle(FIG(A, 'Original') + FIG(A, 'Kopie').replace('<figure', '<figure id="kopie"')), { lang: 'de' });
  assert.equal(html.split(` id="anker-${A}"`).length - 1, 1);
  assert.match(html, new RegExp(`anchor-dir__item"><a href="#anker-${A}"`));
  const zwei = await BUILD.html(bundle(FIG(A, 'Original') + FIG(A, 'Kopie')), { lang: 'de' });
  assert.equal(zwei.split(` id="anker-${A}"`).length - 1, 1);
});

test('EPUB: Eintrag springt in die Datei der Abbildung', async () => {
  const zip = await JSZip.loadAsync(await buildEpub(bundle(FIG(A, 'Der Kaefer')), { lang: 'de' }));
  const dir = Object.keys(zip.files).find(n => n.endsWith('back_dir_figure.xhtml'));
  const m = (await zip.file(dir).async('string')).match(/href="([^"#]+)#([^"]+)"/);
  assert.ok(m, 'kein Link im Verzeichnis');
  const target = await zip.file(dir.replace('back_dir_figure.xhtml', m[1])).async('string');
  assert.ok(target.includes(`id="${m[2]}"`));
});

test('Markdown: Sonderzeichen der Legende sind im Verzeichnis maskiert', async () => {
  const md = await BUILD.md(bundle(FIG(A, 'Umsatz *A* 2_3')), { lang: 'de' });
  assert.match(md, /- \*\*Abb\. 1\.1\*\* Umsatz \\\*A\\\* 2\\_3/);
});

async function pdf(html, patch = () => {}) {
  const config = defaultConfig();
  config.cover.enabled = false;
  patch(config);
  const meta = {};
  const buf = await renderPdfBuffer({
    book: { book_id: BOOK, name: 'Probe', created_by: { name: 'X' }, created_at: '2026-01-01' },
    groups: groups(html), profile: { config }, coverBuf: null, token: null, scope: 'book', meta,
  });
  return { meta, raw: buf.toString('latin1') };
}

test('PDF: jeder Eintrag bekommt eine Seite — auch fehlendes Bild und gerahmtes Zitat', async () => {
  const { meta } = await pdf(FIG(A, 'Da') + FIG(B, 'Fehlt', '/content/page-image/999')
    + `<figure data-bid="${C}"><blockquote><p>Zitat</p></blockquote><figcaption>Gerahmt</figcaption></figure>`);
  assert.deepEqual(meta.anchorDir, { entries: 3, withoutPage: 0 });
});

test('PDF: Eintraege sind Sprungmarken, ausser im Druckstandard PDF/X', async () => {
  const { raw } = await pdf(FIG(A, 'Da') + TBL(B, 'Umsatz'), (c) => { c.toc.enabled = false; });
  assert.equal((raw.match(/\/S \/GoTo/g) || []).length, 2);
  const x = await pdf(FIG(A, 'Da'), (c) => { c.pdfa.standard = 'pdfx'; });
  assert.equal((x.raw.match(/\/S \/GoTo/g) || []).length, 0);
});

test('PDF: Inhaltsverzeichnis fuehrt zum Kapitel, auch ohne Seitenzahlen, nicht im PDF/X', async () => {
  const links = async patch => ((await pdf('', patch)).raw.match(/\/S \/GoTo/g) || []).length;
  assert.equal(await links(() => {}), 1);
  assert.equal(await links((c) => { c.toc.showPageNumbers = false; }), 1);
  assert.equal(await links((c) => { c.pdfa.standard = 'pdfx'; }), 0);
});

test('Word: eine Abbildung in einem Listenpunkt trägt ihr Lesezeichen', async () => {
  const bid = 'dddddddddddddddd';
  const buf = await buildDocx(bundle(`<ul><li><p>Punkt.</p><figure data-bid="${bid}"><blockquote><p>Gerahmt.</p></blockquote><figcaption>In der Liste</figcaption></figure></li></ul>`), { lang: 'de' });
  const xml = await zipText(buf, /word\/document\.xml$/);
  assert.match(xml, new RegExp(`w:bookmarkStart[^>]*_Abb_${bid}`), 'Lesezeichen für die Seitenzahl im Verzeichnis');
});

test('HTML-Export: die Dokumentsprache folgt dem Buch', async () => {
  const before = schema.getBookSettings;
  const html = async () => String(await buildHtml(bundle('<p>x</p>'), {}));
  assert.match(await html(), /<html lang="de">/);
  schema.getBookSettings = (...a) => ({ ...before(...a), language: 'en' });
  try { assert.match(await html(), /<html lang="en">/); } finally { schema.getBookSettings = before; }
});
