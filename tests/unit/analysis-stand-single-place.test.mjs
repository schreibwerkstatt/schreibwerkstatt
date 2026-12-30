// «Stand der Analyse» (DESIGN.md): jede Karte aus der Komplettanalyse zeigt ihn über
// `x-analysis-stand` (public/js/analysis-stand.js), gleich formatiert und aus derselben Quelle.
// Geprüft: Beschriftung + Tooltip, alle Karten angeschlossen, kein selbstgebauter Stand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analysisStandLabel } from '../../public/js/analysis-stand.js';
import { htmlFiles, rel, stripHtmlComments } from './_helpers/scan.mjs';

const t = (k, p) => `${k}|${Object.values(p || {}).filter(v => v != null).join('|')}`;

test('Beschriftung: Datum mit Jahr, Modell und Laufart nur im Tooltip', () => {
  const l = analysisStandLabel({ at: '2020-01-02T10:00:00.000Z', model: 'claude-x', delta: false }, 'de', t);
  assert.match(l.text, /^common\.asOf\|.*02\.01\.2020/);
  assert.doesNotMatch(l.text, /claude-x|T10:00/);
  assert.match(l.tip, /^analysisStand\.tipModel\|.*2020.*\|claude-x$/);
  const key = (s) => analysisStandLabel({ at: '2020-01-02T10:00:00.000Z', ...s }, 'de', t).tip.split('|')[0];
  assert.deepEqual([key({}), key({ delta: true }), key({ delta: true, model: 'm' })],
    ['analysisStand.tip', 'analysisStand.tipDelta', 'analysisStand.tipDeltaModel']);
});

test('nie ausgewertet: kein Stand', () => {
  for (const s of [null, undefined, {}, { at: null }, { at: 'kaputt' }]) assert.equal(analysisStandLabel(s, 'de', t), null);
});

const KARTEN = {
  figuren: 'figuren', orte: 'orte', szenen: 'szenen', ereignisse: 'ereignisse', songs: 'songs', 'world-facts': 'fakten',
  erzaehlprofil: null, kontinuitaet: null, 'figuren-alter': null,
};

test('jede Karte der Komplettanalyse: x-analysis-stand mit ihrem Bereich', () => {
  for (const [f, bereich] of Object.entries(KARTEN)) {
    const html = stripHtmlComments(readFileSync(new URL(`../../public/partials/${f}.html`, import.meta.url), 'utf8'));
    const m = [...html.matchAll(/x-analysis-stand(?:\.inline)?="([^"]*)"/g)];
    assert.equal(m.length, 1, f);
    if (bereich) assert.ok(m[0][1].endsWith(`$store.jobs.analysisStand.${bereich}`), `${f}: ${m[0][1]}`);
    assert.doesNotMatch(html, /common\.asOf|card-timestamp/, f);
  }
});

test('«Stand: …» sonst nirgends von Hand', () => {
  // Kopfzeile und Status-Panel zeigen den letzten LAUF, nicht den Stand eines Bereichs.
  const treffer = htmlFiles().filter(f => stripHtmlComments(readFileSync(f, 'utf8')).includes('common.asOf')).map(rel);
  assert.deepEqual(treffer, ['public/partials/komplett-status.html']);
});
