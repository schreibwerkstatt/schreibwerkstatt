// Text-Logik der Synonymsuche (public/js/editor/shared/synonym-text.js) und
// Satz-Aufbereitung des Prompts (public/js/prompts/synonym.js).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeSynonymWord, wordBoundsAt, sentenceAround, windowAround,
  isSentenceStart, matchSynonymCase, SENTENCE_MAX,
  sentenceSpan, withoutDuplicates, groupSynonyms,
} from '../../public/js/editor/shared/synonym-text.js';
import { prepareSynonymSatz, buildSynonymPrompt, SYNONYM_SATZ_MAX } from '../../public/js/prompts/synonym.js';

test('normalizeSynonymWord: Apostrophe, zerlegte Umlaute, Randzeichen', () => {
  assert.equal(normalizeSynonymWord('geht’s'), 'geht’s');
  assert.equal(normalizeSynonymWord("geht's"), "geht's");
  assert.equal(normalizeSynonymWord('für'), 'für');
  assert.equal(normalizeSynonymWord('Haus-'), 'Haus');
  assert.equal(normalizeSynonymWord(' Wort '), 'Wort');
  assert.equal(normalizeSynonymWord('zwei Wörter'), '');
  assert.equal(normalizeSynonymWord('-'), '');
});

test('wordBoundsAt: Randzeichen bleiben ausserhalb der Ersetzung', () => {
  const t = 'Haus- und Gartenarbeit';
  const hit = wordBoundsAt(t, 2);
  assert.deepEqual(hit, { start: 0, end: 4, word: 'Haus' });
  assert.equal(wordBoundsAt('Na, geht’s?', 6).word, 'geht’s');
  assert.equal(wordBoundsAt('a  b', 2), null);
});

test('sentenceAround: Abkürzungen und Ordinalzahlen beenden keinen Satz', () => {
  const full = 'Er kam spät. Am 3. Mai sah er z. B. den Dr. Meier im Park. Dann ging er.';
  const off = full.indexOf('Park');
  assert.equal(sentenceAround(full, off, 4), 'Am 3. Mai sah er z. B. den Dr. Meier im Park.');
});

test('sentenceAround: schliessende Anführung gehört zum Satz', () => {
  const full = '«Komm schnell!» Sie lief.';
  assert.equal(sentenceAround(full, full.indexOf('schnell'), 7), '«Komm schnell!»');
});

test('sentenceAround: Absatz ohne Satzzeichen wird um das Wort gekürzt', () => {
  const full = Array.from({ length: 400 }, (_, i) => `w${i}`).join(' ');
  const off = full.indexOf('w300');
  const out = sentenceAround(full, off, 4);
  assert.ok(out.length <= SENTENCE_MAX + 2, `zu lang: ${out.length}`);
  assert.ok(out.includes('w300'));
  assert.ok(out.startsWith('…') && out.endsWith('…'));
});

test('windowAround: kurzer Text bleibt unverändert', () => {
  assert.equal(windowAround('kurz', 0, 4, 100), 'kurz');
});

test('isSentenceStart', () => {
  assert.equal(isSentenceStart(''), true);
  assert.equal(isSentenceStart('Er lief. '), true);
  assert.equal(isSentenceStart('Er sagte: «'), false);
  assert.equal(isSentenceStart('Er lief. «'), true);
  assert.equal(isSentenceStart('z. B. '), false);
  assert.equal(isSentenceStart('Er lief '), false);
});

test('matchSynonymCase: Satzanfang, Versalien, Satzmitte', () => {
  assert.equal(matchSynonymCase('Schnell', 'rasch', true), 'Rasch');
  assert.equal(matchSynonymCase('schnell', 'rasch', false), 'rasch');
  assert.equal(matchSynonymCase('Haus', 'Gebäude', false), 'Gebäude');
  assert.equal(matchSynonymCase('Haus', 'gebäude', false), 'gebäude');
  assert.equal(matchSynonymCase('SCHNELL', 'rasch', false), 'RASCH');
  assert.equal(matchSynonymCase('A', 'ein', true), 'Ein');
});

test('prepareSynonymSatz: markiert das erste ganze Vorkommen', () => {
  assert.equal(prepareSynonymSatz('arme', 'Die Armee und die arme Frau.'), 'Die Armee und die ⟦arme⟧ Frau.');
  assert.equal(prepareSynonymSatz('Wort', 'Kein Treffer hier.'), 'Kein Treffer hier.');
  assert.equal(prepareSynonymSatz('a', 'x ⟦a⟧ y'), 'x ⟦a⟧ y');
});

