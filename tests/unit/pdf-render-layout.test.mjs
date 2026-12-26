// Satz-Invarianten des PDF-Renderers, die nur geometrisch am gerenderten PDF
// pruefbar sind: gespiegelte Raender ueber Seitenwechsel, Kapitelanfang vs.
// Sub-Kapitel, Noten in Ueberschrift und Tabelle, Bild-Hoehenklemme,
// Listenmarker, Probedruck, Abbruch. Witwen/Waisen und Notbruch prueft der
// Layouter selbst (pdf-justify.test.mjs), Leerseiten das Seitenmodell
// (pdf-pagemodel.test.mjs).

import { test } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const sharp = require('sharp');
const { renderPdfBuffer } = require('../../lib/pdf-render/index.js');
const { defaultConfig } = require('../../lib/pdf-export-defaults.js');
const { computeChapterEndSet } = require('../../lib/pdf-render/page-numbers.js');
const { MM_TO_PT } = require('../../lib/pdf-render/layout.js');

const WORDS = 'Es war einmal ein Koenig der hatte drei Toechter und einen sehr grossen Garten hinter dem Schloss'.split(' ');
const text = (n, seed = 1) => Array.from({ length: n }, (_, i) => WORDS[(i * 7 + seed) % WORDS.length]).join(' ') + '.';

function cfgBase(over = {}) {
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
  Object.assign(c.layout, over);
  return c;
}

async function pageItems(buf) {
  const { getDocumentProxy } = await import('unpdf');
  const doc = await getDocumentProxy(new Uint8Array(buf));
  const out = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    out.push(tc.items.filter(i => i.str && i.str.trim()).map(i => ({ s: i.str, x: i.transform[4], y: i.transform[5], h: i.height })));
  }
  return out;
}

const book = { id: 1, name: 'Satzbuch' };
const groupsOf = (html, chapters = null) => chapters || [
  { chapter: { id: 1, name: 'Eins', parent_chapter_id: null }, pages: [{ p: { id: 1, name: 'Eins' }, pd: { html } }] },
];

// ── 1. Gespiegelte Raender ueber den Seitenwechsel ────────────────────────────

test('mirrorMargins: Blockzitat ueber Recto→Verso rueckt auf JEDER Seite relativ zu deren Rand ein', async () => {
  const cfg = cfgBase({ mirrorMargins: true, marginsMm: { top: 20, bottom: 20, left: 35, right: 12 } });
  cfg.layout.headerCenter = '';
  cfg.layout.footerCenter = '';
  // Kapitel beginnt auf Seite 0 (recto); das Zitat ist laenger als eine Seite.
  let html = `<p>${text(40)}</p><blockquote>`;
  for (let i = 0; i < 30; i++) html += `<p>Zitat${i} ${text(30, i)}</p>`;
  html += '</blockquote><p>Danach normal weiter.</p>';
  const buf = await renderPdfBuffer({ book, groups: groupsOf(html), profile: { config: cfg }, coverBuf: null, scope: 'chapter', meta: {} });
  const pages = await pageItems(buf);
  // Seiten mit Zitatzeilen: x der Zeilenanfaenge.
  const recto = 35 * MM_TO_PT, verso = 12 * MM_TO_PT, indent = 18;
  let seenRecto = 0, seenVerso = 0;
  // Titelseite liegt davor — die Paritaet ergibt sich aus dem PDF-Index.
  pages.forEach((items, idx) => {
    const quoteStarts = items.filter(it => /^Zitat\d+/.test(it.s)).map(it => it.x);
    if (!quoteStarts.length) return;
    const expLeft = (idx % 2 === 1 ? verso : recto) + indent;
    for (const x of quoteStarts) {
      assert.ok(Math.abs(x - expLeft) < 1, `Seite ${idx}: Zitat-x=${x.toFixed(1)} erwartet ${expLeft.toFixed(1)}`);
    }
    if (idx % 2 === 1) seenVerso++; else seenRecto++;
  });
  assert.ok(seenRecto >= 1 && seenVerso >= 1, 'Zitat muss ueber beide Seitenparitaeten laufen');
  // Nach dem Zitat: zurueck auf den Rand der aktuellen Seite.
  const last = pages.findIndex(items => items.some(it => it.s.startsWith('Danach')));
  const after = pages[last].find(it => it.s.startsWith('Danach'));
  assert.ok(Math.abs(after.x - (last % 2 === 1 ? verso : recto)) < 1, `Einzug nach dem Zitat nicht zurueckgenommen (x=${after.x})`);
});

