// Layouter des PDF-Renderers (lib/pdf-render/justify.js + linebreak.js):
// Blocksatz, Tokenisierung, Zeilenbruch, Witwen/Waisen, Notbruch überlanger Wörter.
//
// Kernregression Blocksatz: pdfkit justiert continued+justify-Zeilen mit mehreren
// Fragmenten (Link/bold/italic) NICHT als Ganzes → riesige Lücken um die
// Formatierung. Der eigene Layouter verteilt den Wortabstand pro Sichtzeile
// gleichmässig über ALLE Fragmente. Wir rendern in ein PDF, lesen die TJ-
// Wortabstände je Zeile aus und prüfen, dass sie über die Segmente konstant sind.
//
// Lauf: `node --test tests/unit/pdf-justify.test.mjs`

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PDFDocument = require('pdfkit');
const { _renderRuns } = require('../../lib/pdf-render/runs.js');
const { layoutRuns, drawLayout, _tokenize, _breakLines, _renderLine } = require('../../lib/pdf-render/justify.js');
const { _tryHyphenate } = require('../../lib/pdf-render/linebreak.js');
const { measureCacheSize } = require('../../lib/pdf-render/measure.js');
const { createHyphenator } = require('../../lib/pdf-render/hyphenate.js');

function renderToOps(runs, opts = {}) {
  const doc = new PDFDocument({ compress: false, size: 'A5', margin: 50 });
  const chunks = [];
  doc.on('data', c => chunks.push(c));
  doc.registerFont('body', 'Helvetica');
  doc.registerFont('body-bold', 'Helvetica-Bold');
  doc.registerFont('body-italic', 'Helvetica-Oblique');
  doc.registerFont('body-bolditalic', 'Helvetica-BoldOblique');
  return new Promise(res => {
    doc.on('end', () => {
      const s = Buffer.concat(chunks).toString('latin1');
      const body = (s.match(/stream\r?\n([\s\S]*?)endstream/g) || [])[0]
        .replace(/^stream\r?\n/, '').replace(/endstream$/, '');
      // Zeilen nach Tm-y gruppieren; pro Zeile die grossen (Wort-)Adjustments sammeln.
      const byLine = new Map();
      let y = null;
      for (const l of body.split('\n')) {
        const tm = l.match(/1 0 0 1 (-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?) Tm/);
        if (tm) { y = tm[2]; continue; }
        if (/TJ$/.test(l.trim())) {
          const adj = [...l.matchAll(/>\s*(-?\d+(?:\.\d+)?)\s*</g)].map(m => Number(m[1]));
          if (!byLine.has(y)) byLine.set(y, []);
          byLine.get(y).push(...adj);
        }
      }
      res({ byLine, raw: body });
    });
    _renderRuns(doc, runs, {
      sizePt: 11, lineHeight: 1.45, align: 'justify', columns: 1,
      textColor: '#000000', linkColor: '#1a4d8f', firstLineIndent: 0, hyphenate: null,
      ...opts,
    });
    doc.end();
  });
}

test('Wortabstand ist über Link-/Bold-Segmente einer Sichtzeile konstant', async () => {
  const runs = [
    { text: 'Das ' },
    { text: 'CAS Requirements Engineering', underline: true, link: 'https://x.com' },
    { text: ' der HWZ basiert auf dem hier bestens bekannten ' },
    { text: 'IREB CPRE Foundation Level.', bold: true },
    { text: ' Statt in drei vermitteln die Dozenten das Geheimnis und noch viel mehr Text zum Umbrechen.' },
  ];
  const { byLine } = await renderToOps(runs);
  const lines = [...byLine.values()];
  assert.ok(lines.length >= 3, 'mehrere Sichtzeilen erwartet');
  // Grosse Adjustments = Wortabstände (Kerning ist klein, |x| < 100).
  let checkedLines = 0;
  for (const adjs of lines) {
    const gaps = adjs.filter(a => Math.abs(a) > 100);
    if (gaps.length < 2) continue; // Schlusszeile/kurze Zeile: kein Blocksatz
    const first = gaps[0];
    for (const g of gaps) {
      assert.ok(Math.abs(g - first) < 0.5, `uneinheitlicher Wortabstand in Zeile: ${gaps.join(',')}`);
    }
    checkedLines++;
  }
  assert.ok(checkedLines >= 2, 'mindestens zwei justierte Zeilen geprüft');
});

