// Live-Stilmarkierungen: Erkennung (public/js/shared/style-analysis.js).
// Kern-Invariante: Füllwort-, Adverb- und Passiv-Treffer (Adverb und Passiv
// teilen sich die Kategorie `weak`, unterschieden über `rule`) zählen genau die
// Stellen, die die Stil-Heatmap zählt (lib/page-index.js#computeStyleStats) —
// eine Quelle, keine zweite Liste im Browser.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  analyzeStyleText, normalizeStyleMarkPrefs, nameStopwords,
  STYLE_KINDS, SENTENCE_MAX, REP_WINDOW, REP_NEAR,
} from '../../public/js/shared/style-analysis.js';

const require = createRequire(import.meta.url);
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
const { computeStyleStats } = require('../../lib/page-index.js');
const { createLemmatizer } = require('../../lib/lexicon/lemma.js');
const { makeRepetitionKey } = require('../../public/js/shared/repetition-key.js');
// Derselbe Grundform-Schlüssel, den die Heatmap nimmt — im Browser lädt die Karte das Lexikon nach.
const repetitionKey = makeRepetitionKey(createLemmatizer());

const count = (hits, kind) => hits.filter(h => h.kind === kind).length;
const countRule = (hits, rule) => hits.filter(h => h.kind === 'weak' && h.rule === rule).length;

const SAMPLES_DE = [
  'Eigentlich wollte sie nur kurz gehen. Er war wirklich sehr müde, irgendwie halt.',
  'Das Haus wurde gestern verkauft. Die Briefe werden morgen abgeholt, glücklicherweise.',
  'Dr. Meier kam um 14.30 Uhr, d. h. z. B. pünktlich. Er sagte: «Na?» Dann ging er schliesslich.',
  'Kapitel Eins\nSie ging langsam nach Hause, plötzlich blieb sie stehen. Vielleicht war es eben doch zu spät.',
];
const SAMPLES_EN = [
  'She just really wanted to leave. It was basically over, honestly.',
  'The letter was never told to anyone. The house was quickly sold and the cars were taken.',
  "He couldn't sleep. Perhaps it was simply too late; anyway, he was tired.",
];

for (const [lang, samples] of [['de', SAMPLES_DE], ['en', SAMPLES_EN]]) {
  for (const text of samples) {
    test(`Heatmap-gleich (${lang}): ${text.slice(0, 40)}…`, () => {
      const stats = computeStyleStats(text, { language: lang });
      const hits = analyzeStyleText(text, { language: lang });
      assert.equal(count(hits, 'filler'), stats.filler_count, 'Füllwörter');
      assert.equal(countRule(hits, 'adverb'), stats.adverb_count, 'Adverbien');
      assert.equal(countRule(hits, 'passive'), stats.passive_count, 'Passiv');
      assert.equal(count(hits, 'weak'), stats.adverb_count + stats.passive_count, 'Adverb & Passiv');
    });
  }
}

test('Treffer-Offsets zeigen auf das Wort im Text', () => {
  const text = 'Er war wirklich müde. Das Haus wurde verkauft.';
  const hits = analyzeStyleText(text, { language: 'de' });
  const byKind = (k) => hits.filter(h => h.kind === k).map(h => text.slice(h.start, h.end));
  assert.deepEqual(byKind('filler'), ['wirklich']);
  assert.deepEqual(hits.filter(h => h.rule === 'passive').map(h => text.slice(h.start, h.end)), ['wurde']);
});

test('EN-Passiv markiert Hilfsverb bis Partizip', () => {
  const text = 'The letter was never told to anyone.';
  const [p] = analyzeStyleText(text, { language: 'en', cats: { filler: false, long: false, repeat: false } });
  assert.equal(text.slice(p.start, p.end), 'was never told');
});

test('Langer Satz: Wortzahl wie die Heatmap-Satzlänge, Schwelle exklusiv', () => {
  const words = Array.from({ length: 21 }, (_, i) => 'Wort' + String.fromCharCode(97 + (i % 26))).join(' ');
  const text = `Kurz. ${words}.`;
  const lens = JSON.parse(computeStyleStats(text, { language: 'de' }).sentence_lens);
  const only = { filler: false, weak: false, repeat: false };
  const hits = analyzeStyleText(text, { language: 'de', cats: only, sentenceMax: 20 });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].words, lens[1]);
  assert.equal(text.slice(hits[0].start, hits[0].end), words + '.');
  assert.equal(analyzeStyleText(text, { language: 'de', cats: only, sentenceMax: 21 }).length, 0);
});