test('mirrorMargins: Kopf-/Fusszeile sitzt auf Verso am gespiegelten Rand', async () => {
  const cfg = cfgBase({ mirrorMargins: true, marginsMm: { top: 20, bottom: 20, left: 35, right: 12 } });
  cfg.layout.headerLeft = 'KOPF';
  cfg.layout.headerCenter = '';
  cfg.layout.showHeaderOnChapterStart = true;
  let html = '';
  for (let i = 0; i < 40; i++) html += `<p>${text(40, i)}</p>`;
  const buf = await renderPdfBuffer({ book, groups: groupsOf(html), profile: { config: cfg }, coverBuf: null, scope: 'chapter', meta: {} });
  const pages = await pageItems(buf);
  let checked = 0;
  pages.forEach((items, idx) => {
    const k = items.find(it => it.s === 'KOPF');
    if (!k) return;
    const exp = idx % 2 === 1 ? 12 * MM_TO_PT : 35 * MM_TO_PT;
    assert.ok(Math.abs(k.x - exp) < 1, `Seite ${idx}: Kopfzeile x=${k.x.toFixed(1)} erwartet ${exp.toFixed(1)}`);
    checked++;
  });
  assert.ok(checked >= 2);
});

// ── 2. Sub-Kapitel mitten auf der Seite ist kein Kapitelanfang ───────────────

test('computeChapterEndSet: nur seiteneroeffnende Kapitel begrenzen', () => {
  const range = { start: 0, count: 6 };
  const set = computeChapterEndSet({
    chapterFirstPage: [
      { pageIdx: 0, opensPage: true },
      { pageIdx: 2, opensPage: false }, // Sub-Kapitel mitten auf Seite 2
      { pageIdx: 4, opensPage: true },
    ],
    range, blankPageIdxs: new Set(),
  });
  assert.deepEqual([...set].sort(), [3, 5], 'Seite 1 ist kein Kapitelende');
});

test('Sub-Kapitel mitten auf der Seite unterdrueckt dort NICHT die Kopfzeile', async () => {
  const cfg = cfgBase();
  cfg.layout.headerCenter = 'LAUFKOPF';
  cfg.chapter.breakBeforeSubchapter = false;
  const groups = [
    { chapter: { id: 1, name: 'Haupt', parent_chapter_id: null }, pages: [{ p: { id: 1, name: 'Haupt' }, pd: { html: `<p>${text(60)}</p>`.repeat(6) } }] },
    { chapter: { id: 2, name: 'Unterkapitel', parent_chapter_id: 1 }, pages: [{ p: { id: 2, name: 'Unterkapitel' }, pd: { html: `<p>${text(30)}</p>` } }] },
  ];
  const buf = await renderPdfBuffer({ book, groups, profile: { config: cfg }, coverBuf: null, scope: 'book', meta: {} });
  const pages = await pageItems(buf);
  const subPage = pages.findIndex(items => items.some(it => it.s === 'Unterkapitel'));
  assert.ok(subPage > 0);
  const items = pages[subPage];
  // Das Sub-Kapitel steht unterhalb von Fliesstext (mitten auf der Seite) …
  assert.ok(items.some(it => /Koenig|einmal|Garten/.test(it.s) && it.y > items.find(x => x.s === 'Unterkapitel').y));
  // … und die Kopfzeile bleibt.
  assert.ok(items.some(it => it.s === 'LAUFKOPF'), 'Kopfzeile darf auf der Seite eines Sub-Kapitels mitten im Text nicht fehlen');
});

// ── 3. Noten in Ueberschrift und Tabelle ─────────────────────────────────────

const SRC = { id: 7, csl_type: 'book', title: 'Die Verwandlung', year: '1915', authors: [{ family: 'Kafka', given: 'Franz' }], editors: [], publisher: 'Kurt Wolff', place: 'Leipzig' };
const fnBib = () => ({
  enabled: false, notesMode: 'footnotes', notesTitle: 'Anmerkungen', title: 'Quellen', style: 'apa7', lang: 'de', scope: 'cited',
  numbers: new Map(), suffixes: new Map(), sourcesById: new Map([[7, SRC]]), entries: [],
});
const chip = (loc) => `<span class="cite" data-src="7" data-loc="${loc}">(x)</span>`;

