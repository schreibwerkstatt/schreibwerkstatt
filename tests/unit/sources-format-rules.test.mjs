// Stilregeln des Quellen-Formatierers, die an Randfaellen haengen: Abkuerzungs-
// punkt vor der Stellenangabe, Auflage im Sammelband-Beitrag, Serienkomma je
// Sprache, «und andere» bei Herausgebern, Chicago ohne Urheber, DOI-Formen,
// Seitenkuerzel, Sortierung bei gleichem Nachnamen und die «Ebd.»-Kette.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  formatFull, formatShort, formatFullRuns, labelsFor, runsToText,
  noteRuns, sortEntries, assignYearSuffixes,
} from '../../public/js/sources/format.js';
import { pageLabel, normalizeDoiValue } from '../../public/js/sources/format/runs.js';
import { sourceExternalUrl } from '../../public/js/sources/cite-popover.js';
import { buildEndnotes } from '../../lib/endnotes.js';

const DE = labelsFor('de');
const EN = labelsFor('en');

// ── Vollnote: Abkuerzungspunkt bleibt ────────────────────────────────────────

test('Vollnote: «o. J.» am Eintragsende behaelt seinen Punkt vor der Stelle', () => {
  const src = { id: 1, csl_type: 'book', authors: [{ family: 'Kafka', given: 'Franz' }], title: 'K. V' };
  const runs = noteRuns({ form: 'full', fullRuns: formatFullRuns(src, { style: 'numeric' }), loc: '7', labels: DE });
  assert.equal(runsToText(runs), 'Kafka, Franz: K. V. o. J., S. 7.');
  // Der Schlusspunkt des Eintrags selbst faellt weiterhin weg.
  const dated = { ...src, year: '1915' };
  const r2 = noteRuns({ form: 'full', fullRuns: formatFullRuns(dated, { style: 'numeric' }), loc: '7', labels: DE });
  assert.equal(runsToText(r2), 'Kafka, Franz: K. V. 1915, S. 7.');
});

// ── Sammelband-Beitrag: Auflage ──────────────────────────────────────────────

const CH = {
  id: 2, csl_type: 'chapter', authors: [{ family: 'A', given: 'Anna' }], title: 'Kap',
  editors: [{ family: 'Wolff', given: 'Kurt' }], container_title: 'Band', edition: '2',
  pages: '3-9', publisher: 'V', place: 'Leipzig', year: '2020',
};

test('Beitrag im Sammelband: die Auflage steht in allen drei Stilen', () => {
  assert.equal(formatFull(CH, { style: 'apa7', lang: 'de' }),
    'A, A. (2020). Kap. In K. Wolff (Hrsg.), Band (2. Aufl., S. 3–9). V.');
  assert.equal(formatFull(CH, { style: 'apa7', lang: 'en' }),
    'A, A. (2020). Kap. In K. Wolff (Ed.), Band (2nd ed., pp. 3–9). V.');
  assert.equal(formatFull(CH, { style: 'chicago-ad', lang: 'en' }),
    'A, Anna. 2020. “Kap.” In Band, edited by Kurt Wolff, 2nd ed., 3–9. Leipzig: V.');
  assert.equal(formatFull(CH, { style: 'numeric', lang: 'de' }),
    'A, Anna: Kap. In: Band, herausgegeben von Kurt Wolff, 2. Aufl., S. 3–9. Leipzig: V, 2020.');
});

// ── Herausgeber im «In»-Teil ─────────────────────────────────────────────────

const EDS3 = { ...CH, edition: null, editors: [
  { family: 'Wolff', given: 'Kurt' }, { family: 'Brod', given: 'Max' }, { family: 'Weltsch', given: 'Felix' }] };

test('drei Herausgeber: Serienkomma im Englischen, keins vor «und»', () => {
  assert.match(formatFull(EDS3, { style: 'apa7', lang: 'en' }), /In K\. Wolff, M\. Brod, & F\. Weltsch \(Eds\.\)/);
  assert.match(formatFull(EDS3, { style: 'chicago-ad', lang: 'en' }), /edited by Kurt Wolff, Max Brod, and Felix Weltsch,/);
  assert.match(formatFull(EDS3, { style: 'chicago-ad', lang: 'de' }), /herausgegeben von Kurt Wolff, Max Brod und Felix Weltsch,/);
});

