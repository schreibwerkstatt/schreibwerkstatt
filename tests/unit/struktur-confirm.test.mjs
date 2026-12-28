// Struktur-Check über das ganze Buch: Rückfrage vor dem kostenpflichtigen KI-Lauf
// (confirmRunStruktur, public/js/book/struktur.js). Der Knopf im Kartenkopf ist ein
// Icon — ein Fehlklick darf keinen Lauf auslösen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

globalThis.window ??= globalThis;
const { strukturMethods } = await import('../../public/js/book/struktur.js');

function setup({ antwort, rows, running = false }) {
  const log = { confirm: [], runs: 0 };
  window.__app = {
    t: (k) => k,
    tn: (k, n) => `${k}|${n}`,
    appConfirm: async (o) => { log.confirm.push(o); return antwort; },
  };
  const ctx = {
    confirmRunStruktur: strukturMethods.confirmRunStruktur,
    strukturRunning: running,
    strukturRows: () => rows,
    runStrukturCheck: async () => { log.runs++; },
  };
  return { ctx, log };
}
const ROWS = [{ textsorte: 'bericht' }, { textsorte: 'glosse' }, { textsorte: null }];

test('Abbrechen startet keinen Lauf; gezählt werden nur Beiträge mit Textsorte', async () => {
  const { ctx, log } = setup({ antwort: false, rows: ROWS });
  await ctx.confirmRunStruktur();
  assert.equal(log.confirm.length, 1);
  assert.equal(log.confirm[0].message, 'struktur.confirm|2');
  assert.equal(log.runs, 0);
});

test('Bestätigen startet den Lauf', async () => {
  const { ctx, log } = setup({ antwort: true, rows: ROWS });
  await ctx.confirmRunStruktur();
  assert.equal(log.runs, 1);
});

test('ohne Textsorte kein KI-Aufruf, also keine Rückfrage', async () => {
  const { ctx, log } = setup({ antwort: false, rows: [{ textsorte: null }] });
  await ctx.confirmRunStruktur();
  assert.equal(log.confirm.length, 0);
  assert.equal(log.runs, 1);
});

test('laufender Check: weder Rückfrage noch zweiter Lauf', async () => {
  const { ctx, log } = setup({ antwort: true, rows: ROWS, running: true });
  await ctx.confirmRunStruktur();
  assert.deepEqual(log, { confirm: [], runs: 0 });
});

test('der Knopf im Kartenkopf geht über die Rückfrage', () => {
  const html = readFileSync(new URL('../../public/partials/struktur.html', import.meta.url), 'utf8');
  assert.match(html, /@click="confirmRunStruktur\(\)"/);
  assert.doesNotMatch(html, /@click="runStrukturCheck\(\)"/);
});