test('Langer Satz: Absatzgrenze beendet den Satz', () => {
  const block = Array.from({ length: 15 }, () => 'Haus').join(' ');
  const only = { filler: false, weak: false, repeat: false };
  assert.equal(analyzeStyleText(`${block}\n${block}`, { cats: only, sentenceMax: 20 }).length, 0);
  assert.equal(analyzeStyleText(`${block} ${block}`, { cats: only, sentenceMax: 20 }).length, 1);
});

test('Wiederholung: im Fenster beide Stellen, ausserhalb keine', () => {
  const only = { filler: false, weak: false, long: false };
  const gap = (n) => Array.from({ length: n }, (_, i) => 'x' + i).join(' ');
  const near = `Der Garten lag still. ${gap(5)} Im Garten blühte nichts.`;
  const hits = analyzeStyleText(near, { cats: only, repWindow: 20 });
  assert.deepEqual(hits.map(h => near.slice(h.start, h.end)), ['Garten', 'Garten']);
  const far = `Der Garten lag still. ${gap(30)} Im Garten blühte nichts.`;
  assert.equal(analyzeStyleText(far, { cats: only, repWindow: 20 }).length, 0);
});

test('Wiederholung: frühere Stelle zeigt nach vorn, spätere nach hinten', () => {
  const only = { filler: false, weak: false, long: false };
  const text = 'Der Garten lag still. Im Garten blühte nichts.';
  const [first, second] = analyzeStyleText(text, { cats: only });
  assert.equal(first.distance, 4);
  assert.equal(first.after, true);
  assert.equal(second.distance, 4);
  assert.ok(!second.after);
});

test('Wiederholung: Stoppwörter, kurze Wörter und Namen zählen nicht', () => {
  const only = { filler: false, weak: false, long: false };
  const text = 'Anna sagte nicht viel. Anna sagte nicht viel. Und und und.';
  const hits = analyzeStyleText(text, { cats: only, extraStopwords: nameStopwords(['Anna Berg']) });
  // «viel» ist Funktionswort (shared/function-words-de.js), «nicht» Basis-Stoppwort.
  assert.deepEqual([...new Set(hits.map(h => h.token))], ['sagte']);
  for (const [name, other] of [['Strauß', 'Strauss'], ['Strauss', 'Strauß']]) {
    assert.deepEqual(analyzeStyleText(`${other} kam. ${other} ging.`, { cats: only, extraStopwords: nameStopwords([name]) }), [], name);
  }
});

test('Wiederholung: Funktionswörter zählen nicht — in Marken und Heatmap gleich', () => {
  const only = { filler: false, weak: false, long: false };
  // Grammatik, die ohne volle Liste jede Wiederholung anführte (Prod-Abschnitt
  // «Die zerbrochene Familie»: «sich» 36×, «konnte» 15×), plus ß-Form «muß».
  const text = Array(4).fill('Er konnte sich nicht wehren, er wollte es nicht, er muß gehen, diese Mauer würde fallen.').join(' ');
  const hits = analyzeStyleText(text, { cats: only, language: 'de', repetitionKey });
  assert.deepEqual([...new Set(hits.map(h => h.token))].sort(), ['fallen', 'gehen', 'mauer', 'wehren']);
  const top = JSON.parse(computeStyleStats(text, { language: 'de' }).repetition_data).top.map(t => t.word).sort();
  assert.deepEqual(top, ['fallen', 'gehen', 'mauer', 'wehren']);

  const en = Array(4).fill('She would have known that there was nothing left.').join(' ');
  const enHits = analyzeStyleText(en, { cats: only, language: 'en' });
  assert.deepEqual([...new Set(enHits.map(h => h.token))].sort(), ['known', 'left']);
});

test('Wiederholung: Genitiv eines Namens zählt wie der Name — in Marken und Heatmap gleich', () => {
  const only = { filler: false, weak: false, long: false };
  // Prod «Die zerbrochene Familie»: «Stefans» stand als Wiederholung da, obwohl
  // «Stefan» als Figur gefiltert war. Namen auf s/x/z: Apostroph-Genitiv
  // («Hans'») liefert der Tokenizer als Grundform; englisch «Stefan's».
  const names = ['Stefan', 'Hans Muster', 'Tom'];
  const text = Array(3).fill("Stefans Blick traf Hans' Hand, Stefan's Hut, Toms Tasche.").join(' ');
  const hits = analyzeStyleText(text, { cats: only, extraStopwords: nameStopwords(names), repetitionKey });
  assert.deepEqual([...new Set(hits.map(h => h.token))].sort(), ['blick', 'hand', 'tasche', 'treffen']);
  const extra = nameStopwords(names);
  const top = JSON.parse(computeStyleStats(text, { language: 'de', extraStopwords: extra }).repetition_data).top.map(t => t.word).sort();
  assert.deepEqual(top, ['blick', 'hand', 'tasche', 'treffen']);
});

