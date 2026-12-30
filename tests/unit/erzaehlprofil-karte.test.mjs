// Erzählprofil-Karte: Kurve mit geplanten Kapiteln, Abweichungs-Gruppen, Zitatstand, Datum.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { erzaehlprofilMethods } from '../../public/js/book/erzaehlprofil.js';
import { quoteIsMissing } from '../../public/js/passage-links.js';

let saved;
beforeEach(() => { saved = globalThis.window; globalThis.window = { __app: { t: (k, p) => k + (p ? JSON.stringify(p) : ''), $store: { shell: { uiLocale: 'de' } } } }; });
afterEach(() => { globalThis.window = saved; });
const card = (result) => ({ ...erzaehlprofilMethods, erzaehlprofilResult: result });

test('Kurve: geplante Kapitel stehen an ihrem Platz und sind als geplant markiert', () => {
  const c = card({
    chapters: [{ chapter_id: 1, kapitel: 'A', pos: 0, intensitaet: 3 }, { chapter_id: 3, kapitel: 'C', pos: 2, intensitaet: 5 }],
    plannedChapters: [{ chapter_id: 2, kapitel: 'B', pos: 1 }, { chapter_id: 4, kapitel: 'D', pos: 3 }],
  });
  assert.deepEqual(c.erzaehlprofilCurve().map(p => [p.kapitel, p.intensitaet, p.geplant]),
    [['A', 3, false], ['B', 0, true], ['C', 5, false], ['D', 0, true]]);
});

test('Abweichungen: getrennt nach Perspektive und Erzählzeit, mit Kapiteln', () => {
  const c = card({ chapters: [{ chapter_id: 1, tempus_abweichung: true }, { chapter_id: 2, tempus_abweichung: true, pov_abweichung: true }, { chapter_id: 3 }] });
  assert.deepEqual(c.erzaehlprofilDeviationGroups().map(g => [g.key.replace('erzaehlprofil.deviation', ''), g.chapters.map(x => x.chapter_id)]), [['Pov', [2]], ['Tempus', [1, 2]]]);
});

test('Gemischt: eigene Hinweis-Gruppe nach den Abweichungen', () => {
  const c = card({ chapters: [{ chapter_id: 1, tempus_gemischt: true }, { chapter_id: 2, tempus_abweichung: true, pov_gemischt: true }, { chapter_id: 3, pov_gemischt: true, tempus_gemischt: true }] });
  assert.deepEqual(c.erzaehlprofilDeviationGroups().map(g => [g.key.replace('erzaehlprofil.', ''), !!g.hinweis, g.chapters.map(x => x.chapter_id)]),
    [['deviationTempus', false, [2]], ['mixedPov', true, [2, 3]], ['mixedTempus', true, [1, 3]]]);
});

test('Stand: lesbares Datum statt Zeitstempel', () => {
  const label = card({ updated_at: '2020-01-02T10:00:00.000Z' }).erzaehlprofilUpdatedLabel();
  assert.ok(label);
  assert.doesNotMatch(label, /T10:00/);
});

test('Zitat: fehlt erst, wenn die Suche geantwortet und nichts gefunden hat', () => {
  assert.equal(quoteIsMissing({}, '1|x'), false);
  assert.equal(quoteIsMissing({ '1|x': null }, '1|x'), true);
  assert.equal(quoteIsMissing({ '1|x': 7 }, '1|x'), false);
});

test('Partial nutzt Datum, Zitatstand und Gruppen', () => {
  const html = readFileSync(new URL('../../public/partials/erzaehlprofil.html', import.meta.url), 'utf8');
  assert.match(html, /date: erzaehlprofilUpdatedLabel\(\)/);
  assert.equal((html.match(/!quoteMissing\(/g) || []).length, 1);
  assert.match(html, /erzaehlprofilDeviationGroups\(\)/);
});
