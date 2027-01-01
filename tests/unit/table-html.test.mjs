// Tabellen-Markup: der Vertrag aus public/js/table/table-html.js.
//
// Der Round-Trip Modell → HTML → Modell ist der Kern. Er ist die Zusage, auf der
// der Gitter-Dialog steht: eine Tabelle oeffnen und ohne Aenderung schliessen
// darf das Markup nicht anfassen. Bricht das, verliert jeder Dialog-Aufruf
// stillschweigend Auszeichnung oder Ausrichtung.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';

import {
  TABLE_SEL, TABLE_ALIGNS, TABLE_MAX_COLS, TABLE_MAX_ROWS,
  isTableEl, closestTableEl, tableModel, buildTableHtml, collectTables,
  emptyTableModel, markTablesAtomic, trimTableModel,
} from '../../public/js/table/table-html.js';

function root(html) {
  const { document } = parseHTML(`<!doctype html><html><body><div id="r">${html}</div></body></html>`);
  return document.getElementById('r');
}
function tableEl(html) {
  return root(html).querySelector('table');
}

const SIMPLE = `<table data-bid="a1b2c3d4">`
  + `<caption>Umsatz nach Jahr</caption>`
  + `<thead><tr><th scope="col">Jahr</th><th scope="col" data-align="right">Umsatz</th></tr></thead>`
  + `<tbody><tr><td>2023</td><td data-align="right">1.2 Mio</td></tr>`
  + `<tr><td>2024</td><td data-align="right">1.8 Mio</td></tr></tbody></table>`;

// ── Auslesen ────────────────────────────────────────────────────────────────

test('tableModel liest Beschriftung, Kopf, Zeilen und Ausrichtung', () => {
  const m = tableModel(tableEl(SIMPLE));
  assert.equal(m.caption, 'Umsatz nach Jahr');
  assert.equal(m.header.length, 2);
  assert.equal(m.header[0].text, 'Jahr');
  assert.equal(m.rows.length, 2);
  assert.deepEqual(m.rows.map(r => r[0].text), ['2023', '2024']);
  assert.deepEqual(m.align, ['left', 'right']);
  assert.equal(m.lossy, false);
});

test('Kopfzeile wird auch ohne thead erkannt (Import-Markup)', () => {
  // mammoth (DOCX-Import) liefert oft kein thead.
  const m = tableModel(tableEl('<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>'));
  assert.ok(m.header, 'erste Ganz-th-Zeile muss als Kopf gelten');
  assert.equal(m.rows.length, 1);
});

test('ohne th gibt es keine Kopfzeile', () => {
  const m = tableModel(tableEl('<table><tr><td>1</td><td>2</td></tr></table>'));
  assert.equal(m.header, null);
  assert.equal(m.rows.length, 1);
});

test('kurze Zeilen werden auf die breiteste aufgefuellt', () => {
  const m = tableModel(tableEl('<table><tr><td>1</td><td>2</td><td>3</td></tr><tr><td>a</td></tr></table>'));
  assert.equal(m.align.length, 3);
  assert.equal(m.rows[1].length, 3, 'kurze Zeile muss aufgefuellt werden');
  assert.equal(m.rows[1][2].text, '');
});

test('die Kopfzelle ist fuer die Ausrichtung ihrer Spalte autoritativ', () => {
  const m = tableModel(tableEl(
    '<table><thead><tr><th data-align="center">A</th></tr></thead>'
    + '<tbody><tr><td data-align="right">1</td></tr></tbody></table>'));
  assert.deepEqual(m.align, ['center'], 'Kopf schlaegt Zelle');
});

test('ohne Kopfzeile gewinnt die erste Zelle mit Angabe', () => {
  const m = tableModel(tableEl('<table><tr><td>1</td></tr><tr><td data-align="right">2</td></tr></table>'));
  assert.deepEqual(m.align, ['right']);
});

test('unbekannte Ausrichtung faellt auf left', () => {
  const m = tableModel(tableEl('<table><tr><td data-align="justify">1</td></tr></table>'));
  assert.deepEqual(m.align, ['left']);
  for (const a of m.align) assert.ok(TABLE_ALIGNS.includes(a));
});

// ── Verlustbehaftete Faelle werden gemeldet ─────────────────────────────────

test('colspan/rowspan setzt lossy — der Dialog muss davor warnen', () => {
  assert.equal(tableModel(tableEl('<table><tr><td colspan="2">x</td></tr></table>')).lossy, true);
  assert.equal(tableModel(tableEl('<table><tr><td rowspan="3">x</td></tr></table>')).lossy, true);
});

