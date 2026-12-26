// Seitenmodell-Randfälle des PDF-Renderers: Umbruch am Buchende, Kapitelgrenzen
// bei breakBefore='none', Parität ab dem Innenteil (Cover), Kopf-/Fusszeile bei
// schmalen Rändern, Unterkapitel-Titel nach dem Body-Inset, TOC-Nummernspalte,
// leeres Buch mit Quellenverzeichnis.
//
// Geprüft am gerenderten PDF (Textpositionen via unpdf) oder an den reinen
// Rechenpässen — nie an Pixeln.

import { test } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { useTmpDb } from './_helpers/tmp-db.js';

useTmpDb('pdf-pagemodel-edges');
await import('../../db/schema.js');

const require = createRequire(import.meta.url);
const sharp = require('sharp');
const { renderPdfBuffer } = require('../../lib/pdf-render/index.js');
const { defaultConfig } = require('../../lib/pdf-export-defaults.js');
const { computeChapterEndSet, chapterStartSet } = require('../../lib/pdf-render/page-numbers.js');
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

async function pdfPages(buf) {
  const { getDocumentProxy } = await import('unpdf');
  const doc = await getDocumentProxy(new Uint8Array(buf));
  const out = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const [x0, y0, x1, y1] = page.view;
    out.push({
      w: x1 - x0, h: y1 - y0,
      items: tc.items.filter(i => i.str && i.str.trim()).map(i => ({ s: i.str, x: i.transform[4], y: i.transform[5], h: i.height })),
    });
  }
  return out;
}
const footerOf = (items) => items.filter(it => /^S\d*$/.test(it.s)).map(it => it.s);

const book = { id: 1, name: 'Satzbuch' };
const render = (cfg, groups, extra = {}) =>
  renderPdfBuffer({ book, groups, profile: { config: cfg }, coverBuf: null, scope: 'book', meta: {}, ...extra });
const chap = (id, name, html, parent = null) => ({
  chapter: { id, name, parent_chapter_id: parent },
  pages: [{ p: { id, name }, pd: { html } }],
});

// ── 1. Umbruch am Buchende hinterlässt keine nummerierte Leerseite ───────────

test('Seitenumbruch als letzter Block des Buchs: keine leere nummerierte Seite am Ende', async () => {
  const cfg = cfgBase();
  const meta = {};
  const buf = await render(cfg, [chap(1, 'A', `<p>${text(20)}</p><hr class="pagebreak">`)], { meta });
  const pages = await pdfPages(buf);
  const last = pages[pages.length - 1].items;
  assert.ok(last.some(it => /Koenig|einmal|Garten|Schloss/.test(it.s)), 'letzte Seite trägt Text, keine Leerseite mit Nummer');
  assert.deepEqual(pages.flatMap(p => footerOf(p.items)), ['S1']);
});

test('Leerseiten-Block am Buchende: nur die Leerseite selbst, ohne nummerierte Seite dahinter', async () => {
  const cfg = cfgBase();
  const buf = await render(cfg, [chap(1, 'A', `<p>${text(20)}</p><hr class="blankpage">`)]);
  const pages = await pdfPages(buf);
  // Titelseite, Text, Leerseite.
  assert.equal(pages.length, 3);
  assert.deepEqual(pages[2].items, [], 'Leerseite ohne Kopf-/Fusszeile');
  assert.deepEqual(pages.flatMap(p => footerOf(p.items)), ['S1']);
});

test('Umbruch am Buchende vor der Autorenseite: keine nummerierte Leerseite dazwischen', async () => {
  const cfg = cfgBase();
  cfg.extras.authorBio = 'BIOTEXT über die Autorin.';
  const buf = await render(cfg, [chap(1, 'A', `<p>${text(20)}</p><hr class="pagebreak">`)]);
  const pages = await pdfPages(buf);
  assert.deepEqual(pages.flatMap(p => footerOf(p.items)), ['S1']);
  const bio = pages.findIndex(p => p.items.some(it => /BIOTEXT/.test(it.s)));
  assert.ok(bio > 0);
  assert.ok(pages[bio - 1].items.some(it => /Koenig|einmal|Garten|Schloss/.test(it.s)), 'Autorenseite direkt nach der letzten Textseite');
});

// ── 2. Kapitelgrenzen bei breakBefore='none' ─────────────────────────────────