test('Link-Run erzeugt kein NaN-Rechteck (kein Crash) und wird gerendert', async () => {
  const runs = [
    { text: 'Siehe ' },
    { text: 'diesen Link', underline: true, link: 'https://example.com' },
    { text: ' fuer mehr und noch etwas laengerer Fliesstext zum Umbrechen der Zeile hier.' },
  ];
  const { raw } = await renderToOps(runs);
  assert.ok(!/NaN/.test(raw), 'kein NaN im Content-Stream');
  assert.ok(/Annot|URI/.test(raw) || raw.length > 0, 'Ausgabe erzeugt');
});

test('_tokenize: kollabiert Whitespace, behält Style an Wörtern und \\n als break', () => {
  const items = _tokenize([
    { text: 'a  b ' },
    { text: 'c', bold: true },
    { text: '\n' },
    { text: '  d' },
  ]);
  const kinds = items.map(i => i.br ? 'br' : i.space ? '_' : i.word);
  // führender Space vor 'd' (nach br) fällt weg; doppelter Space kollabiert
  assert.deepEqual(kinds, ['a', '_', 'b', '_', 'c', 'br', 'd']);
  assert.equal(items.find(i => i.word === 'c').style.bold, true);
});

test('_tokenize: klebt Satzzeichen nach Formatierung ans Wort (kein loser Punkt, kein Space davor)', () => {
  // Häufig: WYSIWYG-Auswahl formatiert das Wort, der Punkt bleibt roman → eigener Run.
  const noSpace = _tokenize([{ text: 'Das war ' }, { text: 'wichtig', italic: true }, { text: '.' }]);
  assert.deepEqual(noSpace.map(i => i.br ? 'br' : i.space ? '_' : i.word), ['Das', '_', 'war', '_', 'wichtig.']);

  // Geklebt heisst NICHT gleich formatiert: der Verbund hält beide Teile mit
  // ihrem eigenen Style. Sonst würde der Punkt die Kursive des Worts erben —
  // und hinter einer hochgestellten Notenziffer wäre er hochgestellt.
  const glued = noSpace[noSpace.length - 1];
  assert.deepEqual(glued.parts.map(p => [p.text, !!p.style.italic]), [['wichtig', true], ['.', false]]);

  // Autor hat ein Leerzeichen vor dem Punkt gesetzt → es bleibt stehen (nie
  // löschen), aber als festes Leerzeichen im Verbund: kein Umbruch, keine Dehnung.
  const withSpace = _tokenize([{ text: 'Das war ' }, { text: 'wichtig ', italic: true }, { text: '.' }]);
  assert.deepEqual(withSpace.map(i => i.br ? 'br' : i.space ? '_' : i.word), ['Das', '_', 'war', '_', 'wichtig\u00a0.']);
});

test('_tokenize: Notenziffer klebt ans Vorgängerwort — sonst landet sie auf der falschen Seite', () => {
  // Der Marker aus lib/endnotes.js steht ohne Leerzeichen hinter dem belegten
  // Wort. Ungeklebt bricht der Layouter genau dazwischen um; bei einem
  // SEITENumbruch stünde die Ziffer dann auf einer anderen Seite als ihre Note.
  const items = _tokenize([{ text: 'Ein Satz' }, { text: '12', sup: true }, { text: '.' }]);
  assert.deepEqual(items.map(i => i.space ? '_' : i.word), ['Ein', '_', 'Satz12.']);
  const glued = items[items.length - 1];
  assert.deepEqual(glued.parts.map(p => [p.text, !!p.style.sup]), [['Satz', false], ['12', true], ['.', false]]);

  // Ein vom Autor gesetztes Leerzeichen vor dem Marker bleibt respektiert —
  // dann ist der Umbruch dort erlaubt und die Ziffer ein eigenes Token.
  const spaced = _tokenize([{ text: 'Ein Satz ' }, { text: '12', sup: true }]);
  assert.deepEqual(spaced.map(i => i.space ? '_' : i.word), ['Ein', '_', 'Satz', '_', '12']);
  assert.equal(spaced[spaced.length - 1].parts, undefined);
});

