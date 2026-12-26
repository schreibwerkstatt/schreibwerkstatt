// Seitenmodell des PDF-Renderers: welche Seite entsteht, welche ist leer, wem
// gehört eine Seite (Zähler-Skip, {chapter}/{pageTitle}), und dass die
// Stempel-Pässe nur zeichnen, was sie auch beschriften.
//
// Geprüft am gerenderten PDF (Textpositionen via unpdf) oder an den reinen
// Rechenpässen — nie an Pixeln.

import { test } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { useTmpDb } from './_helpers/tmp-db.js';

useTmpDb('pdf-pagemodel');
await import('../../db/schema.js');

const require = createRequire(import.meta.url);
const PDFDocument = require('pdfkit');
const { renderPdfBuffer } = require('../../lib/pdf-render/index.js');
const { defaultConfig } = require('../../lib/pdf-export-defaults.js');
const { computePageNumbers, bodyPageStates } = require('../../lib/pdf-render/page-numbers.js');
const { _replaceTokens } = require('../../lib/pdf-render/chrome.js');
const { _renderToc } = require('../../lib/pdf-render/pages.js');
const { stampTocPageNumbers } = require('../../lib/pdf-render/stamp.js');
const { renderAnchorDirectories, stampAnchorDirPageNumbers } = require('../../lib/pdf-render/anchor-dir.js');
const { MM_TO_PT } = require('../../lib/pdf-render/layout.js');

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
  c.layout.headerLeft = '';
  c.layout.headerRight = '';
  c.layout.footerLeft = '';
  c.layout.footerRight = '';
  c.layout.footerCenter = 'S{page}';
  c.layout.showFooterOnChapterStart = true;
  c.layout.pageCountMode = 'body';
  return c;
}

async function pageItems(buf) {
  const { getDocumentProxy } = await import('unpdf');
  const doc = await getDocumentProxy(new Uint8Array(buf));
  const out = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    out.push(tc.items.filter(i => i.str && i.str.trim()).map(i => ({ s: i.str, x: i.transform[4], y: i.transform[5] })));
  }
  return out;
}
const footerOf = (items) => items.filter(it => /^S\d*$/.test(it.s)).map(it => it.s);
const onlyFooter = (items) => items.length > 0 && items.every(it => /^S\d*$/.test(it.s));

const book = { id: 1, name: 'Satzbuch' };
const render = (cfg, groups, extra = {}) =>
  renderPdfBuffer({ book, groups, profile: { config: cfg }, coverBuf: null, scope: 'book', meta: {}, ...extra });

// ── 1. «Leere Seite nach Kapitelende» nur am Ende eines Hauptkapitels ────────

test('blankPageAfter: Leerseite nur hinter dem Hauptkapitel, nicht vor dessen Unterkapitel', async () => {
  const cfg = cfgBase();
  cfg.chapter.blankPageAfter = true;
  cfg.chapter.breakBeforeSubchapter = false;
  const groups = [
    { chapter: { id: 1, name: 'Haupt', parent_chapter_id: null }, pages: [{ p: { id: 1, name: 'Haupt' }, pd: { html: `<p>${text(30)}</p>` } }] },
    { chapter: { id: 2, name: 'Unterkapitel', parent_chapter_id: 1 }, pages: [{ p: { id: 2, name: 'Unterkapitel' }, pd: { html: `<p>UNTERTEXT ${text(20)}</p>` } }] },
    { chapter: { id: 3, name: 'Zweites', parent_chapter_id: null }, pages: [{ p: { id: 3, name: 'Zweites' }, pd: { html: `<p>ZWEITTEXT ${text(20)}</p>` } }] },
  ];
  const pages = await pageItems(await render(cfg, groups));
  const sub = pages.findIndex(items => items.some(it => it.s === 'Unterkapitel'));
  const main = pages.findIndex(items => items.some(it => it.s === 'Haupt'));
  assert.equal(sub, main, 'Unterkapitel folgt inline auf der Seite des Hauptkapitels');
  assert.deepEqual(footerOf(pages[sub]), ['S1'], 'Seite des Unterkapitels trägt ihre Seitenzahl');
  const second = pages.findIndex(items => items.some(it => it.s === 'Zweites'));
  assert.equal(second, sub + 2, 'genau eine Leerseite zwischen Haupt-Baum und nächstem Kapitel');
  assert.deepEqual(pages[sub + 1], [], 'Leerseite ohne Kopf-/Fusszeile');
  assert.deepEqual(footerOf(pages[second]), ['S3'], 'die Leerseite verbraucht eine Zahl');
});