test('Wiederholung: `other` nennt das Gegenstück, wie es im Text steht — nicht die Grundform', () => {
  const only = { filler: false, weak: false, long: false };
  const text = 'Er schlief auf dem Sofa ein. Morgens blieb er auf dem Sofa. Er ging hinaus, wollte aber gar nicht gehen.';
  for (const key of [repetitionKey, undefined]) {
    const sofa = analyzeStyleText(text, { cats: only, language: 'de', repetitionKey: key }).filter(h => h.token === 'sofa');
    assert.deepEqual(sofa.map(h => h.other), ['Sofa', 'Sofa']);
  }
  const gehen = analyzeStyleText(text, { cats: only, language: 'de', repetitionKey }).filter(h => h.token === 'gehen');
  // Vorwärts-Marke nennt die spätere, Rückwärts-Marke die frühere Form.
  assert.deepEqual(gehen.map(h => [text.slice(h.start, h.end), h.other]), [['ging', 'gehen'], ['gehen', 'ging']]);
});

test('Wiederholung: `label` ist die Grundform in lesbarer Schreibweise — Nomen gross, Satzanfang zählt nicht', () => {
  const only = { filler: false, weak: false, long: false };
  const labels = (text, opts = {}) => [...new Set(analyzeStyleText(text, { cats: only, language: 'de', repetitionKey, ...opts }).map(h => h.label))].sort();
  assert.deepEqual(labels('Er sah das Haus. Vor der Tür des Hauses stand er.'), ['Haus']);
  // «Sofas» am Satzanfang, das Gegenstück mitten im Satz entscheidet.
  assert.deepEqual(labels('Sofas mag er. Er liegt auf dem Sofa.'), ['Sofa']);
  assert.deepEqual(labels('Langsam kam er. Sie sprach langsam.'), ['langsam']);
  assert.deepEqual(labels('Er ging hinaus. Dann wollte er gehen.'), ['gehen']);
  assert.deepEqual(labels('Er kam zur NATO. Neben der NATO stand er.', { repetitionKey: null }), ['NATO']);
  assert.deepEqual(labels('Der Garten lag da. Er sah den Garten.', { repetitionKey: null }), ['Garten']);
});

test('Wiederholung nach Grundform — in Marken und Heatmap gleich, ohne Lexikon Wortform', () => {
  const only = { filler: false, weak: false, long: false };
  // «Hauses»/«Haus», «ging»/«gehen»/«gegangen» sind je eine Wiederholung;
  // «Sucht» (Nomen, mitten im Satz gross) ist nicht «suchen».
  const text = 'Er ging zum Haus. Vor dem Hauses Tür sucht er. Dann wollte er gehen, die Sucht war gegangen.';
  const hits = analyzeStyleText(text, { cats: only, language: 'de', repetitionKey });
  const byToken = (hs) => [...new Set(hs.map(h => h.token))].sort();
  assert.deepEqual(byToken(hits), ['gehen', 'haus']);
  assert.deepEqual(hits.filter(h => h.token === 'gehen').map(h => text.slice(h.start, h.end)), ['ging', 'gehen', 'gegangen']);
  const page = Array(3).fill(text).join(' ');
  const top = JSON.parse(computeStyleStats(page, { language: 'de' }).repetition_data).top.map(t => t.word);
  for (const w of ['gehen', 'haus', 'sucht', 'suchen']) assert.ok(top.includes(w), w);
  // Ohne Schlüssel (Lexikon im Browser noch nicht geladen): Wortformen — dann
  // sind «sucht» und «Sucht» eins, «ging» und «gehen» zwei.
  assert.deepEqual(byToken(analyzeStyleText(text, { cats: only, language: 'de' })), ['sucht']);
});

test('Wiederholung: Kette über Absatzgrenzen markiert jede Stelle einmal', () => {
  const only = { filler: false, weak: false, long: false };
  const text = 'Licht.\nLicht.\nLicht.';
  const hits = analyzeStyleText(text, { cats: only });
  assert.equal(hits.length, 3);
  assert.equal(new Set(hits.map(h => h.start)).size, 3);
});

test('Wiederholung: «Zeile um Zeile» im Satz ist Figur, spätere Stelle misst ab dem zweiten Glied', () => {
  const only = { filler: false, weak: false, long: false };
  assert.equal(analyzeStyleText('Er las Zeile um Zeile laut vor.', { cats: only }).length, 0);
  assert.equal(analyzeStyleText('Er rannte und rannte davon.', { cats: only }).length, 0);
  const later = analyzeStyleText('Er las Zeile um Zeile laut vor, dann die letzte Zeile nochmals.', { cats: only });
  assert.equal(later.length, 1, 'nur die spätere Stelle, die Figur bleibt frei');
  assert.equal(later[0].distance, 6);
});

