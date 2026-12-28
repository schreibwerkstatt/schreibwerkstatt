// Echo-Hinweis (lib/lektorat-echo.js): eine Stil-Korrektur, die ein Wort einsetzt,
// das in der Nähe schon steht, trägt Wort und Abstand. Der Befund bleibt.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { markEchoes, ECHO_WINDOW } = require('../../lib/lektorat-echo.js');
const { normalizeMatchText, countInText } = await import('../../public/js/utils/text-match.js');

const mark = (text, original, korrektur, opts = {}) => markEchoes(
  [{ typ: 'stil', original, korrektur, ...opts.f }], text,
  { isStyle: (t) => t !== 'grammatik', norm: normalizeMatchText, countInText, language: 'de', names: new Set(['stefan']), ...opts },
)[0].echo;

test('eingesetztes Wort steht davor oder danach: Wort, Gegenstück und Abstand', () => {
  assert.deepEqual(
    mark('Der Verkehr stockte wieder. Man kam bloss langsam voran.', 'Man kam bloss langsam voran.', 'Der Verkehr tröpfelte bloss.'),
    { wort: 'Verkehr', treffer: 'Verkehr', abstand: 4, danach: false });
  const e = mark('Man kam kaum voran. Dann stockte der Verkehr.', 'Man kam kaum voran.', 'Der Verkehr tröpfelte.');
  assert.equal(e.danach, true);
  assert.equal(e.abstand, 5);
});

test('Grundform und Wortstamm zählen, blosse Buchstabengleichheit nicht', () => {
  assert.equal(mark('Er las den Brief. Dann studierte er ihn erneut.', 'Dann studierte er ihn erneut.', 'Dann musste er ihn wieder lesen.')?.wort, 'lesen');
  assert.equal(mark('Die Verkehrsteilnehmer hupten. Man kam kaum voran.', 'Man kam kaum voran.', 'Der Verkehr stand.')?.treffer, 'Verkehrsteilnehmer');
  assert.equal(mark('Es war leicht. Er musste sich nähern.', 'Er musste sich nähern.', 'Er musste sich heranschleichen.'), undefined);
  assert.equal(mark('Er kaufte einen Standard. Er ging weg.', 'Er ging weg.', 'Er räumte den Stand.'), undefined);
});

test('zweites Vorkommen innerhalb der Korrektur', () => {
  assert.equal(mark('Er hielt an und vor allem kurz inne.', 'hielt an und vor allem kurz inne', 'hielt an und hielt vor allem kurz inne')?.wort, 'hielt');
});

test('kein Hinweis: Wort stand schon im Original, Name, Funktionswort, zu weit weg', () => {
  assert.equal(mark('Der Verkehr stockte. Der Verkehr kam nicht voran.', 'Der Verkehr kam nicht voran.', 'Der Verkehr stand.'), undefined);
  assert.equal(mark('Stefan schlief. Er ging heim.', 'Er ging heim.', 'Stefan ging heim.'), undefined);
  assert.equal(mark('Er wollte nicht, aber er kam. Man ging.', 'Man ging.', 'Aber man ging.'), undefined);
  const weit = `Der Verkehr stockte. ${'Und so ging es dahin. '.repeat(ECHO_WINDOW)}Man kam kaum voran.`;
  assert.equal(mark(weit, 'Man kam kaum voran.', 'Der Verkehr stand.'), undefined);
});

test('nur Stil-Typen, nie bei mehrdeutiger Stelle, ein veralteter Hinweis fällt weg', () => {
  const t = 'Der Verkehr stockte. Man kam kaum voran.';
  assert.equal(mark(t, 'Man kam kaum voran.', 'Der Verkehr stand.', { f: { typ: 'grammatik' } }), undefined);
  assert.equal(mark(`${t} Man kam kaum voran.`, 'Man kam kaum voran.', 'Der Verkehr stand.'), undefined);
  assert.equal(mark(t, 'Man kam kaum voran.', 'Es stockte nichts Neues.'.replace('stockte', 'fehlte'), { f: { echo: { wort: 'alt' } } }), undefined);
});

test('Umbruch und Anführungszeichen im Text stören die Fundstelle nicht', () => {
  assert.equal(mark('Der Verkehr stockte.\n\nMan  sagte «nein».', 'Man sagte "nein".', 'Im Verkehr sagte man "nein".')?.wort, 'Verkehr');
});