test('_renderLine: führender Boundary-Space nach Kursiv bleibt erhalten (Regression: "Heimatund")', () => {
  // pdfkit `_fragment` macht bei gesetztem wordSpacing intern text.trim() und
  // baut die Wortabstände neu — ein FÜHRENDER Space, der als leading space ins
  // Segment nach einem </em> fällt, ging verloren (Wörter klebten zusammen).
  // Stub-doc erfasst jeden text()-Draw mit seiner x-Startposition.
  const calls = [];
  const doc = {
    font() { return doc; },
    fontSize() { return doc; },
    fillColor() { return doc; },
    text(str, x /*, y, opts */) { calls.push({ str, x }); return doc; },
  };
  const SP = 4, WS = 2; // Space-Breite + justify-Zusatzabstand
  const line = { items: [
    { word: 'Wort', style: {}, w: 20 },
    { space: true, style: {}, w: SP },
    { word: 'Heimat', style: { italic: true }, w: 30 },
    { space: true, style: {}, w: SP },
    { word: 'und', style: {}, w: 15 },
  ] };
  _renderLine(doc, line, 0, 100, { sizePt: 11, ws: WS, textColor: '#000000', linkColor: '#1a4d8f' });

  const wort = calls.find(c => c.str.trim() === 'Wort');
  const heimat = calls.find(c => c.str.trim() === 'Heimat');
  const und = calls.find(c => c.str.trim() === 'und');
  assert.ok(wort && heimat && und, 'alle drei Segmente gezeichnet');
  // "und" darf nicht am Ende von "Heimat" kleben: Lücke = Space-Breite + ws.
  const gap = und.x - (heimat.x + 30);
  assert.ok(Math.abs(gap - (SP + WS)) < 0.001, `Boundary-Space fehlt (gap=${gap}, erwartet ${SP + WS})`);
  // Segment nach dem Kursivwort wird OHNE führenden Whitespace gezeichnet
  // (pdfkit würde ihn sonst wegtrimmen) — der Abstand steckt in der x-Position.
  assert.equal(und.str, 'und', 'führender Space aus dem gezeichneten String entfernt');
});

test('_breakLines: letzte Zeile ist forced (kein Blocksatz)', () => {
  const doc = new PDFDocument({ size: 'A5', margin: 50 });
  doc.registerFont('body', 'Helvetica');
  doc.font('body').fontSize(11);
  const items = _tokenize([{ text: 'eins zwei drei vier fuenf' }]);
  const lines = _breakLines(doc, items, {
    sizePt: 11, features: undefined, cache: new Map(), hyphenate: null,
    totalWidth: 1000, firstIndent: 0, spaceWidth: doc.widthOfString(' '),
  });
  assert.equal(lines[lines.length - 1].forced, true);
});

// ── Grundlinie, Leerzeichen, Trennung, überlange Tokens ─────────────────────

function mkDoc() {
  const doc = new PDFDocument({ size: 'A5', margin: 50, compress: false });
  for (const k of ['body', 'heading', 'footnote']) {
    doc.registerFont(k, 'Helvetica');
    doc.registerFont(`${k}-bold`, 'Helvetica-Bold');
    doc.registerFont(`${k}-italic`, 'Helvetica-Oblique');
    doc.registerFont(`${k}-bolditalic`, 'Helvetica-BoldOblique');
  }
  return doc;
}

const words = (items) => items.map(i => (i.br ? 'br' : i.space ? '_' : i.word));

test('Absatz, der auf einer Notenziffer endet, verschiebt die Grundlinie der Folgezeilen nicht', () => {
  const doc = mkDoc();
  const o = { sizePt: 11, lineHeight: 1.4 };
  doc.y = 100;
  const plain = layoutRuns(doc, [{ text: 'Ein Satz.' }], o);
  drawLayout(doc, plain, o);
  const yPlain = doc.y;
  doc.y = 100;
  const withSup = layoutRuns(doc, [{ text: 'Ein Satz.' }, { text: '1', sup: true }], o);
  drawLayout(doc, withSup, o);
  assert.ok(Math.abs(doc.y - yPlain) < 1e-6, `doc.y nach Hochstellung ${doc.y} ≠ ${yPlain}`);
});

test('_renderLine stellt doc.y auf die Zeilen-Oberkante zurück', () => {
  const doc = mkDoc();
  const lines = _breakLines(doc, _tokenize([{ text: 'Wort' }, { text: '12', sup: true }]), {
    sizePt: 11, hyphenate: null, totalWidth: 300, firstIndent: 0, spaceWidth: 3,
  });
  _renderLine(doc, lines[0], 50, 200, { sizePt: 11, ws: 0, textColor: '#000', linkColor: '#000' });
  assert.equal(doc.y, 200);
});