test('Wiederholung: Standardfenster 30 Wörter', () => {
  assert.equal(REP_WINDOW.def, 30);
  const only = { filler: false, weak: false, long: false };
  const gap = (n) => Array.from({ length: n }, () => 'und').join(' ');
  assert.equal(analyzeStyleText(`Garten ${gap(29)} Garten`, { cats: only }).length, 2);
  assert.equal(analyzeStyleText(`Garten ${gap(31)} Garten`, { cats: only }).length, 0);
});

test('Adverb: Ort, Zeit und Häufigkeit zählen nicht, Verstärker und -weise schon', () => {
  const only = { filler: false, long: false, repeat: false };
  const advs = (t) => analyzeStyleText(t, { cats: only }).filter(h => h.rule === 'adverb').map(h => h.token);
  assert.deepEqual(advs('Dort war er damals immer, hier nie, jemals oder mehrmals rückwärts.'), []);
  assert.deepEqual(advs('Er war sehr plötzlich und glücklicherweise fort.'), ['sehr', 'plötzlich', 'glücklicherweise']);
});

test('Passiv: nur mit Partizip im Teilsatz — Kopula und Futur zählen nicht', () => {
  const only = { filler: false, long: false, repeat: false };
  const pas = (t) => analyzeStyleText(t, { cats: only }).filter(h => h.rule === 'passive').length;
  // Kopula
  assert.equal(pas('Sie wurden immer müder und abgekämpfter.'), 0);
  assert.equal(pas('Schliesslich wurde es Neujahr.'), 0);
  assert.equal(pas('Es wurde mittlerweile 19:00 Uhr abends, die Dämmerung kam.'), 0);
  assert.equal(pas('Er wurde ernst.'), 0);
  // Futur
  assert.equal(pas('Er wird morgen gehen.'), 0);
  assert.equal(pas('Sie werden alles verlieren.'), 0);
  // Passiv
  assert.equal(pas('Sie wurde hierbei gefördert von Urs.'), 1);
  assert.equal(pas('Das Team wurde sogar noch ein wenig vergrössert.'), 1);
  assert.equal(pas('Sie wollte nicht an ihren Alltag erinnert werden.'), 1);
  assert.equal(pas('Sie wusste nicht, wann sie das letzte Mal benutzt wurde.'), 1);
  assert.equal(pas('Damit die Kette losgetreten werden konnte.'), 1);
  assert.equal(pas('Das Haus wurde im Sommer 2004 komplett renoviert.'), 1);
  assert.equal(pas('Der Antrag wurde verworfen.'), 1);
});

test('Kategorien einzeln abschaltbar', () => {
  const text = 'Er war wirklich sehr müde. Das Haus wurde verkauft.';
  for (const k of STYLE_KINDS) {
    const hits = analyzeStyleText(text, { cats: { [k]: false }, sentenceMax: 20 });
    assert.equal(count(hits, k), 0, k);
  }
});

test('normalizeStyleMarkPrefs: Default aus, Grenzen geklemmt, fremde Keys bleiben', () => {
  const d = normalizeStyleMarkPrefs(null);
  assert.equal(d.enabled, false);
  assert.equal(d.sentenceMax, SENTENCE_MAX.def);
  assert.equal(d.repWindow, REP_WINDOW.def);
  assert.ok(STYLE_KINDS.every(k => d.cats[k] === true));
  const p = normalizeStyleMarkPrefs({ enabled: true, sentenceMax: 99, repWindow: 1, cats: { long: false }, readability: true });
  assert.equal(p.sentenceMax, SENTENCE_MAX.max);
  assert.equal(p.repWindow, REP_WINDOW.min);
  assert.equal(p.cats.long, false);
  assert.equal(p.readability, true);
});

test('Genau vier Kategorien; Adverb und Passiv teilen sich `weak`', () => {
  assert.deepEqual([...STYLE_KINDS], ['filler', 'weak', 'long', 'repeat']);
  const text = 'Er ging langsam. Das Haus wurde verkauft.';
  const hits = analyzeStyleText(text, { language: 'de', cats: { filler: false, long: false, repeat: false } });
  assert.deepEqual(hits.map(h => [h.kind, h.rule, text.slice(h.start, h.end)]),
    [['weak', 'adverb', 'langsam'], ['weak', 'passive', 'wurde']]);
});