test('Fussnote in Ueberschrift und Tabellenzelle geht nicht verloren', async () => {
  const html = `<h2>Kopfzeile mit Beleg${chip('11')}</h2><p>${text(20)}</p>`
    + `<table><tr><th>A</th><th>B</th></tr><tr><td>Zelle${chip('22')}</td><td>2</td></tr></table>`;
  const meta = {};
  const buf = await renderPdfBuffer({ book, groups: groupsOf(html), profile: { config: cfgBase() }, coverBuf: null, scope: 'chapter', meta, bibliography: fnBib() });
  const pages = await pageItems(buf);
  const all = pages.flat();
  const notes = all.filter(it => /Kafka|Ebd/.test(it.s));
  assert.ok(notes.length >= 2, `beide Noten muessen im Apparat stehen (${notes.map(n => n.s).join(' / ')})`);
  // Marker hochgestellt: kleiner als der Text seiner Zeile.
  const heading = all.find(it => it.s.includes('Kopfzeile'));
  const marker = all.find(it => it.s.trim() === '1' && Math.abs(it.y - heading.y) < heading.h);
  assert.ok(marker && marker.h < heading.h, 'Notenziffer in der Ueberschrift steht hochgestellt');
});

// ── 4. Bild hoeher als der Satzspiegel ───────────────────────────────────────

test('Bild hoeher als der Satzspiegel wird geklemmt und gezaehlt, kein Leerumbruch', async () => {
  const png = await sharp({ create: { width: 400, height: 4000, channels: 3, background: '#4477aa' } }).png().toBuffer();
  const html = `<p>Davor.</p><figure><img src="data:image/png;base64,${png.toString('base64')}"><figcaption>Legende.</figcaption></figure><p>Danach.</p>`;
  const meta = {};
  const buf = await renderPdfBuffer({ book, groups: groupsOf(html), profile: { config: cfgBase() }, coverBuf: null, scope: 'chapter', meta });
  assert.equal(meta.oversizeImages, 1);
  const pages = await pageItems(buf);
  // Titelseite + Seite mit „Davor." + Seite mit Bild/Legende — nicht mehr.
  const imgPage = pages.findIndex(items => items.some(it => it.s.includes('Legende')));
  assert.ok(imgPage > 0);
  assert.ok(pages.length <= imgPage + 2, `zu viele Seiten (${pages.length})`);
});

// ── 5. Listenmarker im haengenden Einzug ─────────────────────────────────────

test('Listenmarker steht im Einzug links vom Text; Folgezeilen buendig mit dem Text', async () => {
  const html = `<p>Davor.</p><ul><li>${text(50)}${chip('3')}</li><li>Kurz<ul><li>Verschachtelt</li></ul></li></ul>`;
  const buf = await renderPdfBuffer({ book, groups: groupsOf(html), profile: { config: cfgBase() }, coverBuf: null, scope: 'chapter', meta: {}, bibliography: fnBib() });
  const items = (await pageItems(buf)).flat();
  const davor = items.find(it => it.s.startsWith('Davor'));
  // pdf.js fasst Marker und Text einer Zeile oft zu einem Eintrag zusammen —
  // geprueft wird darum ueber die Zeilenanfaenge.
  const firstLine = items.find(it => it.s.startsWith('\u2022'));
  assert.ok(firstLine, 'Marker gezeichnet');
  assert.ok(firstLine.x > davor.x - 0.5, 'Marker sitzt im Einzug, nicht links vom Satzspiegel');
  const below = items.filter(it => it.y < firstLine.y - 1 && it.y > firstLine.y - 40 && !it.s.startsWith('\u2022'));
  const cont = below.sort((a, b) => b.y - a.y)[0];
  assert.ok(cont && cont.x > firstLine.x + 5, `Folgezeile buendig mit dem Text, rechts vom Marker (${cont && cont.x} vs ${firstLine.x})`);
  const nested = items.find(it => /Verschachtelt/.test(it.s));
  assert.ok(nested.x > firstLine.x + 10, 'verschachtelte Liste rueckt weiter ein');
});

// ── 6. Probedruck + Abbruch + Tagging ────────────────────────────────────────