test('Blockinhalt in einer Zelle setzt lossy', () => {
  assert.equal(tableModel(tableEl('<table><tr><td><p>x</p></td></tr></table>')).lossy, true);
  assert.equal(tableModel(tableEl('<table><tr><td><ul><li>x</li></ul></td></tr></table>')).lossy, true);
});

test('zu viele Zeilen setzen lossy statt still zu kappen', () => {
  const rows = Array.from({ length: TABLE_MAX_ROWS + 5 }, () => '<tr><td>x</td></tr>').join('');
  const m = tableModel(tableEl(`<table>${rows}</table>`));
  assert.equal(m.rows.length, TABLE_MAX_ROWS);
  assert.equal(m.lossy, true);
});

test('zu viele Spalten setzen lossy statt still zu kappen', () => {
  const cells = Array.from({ length: TABLE_MAX_COLS + 3 }, (_, i) => `<td>${i}</td>`).join('');
  const m = tableModel(tableEl(`<table><tr>${cells}</tr></table>`));
  assert.equal(m.align.length, TABLE_MAX_COLS);
  assert.equal(m.lossy, true);
  assert.ok(m.lossyReasons.includes('cols'));
});

test('th ausserhalb der Kopfzeile setzt lossy (Zeilenkopf, zweite Kopfzeile)', () => {
  const rowHead = tableModel(tableEl(
    '<table><thead><tr><th>A</th><th>B</th></tr></thead>'
    + '<tbody><tr><th scope="row">x</th><td>1</td></tr></tbody></table>'));
  assert.deepEqual(rowHead.lossyReasons, ['rowHeader']);
  const twoHeads = tableModel(tableEl(
    '<table><thead><tr><th>A</th></tr><tr><th>B</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>'));
  assert.ok(twoHeads.lossyReasons.includes('rowHeader'));
});

test('abweichende Zellausrichtung setzt lossy, passende nicht', () => {
  const off = tableModel(tableEl(
    '<table><thead><tr><th data-align="center">A</th></tr></thead>'
    + '<tbody><tr><td data-align="right">1</td></tr></tbody></table>'));
  assert.deepEqual(off.lossyReasons, ['cellAlign']);
  assert.equal(tableModel(tableEl(SIMPLE)).lossy, false, 'gleiche Ausrichtung in Kopf und Zelle ist kein Verlust');
});

test('lossyReasons nennt jeden Grund genau einmal', () => {
  const m = tableModel(tableEl('<table><tr><td colspan="2"><p>a</p></td></tr><tr><td colspan="2">b</td></tr></table>'));
  assert.deepEqual(m.lossyReasons, ['span', 'block']);
});

test('saubere Tabelle hat keine lossyReasons', () => {
  assert.deepEqual(tableModel(tableEl(SIMPLE)).lossyReasons, []);
});

// ── Raster, Umbrueche, Auszeichnung in Fremd-Markup ─────────────────────────

const texts = (m) => m.rows.map(r => r.map(c => c.text));

test('colspan: Werte hinter dem Verbund bleiben unter ihrer Kopfzeile', () => {
  const m = tableModel(tableEl('<table><tr><th>A</th><th>B</th><th>Summe</th></tr>'
    + '<tr><td colspan="2">Total</td><td>100</td></tr></table>'));
  assert.deepEqual(texts(m), [['Total', '', '100']]);
  assert.deepEqual(m.lossyReasons, ['span']);
});

test('rowspan: die Folgezeile rutscht nicht nach links', () => {
  const m = tableModel(tableEl('<table><tr><td rowspan="2">2023</td><td>Q1</td><td>10</td></tr>'
    + '<tr><td>Q2</td><td>20</td></tr><tr><td>2024</td><td>Q1</td><td>30</td></tr></table>'));
  assert.deepEqual(texts(m), [['2023', 'Q1', '10'], ['', 'Q2', '20'], ['2024', 'Q1', '30']]);
});

test('ein rowspan endet an der Zeilengruppe (Kopf ragt nicht in die Daten)', () => {
  const m = tableModel(tableEl('<table><thead><tr><th rowspan="3">A</th><th>B</th></tr></thead>'
    + '<tbody><tr><td>1</td><td>2</td></tr></tbody></table>'));
  assert.deepEqual(texts(m), [['1', '2']]);
});