// ── 2. Umbruch auf frischer Seite erzeugt keine nummerierte Leerseite ────────

test('Kapitel nach manuellem Seitenumbruch: keine leere nummerierte Seite', async () => {
  const cfg = cfgBase();
  const groups = [
    { chapter: { id: 1, name: 'A', parent_chapter_id: null }, pages: [{ p: { id: 1, name: 'A' }, pd: { html: `<p>${text(20)}</p><hr class="pagebreak">` } }] },
    { chapter: { id: 2, name: 'B', parent_chapter_id: null }, pages: [{ p: { id: 2, name: 'B' }, pd: { html: `<p>${text(20)}</p>` } }] },
  ];
  const pages = await pageItems(await render(cfg, groups));
  const bad = pages.map((it, i) => [i, it]).filter(([, it]) => onlyFooter(it));
  assert.deepEqual(bad.map(([i]) => i), [], 'keine Seite, die nur eine Seitenzahl trägt');
  const a = pages.findIndex(items => items.some(it => it.s === 'A'));
  const b = pages.findIndex(items => items.some(it => it.s === 'B'));
  assert.equal(b, a + 1);
});

test('Abschnitt mit eigenem Umbruch nach manuellem Seitenumbruch: keine leere nummerierte Seite', async () => {
  const cfg = cfgBase();
  cfg.chapter.pageStructure = 'nested';
  cfg.chapter.pageBreakBetweenPages = true;
  const groups = [
    { chapter: { id: 1, name: 'K', parent_chapter_id: null }, pages: [
      { p: { id: 1, name: 'Erster' }, pd: { html: `<p>${text(20)}</p><hr class="pagebreak">` } },
      { p: { id: 2, name: 'Zweiter' }, pd: { html: `<p>${text(20)}</p>` } },
    ] },
  ];
  const pages = await pageItems(await render(cfg, groups));
  assert.deepEqual(pages.map((it, i) => [i, it]).filter(([, it]) => onlyFooter(it)).map(([i]) => i), []);
});

test('right-page: Kapitel nach manuellem Umbruch auf frischer Verso-Seite → Leerseite ohne Nummer, Kapitel recto', async () => {
  const cfg = cfgBase();
  cfg.chapter.breakBefore = 'right-page';
  const groups = [
    // Titelseite = 0, A = 1 (verso), Umbruch → 2 (recto, frisch) → B passt dort.
    { chapter: { id: 1, name: 'A', parent_chapter_id: null }, pages: [{ p: { id: 1, name: 'A' }, pd: { html: `<p>${text(20)}</p><hr class="pagebreak"><p>${text(10)}</p><hr class="pagebreak">` } }] },
    { chapter: { id: 2, name: 'B', parent_chapter_id: null }, pages: [{ p: { id: 2, name: 'B' }, pd: { html: `<p>${text(20)}</p>` } }] },
  ];
  const pages = await pageItems(await render(cfg, groups));
  const b = pages.findIndex(items => items.some(it => it.s === 'B'));
  assert.equal(b % 2, 0, 'B beginnt recto');
  assert.deepEqual(pages.map((it, i) => [i, it]).filter(([, it]) => onlyFooter(it)).map(([i]) => i), []);
});