test('Herausgeber «und andere» erscheint auch im «In»-Teil', () => {
  const src = { ...CH, edition: null, editors_et_al: true };
  assert.match(formatFull(src, { style: 'apa7', lang: 'de' }), /In K\. Wolff et al\. \(Hrsg\.\), Band/);
  assert.match(formatFull(src, { style: 'chicago-ad', lang: 'de' }), /herausgegeben von Kurt Wolff u\. a\.,/);
  assert.match(formatFull(src, { style: 'numeric', lang: 'en' }), /edited by Kurt Wolff et al\.,/);
});

// ── Chicago: Serienkomma, Seite im Kurzbeleg, Titel ohne Urheber ─────────────

const THREE = { id: 3, csl_type: 'book', title: 'T', year: '2020',
  authors: [{ family: 'A', given: 'Al' }, { family: 'B', given: 'Bo' }, { family: 'C', given: 'Cy' }] };

test('Chicago: Serienkomma nur im Englischen', () => {
  assert.equal(formatShort(THREE, { style: 'chicago-ad', lang: 'en' }), '(A, B, and C 2020)');
  assert.equal(formatShort(THREE, { style: 'chicago-ad', lang: 'de' }), '(A, B und C 2020)');
  assert.equal(formatFull(THREE, { style: 'chicago-ad', lang: 'en' }), 'A, Al, Bo B, and Cy C. 2020. T.');
  assert.equal(formatFull(THREE, { style: 'chicago-ad', lang: 'de' }), 'A, Al, Bo B und Cy C. 2020. T.');
  const two = { ...THREE, authors: THREE.authors.slice(0, 2) };
  assert.equal(formatFull(two, { style: 'chicago-ad', lang: 'en' }), 'A, Al, and Bo B. 2020. T.');
  assert.equal(formatFull(two, { style: 'chicago-ad', lang: 'de' }), 'A, Al und Bo B. 2020. T.');
});

test('Chicago-Kurzbeleg englisch ohne «p.», deutsch mit «S.»', () => {
  const k = { id: 4, csl_type: 'book', authors: [{ family: 'Kafka' }], title: 'K' };
  assert.equal(formatShort(k, { style: 'chicago-ad', lang: 'en', loc: '44' }), '(Kafka n.d., 44)');
  assert.equal(formatShort(k, { style: 'chicago-ad', lang: 'de', loc: '44' }), '(Kafka o. J., S. 44)');
  assert.equal(formatShort(k, { style: 'apa7', lang: 'en', loc: '44' }), '(Kafka, n.d., p. 44)');
  // Selbst qualifizierte Stelle bleibt wie getippt.
  assert.equal(formatShort(k, { style: 'chicago-ad', lang: 'en', loc: 'chap. 3' }), '(Kafka n.d., chap. 3)');
});

test('Chicago ohne Urheber: Aufsatz- und Kapiteltitel in Anfuehrungszeichen', () => {
  const anon = { id: 5, csl_type: 'article', title: 'Anon Title', container_title: 'Journal', volume: '3', pages: '1-2', year: '2020' };
  assert.equal(formatFull(anon, { style: 'chicago-ad', lang: 'en' }), '“Anon Title.” 2020. Journal 3: 1–2.');
  assert.equal(formatFull({ ...anon, csl_type: 'chapter' }, { style: 'chicago-ad', lang: 'en' }),
    '“Anon Title.” 2020. In Journal, 1–2.');
});

// ── DOI-Formen ───────────────────────────────────────────────────────────────

test('DOI in jeder gaengigen Schreibweise wird zu https://doi.org/10.…', () => {
  for (const d of ['doi.org/10.1/x', 'https://www.doi.org/10.1/x', 'DOI 10.1/x', 'DOI: 10.1/x',
    'doi:10.1/x', '10.1/x', 'https://dx.doi.org/10.1/x', 'http://doi.org/10.1/x']) {
    assert.equal(normalizeDoiValue(d), '10.1/x', d);
    assert.equal(formatFull({ id: 6, csl_type: 'book', title: 'T', year: '2020', doi: d }, { style: 'apa7' }),
      'T. (2020). https://doi.org/10.1/x', d);
    assert.equal(sourceExternalUrl({ doi: d }), 'https://doi.org/10.1/x', d);
  }
  // Kein DOI: dann traegt die URL.
  assert.equal(normalizeDoiValue('nope'), '');
  assert.equal(sourceExternalUrl({ doi: 'nope', url: 'https://e.org/a' }), 'https://e.org/a');
  assert.equal(formatFull({ id: 7, csl_type: 'book', title: 'T', year: '2020', doi: 'nope', url: 'https://e.org/a' }, { style: 'apa7' }),
    'T. (2020). https://e.org/a');
});