test('ein absurder Span sprengt das Gitter nicht', () => {
  const m = tableModel(tableEl('<table><tr><td colspan="999999999" rowspan="999999999">x</td></tr></table>'));
  assert.equal(m.align.length, TABLE_MAX_COLS);
  assert.ok(m.lossyReasons.includes('cols'));
});

test('Absaetze, Listen und Umbrueche in einer Zelle verkleben nicht', () => {
  const cell = (html) => tableModel(tableEl(`<table><tr><td>${html}</td></tr></table>`)).rows[0][0];
  const p2 = cell('<p>Anna</p>\n<p>Berta</p>');
  assert.equal(p2.text, 'Anna Berta');
  assert.equal(p2.html, 'Anna<br>Berta');
  assert.equal(cell('<ul><li>Milch</li><li>Brot</li></ul>').html, 'Milch<br>Brot');
  const br = cell('Zeile eins<br>Zeile zwei');
  assert.equal(br.text, 'Zeile eins Zeile zwei');
  assert.equal(br.html, 'Zeile eins<br>Zeile zwei');
  const one = cell('<p>Anna</p>');
  assert.equal(one.html, 'Anna', 'ein einzelner Absatz bekommt keinen Umbruch');
  assert.equal(one.rich, false);
  assert.equal(cell('<b><p>a</p></b>').html, '<b>a</b>');
});

test('Umbruch in der Beschriftung verklebt nicht', () => {
  const m = tableModel(tableEl('<table><caption>Umsatz<br>netto</caption><tr><td>1</td></tr></table>'));
  assert.equal(m.caption, 'Umsatz netto');
  assert.ok(buildTableHtml(m).includes('<caption>Umsatz<br>netto</caption>'));
});

test('Durchgestrichenes und Markiertes bleiben, fremde Klassen nicht', () => {
  const html = (h) => tableModel(tableEl(`<table><tr><td>${h}</td></tr></table>`)).rows[0][0].html;
  assert.equal(html('<s>alt</s> <mark>neu</mark>'), '<s>alt</s> <mark>neu</mark>');
  assert.equal(html('<b class="MsoBold">x</b>'), '<b>x</b>');
  assert.equal(html('<mark class="lektorat-mark">x</mark>'), 'x', 'Laufzeit-Marken sind keine Auszeichnung');
  assert.ok(html('<span class="cite" data-src="3">(X)</span>').includes('class="cite"'));
});

test('ein Bild in einer Zelle wird als Verlust gemeldet', () => {
  assert.deepEqual(tableModel(tableEl('<table><tr><td><img src="/a.png"></td></tr></table>')).lossyReasons, ['image']);
});

// ── Beschriftung mit Auszeichnung ───────────────────────────────────────────

test('unangetastete Beschriftung behaelt ihre Auszeichnung', () => {
  const src = '<table><caption>Umsatz <em>netto</em><span class="cite" data-src="3">(X, 2020)</span></caption>'
    + '<tr><td>1</td></tr></table>';
  const m = tableModel(tableEl(src));
  assert.equal(m.caption, 'Umsatz netto(X, 2020)');
  const out = buildTableHtml(m);
  assert.ok(out.includes('<em>netto</em>'), 'Kursiv in der Beschriftung darf nicht verschwinden');
  assert.ok(out.includes('data-src="3"'), 'Beleg in der Beschriftung darf nicht verschwinden');
});

test('geaenderte Beschriftung schreibt Klartext', () => {
  const m = tableModel(tableEl('<table><caption>Alt <em>kursiv</em></caption><tr><td>1</td></tr></table>'));
  m.caption = 'Neu';
  const out = buildTableHtml(m);
  assert.ok(out.includes('<caption>Neu</caption>'));
  assert.ok(!out.includes('<em>'));
});

test('Beschriftung ohne Auszeichnung traegt kein captionHtml', () => {
  assert.equal(tableModel(tableEl(SIMPLE)).captionHtml, '');
});

// ── Erzeugen ────────────────────────────────────────────────────────────────

test('buildTableHtml escapet Klartext-Zellen', () => {
  const html = buildTableHtml({ rows: [['<b>fett</b> & mehr']] });
  assert.ok(html.includes('&lt;b&gt;'), 'rohes Markup muss escaped werden');
  assert.ok(!html.includes('<b>'));
});

test('buildTableHtml setzt scope=col auf Kopfzellen', () => {
  const html = buildTableHtml({ header: ['A'], rows: [['1']] });
  assert.ok(html.includes('<th scope="col">'), 'ohne scope kann ein Screenreader die Spalte nicht zuordnen');
});

