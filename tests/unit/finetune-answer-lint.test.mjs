// Unit: Finetune-Export, Antwort-Prüfungen (docs/finetuning/qualitaet.md#qualität-des-sets):
// was als Antwort still Falsches lehren würde, fällt weg oder wird gekürzt —
// Lektorats-Sprache in Inhaltsantworten, Antwort ⊆ Frage, doppelte Fragen,
// Etikett-/Doppelpunkt-Listen, Wiederholungen, «ß» in Schweizer Schreibung,
// Lektoratsnotizen im Manuskript, ein Profilsatz in hunderten Antworten,
// Rollenbruch in der Ich-Form, zwei Stufen für dieselbe Figur.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { isCritique, makeCritiqueRegex } = require('../../routes/jobs/finetune-export/lib/critique.js');
const { isTrivial, lintAnswer, hasAnaphora, personaThirdPerson } = require('../../routes/jobs/finetune-export/lib/answer-lint.js');
const { applyBlockReuse, maxBlockReuse } = require('../../routes/jobs/finetune-export/lib/block-reuse.js');
const { tierIndex, tierMismatchOf } = require('../../routes/jobs/finetune-export/lib/consistency-check.js');
const { toFirstPerson, backgroundToFirstPerson } = require('../../routes/jobs/finetune-export/samples/reader/first-person.js');
const { buildFigureBaseSamples } = require('../../routes/jobs/finetune-export/samples/author-chat/figures.js');
const { finalizeFinetuneSamples } = require('../../routes/jobs/finetune-export/finalize.js');

const sample = (id, user, answer, extra = {}) => ({
  id, type: extra.type || 'authorChat', ...extra,
  messages: [{ role: 'system', content: 'S' }, { role: 'user', content: user }, { role: 'assistant', content: answer }],
});
const finalize = (samples, opts = {}, pageContents = []) => finalizeFinetuneSamples({
  samples, langIsEn: false, pageContents,
  opts: { valSplit: 0, valSeed: 0, maxSeqTokens: 0, emitText: false, truncateLong: false, maxPerAnswer: 0, ...opts },
});
const lines = (jsonl) => jsonl.trim().split('\n').filter(Boolean).map(l => JSON.parse(l));

// ── Kritik-Filter ─────────────────────────────────────────────────────

test('Kritik-Filter: Lektorats-Sprache erkannt, Inhalt und Figurenbeschreibung nicht', () => {
  const critique = [
    'Das Porträt ist atmosphärisch, bleibt aber reines Telling.',
    'Eine kurze, konkrete Szene würde die Wirkung deutlich stärker machen.',
    'Das auslösende Ereignis wird nur zusammengefasst und ohne Bild erzählt.',
    'Die Szene etabliert durch den humorvollen Vortrag die familiäre Dynamik.',
    'Der Dialog ist etwas statisch. Verbesserung: Mehr Interaktion zeigen.',
    'Der Abschnitt wirkt wie Füllstoff.',
    'Die These bleibt thesenhaft.',
    'Hier liesse sich die Spannung erhöhen.',
  ];
  for (const c of critique) assert.ok(isCritique(c), c);
  const content = [
    'Gisela ist Stefans Mutter; Stefan ist ihr Sohn.',
    'Er wirkt wie ein Fremder in seinem eigenen Haus.',
    'Im Kapitel «Der Vater» geht es um: Stefan zieht aus; Gisela erkrankt.',
    'Renate würde am liebsten fortgehen, bleibt aber bei ihrer Familie.',
    'Die Szene spielt am Bahnhof von Olten.',
  ];
  for (const c of content) assert.ok(!isCritique(c), c);
  // Ergänzbar: eigene wörtliche Wendungen gelten zusätzlich zur Standardliste.
  assert.ok(makeCritiqueRegex(['Gurke']).test('eine Gurke'));
  assert.ok(makeCritiqueRegex(['Gurke']).test('bleibt aber reines Telling'));
  assert.ok(!makeCritiqueRegex(['\\bGurke\\b']).test('eine Gurke'), 'keine Regex');
});