test('prepareSynonymSatz: deckelt überlange Sätze um das Wort', () => {
  const satz = Array.from({ length: 600 }, (_, i) => `w${i}`).join(' ');
  const out = prepareSynonymSatz('w500', satz);
  assert.ok(out.length <= SYNONYM_SATZ_MAX + 4);
  assert.ok(out.includes('⟦w500⟧'));
});

test('buildSynonymPrompt: Sprache folgt dem Buch', () => {
  assert.match(buildSynonymPrompt('fast', 'He ran ⟦fast⟧.', 'en'), /^Suggest up to 10 synonyms/);
  assert.match(buildSynonymPrompt('schnell', 'Er lief ⟦schnell⟧.', 'de'), /^Schlage bis zu 10 Synonyme/);
  assert.match(buildSynonymPrompt('schnell', 'x', null), /^Schlage/);
});

test('buildSynonymPrompt: deutscher Prompt verlangt echte Umlaute', () => {
  assert.match(buildSynonymPrompt('trennen', 'Sie wollen sich ⟦trennen⟧.', 'de'), /echte Umlaute \(ä, ö, ü\), nie als ae\/oe\/ue/);
});

test('buildSynonymPrompt: verlangt die gebeugte Form, Unpassendes fällt weg', () => {
  const de = buildSynonymPrompt('mied', 'Abends ⟦mied⟧ sie Aufenthalte.', 'de');
  assert.match(de, /unverändert an der markierten Stelle/);
  assert.match(de, /«lief», nicht «laufen» oder «läuft»/);
  assert.match(de, /«er kommt an», nie «er ankommt»/);
  assert.match(de, /weglassen, statt es mit einem Vorbehalt/);
  assert.doesNotMatch(de, /Thesaurus/);
  const en = buildSynonymPrompt('ran', 'He ⟦ran⟧.', 'en');
  assert.match(en, /"walked", not "walk" or "walks"/);
});

test('buildSynonymPrompt: Thesaurus-Kandidaten stehen als ungebeugte Vorlage im Prompt', () => {
  const de = buildSynonymPrompt('mied', 'Abends ⟦mied⟧ sie Aufenthalte.', 'de', ['umgehen', 'scheuen']);
  assert.match(de, /Thesaurus.*Grundform.*umgehen, scheuen/s);
});

test('prepareSynonymSatz: markiert das Vorkommen an der übergebenen Position', () => {
  const satz = 'Er ist arm, sehr arm.';
  assert.equal(prepareSynonymSatz('arm', satz, 17), 'Er ist arm, sehr ⟦arm⟧.');
  assert.equal(prepareSynonymSatz('arm', satz, 7), 'Er ist ⟦arm⟧, sehr arm.');
});

test('prepareSynonymSatz: unpassende Position fällt aufs erste Vorkommen zurück', () => {
  const satz = 'Er ist arm, sehr arm.';
  assert.equal(prepareSynonymSatz('arm', satz, 3), 'Er ist ⟦arm⟧, sehr arm.');
  assert.equal(prepareSynonymSatz('arm', satz, 999), 'Er ist ⟦arm⟧, sehr arm.');
  assert.equal(prepareSynonymSatz('arm', satz, -1), 'Er ist ⟦arm⟧, sehr arm.');
});

test('prepareSynonymSatz: Position überlebt Kürzung und Whitespace-Kollaps', () => {
  const head = 'arm ' + Array.from({ length: 300 }, (_, i) => `w${i}`).join('  ');
  const satz = `${head} arm ende`;
  const off = satz.lastIndexOf('arm');
  const out = prepareSynonymSatz('arm', satz, off);
  assert.ok(out.includes('⟦arm⟧ ende'), out.slice(-40));
  assert.ok(out.length <= SYNONYM_SATZ_MAX + 4);
});

test('sentenceSpan: liefert die Position des Worts im geschnittenen Satz', () => {
  const full = 'Er kam. Er ist arm, sehr arm. Dann ging er.';
  const off = full.lastIndexOf('arm');
  const { text, at } = sentenceSpan(full, off, 3);
  assert.equal(text, 'Er ist arm, sehr arm.');
  assert.equal(text.slice(at, at + 3), 'arm');
  assert.equal(at, 17);
});

test('sentenceSpan: Position stimmt auch im gekürzten Fenster', () => {
  const full = Array.from({ length: 400 }, (_, i) => `w${i}`).join(' ');
  const off = full.indexOf('w300');
  const { text, at } = sentenceSpan(full, off, 4);
  assert.equal(text.slice(at, at + 4), 'w300');
  assert.equal(text, sentenceAround(full, off, 4));
});