test('sample: kein Inhaltsverzeichnis, kein Cover', async () => {
  const cfg = cfgBase();
  cfg.toc.enabled = true;
  cfg.toc.title = 'INHALTSVERZ';
  const html = `<p>${text(30)}</p>`;
  const full = await renderPdfBuffer({ book, groups: groupsOf(html), profile: { config: cfg }, coverBuf: null, scope: 'book', meta: {} });
  const sample = await renderPdfBuffer({ book, groups: groupsOf(html), profile: { config: cfg }, coverBuf: null, scope: 'book', meta: {}, sample: true });
  const has = async (b) => (await pageItems(b)).flat().some(it => it.s.includes('INHALTSVERZ'));
  assert.equal(await has(full), true);
  assert.equal(await has(sample), false);
});

test('signal: abgebrochener Render wirft AbortError', async () => {
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    renderPdfBuffer({ book, groups: groupsOf(`<p>${text(10)}</p>`), profile: { config: cfgBase() }, coverBuf: null, scope: 'book', meta: {}, signal: ac.signal }),
    (e) => e.name === 'AbortError',
  );
});

test('kein /MarkInfo-Marked ohne Strukturbaum', async () => {
  const buf = await renderPdfBuffer({ book, groups: groupsOf('<p>x</p>'), profile: { config: cfgBase() }, coverBuf: null, scope: 'book', meta: {} });
  assert.equal(/\/Marked\s+true/.test(buf.toString('latin1')), false);
});

test('Schrift-Fallback: nicht verfuegbares Gewicht rendert und wird gemeldet', async () => {
  const cfg = cfgBase();
  cfg.font.title = { ...cfg.font.title, family: 'Lora', weight: 900 };
  const meta = {};
  const buf = await renderPdfBuffer({ book, groups: groupsOf('<p>x</p>'), profile: { config: cfg }, coverBuf: null, scope: 'book', meta });
  assert.equal(buf.slice(0, 5).toString(), '%PDF-');
  const fb = meta.fontFallbacks.find(f => f.role === 'title');
  assert.ok(fb, `title-Fallback fehlt: ${JSON.stringify(meta.fontFallbacks)}`);
  assert.equal(fb.requested, 'Lora 900 normal');
  assert.match(fb.used, /^Lora 700 normal$/);
});

// ── Kopfzeile: Mitte weicht langen Raendern aus ───────────────────────────────

test('Kopfzeile: der Mittelteil ueberlappt einen langen linken Teil nicht', async () => {
  const cfg = cfgBase();
  cfg.layout.headerLeft = 'LINKS '.repeat(10).trim();
  cfg.layout.headerCenter = 'MITTE';
  cfg.layout.headerRight = '';
  cfg.layout.showHeaderOnChapterStart = true;
  const buf = await renderPdfBuffer({ book, groups: groupsOf(`<p>${text(40)}</p>`), profile: { config: cfg }, coverBuf: null, scope: 'chapter', meta: {} });
  const { getDocumentProxy } = await import('unpdf');
  const doc = await getDocumentProxy(new Uint8Array(buf));
  let checked = 0;
  for (let p = 1; p <= doc.numPages; p++) {
    const { items } = await (await doc.getPage(p)).getTextContent();
    const l = items.filter(i => /LINKS/.test(i.str)).pop();
    const m = items.find(i => /MITTE/.test(i.str));
    if (!l || !m) continue;
    checked++;
    assert.ok(m.transform[4] >= l.transform[4] + l.width, `Mitte beginnt bei ${m.transform[4].toFixed(1)}, links endet bei ${(l.transform[4] + l.width).toFixed(1)}`);
    assert.equal(m.str.trim(), 'MITTE', 'nicht gekuerzt');
  }
  assert.ok(checked >= 1);
});

// ── Kopfzeile: zu lange Texte werden gekuerzt, nie umbrochen ──────────────────

