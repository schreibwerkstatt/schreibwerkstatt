// Seitenzahlen, Titel kapitelloser Abschnitte, Umbrüche als Absätze und die
// Befunde «doppelte Nummer» / «leeres Kapitel» — geprüft am gerenderten PDF
// (Textpositionen via unpdf) bzw. am reinen Rechenpass.

import { test } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { useTmpDb } from './_helpers/tmp-db.js';

useTmpDb('pdf-pagemodel-numbers');
await import('../../db/schema.js');

const require = createRequire(import.meta.url);
const { renderPdfBuffer } = require('../../lib/pdf-render/index.js');
const { defaultConfig, validateConfig } = require('../../lib/pdf-export-defaults.js');
const { computePageNumbers } = require('../../lib/pdf-render/page-numbers.js');

const WORDS = 'Es war einmal ein Koenig der hatte drei Toechter und einen sehr grossen Garten hinter dem Schloss'.split(' ');
const text = (n, seed = 1) => Array.from({ length: n }, (_, i) => WORDS[(i * 7 + seed) % WORDS.length]).join(' ') + '.';

function cfgBase() {
  const c = defaultConfig();
  c.cover.enabled = false;
  c.toc.enabled = false;
  c.pdfa.enabled = false;
  c.pdfa.standard = 'none';
  c.toc.startOnRecto = false;
  c.chapter.firstChapterOnRecto = false;
  c.extras.dedicationOnRecto = false;
  c.extras.imprintOnVerso = false;
  c.print.padToEvenPages = false;
  c.layout.headerCenter = '';
  c.layout.footerCenter = 'S{page}';
  c.layout.showFooterOnChapterStart = true;
  return c;
}
async function pageItems(buf) {
  const { getDocumentProxy } = await import('unpdf');
  const doc = await getDocumentProxy(new Uint8Array(buf));
  const out = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const tc = await (await doc.getPage(p)).getTextContent();
    out.push(tc.items.filter(i => i.str && i.str.trim()).map(i => ({ s: i.str, x: i.transform[4], y: i.transform[5] })));
  }
  return out;
}
const footerOf = (items) => items.filter(it => /^S[\divx]*$/.test(it.s)).map(it => it.s);
const pageOf = (pages, s) => pages.findIndex(items => items.some(it => it.s === s));
const book = { id: 1, name: 'Satzbuch' };
const render = (cfg, groups, extra = {}) =>
  renderPdfBuffer({ book, groups, profile: { config: cfg }, coverBuf: null, scope: 'book', meta: {}, ...extra });
const chap = (id, name, html = `<p>${text(20)}</p>`, parent = null) =>
  ({ chapter: { id, name, parent_chapter_id: parent }, pages: [{ p: { id: id * 10, name }, pd: { html } }] });
const loose = (id, name, html = `<p>${text(20)}</p>`, extra = {}) =>
  ({ chapter: null, pages: [{ p: { id, name, ...extra }, pd: { html } }] });

// ── Ungerade Zahlen stehen rechts ────────────────────────────────────────────

test('Seitenzahl: Leerseiten verbrauchen eine Zahl, zeigen sie aber nicht', async () => {
  const cfg = cfgBase();
  cfg.chapter.firstChapterOnRecto = true;
  cfg.chapter.breakBefore = 'right-page';
  const pages = await pageItems(await render(cfg, [chap(1, 'A'), chap(2, 'B'), chap(3, 'C')]));
  for (const [name, n] of [['A', 1], ['B', 3], ['C', 5]]) {
    const i = pageOf(pages, name);
    assert.equal(i % 2, 0, `${name} steht rechts`);
    assert.deepEqual(footerOf(pages[i]), [`S${n}`], `${name} trägt eine ungerade Zahl`);
  }
  assert.deepEqual(pages[pageOf(pages, 'A') + 1], [], 'Leerseite bleibt leer');
});

test('Seitenzahl: Leerseiten eines aus der Zählung genommenen Kapitels zählen nicht, {pages} endet an der letzten Zahl', () => {
  const chapterFirstPage = [
    { pageIdx: 0, title: 'Vorspann', skipPageCounter: true, depth: 1, opensPage: true, atTop: true, seq: 0 },
    { pageIdx: 2, title: 'Eins', skipPageCounter: false, depth: 1, opensPage: true, atTop: true, seq: 1 },
  ];
  const { pageNumByIdx, totalBodyPages } = computePageNumbers({
    layout: { pageCountMode: 'body', pageNumberStart: 1 }, range: { start: 0, count: 6 }, bodyStartPageIdx: 0,
    chapterFirstPage, pageTitleFirstPage: [], blankPageIdxs: new Set([1, 3, 5]), skipPageIdSet: new Set(),
  });
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(i => pageNumByIdx.get(i)), [null, null, 1, null, 3, null]);
  assert.equal(totalBodyPages, 3, 'Leerseite am Schluss treibt {pages} nicht hoch');
});

test('Titelei: leere Rückseiten verbrauchen eine römische Zahl', async () => {
  const cfg = cfgBase();
  cfg.layout.frontMatterNumbering = 'roman';
  cfg.extras.dedication = 'Für alle';
  cfg.extras.dedicationOnRecto = true;
  const pages = await pageItems(await render(cfg, [chap(1, 'A')]));
  const ded = pageOf(pages, 'Für alle');
  assert.equal(ded, 2, 'Widmung auf der dritten Seite, rechts');
  assert.deepEqual(footerOf(pages[ded]), ['Siii']);
});