test('computeChapterEndSet: Top-Level-Kapitel mitten auf der Seite beendet den Vorgänger auf DIESER Seite', () => {
  const range = { start: 0, count: 8 };
  // A beginnt oben auf 2, B mitten auf 4 (opensPage, aber nicht oben).
  const chapterFirstPage = [
    { pageIdx: 2, opensPage: true, atTop: true, seq: 0 },
    { pageIdx: 4, opensPage: true, atTop: false, seq: 1 },
  ];
  const set = computeChapterEndSet({ chapterFirstPage, range, bodyStartPageIdx: 2, blankPageIdxs: new Set() });
  assert.deepEqual([...set].sort(), [4, 7], 'A endet auf 4 (dort steht sein letzter Text), B auf 7');
  const starts = chapterStartSet({ chapterFirstPage, range, bodyStartPageIdx: 2 });
  assert.deepEqual([...starts].sort(), [2], 'Seite 4 trägt A am Kopf — kein Kapitelanfang im Seitenbild');
});

test('breakBefore=none: Seite mit Kapitelwechsel mitten drin behält den Kolumnentitel', async () => {
  const cfg = cfgBase();
  cfg.chapter.breakBefore = 'none';
  cfg.layout.headerCenter = 'KOPF {chapter}';
  cfg.layout.showHeaderOnChapterStart = false;
  const groups = [
    chap(1, 'Erstes', `<p>${text(60)}</p>`.repeat(8)),
    chap(2, 'Zweites', `<p>ZWEITTEXT ${text(30)}</p>`),
  ];
  const pages = await pdfPages(await render(cfg, groups));
  const second = pages.findIndex(p => p.items.some(it => it.s === 'Zweites'));
  assert.ok(second > 1);
  const items = pages[second].items;
  const title = items.find(it => it.s === 'Zweites');
  assert.ok(items.some(it => /Koenig|einmal|Garten/.test(it.s) && it.y > title.y), 'Zweites beginnt mitten auf der Seite');
  assert.ok(items.some(it => it.s === 'KOPF Erstes'), 'Kolumnentitel des Kapitels, das oben auf der Seite läuft');
});

// ── 3. Parität ab dem Innenteil (Cover zählt nicht) ──────────────────────────

async function coverBuf() {
  return sharp({ create: { width: 40, height: 60, channels: 3, background: '#336699' } }).jpeg().toBuffer();
}

test('Cover: Titelseite recto (nicht gespiegelt), Auffüllen auf gerade Innenteil-Seitenzahl', async () => {
  const cfg = cfgBase();
  cfg.cover.enabled = true;
  cfg.print.padToEvenPages = true;
  cfg.layout.mirrorMargins = true;
  cfg.layout.marginsMm = { top: 25, right: 15, bottom: 25, left: 35 };
  cfg.layout.headerLeft = 'LINKS';
  cfg.layout.showHeaderOnChapterStart = true;
  const meta = {};
  const buf = await render(cfg, [chap(1, 'A', `<p>${text(20)}</p>`)], { meta, coverBuf: await coverBuf() });
  assert.equal(meta.interiorPageCount % 2, 0, `Innenteil gerade (${meta.interiorPageCount})`);
  const pages = await pdfPages(buf);
  // Seite 0 = Cover, 1 = Titelseite (Innenteil-Seite 1, recto), 2 = Text (verso).
  const head = pages[2].items.find(it => it.s === 'LINKS');
  assert.ok(head, 'Kopfzeile auf der Textseite');
  // Verso: linker Rand = Aussenrand (15 mm), recto wäre der Bundsteg (35 mm).
  assert.ok(Math.abs(head.x - 15 * MM_TO_PT) < 1, `Textseite verso, Kopfzeile bei x=${head.x.toFixed(1)}`);
});

test('Cover + right-page: Kapitel beginnt auf einer rechten Innenteil-Seite', async () => {
  const cfg = cfgBase();
  cfg.cover.enabled = true;
  cfg.chapter.breakBefore = 'right-page';
  cfg.chapter.firstChapterOnRecto = true;
  const buf = await render(cfg, [chap(1, 'A', `<p>${text(20)}</p>`), chap(2, 'B', `<p>${text(20)}</p>`)], { coverBuf: await coverBuf() });
  const pages = await pdfPages(buf);
  for (const name of ['A', 'B']) {
    const idx = pages.findIndex(p => p.items.some(it => it.s === name));
    // Innenteil-Index = PDF-Index − 1 (Cover); recto = gerader Innenteil-Index.
    assert.equal((idx - 1) % 2, 0, `${name} recto im Innenteil (PDF-Seite ${idx})`);
  }
});

// ── 4. Kopf-/Fusszeile bei schmalen Rändern ──────────────────────────────────