test('normalizeStyleMarkPrefs: alte Schalter adverb/passive → weak (an, wenn einer an war)', () => {
  const norm = (cats) => normalizeStyleMarkPrefs({ enabled: true, cats }).cats;
  assert.equal(norm({ adverb: false, passive: false }).weak, false);
  assert.equal(norm({ adverb: true, passive: false }).weak, true);
  assert.equal(norm({ adverb: false, passive: true }).weak, true);
  assert.equal(norm({ adverb: false }).weak, true, 'fehlender Schalter = an');
  assert.equal(norm({ weak: false, adverb: true }).weak, false, 'neuer Key gewinnt');
  const c = norm({ adverb: false, passive: false, long: false });
  assert.deepEqual(Object.keys(c).sort(), ['filler', 'long', 'repeat', 'weak']);
  assert.equal(c.long, false);
});

test('Adverb: das nackte «Weise»/«halber» ist kein -weise/-halber-Adverb — in Marken und Heatmap gleich', () => {
  // Prod «Was macht Adrian?»: «in gewisser Weise» (Nomen), «Die junge Familie»:
  // «ein halber Liter» (Adjektiv) standen als Adverb da.
  const only = { filler: false, long: false, repeat: false };
  const text = 'In gewisser Weise trank er ein halber Liter, sicherheitshalber und teilweise.';
  const advs = analyzeStyleText(text, { cats: only }).filter(h => h.rule === 'adverb').map(h => h.token);
  assert.deepEqual(advs, ['sicherheitshalber', 'teilweise']);
  assert.equal(computeStyleStats(text, { language: 'de' }).adverb_count, 2);
});

test('Füllwort: «schliesslich» zeitlich (Satzanfang, vor Satzzeichen, nach und/oder) zählt nicht — in Marken und Heatmap gleich', () => {
  // Prod «Die erste WG»: «Schliesslich begann Herr Gisler seine Rede», «antwortete
  // Robert schliesslich.» erzählen Handlung; modal («er hatte schliesslich keinen
  // Alltag») bleibt Füllwort.
  const only = { weak: false, long: false, repeat: false };
  const text = [
    'Schliesslich trank er ein Bier.',
    '«Ja», antwortete Robert schliesslich.',
    'Er belehrte ihn schliesslich: «Geh.»',
    'Sie wurde benutzt und schliesslich verschmutzt.',
    '«Schließlich kam er.»',
    'Er hatte schliesslich keinen Alltag mehr.',
    'Stefan musste schließlich nicht arbeiten.',
  ].join('\n');
  const fillers = analyzeStyleText(text, { cats: only }).filter(h => h.kind === 'filler');
  assert.deepEqual(fillers.map(h => text.slice(h.start, h.end)), ['schliesslich', 'schließlich']);
  assert.equal(computeStyleStats(text, { language: 'de' }).filler_count, 2);
});

test('Wiederholung: Anrede direkt vor einem Namen zählt nicht — in Marken und Heatmap gleich', () => {
  // Prod «Die erste WG»: «Herr/Herrn Gisler» ergab 20 Wiederholungs-Marken.
  // «seine Frau» ohne Namen bleibt eine Wiederholung.
  const only = { filler: false, weak: false, long: false };
  const text = 'Herr Gisler kam. Dann sprach Herrn Gislers Frau mit Herr Gisler. Die Frau lachte. Herr. Gisler ging.';
  const extra = nameStopwords(['Gisler']);
  const hits = analyzeStyleText(text, { cats: only, extraStopwords: extra, repetitionKey });
  const marked = hits.map(h => text.slice(h.start, h.end));
  assert.deepEqual(marked, ['Frau', 'Frau']);
  const top = JSON.parse(computeStyleStats(text + ' Frau.', { language: 'de', extraStopwords: extra }).repetition_data).top.map(t => t.word);
  assert.deepEqual(top, ['frau']);
});

test('Wiederholung: nah (bis REP_NEAR Wörter) vs. entfernt — in der Kette zählt der nähere Nachbar', () => {
  const only = { filler: false, weak: false, long: false };
  const pad = (n) => Array.from({ length: n }, () => 'und').join(' ');
  // Kunst … (20) … Kunst … (5) … Kunst
  const text = `Kunst ${pad(19)} Kunst ${pad(4)} Kunst.`;
  const hits = analyzeStyleText(text, { cats: only, repWindow: 30 });
  assert.deepEqual(hits.map(h => [h.distance, h.near]), [[20, false], [5, true], [5, true]]);
  assert.equal(REP_NEAR, 10);
});

test('Wiederholung: vom User ignorierte Grundformen zählen nicht — auch nicht als Kettenglied', () => {
  const only = { filler: false, weak: false, long: false };
  const text = 'Die Kunst war ihm fremd. Der Künstler sah die Künste an, der Künstler lachte.';
  const plain = analyzeStyleText(text, { cats: only, repetitionKey });
  assert.ok(plain.some(h => h.token === 'kunst'));
  const hits = analyzeStyleText(text, { cats: only, repetitionKey, ignoreKeys: new Set(['kunst']) });
  assert.deepEqual([...new Set(hits.map(h => h.token))], ['künstler']);
});

