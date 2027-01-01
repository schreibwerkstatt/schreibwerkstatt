// Rueckgaengig im Tabellen-Dialog (public/js/editor/notebook/toolbar/
// table-history.js), ohne Alpine: die Methoden laufen auf einem Kontextobjekt.

import test from 'node:test';
import assert from 'node:assert/strict';

const { tableGridMethods } = await import('../../public/js/editor/notebook/toolbar/table-grid.js');
const { tableHistoryMethods } = await import('../../public/js/editor/notebook/toolbar/table-history.js');
const { emptyTableModel } = await import('../../public/js/table/table-html.js');

function ctx(cols = 2, rows = 2) {
  const c = {
    ...tableGridMethods, ...tableHistoryMethods,
    tableModelState: emptyTableModel(cols, rows), _tableHeaderStash: null, $refs: {}, $nextTick() {},
  };
  c._tableResetIds();
  c.tableHistoryReset();
  c.tableModelState.rows.forEach((r, i) => r.forEach((cell, j) => { cell.text = `${i}${j}`; }));
  return c;
}
const texts = (c) => c.tableModelState.rows.map(r => r.map(x => x.text));
const key = (k, extra = {}) => ({ key: k, ctrlKey: true, target: {}, preventDefault() { this.prevented = true; }, ...extra });

test('entfernte Zeile und Spalte kommen samt Schluesseln zurueck, Wiederholen geht', () => {
  const c = ctx();
  const before = JSON.stringify(c.tableModelState);
  const ids = [...c.tableRowIds];
  c.tableRemoveRow(0);
  c.tableRemoveCol(1);
  assert.deepEqual(texts(c), [['10']]);
  c.tableUndo();
  c.tableUndo();
  assert.equal(JSON.stringify(c.tableModelState), before);
  assert.deepEqual(c.tableRowIds, ids);
  assert.equal(c.tableCanUndo(), false);
  c.tableRedo();
  assert.deepEqual(texts(c), [['10', '11']]);
});

test('Einfuegen ueber gefuellte Zellen ist EIN Schritt', () => {
  const c = ctx();
  c.onTableGridPaste({
    target: { dataset: { cell: '0:1' } },
    clipboardData: { getData: () => 'A\tB\nC\tD\nE\tF' }, preventDefault() {},
  });
  assert.equal(c.tableCols(), 3);
  assert.equal(c.tableModelState.rows.length, 3);
  c.tableUndo();
  assert.deepEqual(texts(c), [['00', '01'], ['10', '11']]);
  assert.equal(c.tableCanUndo(), false);
});

test('Tippen: je Zelle ein Schritt, neue Eingabe verwirft das Wiederholen', () => {
  const c = ctx();
  const cell = (r, k) => c.tableModelState.rows[r][k];
  c.tableTypeCell(cell(0, 0), 'x');
  c.tableTypeCell(cell(0, 0), 'xy');
  c.tableTypeCell(cell(0, 1), 'z');
  c.tableUndo();
  assert.deepEqual(texts(c)[0], ['xy', '01']);
  c.tableUndo();
  assert.deepEqual(texts(c)[0], ['00', '01']);
  c.tableTypeCell(cell(1, 1), 'neu');
  assert.equal(c.tableCanRedo(), false);
});

test('Kopfzeile aus: Rueckgaengig bringt sie zurueck; Wirkungsloses ist kein Schritt', () => {
  const c = ctx();
  c.tableModelState.header[0].text = 'Kopf';
  c.tableMoveRow(0, -1);
  c.tableSetAlign(0, 'left');
  assert.equal(c.tableCanUndo(), false);
  c.tableToggleHeader();
  c.tableUndo();
  assert.equal(c.tableModelState.header[0].text, 'Kopf');
  assert.equal(c._tableHeaderStash, null);
});

test('Die Beschriftung bleibt beim Rueckgaengig im Gitter stehen', () => {
  const c = ctx();
  c.tableRemoveRow(0);
  c.tableModelState.caption = 'danach getippt';
  c.tableUndo();
  assert.equal(c.tableModelState.caption, 'danach getippt');
  assert.equal(c.tableModelState.rows.length, 2);
});

test('Tasten: Strg+Z, Strg+Umschalt+Z; in der Beschriftung bleibt es beim Feld', () => {
  const c = ctx();
  c.tableRemoveRow(0);
  const inCaption = key('z', { target: { id: 'table-caption-input' } });
  assert.equal(c.tableHistoryKey(inCaption), false);
  const e = key('z');
  assert.equal(c.tableHistoryKey(e), true);
  assert.ok(e.prevented);
  assert.equal(c.tableModelState.rows.length, 2);
  c.tableHistoryKey(key('Z', { shiftKey: true }));
  assert.equal(c.tableModelState.rows.length, 1);
  assert.equal(c.tableHistoryKey(key('s')), false);
});
