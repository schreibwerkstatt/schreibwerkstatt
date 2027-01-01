// Gitter des Tabellen-Dialogs (public/js/editor/notebook/toolbar/table-grid.js):
// Zellwerte setzen und Einfuegen aus einer Tabellenkalkulation, ohne Alpine —
// die Methoden laufen auf einem schlichten Kontextobjekt.

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';

const { tableGridMethods } = await import('../../public/js/editor/notebook/toolbar/table-grid.js');
const { tableHistoryMethods } = await import('../../public/js/editor/notebook/toolbar/table-history.js');
const { tableModel, emptyTableModel, buildTableHtml, TABLE_MAX_COLS } = await import('../../public/js/table/table-html.js');

function ctx(model) {
  const c = { ...tableGridMethods, ...tableHistoryMethods, tableModelState: model, _tableHeaderStash: null, $refs: {}, $nextTick() {} };
  c._tableResetIds();
  return c;
}
function modelOf(html) {
  const { document } = parseHTML(`<!doctype html><html><body>${html}</body></html>`);
  return tableModel(document.querySelector('table'));
}

test('Tippen und Zuruecknehmen: die Auszeichnung der Zelle kommt zurueck', () => {
  const m = modelOf('<table><tr><td>Wert <span class="cite" data-src="7" data-loc="44">(Müller)</span></td></tr></table>');
  const c = ctx(m);
  const cell = m.rows[0][0];
  const orig = cell.text;
  c.tableSetCell(cell, orig + 'x');
  assert.equal(cell.rich, false);
  assert.ok(!buildTableHtml(m).includes('data-src'), 'geaenderter Text ersetzt die Auszeichnung');
  c.tableSetCell(cell, orig);
  assert.equal(cell.rich, true, 'derselbe Text wie beim Oeffnen: Auszeichnung gilt wieder');
  assert.ok(buildTableHtml(m).includes('data-src="7"'));
});

test('eine leere Zelle wird durch Tippen nicht ausgezeichnet', () => {
  const m = emptyTableModel(2, 2);
  const c = ctx(m);
  c.tableSetCell(m.rows[0][0], 'a');
  c.tableSetCell(m.rows[0][0], '');
  assert.equal(m.rows[0][0].rich, false);
});

test('Einfuegen ueber dem Spaltendeckel meldet, was abgeschnitten wurde', () => {
  const toasts = [];
  globalThis.window = { __app: { t: (k, p) => `${k}:${JSON.stringify(p || {})}`, _showJobToast: (o) => toasts.push(o) } };
  try {
    const m = emptyTableModel(2, 1);
    const c = ctx(m);
    const line = Array.from({ length: TABLE_MAX_COLS + 3 }, (_, i) => `c${i}`).join('\t');
    let prevented = false;
    c.onTableGridPaste({
      target: { dataset: { cell: '0:0' } },
      clipboardData: { getData: () => `${line}\n${line}` },
      preventDefault() { prevented = true; },
    });
    assert.ok(prevented);
    assert.equal(c.tableCols(), TABLE_MAX_COLS);
    assert.equal(toasts.length, 1, 'ein Hinweis');
    assert.match(toasts[0].message, /editor\.table\.pasteTruncated/);
    assert.match(toasts[0].message, /"maxCols":24/);
    toasts.length = 0;
    c.onTableGridPaste({
      target: { dataset: { cell: '0:0' } },
      clipboardData: { getData: () => 'a\tb' },
      preventDefault() {},
    });
    assert.equal(toasts.length, 0, 'ohne Kuerzung kein Hinweis');
  } finally {
    delete globalThis.window;
  }
});

test('Tippen und Zuruecknehmen in einer Klartext-Zelle laesst sie Klartext', () => {
  const m = modelOf('<table><tr><td>2023</td></tr></table>');
  const c = ctx(m);
  const cell = m.rows[0][0];
  const before = JSON.stringify(m);
  c.tableSetCell(cell, '20234');
  c.tableSetCell(cell, '2023');
  assert.equal(cell.rich, false, 'keine Hinterlegung fuer eine Zelle ohne Auszeichnung');
  assert.equal(JSON.stringify(m), before, 'der Dirty-Vergleich sieht keine Aenderung');
});