// Schmales Taschenbuch, Buchtitel links und Kapitelname mittig: zusammen breiter
// als der Satzspiegel.
async function renderTightHeader(header, { bookName = 'Wer braucht denn schon Socken', chapterName = 'Kapitel 1- Lilianes unbeschwertes WG Leben', words = 900 } = {}) {
  const cfg = cfgBase({
    pageSize: 'custom', customWidthMm: 128.5, customHeightMm: 198, mirrorMargins: true,
    marginsMm: { top: 18, right: 17, bottom: 18, left: 15 },
    headerLeft: '', headerCenter: '', headerRight: '', footerLeft: '', footerCenter: '', footerRight: '',
    ...header,
  });
  cfg.font.header = { family: 'Lora', weight: 400, sizePt: 9, color: '#666666' };
  const meta = {};
  const groups = groupsOf('', [
    { chapter: { id: 1, name: chapterName, parent_chapter_id: null }, pages: [{ p: { id: 1, name: chapterName }, pd: { html: `<p>${text(words)}</p>` } }] },
  ]);
  const buf = await renderPdfBuffer({ book: { id: 1, name: bookName }, groups, profile: { config: cfg }, coverBuf: null, scope: 'book', meta });
  const { getDocumentProxy } = await import('unpdf');
  const doc = await getDocumentProxy(new Uint8Array(buf));
  const rows = []; // graue Kopfzeilen-Fragmente = Schriftgroesse 9
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const H = page.view[3];
    const { items } = await page.getTextContent();
    const head = items.filter(i => i.str.trim() && Math.abs(i.height - 9) < 0.01)
      .map(i => ({ s: i.str, x: i.transform[4], w: i.width, top: H - i.transform[5] }));
    if (head.length) rows.push(head);
  }
  return { rows, meta };
}

test('Kopfzeile: Buchtitel + langer Kapitelname bleiben auf einer Zeile ueber dem Text', async () => {
  const { rows, meta } = await renderTightHeader({ headerVersoLeft: '{title}', headerVersoCenter: '{chapter}' });
  assert.ok(rows.length >= 1, 'keine Kopfzeile gefunden');
  for (const head of rows) {
    const tops = new Set(head.map(i => i.top.toFixed(1)));
    assert.equal(tops.size, 1, `Kopfzeile umbrochen: ${JSON.stringify(head)}`);
    assert.ok(head[0].top < 18 * MM_TO_PT, 'Kopfzeile ragt in den Satzspiegel');
    const right = Math.max(...head.map(i => i.x + i.w));
    assert.ok(right <= (128.5 - 15) * MM_TO_PT + 0.5, `ragt rechts hinaus: ${right.toFixed(1)}`);
    assert.match(head.map(i => i.s).join(''), /…/, 'Kuerzung ist sichtbar');
  }
  assert.ok(meta.headerFooterTruncated.includes('Kapitel 1- Lilianes unbeschwertes WG Leben'), JSON.stringify(meta.headerFooterTruncated));
});

test('Kopfzeile: die Seitenzahl bleibt neben einem ueberlangen Titel vollstaendig', async () => {
  const { rows, meta } = await renderTightHeader(
    { headerLeft: 'S{page}', headerRight: '{chapter}' },
    { chapterName: 'Ein ganz ausserordentlich langer Kapitelname, der auf keine Zeile eines Taschenbuchs passt' },
  );
  assert.ok(rows.length >= 1);
  for (const head of rows) {
    assert.equal(new Set(head.map(i => i.top.toFixed(1))).size, 1, JSON.stringify(head));
    assert.match(head[0].s, /^S\d+$/);
  }
  assert.equal(meta.headerFooterTruncated.length, 1);
});

test('Kopfzeile: was passt, wird weder gekuerzt noch gemeldet', async () => {
  const { rows, meta } = await renderTightHeader({ headerCenter: '{chapter}' });
  assert.ok(rows.length >= 1);
  assert.ok(rows.every(h => h.map(i => i.s).join('') === 'Kapitel 1- Lilianes unbeschwertes WG Leben'), JSON.stringify(rows));
  assert.deepEqual(meta.headerFooterTruncated, []);
});

test('Kopfzeile: ein gekuerzter Text mit Seitenzahl zaehlt einmal, nicht je Seite', async () => {
  const { rows, meta } = await renderTightHeader(
    { headerLeft: '{chapter} {page}' },
    { chapterName: 'Ein ganz ausserordentlich langer Kapitelname, der auf keine Zeile eines Taschenbuchs passt', words: 2500 },
  );
  assert.ok(rows.length >= 2, `nur ${rows.length} Seite(n) mit Kopfzeile`);
  assert.equal(meta.headerFooterTruncated.length, 1, JSON.stringify(meta.headerFooterTruncated));
  assert.match(meta.headerFooterTruncated[0], /Taschenbuchs passt \d+$/);
});
