// Reiter «Prüfen» der Plot-Werkstatt: Stand je Prüfung (public/js/book/plot/checks.js).
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = { __app: {
  t: (k, p) => (p ? `${k}(${Object.values(p).join('|')})` : k),
  tn: (k, n, p) => `${k}:${n}${p ? `/${Object.values(p).join('|')}` : ''}`,
} };
const { checksMethods, checksState } = await import('../../public/js/book/plot/checks.js');

const ctx = (over = {}) => ({
  threads: [{}, {}], beats: [], timeChecks: [], consistencyRuns: [],
  threadGapCount: () => 0, zeitReviewList: () => [],
  figureCoverage: () => ({ developedNoPlot: [], inPlotNoArc: [], total: 1 }),
  abgleichInfo: () => ({ befunde: [], schonImText: [], geprueft: 0, offen: 3, alle: [{}] }),
  ...checksMethods, ...over,
});

test('jede aufklappbare Prüfung hat einen Kopf mit Name und Stand', () => {
  for (const id of Object.keys(checksState().checksOpen)) {
    const k = ctx().plotCheck(id);
    assert.ok(k.title && k.text, id);
    assert.equal(k.open, false, id);
  }
});

test('Zeit: ohne Zeitangaben heisst es nicht «keine Widersprüche»', () => {
  assert.equal(ctx().plotCheck('zeit').text, 'plot.checks.zeit.leer');
  assert.equal(ctx({ beats: [{ zeit: '1990' }] }).plotCheck('zeit').text, 'plot.checks.zeit.ok');
  const k = ctx({ timeChecks: [{}, {}], zeitReviewList: () => [{}] }).plotCheck('zeit');
  assert.equal(k.text, 'plot.checks.zeit.widerspruch:2, plot.checks.zeit.vorschlag:1');
  assert.equal(k.open, true);
});

test('Plan gegen Text: nie gelaufen ist nicht «alles wie geplant»', () => {
  assert.equal(ctx().plotCheck('abgleich').text, 'plot.checks.abgleich.nie');
  const mit = (o) => ctx({ abgleichInfo: () => ({ befunde: [], schonImText: [], geprueft: 2, offen: 0, alle: [{}, {}], ...o }) }).plotCheck('abgleich');
  assert.equal(mit({}).text, 'plot.checks.abgleich.ok');
  assert.match(mit({ befunde: [{}], offen: 1 }).text, /anders\(1\), plot\.checks\.abgleich\.offen\(1\)/);
  assert.equal(mit({ alle: [] }).disabled, true);
});