test('blankpage-Block und right-page-Leerseite tragen keine Seitenzahl/Kopfzeile', async () => {
  const cfg = cfgBase();
  cfg.layout.headerCenter = 'KOPFZEILE';
  cfg.layout.footerCenter = '{page}';
  cfg.layout.showHeaderOnChapterStart = true;
  cfg.chapter.breakBefore = 'right-page';
  const groups = [
    { chapter: { id: 1, name: 'A', parent_chapter_id: null }, pages: [{ p: { id: 1, name: 'A' }, pd: { html: '<p>Vorher.</p><hr class="blankpage"><p>Nachher.</p>' } }] },
    { chapter: { id: 2, name: 'B', parent_chapter_id: null }, pages: [{ p: { id: 2, name: 'B' }, pd: { html: '<p>Zweites Kapitel.</p>' } }] },
    // C faellt auf eine Verso-Seite → right-page schiebt eine Leerseite ein.
    { chapter: { id: 3, name: 'C', parent_chapter_id: null }, pages: [{ p: { id: 3, name: 'C' }, pd: { html: '<p>Drittes Kapitel.</p>' } }] },
  ];
  const pages = await pageItems(await render(cfg, groups));
  const empties = pages.map((items, i) => [i, items]).filter(([i, items]) => i > 0 && !items.some(it => /Vorher|Nachher|Zweites|Drittes|^[ABC]$|Satzbuch/.test(it.s)));
  assert.ok(empties.length >= 2, `erwartet: Leerseite des Blocks + right-page-Leerseite (${empties.length})`);
  for (const [i, items] of empties) {
    assert.deepEqual(items.map(it => it.s), [], `Seite ${i} muss ganz leer sein`);
  }
});

// ── 3./4. Backmatter mit Geometrie, jede Seite leer markiert ─────────────────

test('Backmatter: Autorenseite + Impressum hinten mit TrimBox und gespiegeltem Rand, alle Seiten ohne Nummer', async () => {
  const cfg = cfgBase();
  cfg.layout.mirrorMargins = true;
  cfg.layout.marginsMm = { top: 20, bottom: 20, left: 30, right: 12 };
  cfg.print.bleedMm = 3;
  cfg.extras.authorBio = Array.from({ length: 40 }, (_, i) => `BIO${i} ${text(40, i)}`).join('\n');
  cfg.extras.imprintPosition = 'back';
  cfg.extras.imprint = 'IMPRESSUMTEXT';
  const groups = [{ chapter: { id: 1, name: 'A', parent_chapter_id: null }, pages: [{ p: { id: 1, name: 'A' }, pd: { html: `<p>${text(20)}</p>` } }] }];
  const buf = await render(cfg, groups);
  const bin = buf.toString('binary');
  const nPages = (bin.match(/\/Type\s*\/Page(?!s)/g) || []).length;
  const nTrim = (bin.match(/\/TrimBox/g) || []).length;
  assert.equal(nTrim, nPages, 'jede Seite (auch Backmatter) trägt eine TrimBox');
  const pages = await pageItems(buf);
  const bioPages = pages.map((it, i) => [i, it]).filter(([, it]) => it.some(x => /^BIO\d+/.test(x.s)));
  assert.ok(bioPages.length >= 2, `Autorenseite läuft über (${bioPages.length})`);
  const bleed = 3 * MM_TO_PT;
  for (const [i, items] of bioPages) {
    assert.deepEqual(footerOf(items), [], `Autorenseite ${i} ohne Seitenzahl`);
    const xs = items.filter(x => /^BIO\d+/.test(x.s)).map(x => x.x);
    const exp = (i % 2 === 1 ? 12 : 30) * MM_TO_PT + bleed;
    for (const x of xs) assert.ok(Math.abs(x - exp) < 1, `Seite ${i}: x=${x.toFixed(1)} erwartet ${exp.toFixed(1)}`);
  }
  const imp = pages.findIndex(it => it.some(x => x.s.includes('IMPRESSUMTEXT')));
  assert.ok(imp > 0);
  assert.deepEqual(footerOf(pages[imp]), []);
});

// ── 5. Impressum vorne zählt nicht in der Titelei-Nummerierung ───────────────

test('Impressum vorne: keine Titelei-Nummer auf der Impressum-Seite', async () => {
  const cfg = cfgBase();
  cfg.layout.frontMatterNumbering = 'arabic';
  cfg.layout.frontMatterNumberFirstVisible = 1;
  cfg.layout.footerCenter = '{page}';
  cfg.extras.imprintPosition = 'front';
  cfg.extras.imprint = 'IMPRESSUMTEXT';
  cfg.extras.frontMatter = 'MOTTOTEXT';
  const groups = [{ chapter: { id: 1, name: 'A', parent_chapter_id: null }, pages: [{ p: { id: 1, name: 'A' }, pd: { html: `<p>${text(20)}</p>` } }] }];
  const pages = await pageItems(await render(cfg, groups));
  const imp = pages.findIndex(it => it.some(x => x.s.includes('IMPRESSUMTEXT')));
  assert.ok(imp > 0);
  assert.deepEqual(pages[imp].filter(x => /^\d+$/.test(x.s)).map(x => x.s), [], 'Impressum ohne Titelei-Nummer');
  const motto = pages.findIndex(it => it.some(x => x.s.includes('MOTTOTEXT')));
  // Titelseite = 1, Impressum (Rückseite) = 2 ohne sichtbare Zahl → Motto = 3, rechts.
  assert.deepEqual(pages[motto].filter(x => /^\d+$/.test(x.s)).map(x => x.s), ['3']);
});

