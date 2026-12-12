// Handlungsverlauf (Inhaltsangaben je Abschnitt in Lesereihenfolge): Daten aus
// lib/handlungsverlauf.js, Prompt-Block aus public/js/prompts/handlungsverlauf.js.
// Der Block muss seinen Deckel halten, nach Nähe zum Fokus kürzen bzw. ohne Fokus
// gleichmässig ausdünnen und Lücken ausweisen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { buildHandlungsverlauf } = require('../../lib/handlungsverlauf.js');
const { buildOutline } = require('../../lib/content-store/outline.js');
const {
  buildHandlungsverlaufLines, buildNachbarVerlaufLines, formatHandlungsverlauf, handlungsverlaufNachbarn,
} = await import('../../public/js/prompts/handlungsverlauf.js');

const chapters = [{ id: 1, name: 'Teil Eins' }, { id: 11, name: 'Kapitel 1.1' }];
const pages = [
  { id: 100, name: 'Prolog' }, { id: 101, name: 'Intro', chapter_id: 1 },
  { id: 111, name: 'Szene A', chapter_id: 11 }, { id: 112, name: 'Szene B', chapter_id: 11 },
];
const tree = [
  { type: 'page', id: 100 },
  { type: 'chapter', id: 1, children: [
    { type: 'page', id: 101 },
    { type: 'chapter', id: 11, children: [{ type: 'page', id: 111 }, { type: 'page', id: 112 }] },
  ] },
];
const summaries = new Map([
  [100, { inhalt: 'Anna erwacht.', stale: false }],
  [111, { inhalt: 'Anna trifft Ben am Hafen.', stale: true }],
  [112, { inhalt: 'Ben verschwindet.', stale: false }],
]);
const verlauf = buildHandlungsverlauf(buildOutline(tree, chapters, pages), summaries);

test('Verlauf: Lesereihenfolge, Kapitelpfad, Zähler', () => {
  assert.deepEqual(verlauf.items.map(i => i.page_id), [100, 101, 111, 112]);
  assert.deepEqual(verlauf.items[2].path, ['Teil Eins', 'Kapitel 1.1']);
  assert.equal(verlauf.items[1].inhalt, null);
  assert.equal(verlauf.total, 4);
  assert.equal(verlauf.missing, 1);
  assert.equal(verlauf.stale, 1);
});

test('Block: Kapitelköpfe, veraltet markiert, Lücke im Kopf', () => {
  const lines = buildHandlungsverlaufLines(verlauf);
  const txt = lines.join('\n');
  assert.match(txt, /\[ohne Kapitel\]\n- «Prolog» \[100\]: Anna erwacht\./);
  assert.match(txt, /\[Teil Eins › Kapitel 1\.1\]\n- «Szene A» \[111\]: \(veraltet\) Anna trifft Ben/);
  assert.match(lines[1], /1 Abschnitte ohne Angabe/);
  assert.equal(lines.at(-1), '');
});

test('Block: ohne Angaben kein Block', () => {
  assert.deepEqual(buildHandlungsverlaufLines({ items: [{ page_id: 1, inhalt: null }], missing: 1 }), []);
});

const many = Array.from({ length: 40 }, (_, i) => ({
  page_id: i + 1, page_name: `A${i + 1}`, path: ['K'], inhalt: 'x'.repeat(40), stale: false,
}));

test('Kürzung mit Fokus: Deckel gehalten, die nächsten Abschnitte bleiben', () => {
  const { lines, shown, dropped } = formatHandlungsverlauf(many, { maxChars: 600, focusPageId: 20 });
  assert.ok(lines.join('\n').length <= 600);
  assert.ok(dropped > 0 && shown > 0);
  assert.ok(lines.some(l => l.includes('«A20»')));
  assert.ok(lines.some(l => l.includes('«A19»')) && lines.some(l => l.includes('«A21»')));
  assert.ok(!lines.some(l => l.includes('«A1»')));
});

test('Kürzung ohne Fokus: Anfang und spätere Abschnitte gleichmässig', () => {
  const { lines, dropped } = formatHandlungsverlauf(many, { maxChars: 600 });
  assert.ok(dropped > 0);
  const ids = lines.filter(l => l.startsWith('- ')).map(l => Number(l.match(/«A(\d+)»/)[1]));
  assert.equal(ids[0], 1);
  assert.ok(Math.max(...ids) > 30, `Ende fehlt: ${ids}`);
  assert.deepEqual(ids, [...ids].sort((a, b) => a - b));
  const block = buildHandlungsverlaufLines({ items: many, missing: 0 }, { maxChars: 600 });
  assert.match(block[1], /NUR \d+ von 40 Angaben aufgeführt — gleichmässig ausgedünnt/);
});

test('Nachbarn: überspringen Abschnitte ohne Angabe', () => {
  const { vorher, nachher } = handlungsverlaufNachbarn(verlauf, 111, { before: 2, after: 2 });
  assert.deepEqual(vorher.map(i => i.page_id), [100]);
  assert.deepEqual(nachher.map(i => i.page_id), [112]);
  const lines = buildNachbarVerlaufLines(verlauf, 111);
  assert.ok(lines.includes('Davor:') && lines.includes('Danach:'));
  assert.ok(!lines.join('\n').includes('«Szene A»'));
  assert.deepEqual(buildNachbarVerlaufLines(verlauf, 999), []);
});