test('Kritik-Filter in finalize: Inhaltsantworten raus und gezählt, Buchtext als Schreibziel bleibt', () => {
  const r = finalize([
    sample('authorChat|scene|1|0', 'Was passiert in «Rauferei»?', 'Das auslösende Ereignis wird nur zusammengefasst und ohne Bild erzählt.'),
    sample('authorChat|scene|2|0', 'Was passiert in «Abschied»?', 'In «Abschied» geschieht: Stefan verlässt das Haus.'),
    sample('style|1', 'Setze fort.', 'Sie stand am Fenster, und der Hof wirkt wie ein leerer Teller, bleibt aber hell.', { type: 'style' }),
  ]);
  assert.equal(r.stats.critiqueDropped, 1);
  const answers = r.trainJsonl.trim().split('\n').map(l => JSON.parse(l).messages[2].content);
  assert.ok(answers.some(a => a.startsWith('In «Abschied»')));
  assert.ok(answers.some(a => a.startsWith('Sie stand am Fenster')), 'Buchtext wird nicht gefiltert');
  const re = makeCritiqueRegex();
  for (const l of r.trainJsonl.trim().split('\n')) {
    const s = JSON.parse(l);
    if (!s.messages[1].content.startsWith('Setze')) assert.ok(!re.test(s.messages[2].content));
  }
});

// ── Trivial-Filter und Prompt-Dedup ───────────────────────────────────

test('Trivial-Filter: Antwort ⊆ Frage fällt weg, gezählt', () => {
  assert.ok(isTrivial('Wer ist an «Renate tritt der Damenriege bei» beteiligt?', 'Renate erlebt «Renate tritt der Damenriege bei».'));
  assert.ok(!isTrivial('Wer ist an «Renate tritt der Damenriege bei» beteiligt?', 'Neben Renate sind Stefan und Gisela dabei.'));
  const r = finalize([
    sample('core|evt:1:who|0', 'Wer ist bei «Pamela wechselt an die Kantonsschule» dabei?', 'An «Pamela wechselt an die Kantonsschule» ist Pamela beteiligt.', { type: 'core', task: 'eventCore' }),
    sample('core|evt:2:who|0', 'Wer ist bei «Rauferei» dabei?', 'Neben Dennis ist Tobias dabei.', { type: 'core', task: 'eventCore' }),
  ]);
  assert.equal(r.stats.trivialDropped, 1);
  assert.equal(lines(r.trainJsonl).length, 1);
});

test('Prompt-Dedup: dieselbe Frage nur einmal im Train, Kernwissen gewinnt', () => {
  const r = finalize([
    sample('authorChat|wfact|1|0', 'Wer ist Stefan?', 'Stefan arbeitet in Olten bei den Werkstätten.'),
    sample('core|fig:fig_1:core|0', 'Wer ist Stefan?', 'Stefan ist eine der Hauptfiguren in «Der Amoklauf».', { type: 'core', task: 'figureCore', core: true, tier: 'main' }),
    sample('authorChat|wfact|2|0', 'Was weisst du über Olten?', 'Olten ist eine Eisenbahnerstadt an der Aare.'),
  ]);
  assert.equal(r.stats.promptDeduped, 1);
  const out = lines(r.trainJsonl);
  assert.equal(out.length, 2);
  assert.ok(out.some(s => /Hauptfiguren/.test(s.messages[2].content)));
  const prompts = out.map(s => s.messages[1].content);
  assert.equal(new Set(prompts).size, prompts.length);
});

// ── Lint und Schweizer Schreibung ─────────────────────────────────────

test('Lint: kein «etikett:», Grossbuchstabe am Anfang, kein «ß» in Schweizer Schreibung', () => {
  assert.equal(lintAnswer('vorgesetzter: Er führt das Team.'), 'label');
  assert.equal(lintAnswer('Mitglieder: Gisela, Peter.'), 'label');
  assert.equal(lintAnswer('madame_phantasma ist eine Randfigur.'), 'lowercase');
  assert.equal(lintAnswer('«Bambule» gehört zum Genre Rap.'), null);
  assert.equal(lintAnswer('1987 zieht sie nach Olten.'), null);
  assert.equal(lintAnswer('Er weiß es.', true), 'eszett');
  assert.equal(lintAnswer('Er weiß es.', false), null);
  const r = finalize([
    sample('authorChat|power-rel|a|b', 'In welchem Machtverhältnis stehen A und B?', 'vorgesetzter: Er führt das Team.'),
    sample('reader|deutung|scene:1|0', 'Warum schweigt Dennis?', 'Dennis weiß, dass niemand ihm zuhört.', { type: 'reader' }),
    sample('style|1', 'Setze fort.', 'und dann ging er weiter, ohne sich umzusehen.', { type: 'style' }),
  ], {}, [{ id: 1, text: 'Dennis weiss es. Er ging weiter.' }]);
  assert.equal(r.stats.lintDropped, 1);
  const out = lines(r.trainJsonl).map(s => s.messages[2].content);
  assert.ok(out.includes('Dennis weiss, dass niemand ihm zuhört.'), 'ß → ss, wenn der Buchtext kein ß kennt');
  assert.ok(out.some(a => a.startsWith('und dann')), 'Buchtext-Ziele unberührt');
});