// ── 6. save/restore pro Seite im Verzeichnis-Stempel ────────────────────────

function spyDoc() {
  const doc = new PDFDocument({ size: [300, 400], margin: 40, bufferPages: true, autoFirstPage: false });
  doc.on('data', () => {});
  for (const k of ['body', 'toc', 'toc-title']) doc.registerFont(k, 'Helvetica');
  const log = [];
  const cur = () => doc._pageBuffer.indexOf(doc.page);
  for (const m of ['save', 'restore']) {
    const orig = doc[m].bind(doc);
    doc[m] = (...a) => { log.push([m, cur()]); return orig(...a); };
  }
  let strokes = 0;
  const origStroke = doc.stroke.bind(doc);
  doc.stroke = (...a) => { strokes += 1; return origStroke(...a); };
  return { doc, log, strokes: () => strokes };
}
function assertPaired(log) {
  const stack = [];
  for (const [m, p] of log) {
    if (m === 'save') stack.push(p);
    else assert.equal(stack.pop(), p, 'restore auf derselben Seite wie sein save');
  }
  assert.equal(stack.length, 0);
}

const font = { toc: { sizePt: 11 }, tocTitle: { sizePt: 16 }, body: { sizePt: 11 } };

test('Abbildungsverzeichnis-Stempel: save/restore paarweise auf derselben Seite', () => {
  const { doc, log } = spyDoc();
  const entries = Array.from({ length: 40 }, (_, i) => ({ label: `Abb. ${i + 1}`, title: `Bild ${i}`, bid: `b${i}` }));
  const plan = [{ kind: 'figure', title: 'Abbildungen', entries }];
  const toc = { showPageNumbers: true, leader: 'dots', pageNumReserveMm: 14 };
  const positions = renderAnchorDirectories(doc, plan, toc, font);
  assert.ok(new Set(positions[0].map(p => p.dirPageIdx)).size >= 2, 'Verzeichnis läuft über mehrere Seiten');
  // Stempel startet auf einer anderen Seite als der, auf der er endet.
  doc.switchToPage(0);
  log.length = 0;
  const anchorPages = new Map(entries.map(e => [e.bid, 0]));
  stampAnchorDirPageNumbers(doc, { plan, positions, anchorPages, pageNumByIdx: new Map([[0, 7]]), toc, config: { font } });
  assert.ok(log.length > 0);
  assertPaired(log);
  const saved = new Set(log.filter(([m]) => m === 'save').map(([, p]) => p));
  for (const p of new Set(positions[0].map(x => x.dirPageIdx))) assert.ok(saved.has(p), `Seite ${p} mit eigenem save/restore`);
});

// ── 7. Tokens: Titel mit $-Mustern bleiben wörtlich ──────────────────────────

test('_replaceTokens: $$, $& und $1 im Titel werden nicht als Ersetzungsmuster gelesen', () => {
  assert.equal(_replaceTokens('{chapter}', { chapter: 'Mehr $$ verdienen' }), 'Mehr $$ verdienen');
  assert.equal(_replaceTokens('{title} – {pageTitle}', { title: 'A $& B', pageTitle: "x $' y $1" }), "A $& B – x $' y $1");
  assert.equal(_replaceTokens('{author}', { author: '$`' }), '$`');
});

// ── 8. Eine Seite gehört dem Eintrag an ihrem Kopf ───────────────────────────

const layout = { pageCountMode: 'body', pageNumberStart: 1 };
const range = { start: 0, count: 10 };