test('withoutDuplicates: entfernt Einträge, die die andere Liste schon führt', () => {
  const thes = [{ wort: 'rasch' }, { wort: 'flink' }];
  const ki = [{ wort: 'Rasch' }, { wort: 'zügig' }, { wort: 'flink ' }];
  assert.deepEqual(withoutDuplicates(ki, thes).map(s => s.wort), ['zügig']);
  assert.deepEqual(withoutDuplicates(ki, []), ki);
});

test('groupSynonyms: Bedeutungsgruppen in Reihenfolge, gedeckelt', () => {
  const list = [
    { wort: 'a', gruppe: 0 }, { wort: 'b', gruppe: 0 },
    { wort: 'c', gruppe: 1 }, { wort: 'd' }, { wort: 'e', gruppe: 2 },
  ];
  const all = groupSynonyms(list);
  assert.deepEqual(all.map(g => g.map(s => s.wort)), [['a', 'b'], ['c', 'd'], ['e']]);
  assert.deepEqual(groupSynonyms(list, 2).map(g => g.length), [2, 2]);
  // Ohne gruppe (alte Server, KI): eine einzige Gruppe.
  assert.deepEqual(groupSynonyms([{ wort: 'x' }, { wort: 'y' }]).map(g => g.length), [2]);
});

// ── Gekürzte Thesaurus-Ansicht ────────────────────────────────────────────

import { visibleSynonymGroups } from '../../public/js/editor/shared/synonym-text.js';

// Gruppen mit den angegebenen Wortzahlen; Wort = «g<Gruppe>w<Nr>».
const groupsOf = (...sizes) => sizes.map((n, g) => Array.from({ length: n }, (_, i) => ({ wort: `g${g}w${i}`, gruppe: g })));
const sizesOf = (r) => r.groups.map(g => g.length);

test('visibleSynonymGroups: leer', () => {
  assert.deepEqual(visibleSynonymGroups([]), { groups: [], hasMore: false });
  assert.deepEqual(visibleSynonymGroups(null), { groups: [], hasMore: false });
  assert.deepEqual(visibleSynonymGroups([[], []]), { groups: [], hasMore: false });
});

test('visibleSynonymGroups: genau acht Wörter passen ganz, ein neuntes nicht', () => {
  const r8 = visibleSynonymGroups(groupsOf(3, 5));
  assert.deepEqual(sizesOf(r8), [3, 5]);
  assert.equal(r8.hasMore, false);
  const r9 = visibleSynonymGroups(groupsOf(3, 5, 1));
  assert.deepEqual(sizesOf(r9), [3, 5]);
  assert.equal(r9.hasMore, true);
});

test('visibleSynonymGroups: erste Gruppe zu lang → auf acht gekürzt, Rest verborgen', () => {
  const r = visibleSynonymGroups(groupsOf(12, 2));
  assert.deepEqual(sizesOf(r), [8]);
  assert.deepEqual(r.groups[0].map(s => s.wort), Array.from({ length: 8 }, (_, i) => `g0w${i}`));
  assert.equal(r.hasMore, true);
  // Auch ohne weitere Gruppe: die gekürzte erste zählt als «mehr».
  assert.equal(visibleSynonymGroups(groupsOf(9)).hasMore, true);
  assert.equal(visibleSynonymGroups(groupsOf(8)).hasMore, false);
});

test('visibleSynonymGroups: spätere kleine Gruppe rückt nicht vor', () => {
  // «Haus»-ähnlich: 4 + 6 > 8 → nach der ersten Schluss, obwohl die dritte passte.
  const r = visibleSynonymGroups(groupsOf(4, 6, 1, 5, 6));
  assert.deepEqual(sizesOf(r), [4]);
  assert.equal(r.hasMore, true);
});

test('visibleSynonymGroups: Einträge ohne `gruppe` bilden eine Gruppe und werden gekürzt', () => {
  const list = Array.from({ length: 11 }, (_, i) => ({ wort: `w${i}` }));
  const r = visibleSynonymGroups(groupSynonyms(list));
  assert.deepEqual(sizesOf(r), [8]);
  assert.equal(r.hasMore, true);
  assert.deepEqual(sizesOf(visibleSynonymGroups(groupSynonyms(list), 20)), [11]);
});

// ── Stelle noch gültig / Tastatur im Picker ──────────────────────────────

import { synonymRangeHolds, synonymPickerKey } from '../../public/js/editor/shared/synonym-text.js';

const fakeRange = (text) => ({ toString: () => text });