test('Leerzeichen des Autors vor % / … bleibt stehen (fest, nicht gelöscht)', () => {
  assert.deepEqual(words(_tokenize([{ text: 'Es sind 5 % mehr' }])), ['Es', '_', 'sind', '_', '5\u00a0%', '_', 'mehr']);
  assert.deepEqual(words(_tokenize([{ text: 'Und dann …' }])), ['Und', '_', 'dann\u00a0…']);
  // Ohne Leerzeichen über eine Run-Grenze: weiterhin direkt geklebt.
  assert.deepEqual(words(_tokenize([{ text: '5' }, { text: '%', bold: true }])), ['5%']);
});

test('feste Leerzeichen sind keine Umbruchstelle', () => {
  const items = _tokenize([{ text: 'Siehe S.\u00a012 und 5\u202f% sowie' }]);
  assert.deepEqual(words(items), ['Siehe', '_', 'S.\u00a012', '_', 'und', '_', '5\u202f%', '_', 'sowie']);
  // Als eigener Textknoten (linkedom teilt an der Entity) — derselbe Verbund.
  const split = _tokenize([{ text: 'S.' }, { text: '\u00a0' }, { text: '12' }]);
  assert.deepEqual(words(split), ['S.\u00a012']);
});

test('Blocksatz dehnt ein festes Leerzeichen nicht (pdfkit würde es im wordSpacing-Zweig trennen)', () => {
  const doc = mkDoc();
  const calls = [];
  const orig = doc.text.bind(doc);
  doc.text = (t, x, y, opts) => { calls.push({ t, x, opts }); return orig(t, x, y, opts); };
  const lines = _breakLines(doc, _tokenize([{ text: 'aa S.\u00a012 bb' }]), {
    sizePt: 11, hyphenate: null, totalWidth: 400, firstIndent: 0, spaceWidth: 3,
  });
  _renderLine(doc, lines[0], 50, 100, { sizePt: 11, ws: 20, textColor: '#000', linkColor: '#000' });
  // Der Text mit dem festen Leerzeichen wird ohne wordSpacing gezeichnet.
  const nb = calls.find(c => c.t.includes('\u00a0'));
  assert.ok(nb, 'Gruppe mit festem Leerzeichen gezeichnet');
  assert.equal(nb.opts.wordSpacing, 0);
  // Und die Wortabstände drumherum sind gedehnt: "bb" steht um 2×(Space+20) weiter.
  const bb = calls.find(c => c.t === 'bb');
  const aa = calls.find(c => c.t === 'aa');
  const space = doc.font('body').fontSize(11).widthOfString(' ');
  const wAa = doc.widthOfString('aa');
  const wNb = doc.widthOfString('S.\u00a012');
  assert.ok(Math.abs(bb.x - (aa.x + wAa + wNb + 2 * (space + 20))) < 0.01, `bb.x=${bb.x}`);
});

test('Silbentrennung bevorzugt den vorhandenen Bindestrich (kein zusätzlicher Trennstrich)', () => {
  const doc = mkDoc();
  const hy = createHyphenator('de');
  const o = { hyphenate: hy, sizePt: 11, fontKeyBase: 'body' };
  const word = 'Nord-Süd-Verbindungsstrasse';
  const full = doc.font('body').fontSize(11).widthOfString('Nord-Süd-Verbindungs');
  const res = _tryHyphenate(doc, word, {}, full, o);
  assert.equal(res.head, 'Nord-Süd-');
  assert.equal(res.tail, 'Verbindungsstrasse');
  // Passt kein Teil bis zum Bindestrich, greifen die Silbenfugen.
  const narrow = doc.widthOfString('Nordse') + 0.5;
  const soft = _tryHyphenate(doc, 'Nordsee-Ufer', {}, narrow, o);
  assert.deepEqual(soft, { head: 'Nord-', tail: 'see-Ufer' });
});

test('überlanges Token: kein Stacküberlauf, kein Cache-Wachstum je Restlänge', () => {
  const doc = mkDoc();
  const o = { sizePt: 10, lineHeight: 1.3 };
  const before = measureCacheSize(doc);
  const lay = layoutRuns(doc, [{ text: 'A'.repeat(100000) }], o);
  assert.ok(lay.lines.length > 100);
  assert.equal(lay.lines.map(l => l.items.map(i => i.word).join('')).join(''), 'A'.repeat(100000));
  assert.ok(measureCacheSize(doc) - before < 50, `Cache wuchs um ${measureCacheSize(doc) - before}`);
  // Schmale Spalte (jedes Zeichen breiter als die Zeile): ein Zeichen pro Zeile.
  const narrow = layoutRuns(doc, [{ text: 'B'.repeat(20000) }], { ...o, width: 3 });
  assert.equal(narrow.lines.length, 20000);
});