test('Zähler-Skip: Unterkapitel mit Skip mitten auf der Seite nimmt dieser Seite die Nummer nicht', () => {
  const chapterFirstPage = [
    { pageIdx: 1, title: 'A', skipPageCounter: false, depth: 1, opensPage: true, atTop: true, seq: 0 },
    { pageIdx: 3, title: 'A.1', skipPageCounter: true, depth: 2, opensPage: false, atTop: false, seq: 1 },
    { pageIdx: 5, title: 'A.2', skipPageCounter: false, depth: 2, opensPage: false, atTop: false, seq: 2 },
  ];
  const { pageNumByIdx } = computePageNumbers({
    layout, range, bodyStartPageIdx: 1, chapterFirstPage, pageTitleFirstPage: [], blankPageIdxs: new Set(), skipPageIdSet: new Set(),
  });
  assert.equal(pageNumByIdx.get(3), 3, 'Seite, auf der A.1 erst mitten beginnt, bleibt gezählt');
  assert.equal(pageNumByIdx.get(4), null, 'ganz in A.1');
  assert.equal(pageNumByIdx.get(5), null, 'Kopf der Seite gehört noch A.1, auch wenn A.2 dort beginnt');
  assert.equal(pageNumByIdx.get(6), 4);
});

test('Seitentitel: wird an der Kapitelgrenze zurückgesetzt, auch für {pageTitle}', () => {
  const chapterFirstPage = [
    { pageIdx: 1, title: 'A', depth: 1, opensPage: true, atTop: true, seq: 0 },
    { pageIdx: 4, title: 'B', depth: 1, opensPage: true, atTop: true, seq: 2 },
  ];
  const pageTitleFirstPage = [{ pageIdx: 2, title: 'Abschnitt X', pageId: 9, atTop: false, seq: 1 }];
  const states = bodyPageStates({ range, bodyStartPageIdx: 1, chapterFirstPage, pageTitleFirstPage });
  const at = (i) => states.find(s => s.pageIdx === i);
  assert.equal(at(2).page, null, 'X beginnt mitten auf Seite 2 — der Kopf gehört noch A ohne Abschnitt');
  assert.equal(at(3).page.title, 'Abschnitt X');
  assert.equal(at(4).chapter.title, 'B');
  assert.equal(at(4).page, null, 'neues Kapitel setzt den Abschnitt zurück');
  const { pageNumByIdx } = computePageNumbers({
    layout, range, bodyStartPageIdx: 1, chapterFirstPage, pageTitleFirstPage, blankPageIdxs: new Set(), skipPageIdSet: new Set([9]),
  });
  assert.equal(pageNumByIdx.get(2), 2, 'Abschnitt mit Skip mitten auf der Seite');
  assert.equal(pageNumByIdx.get(3), null);
  assert.equal(pageNumByIdx.get(4), 3, 'neues Kapitel beendet den Abschnitts-Skip');
});

test('Kopfzeile: {chapter} auf einer Seite, deren Kopf noch zum Vorgänger gehört', async () => {
  const cfg = cfgBase();
  cfg.layout.headerCenter = 'K:{chapter}';
  cfg.layout.showHeaderOnChapterStart = true;
  cfg.chapter.breakBeforeSubchapter = false;
  const groups = [
    { chapter: { id: 1, name: 'Haupt', parent_chapter_id: null }, pages: [{ p: { id: 1, name: 'Haupt' }, pd: { html: `<p>${text(60)}</p>`.repeat(6) } }] },
    { chapter: { id: 2, name: 'Unter', parent_chapter_id: 1 }, pages: [{ p: { id: 2, name: 'Unter' }, pd: { html: `<p>${text(30)}</p>` } }] },
  ];
  const pages = await pageItems(await render(cfg, groups));
  const sub = pages.findIndex(items => items.some(it => it.s === 'Unter'));
  assert.ok(pages[sub].some(it => it.s === 'K:Haupt'), 'Kopf der Seite gehört noch zum Hauptkapitel');
});

// ── 9. Leader nur, wo eine Zahl steht ────────────────────────────────────────