// ── Review-Befunde 24.12.: Passiv, Adverb, Wiederholung ─────────────────────

const _weakOnly = { filler: false, long: false, repeat: false };
const _pas = (t, language = 'de') => analyzeStyleText(t, { cats: _weakOnly, language }).filter(h => h.rule === 'passive');
const _pasDe = (t) => {
  const n = _pas(t).length;
  assert.equal(computeStyleStats(t, { language: 'de' }).passive_count, n, 'Heatmap gleich: ' + t);
  return n;
};

test('Passiv: und/oder/aber/sondern/denn/doch beenden den Teilsatz — in beide Richtungen', () => {
  assert.equal(_pasDe('Sie wurde wütend und hat ihn geschlagen.'), 0);
  assert.equal(_pasDe('Er wurde rot und hat sich entschuldigt.'), 0);
  assert.equal(_pasDe('Er hat es gekauft und wird es morgen bringen.'), 0);
  assert.equal(_pasDe('Er wurde müde oder hat es nur gespielt.'), 0);
  assert.equal(_pasDe('Sie wurde krank aber hat weitergearbeitet.'), 0);
  // Partizip im ersten Teilsatz bleibt Passiv; Partikel direkt hinter dem Hilfsverb trennt nicht.
  assert.equal(_pasDe('Das Haus wurde gebaut und verkauft.'), 1);
  assert.equal(_pasDe('Es wurde doch längst entschieden.'), 1);
  assert.equal(_pasDe('Was wurde denn gebaut?'), 1);
  assert.equal(_pasDe('Das Haus wurde verkauft.'), 1);
  assert.equal(_pasDe('Es wurde dunkel.'), 0);
});

test('Passiv: alle Formen von «werden» (wirst, werde, werdet, wurdest, wurdet, würde …)', () => {
  assert.equal(_pasDe('Du wirst gebraucht.'), 1);
  assert.equal(_pasDe('Ich werde gefragt.'), 1);
  assert.equal(_pasDe('Ihr werdet gesucht.'), 1);
  assert.equal(_pasDe('Du wurdest gerufen.'), 1);
  assert.equal(_pasDe('Ihr wurdet bemerkt.'), 1);
  assert.equal(_pasDe('Das Haus würde gebaut.'), 1);
  assert.equal(_pasDe('Die Häuser würden verkauft.'), 1);
  assert.equal(_pasDe('Du würdest belohnt.'), 1);
  assert.equal(_pasDe('Ich würde gehen.'), 0);
  assert.equal(_pasDe('Das würde genügen.'), 0);
  assert.equal(_pasDe('Sie würden alles verlieren.'), 0);
});

test('Passiv: Adjektiv in Partizip-Gestalt und Futur II sind kein Passiv', () => {
  assert.equal(_pasDe('Er wird bekannt.'), 0);
  assert.equal(_pasDe('Er wird es gewesen sein.'), 0);
  assert.equal(_pasDe('Sie werden es vergessen haben.'), 0);
  assert.equal(_pasDe('Er würde es gesagt haben.'), 0);
  assert.equal(_pasDe('Bis dahin wird er angekommen sein.'), 0);
  // Passiv im Futur II bleibt Passiv.
  assert.equal(_pasDe('Das Haus wird gebaut worden sein.'), 1);
});

test('EN-Passiv: Name auf -ed ist kein Partizip, Marke endet am Partizip', () => {
  assert.equal(_pas('That was Fred.', 'en').length, 0);
  const text = 'It was completely let go.';
  const [p] = _pas(text, 'en');
  assert.equal(text.slice(p.start, p.end), 'was completely let');
  assert.equal(computeStyleStats('That was Fred.', { language: 'en' }).passive_count, 0);
});

test('Adverb: -weise/-halber nur als Adverb, nicht als Nomen/Adjektiv — in Marken und Heatmap gleich', () => {
  const advs = (t) => analyzeStyleText(t, { cats: _weakOnly }).filter(h => h.rule === 'adverb').map(h => h.token);
  const heat = (t) => computeStyleStats(t, { language: 'de' }).adverb_count;
  for (const t of ['Auf diese Weise ging es.', 'Die Art und Weise stimmte.', 'Der weise Mann schwieg.',
    'Die Schreibweise und die Lebensweise waren anders.', 'Ein halber Apfel lag da.']) {
    assert.deepEqual(advs(t), [], t);
    assert.equal(heat(t), 0, t);
  }
  const t = 'Er kam möglicherweise, glücklicherweise sicherheitshalber. Glücklicherweise blieb er. Sicherheitshalber ging sie.';
  assert.deepEqual(advs(t), ['möglicherweise', 'glücklicherweise', 'sicherheitshalber', 'glücklicherweise', 'sicherheitshalber']);
  assert.equal(heat(t), 5);
});