test('Lektoratsnotiz im Manuskript fällt in jeder Familie weg', () => {
  const note = 'eine Welt als Wille und Vorstellung – Anspielung auf Schopenhauer, aber im Kontext grammatisch schwebend; besser: «eine Welt nach Wille und Vorstellung», die er gestalten konnte.';
  const r = finalize([
    sample('pageCloze|1|0', 'Ergänze die Lücke.', 'Er verstand, dass dies sein Tor zur Welt sei: ' + note, { type: 'scene' }),
    sample('style|2', 'Setze fort.', 'Er verstand es nicht.', { type: 'style' }),
  ]);
  assert.equal(r.stats.noteDropped, 1);
  assert.equal(lines(r.trainJsonl).length, 1);
});

test('Lint: Doppelpunkt-Listen und Wiederholungen fallen weg', () => {
  assert.equal(lintAnswer('Renate ist: abwesend, abweisend, aufopfernd.'), 'colonList');
  assert.equal(lintAnswer('Zur Familie von Rudolf gehören: Johanna (Ehefrau).'), 'colonList');
  assert.equal(lintAnswer('Rudolfs Ehefrau ist Johanna.'), null);
  assert.equal(lintAnswer('Zeitpunkt von «A»: 1990.'), null);
  const loop = Array(3).fill('Er sieht die Vergewaltigung der Penelope.').join(' ');
  assert.equal(lintAnswer(loop), 'repetition');
});

test('Eigenschaften: höchstens drei als Satz, ohne Dubletten und Doppelpunkt', () => {
  const samples = [];
  const ctx = {
    langIsEn: false, figRows: [{ fig_id: 'fig_2', name: 'Renate', tags_csv: 'abwesend,hilfsbereit,aufopfernd,Hilfsbereit,stur,leise,Pflichtbewusstsein', konflikt: 'Sie ist hilfsbereit, stellt aber die eigenen Wünsche zurück.' }],
    pushQA: (id, q, a) => samples.push({ id, q, a }), pickVariants: (_, v, n) => [...Array(Math.min(n, v.length)).keys()], PARAPHRASES: 2,
  };
  buildFigureBaseSamples(ctx);
  const traits = samples.filter(s => s.id.startsWith('authorChat|figTraits'));
  assert.ok(traits.length);
  for (const { a } of traits) {
    assert.equal(lintAnswer(a), null, a);
    const list = a.split('.')[0];
    assert.ok((list.match(/,/g) || []).length <= 1 && !/Pflichtbewusstsein/.test(list), a);
    assert.doesNotMatch(list, /hilfsbereit.*Hilfsbereit/i);
  }
  assert.ok(traits.some(t => /stellt aber die eigenen Wünsche zurück/.test(t.a)), 'Beleg aus der Analyse');
});

// ── Wiederholung, Rolle, Stufe ──────────────────────────────────────────