test('TOC: Leader entsteht erst im Stempel-Pass und nur bei gestempelter Zahl', () => {
  const { doc, strokes } = spyDoc();
  const toc = { enabled: true, depth: 1, showPageNumbers: true, title: 'Inhalt', leader: 'dots', indentMm: 0, pageNumReserveMm: 14 };
  const plan = [
    { title: 'Mit Zahl', num: '', level: 0, pageIdx: 5 },
    { title: 'Ohne Zahl', num: '', level: 0, pageIdx: 6 },
  ];
  const positions = _renderToc(doc, toc, plan, 'de', font);
  assert.equal(strokes(), 0, 'Pass 1 zeichnet keinen Leader');
  stampTocPageNumbers(doc, {
    tocEffective: toc, tocPlan: plan, tocPositions: positions,
    pageNumByIdx: new Map([[5, 3], [6, null]]), config: { font },
  });
  assert.equal(strokes(), 1, 'Leader nur am Eintrag mit Seitenzahl');
});

test('Abbildungsverzeichnis: Leader nur bei gestempelter Zahl', () => {
  const { doc, strokes } = spyDoc();
  const entries = [{ label: 'Abb. 1', title: 'Eins', bid: 'a' }, { label: 'Abb. 2', title: 'Zwei', bid: 'b' }];
  const plan = [{ kind: 'figure', title: 'Abbildungen', entries }];
  const toc = { showPageNumbers: true, leader: 'line', pageNumReserveMm: 14 };
  const positions = renderAnchorDirectories(doc, plan, toc, font);
  assert.equal(strokes(), 0);
  stampAnchorDirPageNumbers(doc, { plan, positions, anchorPages: new Map([['a', 0], ['b', 1]]), pageNumByIdx: new Map([[0, 4], [1, null]]), toc, config: { font } });
  assert.equal(strokes(), 1);
});

// ── 10. Leerer Body ──────────────────────────────────────────────────────────

test('leerer Body: sauberer Leer-Scope-Fehler statt nummerierter Leerseite', async () => {
  await assert.rejects(render(cfgBase(), []), (e) => e.code === 'BOOK_EMPTY');
  await assert.rejects(
    renderPdfBuffer({ book, groups: [], profile: { config: cfgBase() }, coverBuf: null, scope: 'chapter', meta: {} }),
    (e) => e.code === 'CHAPTER_EMPTY');
});

// ── 11. Meta: Innenteil-Seitenzahl und neue Befunde ──────────────────────────

test('meta: interiorPageCount ohne Cover-Seite, missingImages/missingGlyphs verdrahtet', async () => {
  const sharp = require('sharp');
  const coverBuf = await sharp({ create: { width: 40, height: 60, channels: 3, background: '#888' } }).jpeg().toBuffer();
  const cfg = cfgBase();
  cfg.cover.enabled = true;
  const groups = [{ chapter: { id: 1, name: 'A', parent_chapter_id: null }, pages: [{ p: { id: 1, name: 'A' }, pd: { html: `<p>${text(20)}</p>` } }] }];
  const meta = {};
  await renderPdfBuffer({ book, groups, profile: { config: cfg }, coverBuf, scope: 'book', meta });
  assert.equal(meta.interiorPageCount, meta.totalPages - 1);
  assert.equal(meta.missingImages, 0);
  assert.ok(Array.isArray(meta.missingGlyphs));
  const meta2 = {};
  cfg.cover.enabled = false;
  await renderPdfBuffer({ book, groups, profile: { config: cfg }, coverBuf, scope: 'book', meta: meta2 });
  assert.equal(meta2.interiorPageCount, meta2.totalPages);
});

// ── Lesezeichen für kapitellose Seiten ───────────────────────────────────────

test('Lesezeichen: kapitellose Seite bekommt einen Outline-Eintrag wie im Verzeichnis', async () => {
  const cfg = cfgBase();
  const groups = [
    { chapter: { id: 1, name: 'Kapitel', parent_chapter_id: null }, pages: [{ p: { id: 1, name: 'A' }, pd: { html: `<p>${text(20)}</p>` } }] },
    { chapter: null, pages: [{ p: { id: 9, name: 'Nachwort' }, pd: { html: `<p>${text(20)}</p>` } }] },
  ];
  const buf = await render(cfg, groups);
  const { getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const outline = (await pdf.getOutline()) || [];
  assert.deepEqual(outline.map(o => o.title), ['Kapitel', 'Nachwort']);
});