test('visibleSynonymGroups: Grundform-Treffer (0 Wörter) ganz eingeklappt', () => {
  assert.deepEqual(visibleSynonymGroups([[{ wort: 'scheuen' }]], 0), { groups: [], hasMore: true });
  assert.deepEqual(visibleSynonymGroups([], 0), { groups: [], hasMore: false });
});

test('synonymRangeHolds: unverändertes Wort gilt, verändertes oder gelöschtes nicht', () => {
  assert.equal(synonymRangeHolds(fakeRange('Haus'), 'Haus'), true);
  assert.equal(synonymRangeHolds(fakeRange('Hausx'), 'Haus'), false);
  assert.equal(synonymRangeHolds(fakeRange(''), 'Haus'), false);
  assert.equal(synonymRangeHolds(null, 'Haus'), false);
});

test('synonymRangeHolds: Randzeichen und NFD wie beim Markieren', () => {
  assert.equal(synonymRangeHolds(fakeRange('«Haus»'.slice(1, 5)), 'Haus'), true);
  assert.equal(synonymRangeHolds(fakeRange('-Haus-'), 'Haus'), true);
  assert.equal(synonymRangeHolds(fakeRange('Häuser'), 'Häuser'), true);
});

const key = (k, extra = {}) => ({ key: k, isComposing: false, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, ...extra });

test('synonymPickerKey: Pfeile wandern zyklisch, Start ohne Auswahl', () => {
  assert.deepEqual(synonymPickerKey(key('ArrowDown'), { count: 3, active: -1 }), { action: 'move', index: 0 });
  assert.deepEqual(synonymPickerKey(key('ArrowDown'), { count: 3, active: 2 }), { action: 'move', index: 0 });
  assert.deepEqual(synonymPickerKey(key('ArrowUp'), { count: 3, active: -1 }), { action: 'move', index: 2 });
  assert.deepEqual(synonymPickerKey(key('ArrowUp'), { count: 3, active: 0 }), { action: 'move', index: 2 });
  assert.equal(synonymPickerKey(key('ArrowDown'), { count: 0, active: -1 }), null);
});

test('synonymPickerKey: Enter übernimmt nur mit Auswahl, sonst gehört es dem Editor', () => {
  assert.deepEqual(synonymPickerKey(key('Enter'), { count: 3, active: 1 }), { action: 'apply', index: 1 });
  assert.equal(synonymPickerKey(key('Enter'), { count: 3, active: -1 }), null);
  assert.equal(synonymPickerKey(key('Enter', { shiftKey: true }), { count: 3, active: 1 }), null);
});

test('synonymPickerKey: gehaltenes Enter (repeat) übernimmt nichts, bleibt aber beim Picker', () => {
  assert.deepEqual(synonymPickerKey(key('Enter', { repeat: true }), { count: 3, active: 1 }), { action: 'none' });
  assert.equal(synonymPickerKey(key('Enter', { repeat: true }), { count: 3, active: -1 }), null);
  assert.deepEqual(synonymPickerKey(key('ArrowDown', { repeat: true }), { count: 3, active: 0 }), { action: 'move', index: 1 });
});

test('synonymPickerKey: Escape schliesst, IME-Komposition und Modifier bleiben unberührt', () => {
  assert.deepEqual(synonymPickerKey(key('Escape'), { count: 0, active: -1 }), { action: 'close' });
  assert.equal(synonymPickerKey(key('Escape', { isComposing: true }), { count: 3, active: 0 }), null);
  assert.equal(synonymPickerKey(key('ArrowDown', { metaKey: true }), { count: 3, active: 0 }), null);
  assert.equal(synonymPickerKey(key('a'), { count: 3, active: 0 }), null);
});

test('synonymPickerKey: das Kürzel bei offenem Picker löst nichts aus (gehalten oder doppelt gedrückt)', () => {
  const hot = (extra) => key('S', { ctrlKey: true, shiftKey: true, ...extra });
  assert.deepEqual(synonymPickerKey(hot(), { count: 2, active: -1 }), { action: 'none' });
  assert.deepEqual(synonymPickerKey(hot({ repeat: true }), { count: 0, active: -1 }), { action: 'none' });
});

test('claimSynonymJob: nur die letzte Anfrage zum selben Schlüssel darf den Job löschen', async () => {
  const { claimSynonymJob } = await import('../../public/js/editor/shared/synonym-text.js');
  const a = claimSynonymJob('k');
  const b = claimSynonymJob('k');
  const other = claimSynonymJob('x');
  assert.equal(a(), false);
  assert.equal(b(), true);
  assert.equal(b(), false, 'zweites Freigeben zählt nicht');
  assert.equal(other(), true);
});