// ── Seitenkuerzel ────────────────────────────────────────────────────────────

test('Seiten mit eigenem Kuerzel werden nicht doppelt beschriftet', () => {
  assert.equal(pageLabel('S. 3-9', DE), 'S. 3–9');
  assert.match(formatFull({ ...CH, edition: null, pages: 'S. 3-9' }, { style: 'apa7' }), /Band \(S\. 3–9\)/);
});

test('«44f.» und «44 f.» sind beide Mehrzahl', () => {
  assert.equal(pageLabel('44f.', EN), 'pp. 44f.');
  assert.equal(pageLabel('44 f.', EN), 'pp. 44 f.');
  assert.equal(pageLabel('44ff.', EN), 'pp. 44ff.');
  assert.equal(pageLabel('44', EN), 'p. 44');
});

// ── Sortierung bei gleichem Nachnamen ────────────────────────────────────────

test('gleicher Nachname: Vorname entscheidet vor Jahr und Titel, kein Jahres-Buchstabe', () => {
  const ma = { id: 6, csl_type: 'book', authors: [{ family: 'Müller', given: 'Anna' }], title: 'Beta', year: '2020' };
  const mb = { id: 7, csl_type: 'book', authors: [{ family: 'Müller', given: 'Berta' }], title: 'Alpha', year: '2020' };
  assert.deepEqual(sortEntries([mb, ma]).map(s => s.id), [6, 7]);
  assert.equal(assignYearSuffixes([ma, mb]).size, 0);
  // Dieselbe Person mit ausgeschriebenem und abgekuerztem Vornamen bleibt eine.
  const ma2 = { ...ma, id: 8, authors: [{ family: 'Müller', given: 'A.' }], title: 'Gamma' };
  assert.deepEqual([...assignYearSuffixes([ma, ma2])], [[6, 'a'], [8, 'b']]);
});

// ── «Ebd.»-Kette im Anmerkungsapparat ────────────────────────────────────────

const SRC = (id, over = {}) => ({
  id, csl_type: 'book', authors: [{ family: 'Müller', given: 'Anna' }],
  title: `Titel ${id}`, year: '2020', publisher: 'Verlag', ...over,
});
const chip = (id, loc = '') =>
  `<span class="cite" data-src="${id}"${loc ? ` data-loc="${loc}"` : ''}>(x)</span>`;
const ctx = (sources) => ({
  style: 'apa7', lang: 'de', notesMode: 'endnotes', suffixes: new Map(),
  sourcesById: new Map(sources.map(s => [s.id, s])),
});
const grp = (html) => [{
  chapter: { id: 1, name: 'K1', parent_chapter_id: null }, chapterId: 1,
  pages: [{ p: { id: 100, name: 'S0' }, pd: { html } }],
}];

test('Beleg ohne Stelle nach Beleg mit Stelle ist kein «Ebd.»', async () => {
  const r = await buildEndnotes(grp(`<p>A ${chip(7, '44')} B ${chip(7)}</p>`), ctx([SRC(7)]));
  const notes = r.groups[0].notes;
  assert.equal(notes[1].form, 'opCit');
  assert.equal(notes[1].text, 'Müller, a. a. O.');
});

test('ein unaufgeloester Beleg dazwischen bricht die «Ebd.»-Kette', async () => {
  const r = await buildEndnotes(grp(`<p>A ${chip(7, '44')} B ${chip(99)} C ${chip(7, '44')}</p>`), ctx([SRC(7)]));
  const notes = r.groups[0].notes;
  assert.equal(notes.length, 2);
  assert.equal(notes[1].form, 'opCit');
});