// ── Abschnitt ohne Kapitel trägt seinen Titel ────────────────────────────────

test('Abschnitt ohne Kapitel: Titel steht gross über dem Text, erster Absatz ohne Einzug', async () => {
  const cfg = cfgBase();
  cfg.font.body.firstLineIndentMm = 6;
  cfg.layout.headerCenter = 'K:{chapter}';
  const long = `<p>${text(40)}</p>`.repeat(14);
  const pages = await pageItems(await render(cfg, [chap(1, 'A'), loose(9, 'Nachwort', long)]));
  const i = pageOf(pages, 'Nachwort');
  assert.ok(i > 0, 'Titel gedruckt');
  const title = pages[i].find(it => it.s === 'Nachwort');
  const body = pages[i].filter(it => it.y < title.y && !/^S\d/.test(it.s));
  const left = Math.min(...body.map(it => it.x));
  assert.ok(Math.abs(body[0].x - left) < 0.5, 'erster Absatz ohne Einzug');
  assert.ok(pages[i + 1].some(it => it.s === 'K:Nachwort'), 'Kolumnentitel nennt den Abschnitt, nicht das Kapitel davor');
});

test('Abschnitt ohne Kapitel: kein zweiter Titel bei eigener Überschrift, Beitragskopf oder Einzel-Export', async () => {
  const count = (pages, s) => pages.flat().filter(it => it.s === s).length;
  const own = await pageItems(await render(cfgBase(), [loose(9, 'Vorwort', `<h2>Zum Geleit</h2><p>${text(20)}</p>`)]));
  assert.equal(count(own, 'Vorwort'), 0);
  assert.equal(count(own, 'Zum Geleit'), 1);
  const head = await pageItems(await render(cfgBase(), [loose(9, 'Ordnungsname', undefined, { hl: { titel: 'Schlagzeile' } })]));
  assert.equal(count(head, 'Schlagzeile'), 1);
  const g = [loose(9, 'Einzeln')];
  const single = await pageItems(await render(cfgBase(), g, { scope: 'page', page: g[0].pages[0].p }));
  assert.equal(count(single, 'Einzeln'), 1, 'nur auf der Titelseite');
});

// ── Umbrüche als Absätze ─────────────────────────────────────────────────────

test('breaksAsParagraphs: Zeile nach <br> wird ein eingezogener Absatz, sonst nicht', async () => {
  const lines = async (on) => {
    const cfg = cfgBase();
    cfg.font.body.firstLineIndentMm = 6;
    cfg.font.body.paragraphGap = 0;
    cfg.layout.breaksAsParagraphs = on;
    const html = '<p>Alpha eins.<br>Beta zwei.<br>Gamma drei.</p><blockquote><p>Zitat a.<br>Zitat b.</p></blockquote>';
    const pages = await pageItems(await render(cfg, [chap(1, 'A', html)]));
    const items = pages[pageOf(pages, 'A')];
    const x = (re) => items.find(it => re.test(it.s)).x;
    return { a: x(/^Alpha/), b: x(/^Beta/), g: x(/^Gamma/), qa: x(/^Zitat a/), qb: x(/^Zitat b/) };
  };
  const off = await lines(false);
  assert.ok(Math.abs(off.a - off.b) < 0.5);
  const on = await lines(true);
  assert.ok(on.b - on.a > 15 && on.g - on.a > 15, JSON.stringify(on));
  assert.equal(on.qb - on.qa, off.qb - off.qa, 'Zitat unverändert');
  assert.equal(validateConfig({}).layout.breaksAsParagraphs, false);
  assert.equal(validateConfig({ layout: { breaksAsParagraphs: true } }).layout.breaksAsParagraphs, true);
});

// ── Befunde ──────────────────────────────────────────────────────────────────

test('Befund «doppelte Nummer»: nur nummerierte Kapitel, deren Titel schon eine trägt', async () => {
  const groups = () => ['Kapitel 1', 'Chapter Two', '3. Der Brief', 'IV. Heimkehr', '5',
    'Kapitel der Angst', '1984 war alles anders', '100 Tage', 'Civil', 'Zweites Kapitel'].map((n, i) => chap(i + 1, n));
  const cfg = cfgBase();
  cfg.chapter.numbering = 'arabic';
  cfg.chapter.unnumberedChapterIds = [3];
  const meta = {};
  await render(cfg, groups(), { meta });
  assert.deepEqual(meta.doubleNumbered, ['Kapitel 1', 'Chapter Two', 'IV. Heimkehr', '5', 'Zweites Kapitel']);
  cfg.chapter.numbering = 'none';
  const off = {};
  await render(cfg, groups(), { meta: off });
  assert.deepEqual(off.doubleNumbered, []);
});

test('Befund «leeres Kapitel»: Titelseite ohne Text, nicht bei Unterkapiteln oder Bild', async () => {
  const meta = {};
  await render(cfgBase(), [
    chap(1, 'Leer', '<p data-bid="0123456789abcdef"></p>'),
    { chapter: { id: 2, name: 'Teil', parent_chapter_id: null }, pages: [] },
    chap(3, 'Darin', undefined, 2),
    chap(4, 'Nbsp', '<p>&nbsp;<br></p>'),
    chap(5, 'Tabelle', '<table><tr><td>x</td></tr></table>'),
    chap(6, 'Bild', '<p><img src="data:image/png;base64,iVBORw0KGgo="></p>'),
  ], { meta });
  assert.deepEqual(meta.emptyChapters, ['Leer', 'Nbsp']);
});