test('buildTableHtml schreibt data-align nur fuer nicht-left', () => {
  const html = buildTableHtml({ align: ['left', 'right'], header: ['A', 'B'], rows: [['1', '2']] });
  assert.equal((html.match(/data-align="right"/g) || []).length, 2, 'Kopf + Zelle der rechten Spalte');
  assert.ok(!html.includes('data-align="left"'), 'left ist die Vorgabe und gehoert nicht ins Markup');
});

test('buildTableHtml schreibt keine Nummer in die Beschriftung', () => {
  const html = buildTableHtml({ caption: 'Umsatz nach Jahr', rows: [['1']] });
  assert.ok(html.includes('<caption>Umsatz nach Jahr</caption>'));
  assert.ok(!/Tab\.\s*\d/.test(html), 'die Nummer ist ein Render-Artefakt und darf nie persistiert werden');
});

test('buildTableHtml fuellt kurze Zeilen auf die Spaltenzahl auf', () => {
  const html = buildTableHtml({ header: ['A', 'B', 'C'], rows: [['1']] });
  const body = html.split('<tbody>')[1];
  assert.equal((body.match(/<td/g) || []).length, 3);
});

test('buildTableHtml traegt kein data-bid — das setzt der Schreib-Chokepoint', () => {
  assert.ok(!buildTableHtml({ rows: [['1']] }).includes('data-bid'));
});

test('buildTableHtml traegt kein contenteditable', () => {
  assert.ok(!buildTableHtml({ rows: [['1']] }).includes('contenteditable'));
});

test('buildTableHtml wirft aktive Inhalte aus durchgereichtem Zell-HTML', () => {
  const html = buildTableHtml({ rows: [[{ rich: true, html: '<span onclick="x()">a</span><script>y()</script>' }]] });
  assert.ok(!/onclick/i.test(html));
  assert.ok(!/<script/i.test(html));
});