test('Wiederholung: Figur nur ohne Satzzeichen dazwischen, Reihung direkt nebeneinander bleibt Figur', () => {
  const only = { filler: false, weak: false, long: false };
  const marked = (t) => analyzeStyleText(t, { cats: only }).map(h => t.slice(h.start, h.end));
  assert.deepEqual(marked('Anna stieg die Treppe, die Treppe knarrte.'), ['Treppe', 'Treppe']);
  assert.deepEqual(marked('Er ging Schritt für Schritt voran.'), []);
  assert.deepEqual(marked('Er lief, lief, lief davon.'), []);
});

test('Wiederholung: mehrdeutige Wortform zählt als Wortform, nicht als geratene Grundform', () => {
  const only = { filler: false, weak: false, long: false };
  for (const t of ['Er weiß es. Die weiße Wand.', 'Er weiss es. Die weisse Wand.', 'Er dachte nach. Das Dach war undicht, er dachte an Regen. Er denkt.']) {
    const hits = analyzeStyleText(t, { cats: only, repetitionKey });
    assert.ok(!hits.some(h => ['weiß', 'weiss', 'dachen'].includes(h.token)), t + ' → ' + hits.map(h => h.token));
  }
  const hits = analyzeStyleText('Das Haus war alt. Des Hauses Tür klemmte.', { cats: only, repetitionKey });
  assert.deepEqual([...new Set(hits.map(h => h.token))], ['haus']);
});

test('makeRepetitionKey: Schlüssel-Cache hat eine Obergrenze', () => {
  let calls = 0;
  const fake = { candidates: (t) => { calls++; return { how: 'dict', lemmas: [{ key: t }] }; } };
  const rk = makeRepetitionKey(fake, { maxEntries: 2 });
  rk('aaaa', 'aaaa', false); rk('bbbb', 'bbbb', false);
  const before = calls;
  rk('aaaa', 'aaaa', false);
  assert.equal(calls, before, 'Treffer aus dem Cache');
  rk('cccc', 'cccc', false);
  assert.ok(rk.cacheSize() <= 2, 'Cache wächst nicht über die Grenze: ' + rk.cacheSize());
});

test('loadUserDict: Fehler wird nicht dauerhaft als leere Liste gemerkt', async () => {
  const realFetch = globalThis.fetch;
  const realNow = Date.now;
  let mode = 'fail';
  let now = 1_000_000;
  globalThis.fetch = async () => (mode === 'fail'
    ? { ok: false, status: 503, json: async () => ({}) }
    : { ok: true, status: 200, json: async () => ({ entries: [{ word: 'Gisler', book_id: null, lang: 'de' }] }) });
  Date.now = () => now;
  try {
    const src = await import('../../public/js/editor/notebook/style-marks-sources.js');
    assert.deepEqual(await src.loadUserDict(), []);
    const v0 = src.userDictVersion();
    mode = 'ok';
    assert.deepEqual(await src.loadUserDict(), [], 'innerhalb RETRY_MS kein neuer Versuch');
    now += 61_000;
    const entries = await src.loadUserDict();
    assert.equal(entries.length, 1, 'nach RETRY_MS erneut geladen');
    assert.ok(src.userDictVersion() > v0);
    assert.ok(src.userDictNameStopwords(1, 'de').has('gisler'));
  } finally {
    globalThis.fetch = realFetch;
    Date.now = realNow;
  }
});

test('Wiederholung: das mittlere Glied einer Kette nennt das nähere Gegenstück', () => {
  const only = { filler: false, weak: false, long: false };
  const gap = (n) => Array.from({ length: n }, (_, i) => ['und', 'oder', 'dass', 'weil'][i % 4]).join(' ');
  const text = `der Garten ${gap(20)} Gärten ${gap(4)} Garten`;
  const hits = analyzeStyleText(text, { cats: only, language: 'de', repetitionKey });
  assert.deepEqual(hits.map(h => [h.distance, !!h.after, h.near, h.other]),
    [[21, true, false, 'Gärten'], [5, true, true, 'Garten'], [5, false, true, 'Gärten']]);
  // Ort des Gegenstücks für die Hervorhebung bei offenem Popover.
  assert.deepEqual(hits.map(h => text.slice(h.otherStart, h.otherEnd)), hits.map(h => h.other));
  assert.equal(hits[1].otherStart, hits[2].start);
});