const WORDS = 'Es war einmal ein Koenig der hatte drei Toechter und einen sehr grossen Garten hinter dem Schloss'.split(' ');
const text = (n, seed = 1) => Array.from({ length: n }, (_, i) => WORDS[(i * 7 + seed) % WORDS.length]).join(' ') + '.';

// ── Witwen/Waisen ────────────────────────────────────────────────────────────

function stubDoc() {
  const doc = new PDFDocument({ size: [300, 400], margin: 40, bufferPages: true });
  doc.on('data', () => {});
  for (const k of ['body', 'body-bold', 'body-italic', 'body-bolditalic']) doc.registerFont(k, 'Helvetica');
  return doc;
}

test('Witwe: passt nur die Schlusszeile nicht mehr, wandern ZWEI Zeilen auf die Folgeseite', () => {
  const doc = stubDoc();
  const opts = { sizePt: 10, lineHeight: 1.2, align: 'justify', widowOrphan: true };
  const lay = layoutRuns(doc, [{ text: text(120) }], opts);
  const n = lay.lines.length;
  assert.ok(n >= 5);
  // Platz fuer genau n-1 Zeilen.
  doc.y = doc.page.maxY() - ((n - 2) * lay.advance + lay.fitHeight) - 0.5;
  drawLayout(doc, lay, opts);
  assert.equal(doc.bufferedPageRange().count, 2);
  const linesOnSecond = Math.round((doc.y - doc.page.margins.top) / lay.advance);
  assert.equal(linesOnSecond, 2, 'zwei Zeilen auf der Folgeseite, keine einzelne');
});

test('Waise: passt nur die erste Zeile, beginnt der Absatz auf der Folgeseite', () => {
  const doc = stubDoc();
  const opts = { sizePt: 10, lineHeight: 1.2, align: 'justify', widowOrphan: true };
  const lay = layoutRuns(doc, [{ text: text(60) }], opts);
  doc.y = doc.page.maxY() - lay.fitHeight - 1;
  drawLayout(doc, lay, opts);
  const linesOnSecond = Math.round((doc.y - doc.page.margins.top) / lay.advance);
  assert.equal(linesOnSecond, lay.lines.length, 'ganzer Absatz auf der Folgeseite');
});

// ── Notbruch überlanger Wörter ───────────────────────────────────────────────

test('Notbruch: eine lange URL ragt nie ueber den Rand und bricht bevorzugt an / ? &', () => {
  const doc = stubDoc();
  doc.font('body').fontSize(10);
  const url = 'https://example.com/ein/sehr/langer/pfad/der/nicht/umbrechen/will?param=wert&noch=einer&und=nochmehr';
  const lines = _breakLines(doc, _tokenize([{ text: 'Siehe ' + url + ' danach' }]), {
    sizePt: 10, hyphenate: null, totalWidth: 150, firstIndent: 0, spaceWidth: doc.widthOfString(' '),
  });
  assert.ok(lines.length >= 3);
  for (const l of lines) assert.ok(l.width <= 150 + 0.01, `Zeile zu breit: ${l.width}`);
  const joined = lines.map(l => l.items.filter(i => !i.space).map(i => i.word).join(' ')).join('|');
  assert.ok(/[/?&]\|/.test(joined), `kein Bruch an einer Notbruch-Stelle: ${joined}`);
  assert.equal(joined.replace(/\|/g, '').replace(/ /g, ''), ('Siehe' + url + 'danach'));
});

test('Notbruch: Zeichenkette ohne Bruchstelle wird hart nach Zeichen geteilt', () => {
  const doc = stubDoc();
  doc.font('body').fontSize(10);
  const lines = _breakLines(doc, _tokenize([{ text: 'x'.repeat(200) }]), {
    sizePt: 10, hyphenate: null, totalWidth: 100, firstIndent: 0, spaceWidth: doc.widthOfString(' '),
  });
  assert.ok(lines.length > 1);
  for (const l of lines) assert.ok(l.width <= 100.01);
});