test('schmale Ränder: Kopf- und Fusszeile bleiben im Endformat, Befund headerFooterClamped', async () => {
  const cfg = cfgBase();
  cfg.layout.marginsMm = { top: 5, right: 15, bottom: 5, left: 15 };
  cfg.layout.headerCenter = 'KOPFZEILE';
  cfg.layout.footerCenter = 'FUSSZEILE';
  cfg.layout.showHeaderOnChapterStart = true;
  cfg.print.bleedMm = 3;
  const meta = {};
  const pages = await pdfPages(await render(cfg, [chap(1, 'A', `<p>${text(40)}</p>`)], { meta }));
  const bleed = 3 * MM_TO_PT;
  const p = pages[1];
  const head = p.items.find(it => it.s === 'KOPFZEILE');
  const foot = p.items.find(it => it.s === 'FUSSZEILE');
  assert.ok(head && foot);
  // unpdf: y = Grundlinie von unten. Kopfzeile ganz im Endformat (unter dessen Oberkante).
  assert.ok(head.y + head.h <= p.h - bleed + 0.5, `Kopfzeile oberhalb der Schnittkante (y=${head.y.toFixed(1)})`);
  assert.ok(foot.y >= bleed - 0.5, `Fusszeile oberhalb der unteren Schnittkante (y=${foot.y.toFixed(1)})`);
  assert.equal(meta.headerFooterClamped, true);
});

test('normale Ränder: kein Befund headerFooterClamped', async () => {
  const cfg = cfgBase();
  cfg.layout.headerCenter = 'KOPFZEILE';
  const meta = {};
  await render(cfg, [chap(1, 'A', `<p>${text(40)}</p>`)], { meta });
  assert.ok(!meta.headerFooterClamped);
});

// ── 5. Unterkapitel-Titel nach dem Body-Inset ────────────────────────────────

test('Body-Inset: Unterkapitel-Titel steht am Satzspiegel, nicht um den Inset eingerückt', async () => {
  const cfg = cfgBase();
  cfg.layout.bodyInsetMm = { top: 0, right: 0, bottom: 0, left: 20 };
  cfg.chapter.breakBeforeSubchapter = false;
  cfg.chapter.subTitleAlign = 'left';
  const groups = [
    chap(1, 'Haupt', `<p>${text(20)}</p>`),
    chap(2, 'Unterkapitel', `<p>${text(20)}</p>`, 1),
  ];
  const pages = await pdfPages(await render(cfg, groups));
  const sub = pages.flatMap(p => p.items).find(it => it.s === 'Unterkapitel');
  assert.ok(sub);
  const left = cfg.layout.marginsMm.left * MM_TO_PT;
  assert.ok(Math.abs(sub.x - left) < 1, `Unterkapitel-Titel bei x=${sub.x.toFixed(1)}, erwartet ${left.toFixed(1)}`);
});

// ── 6. TOC-Nummernspalte nur über sichtbare Einträge ─────────────────────────

test('TOC: ausgeblendete Unterkapitel-Nummern verbreitern die Nummernspalte nicht', async () => {
  const titleX = async (withSubs) => {
    const cfg = cfgBase();
    cfg.toc.enabled = true;
    cfg.toc.depth = 1;
    cfg.chapter.numbering = 'arabic';
    cfg.chapter.numberingMode = 'nested';
    const groups = [chap(1, 'Alpha', `<p>${text(10)}</p>`)];
    if (withSubs) groups.push(chap(2, 'Beta', `<p>${text(10)}</p>`, 1));
    const pages = await pdfPages(await render(cfg, groups));
    return pages[1].items.find(it => it.s === 'Alpha').x;
  };
  const plain = await titleX(false);
  const withSubs = await titleX(true);
  assert.ok(Math.abs(withSubs - plain) < 0.5, `Titel-x ${withSubs.toFixed(1)} vs. ${plain.toFixed(1)}`);
});

// ── 8. Leeres Buch mit Quellenverzeichnis ────────────────────────────────────

test('leeres Buch mit Quellenverzeichnis: BOOK_EMPTY statt Titel + Verzeichnis', async () => {
  const cfg = cfgBase();
  const bibliography = {
    enabled: true, title: 'Quellen', entries: [{ id: 1, html: 'Muster, A. (2020)', text: 'Muster, A. (2020)' }], notesMode: null,
    items: [],
  };
  await assert.rejects(
    () => render(cfg, [], { bibliography }),
    (e) => e.code === 'BOOK_EMPTY',
  );
});

// ── 7. blankPageAfter + right-page: nur so viele Leerseiten wie nötig ────────

test('blankPageAfter + right-page: Kapitelende recto → genau eine Leerseite (verso) bis zum nächsten Recto-Start', async () => {
  const cfg = cfgBase();
  cfg.chapter.blankPageAfter = true;
  cfg.chapter.breakBefore = 'right-page';
  cfg.chapter.firstChapterOnRecto = true;
  // Titelseite = 0, Leerseite 1, A recto auf 2; Leerseite 3 (verso), B recto auf 4.
  const pages = await pdfPages(await render(cfg, [chap(1, 'A', `<p>${text(20)}</p>`), chap(2, 'B', `<p>${text(20)}</p>`)]));
  const a = pages.findIndex(p => p.items.some(it => it.s === 'A'));
  const b = pages.findIndex(p => p.items.some(it => it.s === 'B'));
  assert.equal(a % 2, 0);
  assert.equal(b, a + 2, 'eine Leerseite (verso) zwischen A und B');
  assert.deepEqual(pages[a + 1].items, []);
});