test('blockReuse: langer Satz höchstens 5× wörtlich — überzählig gekürzt, ohne Rest verworfen', () => {
  const long = 'Stefan will eine ungestörte Routine bei der Arbeit, Kontrolle über seine Frau und eine Ordnung, die ihm Halt gibt.';
  const mk = (i, a, extra = {}) => ({ family: 'facts', s: { id: 'x|' + i, task: 'factFigure', messages: [{ role: 'user', content: 'q' + i }, { role: 'assistant', content: a }], ...extra } });
  const entries = [
    ...['eins', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht'].map((w, i) => mk(i, `Kurzer eigener Satz ${w}. ${long}`)),
    ...Array.from({ length: 3 }, (_, i) => mk('only' + i, long)),
    { family: 'writing', s: { id: 'w', task: 'continue', messages: [{ role: 'assistant', content: long }] } },
  ];
  const r = applyBlockReuse(entries, { isProtected: () => false });
  assert.equal(maxBlockReuse(r.kept.map(e => e.s), (s) => s.task === 'continue').max, 5);
  assert.ok(r.trimmed >= 3 && r.dropped >= 1);
  assert.ok(r.kept.some(e => e.s.messages[1].content.startsWith('Kurzer eigener Satz') && !e.s.messages[1].content.includes('Routine')), 'gekürzt, nicht verworfen');
  assert.ok(r.kept.some(e => e.s.id === 'w'), 'Buchtext zählt nicht');
  // Eine Deutung ohne ihren Kern fällt weg, statt als Rumpf zu bleiben.
  const why = Array.from({ length: 7 }, (_, i) => ({ family: 'facts', s: { id: 'y|' + i, task: 'eventWhy', messages: [{ role: 'assistant', content: `Kurz ${['eins', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben'][i]}. ${long}` }] } }));
  const r2 = applyBlockReuse(why, { isProtected: () => false });
  assert.equal(r2.kept.length, 5);
});

test('selfRepeat/personaThirdPerson: Anaphern-Kette, Rollenbruch, Anrede als Freund', () => {
  assert.equal(hasAnaphora('Er wollte Geld. Er wollte Macht. Er wollte Ruhe. Er wollte Liebe.'), true);
  assert.equal(hasAnaphora('Er wollte Geld. Sie ging. Er wollte Ruhe.'), false);
  assert.equal(lintAnswer('Er wollte Geld. Er wollte Macht. Er wollte Ruhe. Er wollte Liebe.'), 'anaphora');
  assert.equal(personaThirdPerson('Ich bin Robert. Gymnasiast. Robert ist ein begabtes Kind.', 'Robert'), 'personaThirdPerson');
  assert.equal(personaThirdPerson('Ich bin Robert. Ich male, wann immer ich kann.', 'Robert'), null);
  assert.equal(personaThirdPerson('Ich vertraue Stefan. Du bist mein bester Freund.', 'Renate'), 'personaFamiliar');
  assert.equal(toFirstPerson('Stefan empfindet sich als unsichtbar und sucht Wirksamkeit über Arbeit.', 'Stefan', 'm'),
    'Ich empfinde mich als unsichtbar und suche Wirksamkeit über Arbeit.');
  assert.equal(toFirstPerson('Stefan fehlen Sinn und Zugehörigkeit.', 'Stefan', 'm'), 'Mir fehlen Sinn und Zugehörigkeit.');
  assert.equal(toFirstPerson('Renate sehnt sich nach Liebe, die sie nie erhält.', 'Renate', 'f'), '', 'unsicheres «sie»: weglassen');
  assert.equal(backgroundToFirstPerson('Ihre religiösen Eltern verstossen sie wegen des Kindes.', 'Renate', 'f'), 'Meine religiösen Eltern verstossen mich wegen des Kindes.');
});

test('tierMismatch: dieselbe Stufe in allen Aufgaben', () => {
  const index = tierIndex([{ fig_id: 'f2', name: 'Renate', typ: 'hauptfigur' }], false);
  const s = (a) => ({ messages: [{ role: 'assistant', content: a }] });
  assert.equal(tierMismatchOf(s('Renate ist eine der Hauptfiguren meiner Geschichte.'), index), null);
  assert.deepEqual(tierMismatchOf(s('Renate ist eine Nebenfigur meiner Geschichte.'), index), { name: 'Renate', found: 'eine Nebenfigur', want: 'eine der Hauptfiguren' });
  assert.equal(tierMismatchOf(s('Renate kennt Stefan, eine Nebenfigur? Nein.'), tierIndex([{ fig_id: 'f2', name: 'Renate', typ: 'hauptfigur' }, { fig_id: 'f1', name: 'Stefan', typ: 'nebenfigur' }], false)), null,
    'die Stufe gehört dem näheren Namen');
});