test('Passiv DE: Adverb und gebeugtes Adjektiv in Partizip-Gestalt sind kein Passiv', () => {
  const passives = (t) => analyzeStyleText(t, { language: 'de', cats: { filler: false, long: false, repeat: false } }).filter(h => h.rule === 'passive').length;
  for (const t of ['Es wird bestimmt regnen.', 'Das würden sie bestimmt begrüssen.', 'Sie würden Tobias erneut aufsuchen.',
    'Ich würde meinen gesamten Lebenslauf belügen.', 'Er wird die gelben Blumen kaufen.', 'Wir werden in gewissen Aufgaben schneller.',
    'Sie wurde im besseren Viertel Lehrerin.']) assert.equal(passives(t), 0, t);
  for (const t of ['Das wird vom Zufall bestimmt.', 'Der Termin wurde bestimmt und verkündet.', 'Er wurde gebeten Platz zu nehmen.',
    'Die gelben Blumen werden gekauft.', 'Er wird vom gesamten Team getragen.', 'Als das Haus verlassen wurde, schneite es.']) assert.equal(passives(t), 1, t);
});

test('Füllwort DE: das Nomen «Halt» zählt nicht, die Partikel «halt» schon', () => {
  const fill = (t) => analyzeStyleText(t, { language: 'de', cats: { weak: false, long: false, repeat: false } }).length;
  assert.equal(fill('Der nächste Halt war Sempach.'), 0);
  assert.equal(fill('Halt dich fest!'), 0);
  assert.equal(fill('Das ist halt so.'), 1);
});

// ── Direkte Rede auslassen ──────────────────────────────────────────────────

test('skipDialog: Füllwörter und Wiederholungen in der Rede fallen weg, der Rest bleibt', () => {
  const text = '«Das ist halt die Brücke. Die Brücke wurde langsam gebaut», sagte er halt.\nDie Brücke war alt, eine Brücke eben.';
  const found = (opts) => analyzeStyleText(text, { language: 'de', ...opts }).map(h => [h.rule || h.kind, h.start]);
  const all = found({});
  const skipped = found({ skipDialog: true });
  const end = text.indexOf('», sagte');
  const inSpeech = (list, k) => list.filter(([kind, s]) => kind === k && s < end).length;
  assert.ok(inSpeech(all, 'filler') > 0 && inSpeech(all, 'repeat') > 0);
  assert.equal(inSpeech(skipped, 'filler') + inSpeech(skipped, 'repeat'), 0);
  assert.equal(inSpeech(skipped, 'passive'), inSpeech(all, 'passive'));
  assert.equal(inSpeech(skipped, 'adverb'), inSpeech(all, 'adverb'));
  assert.equal(inSpeech(skipped, 'passive'), 1);
  // Erzähltext: Füllwort und Wiederholung bleiben markiert.
  assert.ok(skipped.some(([k, s]) => k === 'filler' && s > end));
  assert.equal(skipped.filter(([k, s]) => k === 'repeat' && s > end).length, 2);
});

test('skipDialog: ein Wort in der Rede ist auch kein Gegenstück für den Erzähltext', () => {
  const text = '«Die Brücke ist alt.» Sie sah zur Brücke hinüber.';
  const rep = (o) => analyzeStyleText(text, { cats: { filler: false, weak: false, long: false }, ...o }).length;
  assert.equal(rep({}), 2);
  assert.equal(rep({ skipDialog: true }), 0);
});

test('normalizeStyleMarkPrefs: skipDialog ist aus, nur true schaltet ein', () => {
  assert.equal(normalizeStyleMarkPrefs(null).skipDialog, false);
  assert.equal(normalizeStyleMarkPrefs({ skipDialog: 'ja' }).skipDialog, false);
  assert.equal(normalizeStyleMarkPrefs({ skipDialog: true }).skipDialog, true);
});

// Übersprungener Text (Nachrichtenverlauf, Tabelle) steht zwischen zwei Wörtern und
// zählt für ihren Abstand mit, auch wenn er selbst nicht markiert wird.
test('Wiederholung: Wörter eines übersprungenen Blocks zählen beim Abstand mit', () => {
  const text = 'Das Handy vibriert.\nIch werfe das Handy weg.';
  const at = text.indexOf('\n');
  const rep = (gaps) => analyzeStyleText(text, { cats: { filler: false, weak: false, long: false }, repWindow: 30, gaps })
    .filter(h => h.kind === 'repeat');
  assert.deepEqual(rep(undefined).map(h => h.distance), [5, 5]);
  assert.deepEqual(rep([{ at, words: 10 }]).map(h => [h.distance, h.near]), [[15, false], [15, false]]);
  assert.deepEqual(rep([{ at, words: 36 }]), [], 'ausserhalb des Fensters');
  assert.deepEqual(rep([{ at: 0, words: 36 }]).map(h => h.distance), [5, 5], 'Lücke vor beiden Wörtern');
});