// ── 9. Initiale nur am ersten Absatz auf oberster Ebene ──────────────────────

test('Initiale: Liste am Kapitelanfang verbraucht sie nicht, der erste Absatz danach trägt sie', async () => {
  const cfg = cfgBase();
  cfg.chapter.dropCap = true;
  const html = `<ul><li><p>Listenpunkt ${text(12)}</p><p>Zweiter ${text(40)}</p></li></ul><p>Qabsatz ${text(40)}</p>`;
  const pages = await pdfPages(await render(cfg, [chap(1, 'A', html)]));
  const items = pages[1].items;
  const body = cfg.font.body.sizePt;
  const big = items.filter(it => it.h > body * 1.8 && it.s !== 'A');
  assert.deepEqual(big.map(it => it.s), ['Q'], `Initiale am Absatz, nicht im Listenpunkt: ${JSON.stringify(big.map(i => i.s))}`);
});

// ── Schnittmarken im Innenteil: Markenrand ausserhalb der BleedBox ───────────

test('cropMarks: MediaBox = BleedBox + 6 mm Markenrand, Satz bleibt relativ zum Endformat', async () => {
  const box = (b, name) => {
    const m = b.toString('binary').match(new RegExp(`/${name}\\s*\\[([^\\]]+)\\]`));
    return m ? m[1].trim().split(/\s+/).map(Number) : null;
  };
  const cfg = cfgBase();
  cfg.print.bleedMm = 3;
  cfg.layout.headerLeft = 'KOPF';
  cfg.layout.showHeaderOnChapterStart = true;
  const plainBuf = await render(cfg, [chap(1, 'A', `<p>${text(20)}</p>`)]);
  cfg.print.cropMarks = true;
  const marksBuf = await render(cfg, [chap(1, 'A', `<p>${text(20)}</p>`)]);
  const slug = 6 * MM_TO_PT, bleed = 3 * MM_TO_PT;
  const m0 = box(plainBuf, 'MediaBox'), m1 = box(marksBuf, 'MediaBox');
  assert.ok(Math.abs((m1[2] - m0[2]) - 2 * slug) < 0.05, `Breiten-Delta ${(m1[2] - m0[2]).toFixed(2)}`);
  const b1 = box(marksBuf, 'BleedBox'), t1 = box(marksBuf, 'TrimBox');
  assert.ok(Math.abs(b1[0] - slug) < 0.05 && Math.abs(b1[2] - (m1[2] - slug)) < 0.05, `BleedBox ${b1}`);
  assert.ok(Math.abs(t1[0] - (slug + bleed)) < 0.05, `TrimBox ${t1}`);
  // Kopfzeile: gleicher Abstand zur Trim-Kante wie ohne Marken.
  const [p0, p1] = [await pdfPages(plainBuf), await pdfPages(marksBuf)];
  const k0 = p0[1].items.find(it => it.s === 'KOPF'), k1 = p1[1].items.find(it => it.s === 'KOPF');
  assert.ok(Math.abs((k1.x - slug) - k0.x) < 0.5, `x ${k1.x} vs ${k0.x}`);
  assert.ok(Math.abs((k1.y - slug) - k0.y) < 0.5, `y ${k1.y} vs ${k0.y}`);
});

// ── Verzeichnis beim Kapitel-Export ──────────────────────────────────────────

test('Kapitel-Export: Unterkapitel stehen im Verzeichnis bis zur Profiltiefe (Jahresband mit Monaten)', async () => {
  const cfg = cfgBase();
  cfg.toc.enabled = true;
  cfg.toc.includePages = false;
  const groups = [
    chap(1, 'Jahr', `<p>${text(20)}</p>`),
    chap(2, 'Januar', `<p>${text(20)}</p>`, 1),
    chap(3, 'Woche', `<p>${text(20)}</p>`, 2),
  ];
  const tocOf = async (depth) => {
    cfg.toc.depth = depth;
    const pages = await pdfPages(await render(cfg, groups, { scope: 'chapter', chapter: groups[0].chapter }));
    const page = pages.find(p => p.items.some(it => /Inhaltsverzeichnis/.test(it.s)));
    return ['Jahr', 'Januar', 'Woche'].filter(n => page.items.some(it => it.s === n));
  };
  assert.deepEqual(await tocOf(2), ['Jahr', 'Januar']);
  assert.deepEqual(await tocOf(1), ['Jahr']);
});