test('buildTableHtml: javascript:-URL faellt nur im Attribut, im Zelltext bleibt sie Inhalt', () => {
  const html = buildTableHtml({ rows: [[{ rich: true, html: '<a href="javascript:alert(1)">Kurs</a> <b>javascript: Grundlagen</b>' }]] });
  assert.ok(!/href="javascript:/i.test(html));
  assert.ok(html.includes('<b>javascript: Grundlagen</b>'));
});

// ── Round-Trip ──────────────────────────────────────────────────────────────

test('Round-Trip Modell → HTML → Modell ist stabil', () => {
  const m1 = tableModel(tableEl(SIMPLE));
  const m2 = tableModel(tableEl(buildTableHtml(m1)));
  assert.equal(m2.caption, m1.caption);
  assert.deepEqual(m2.align, m1.align);
  assert.deepEqual(m2.header.map(c => c.text), m1.header.map(c => c.text));
  assert.deepEqual(m2.rows.map(r => r.map(c => c.text)), m1.rows.map(r => r.map(c => c.text)));
});

test('unangetastete Auszeichnung ueberlebt den Round-Trip', () => {
  const src = '<table><tr><td><strong>fett</strong> und <em>kursiv</em></td></tr></table>';
  const m1 = tableModel(tableEl(src));
  assert.equal(m1.rows[0][0].rich, true, 'Zelle mit Auszeichnung muss als rich erkannt werden');
  const out = buildTableHtml(m1);
  assert.ok(out.includes('<strong>fett</strong>'), 'Auszeichnung darf beim Speichern nicht verschwinden');
  assert.ok(out.includes('<em>kursiv</em>'));
});

test('Quellen-Chip und Querverweis in einer Zelle bleiben unangetastet', () => {
  const src = '<table><tr><td>Wert<span class="cite" data-src="7" data-loc="44">(Müller, 2020, S. 44)</span></td>'
    + '<td><span class="xref" data-xref="chapter" data-xref-id="42">Kapitel 3</span></td></tr></table>';
  const out = buildTableHtml(tableModel(tableEl(src)));
  assert.ok(out.includes('data-src="7"'), 'data-src ist die Wahrheit des Quellennachweises');
  assert.ok(out.includes('data-loc="44"'));
  assert.ok(out.includes('data-xref-id="42"'), 'ohne den Zeiger nummeriert der Verweis nicht mehr mit');
});

test('Anzeigeform eines Querverweises ueberlebt den Round-Trip (Zelle + Beschriftung)', () => {
  const x = '<span class="xref" data-xref="table" data-xref-id="b2c3d4e5f6a7b8c9" data-xref-fmt="number">3.2</span>';
  const c = '<span class="cite" data-src="7" data-loc="44" data-mode="paraphrase">(vgl. Müller)</span>';
  const src = `<table><caption>Siehe ${x}</caption><tr><td>vgl. ${x}</td><td>Wert ${c}</td></tr></table>`;
  const out = buildTableHtml(tableModel(tableEl(src)));
  const n = (out.match(/data-xref-fmt="number"/g) || []).length;
  assert.equal(n, 2, 'data-xref-fmt muss in Zelle UND Beschriftung bleiben — sonst springt „3.2" auf „Tab. 3.2"');
  assert.ok(out.includes('data-mode="paraphrase"'));
});

test('geaenderter Zelltext ersetzt die Auszeichnung — rich=false ist die Ansage', () => {
  const m = tableModel(tableEl('<table><tr><td><strong>alt</strong></td></tr></table>'));
  m.rows[0][0] = { ...m.rows[0][0], text: 'neu', rich: false };
  const out = buildTableHtml(m);
  assert.ok(out.includes('<td>neu</td>'));
  assert.ok(!out.includes('<strong>'));
});

test('Import-Kruscht faellt raus, der Inhalt bleibt', () => {
  const src = '<table><tr><td><font face="Calibri"><span style="color:red">Wert</span></font></td></tr></table>';
  const out = buildTableHtml(tableModel(tableEl(src)));
  assert.ok(out.includes('Wert'));
  assert.ok(!/font|style=/i.test(out), 'Styles gehoeren nach public/css, nicht in die Persistenz');
});

// ── Selektoren + Editor-Laufzeit ────────────────────────────────────────────

test('isTableEl und closestTableEl', () => {
  const r = root('<p>x</p>' + SIMPLE);
  const t = r.querySelector('table');
  assert.equal(isTableEl(t), true);
  assert.equal(isTableEl(r.querySelector('p')), false);
  assert.equal(closestTableEl(r.querySelector('td')), t);
  assert.equal(closestTableEl(r.querySelector('p')), null);
});

test('TABLE_SEL hat bewusst keinen Marker-Klassennamen', () => {
  assert.equal(TABLE_SEL, 'table', 'importierte Tabellen muessen als Tabellen gelten');
});

test('collectTables liefert Dokumentreihenfolge', () => {
  const r = root('<table><caption>eins</caption><tr><td>a</td></tr></table>'
    + '<table><caption>zwei</caption><tr><td>b</td></tr></table>');
  assert.deepEqual(collectTables(r).map(t => t.model.caption), ['eins', 'zwei']);
});

test('markTablesAtomic setzt contenteditable=false', () => {
  const r = root(SIMPLE);
  markTablesAtomic(r);
  assert.equal(r.querySelector('table').getAttribute('contenteditable'), 'false');
});

test('emptyTableModel liefert ein bearbeitbares Gitter innerhalb der Deckel', () => {
  const m = emptyTableModel(4, 3);
  assert.equal(m.header.length, 4);
  assert.equal(m.rows.length, 3);
  assert.equal(m.rows[0].length, 4);
  const big = emptyTableModel(TABLE_MAX_COLS + 10, TABLE_MAX_ROWS + 10);
  assert.equal(big.header.length, TABLE_MAX_COLS);
  assert.equal(big.rows.length, TABLE_MAX_ROWS);
});

test('robuste Rueckfaelle statt Ausnahmen', () => {
  assert.deepEqual(tableModel(null).rows, []);
  assert.deepEqual(collectTables(null), []);
  assert.equal(isTableEl(null), false);
  assert.equal(closestTableEl(null), null);
  assert.doesNotThrow(() => markTablesAtomic(null));
  assert.ok(buildTableHtml(null).startsWith('<table>'));
});

// ── Befunde Tabellen-Review 2026-12 ─────────────────────────────────────────

test('Zelltext, der wie ein on*-Attribut aussieht, bleibt Inhalt (Zelle + Beschriftung)', () => {
  const src = '<table><caption><i>Modus</i> x = javascript: Kurs</caption>'
    + '<tr><td><b>Status</b> online = ja</td></tr></table>';
  const out = buildTableHtml(tableModel(tableEl(src)));
  assert.ok(out.includes('online = ja'), `Zelltext verschluckt: ${out}`);
  assert.ok(out.includes('x = javascript: Kurs'), `Beschriftung verschluckt: ${out}`);
});

test('Script-URL im href faellt auch mit eingestreutem Steuerzeichen', () => {
  for (const href of [' javascript:alert(1)', 'java&#9;script:alert(1)', 'JaVaScRiPt:alert(1)', 'vbscript:x', 'data:text/html,x']) {
    const out = buildTableHtml(tableModel(tableEl(`<table><tr><td><a href="${href}">x</a></td></tr></table>`)));
    assert.ok(!/href=/i.test(out), `${href} → ${out}`);
    assert.ok(out.includes('<a>x</a>'), 'der Link-Text bleibt');
  }
  const ok = buildTableHtml(tableModel(tableEl('<table><tr><td><a href="https://example.org/a">x</a></td></tr></table>')));
  assert.ok(ok.includes('href="https://example.org/a"'));
});

test('Leerraum im Import-Markup macht eine Klartext-Zelle nicht zur ausgezeichneten', () => {
  const m = tableModel(tableEl('<table><tr><th>\n  Jahr\n</th></tr><tr><td>\n  2023&nbsp;\n</td></tr></table>'));
  assert.equal(m.header[0].rich, false);
  assert.equal(m.rows[0][0].rich, false);
  assert.ok(!/\n/.test(buildTableHtml(m)), 'Einrueckung des Imports wandert nicht in die Persistenz');
  const r = tableModel(tableEl('<table><tr><td>\n  <b>fett</b>  und\n mehr </td></tr></table>'));
  assert.equal(r.rows[0][0].rich, true);
  assert.equal(r.rows[0][0].html, '<b>fett</b> und mehr');
});

test('verschachtelte Tabelle: Zeilen und Beschriftung der inneren werden nicht uebernommen', () => {
  const m = tableModel(tableEl('<table><tr><td>A<table><caption>inner</caption><tr><td>X</td></tr></table></td><td>B</td></tr></table>'));
  assert.equal(m.caption, '', 'die Beschriftung der inneren Tabelle ist nicht die der aeusseren');
  assert.equal(m.rows.length, 1, 'Zeilen der inneren Tabelle stehen nicht ein zweites Mal da');
  assert.deepEqual(m.lossyReasons, ['block']);
});

test('Kopfzeile aus <td> in <thead> gilt als Kopf', () => {
  const m = tableModel(tableEl('<table><thead><tr><td>Jahr</td><td>Umsatz</td></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>'));
  assert.deepEqual(m.header.map(c => c.text), ['Jahr', 'Umsatz']);
  assert.equal(m.rows.length, 1);
  assert.equal(m.lossy, false);
  assert.ok(buildTableHtml(m).includes('<th scope="col">Jahr</th>'));
});

test('zweite Kopfzeile in <thead> ist ein Verlust (rowHeader), auch aus <td>', () => {
  const m = tableModel(tableEl('<table><thead><tr><th>A</th></tr><tr><td>B</td></tr></thead><tbody><tr><td>1</td></tr></tbody></table>'));
  assert.deepEqual(m.lossyReasons, ['rowHeader']);
});

test('<tfoot> vor <tbody> steht trotzdem am Ende', () => {
  const m = tableModel(tableEl('<table><thead><tr><th>H</th></tr></thead><tfoot><tr><td>Summe</td></tr></tfoot><tbody><tr><td>1</td></tr><tr><td>2</td></tr></tbody></table>'));
  assert.deepEqual(m.rows.map(r => r[0].text), ['1', '2', 'Summe']);
});

test('trimTableModel: leere Kopfzeile und leere Zeilen am Ende fallen weg, Luecken in der Mitte bleiben', () => {
  const m = emptyTableModel(2, 4);
  m.rows[0][0].text = 'a';
  m.rows[2][1].text = 'c';
  const t = trimTableModel(m);
  assert.equal(t.header, null);
  assert.equal(t.rows.length, 3);
  assert.equal(m.rows.length, 4, 'das Dialog-Modell bleibt unangetastet');
  const h = emptyTableModel(2, 2);
  h.header[1].text = 'Kopf';
  assert.equal(trimTableModel(h).header.length, 2, 'eine Kopfzeile mit Inhalt bleibt');
  assert.equal(trimTableModel(h).rows.length, 0);
  const rich = emptyTableModel(1, 1);
  rich.rows[0][0] = { html: '<span class="cite" data-src="7">(M.)</span>', text: '', align: null, rich: true };
  assert.equal(trimTableModel(rich).rows.length, 1, 'eine Zelle mit Quellen-Chip ohne Text ist nicht leer');
});
