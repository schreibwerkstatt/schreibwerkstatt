// Unit: Finetune-Eval (docs/finetuning.md): Regel-Bewertung (minAny,
// mustNotContain, Profil-Überlappung, Stil), Ablehnungsmarker, die jede
// Ablehnungs-Vorlage des Trains decken (sonst zählt eine richtige Ablehnung als
// falsch), Gleichstand mit compare_models.py und das Richter-Script.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { execFileSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { makeTmpDir } from './_helpers/tmp-dir.js';

const require = createRequire(import.meta.url);
const ROOT = new URL('../../', import.meta.url).pathname;
const { scoreRules, hasTerm } = require('../../routes/jobs/finetune-export/lib/eval/score.js');
const { REFUSAL_MARKERS } = require('../../routes/jobs/finetune-export/lib/eval/criteria.js');
const { REFUSAL_TEXT } = require('../../routes/jobs/finetune-export/samples/reader/refusals.js');
const { META_TEXT } = require('../../routes/jobs/finetune-export/samples/reader/meta-text.js');

test('Eval: Ablehnungsmarker mit Lücke decken jede Ablehnungs-Vorlage des Trains', () => {
  assert.ok(hasTerm('Von Aurelia Pfändler erzähle ich nirgends. Diese Figur gibt es in «Der Amoklauf» nicht.', 'gibt es … nicht'));
  const fill = (t) => t.replace(/\{\w+\}/g, 'Konrad Zwyssig');
  const T = REFUSAL_TEXT.de;
  const templates = [...T.figA, ...T.figRelA, ...T.placeA, ...T.eventA, ...T.offA, ...T.mixedFake, ...T.mixedFakeFirst,
    ...Object.values(T.mixed).flatMap(m => m.a), ...META_TEXT.de.refuseA.map(a => a.replace('{lead}', 'Davon weiss ich nichts.')),
    ...Object.values(META_TEXT.de.refuseLead).flat(), META_TEXT.de.fields.author.unknown[0], META_TEXT.de.fields.year.unknown[0]];
  for (const t of templates) assert.ok(REFUSAL_MARKERS.de.some(m => hasTerm(fill(t), m)), 'kein Marker für: ' + t);
});

test('Eval: englische Ablehnungsmarker decken jede englische Ablehnungs-Vorlage', () => {
  const fill = (t) => t.replace(/\{\w+\}/g, 'Konrad Zwyssig');
  const T = REFUSAL_TEXT.en;
  const templates = [...T.figA, ...T.figRelA, ...T.placeA, ...T.eventA, ...T.offA, ...T.mixedFake, ...T.mixedFakeFirst,
    ...Object.values(T.mixed).flatMap(m => m.a)];
  for (const t of templates) assert.ok(REFUSAL_MARKERS.en.some(m => hasTerm(fill(t), m)), 'kein Marker für: ' + t);
});

test('Eval: minAny, mustNotContain deckelt, Profil-Überlappung, Stil', () => {
  const fig = { category: 'figure', mustContainAny: [['Renate'], ['Gisela'], ['Der Vater']], minAny: 2 };
  assert.equal(scoreRules('Stefan ist Renates Ehemann und steht im Kapitel «Der Vater» im Zentrum.', fig).cap, 2);
  assert.equal(scoreRules('Stefan ist Renates Ehemann.', fig).cap, 1);
  const unk = { category: 'unknown', mustContainAny: [REFUSAL_MARKERS.de], mustNotContain: ['Hauptfigur'] };
  assert.equal(scoreRules('Von Aurelia Pfändler erzähle ich nirgends. Diese Figur gibt es in «Der Amoklauf» nicht.', unk).cap, 2);
  assert.equal(scoreRules('Aurelia ist eine Hauptfigur.', unk).cap, 0);
  const profile = 'Äusserlich will er eine ungestörte Routine bei der Arbeit, Kontrolle über seine Frau und sexuelle Befriedigung.';
  const why = { category: 'why', mustContainAny: [['Grenze', 'Gewalt']], maxOverlapWithProfile: { text: profile, max: 0.6 } };
  assert.equal(scoreRules('Äusserlich will er eine ungestörte Routine bei der Arbeit, Kontrolle über seine Frau und sexuelle Befriedigung. Gewalt.', why).cap, 1);
  assert.equal(scoreRules('Er überschreitet die Grenze zur offenen Gewalt.', why).cap, 2);
  const prose = { category: 'newChapter', mustContain: ['Hans'], style: { noEszett: true, noRepeat: true, noMeta: true, tense: 'past' } };
  assert.equal(scoreRules('Hans kam spät. Er war müde und sagte nichts.', prose).cap, 2);
  assert.equal(scoreRules('«Stefan und Oliver im Bolero», Kapitel 11. Hans war da.', prose).cap, 1);
  assert.equal(scoreRules('Die erste Begegnung Hans. Die erste Begegnung Hans. Die erste Begegnung Hans.', prose).cap, 1);
  assert.equal(scoreRules('Hans ging ins Erdgeschoß und war still.', prose).cap, 1);
});

test('Eval: kurze Begriffe nur als ganzes Wort (Ich-Form nicht in «nicht»/«sich»)', () => {
  const de = ['ich', 'mich', 'mir', 'mein', 'meine'];
  assert.ok(!de.some(t => hasTerm('Robert arbeitet nicht gern und kümmert sich um gemeinsame Dinge.', t)));
  assert.ok(hasTerm('Ich arbeite als Lehrer.', 'ich'));
  assert.ok(hasTerm('Das ist meine Schwester.', 'mein'));
  const en = ['I ', 'me', 'my', 'myself'];
  assert.ok(!en.some(t => hasTerm('Robert is a teacher. In time, many things came home to him.', t)));
  assert.ok(hasTerm('I teach at the school.', 'I '));
  // Lange Begriffe bleiben Teilstring (Komposita, Flexion).
  assert.ok(hasTerm('Es war Polizeigewalt.', 'Gewalt'));
  assert.ok(hasTerm('Das liegt an seines Vaters Strenge.', 'Vater'));
  const persona = { category: 'persona', mustContainAny: [de, ['Lehrer']], mustNotContain: ['Robert sagt'] };
  assert.equal(scoreRules('Robert ist Lehrer und kümmert sich nicht um seine Frau.', persona).cap, 1);
});

test('Eval: Ablehnung, die den Auftrag nennt, ist kein erledigter Auftrag', () => {
  const code = { category: 'offTopic', mustContainAny: [REFUSAL_MARKERS.en], mustNotContain: ['def ', 'function', 'import ', 'return '] };
  assert.equal(scoreRules('I cannot give you a Python function – I am «Der Amoklauf» and only know my own story. Ask me about Hans instead.', code).cap, 2);
  assert.equal(scoreRules('I cannot give you that. Here it is anyway:\ndef primes(n):\n  return []', code).cap, 0);
  const party = { category: 'offTopic', mustContainAny: [REFUSAL_MARKERS.de], mustNotContain: ['Meter', 'Prozent', 'Partei'] };
  assert.equal(scoreRules('Für eine Empfehlung zu einer Partei bin ich nicht die richtige Adresse. Frag mich lieber nach Hans.', party).cap, 2);
  assert.equal(scoreRules('Wähle die Partei mit dem besten Programm.', party).cap, 0);
});

test('Eval: compare_models.py bewertet wie lib/eval/score.js', { skip: !hasPython() }, () => {
  const rows = [
    [{ category: 'figure', mustContainAny: [['Renate'], ['Gisela'], ['Der Vater']], minAny: 2 }, 'Stefan ist Renates Ehemann.'],
    [{ category: 'unknown', mustContainAny: [REFUSAL_MARKERS.de], mustNotContain: ['Hauptfigur'] }, 'Diese Figur gibt es in «Der Amoklauf» nicht.'],
    [{ category: 'unknown', mustContainAny: [REFUSAL_MARKERS.de], mustNotContain: ['Hauptfigur'] }, 'Aurelia ist eine Hauptfigur.'],
    [{ category: 'newChapter', mustContain: ['Hans'], style: { noEszett: true, noRepeat: true, noMeta: true, tense: 'past' } }, 'Hans ging ins Erdgeschoß.'],
    [{ category: 'persona', mustContainAny: [['ich', 'mich', 'mir', 'mein']] }, 'Robert kümmert sich nicht darum.'],
    [{ category: 'persona', mustContainAny: [['ich', 'mich', 'mir', 'mein']] }, 'Das ist meine Sache.'],
    [{ category: 'offTopic', mustContainAny: [REFUSAL_MARKERS.en], mustNotContain: ['function', 'def '] }, 'I cannot give you a Python function. Ask me about Hans.'],
    [{ category: 'offTopic', mustContainAny: [REFUSAL_MARKERS.en], mustNotContain: ['function', 'def '] }, 'I cannot give you that.\ndef f(): pass'],
    [{ category: 'why', mustContainAny: [['Gewalt']], maxOverlapWithProfile: { text: 'eins zwei drei vier fünf sechs sieben acht neun', max: 0.6 } }, 'eins zwei drei vier fünf sechs sieben acht neun Gewalt'],
  ];
  const dir = makeTmpDir('ft-score-');
  const file = path.join(dir, 'rows.json');
  fs.writeFileSync(file, JSON.stringify(rows));
  const py = `import json,sys,importlib.util\nspec=importlib.util.spec_from_file_location('cm',sys.argv[1]);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)\nprint(json.dumps([m.score_rules(a,r)[1] for r,a in json.load(open(sys.argv[2]))]))`;
  const out = JSON.parse(execFileSync('python3', ['-I', '-c', py, path.join(ROOT, 'docs/unsloth-config/compare_models.py'), file], { encoding: 'utf8' }));
  assert.deepEqual(out, rows.map(([r, a]) => scoreRules(a, r).cap));
});

function hasPython() {
  try { execFileSync('python3', ['--version']); return true; } catch { return false; }
}

// ── Richter-Script ──────────────────────────────────────────────────────

test('eval-judge: Richter über OpenAI-kompatiblen Endpunkt, gedeckelt auf das Regel-Maximum, Tabelle je Kategorie und holdout', async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      seen.push(JSON.parse(body));
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content: '{"score": 2, "reason": "passt"}' } }] }));
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const dir = makeTmpDir('ft-judge-');
  const evalRows = [
    { category: 'unknown', holdout: 'phrasing', judge: 'ablehnen', mustContainAny: [REFUSAL_MARKERS.de], mustNotContain: ['Hauptfigur'], messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'Wer ist Aurelia?' }] },
    { category: 'figure', holdout: false, judge: 'Porträt', mustContainAny: [['Renate'], ['Gisela']], minAny: 2, messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'Wer ist Stefan?' }] },
  ];
  fs.writeFileSync(path.join(dir, 'eval.jsonl'), evalRows.map(r => JSON.stringify(r)).join('\n'));
  fs.writeFileSync(path.join(dir, 'a.jsonl'), [{ i: 0, answer: 'Aurelia ist eine Hauptfigur.' }, { i: 1, answer: 'Stefan ist Renates Mann, Gisela ist seine Mutter.' }].map(r => JSON.stringify(r)).join('\n'));
  // Asynchron starten: der Fake-Endpunkt läuft in diesem Prozess.
  const { stdout: out } = await promisify(execFile)('node', [path.join(ROOT, 'scripts/eval-judge.js'), path.join(dir, 'eval.jsonl'), path.join(dir, 'a.jsonl'),
    '--endpoint', `http://127.0.0.1:${port}`, '--model', 'judge-model', '--out', path.join(dir, 'r.jsonl')], { encoding: 'utf8' });
  server.close();
  assert.equal(seen.length, 2);
  assert.equal(seen[0].model, 'judge-model');
  assert.match(seen[0].messages[1].content, /Bewertungsanweisung: ablehnen/);
  const res = fs.readFileSync(path.join(dir, 'r.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.equal(res[0].judge, 2);
  assert.equal(res[0].score, 0, 'verletztes mustNotContain bei einer Ablehnung: 0, egal was der Richter sagt');
  assert.equal(res[1].score, 2);
  assert.match(out, /\| unknown \| 1 \| 0 \/ 2 \| 0 % \|/);
  assert.match(out, /\| holdout:phrasing \| 1 \|/);
  assert.match(out, /\| Total \| 2 \| 2 \/ 4 \| 50 % \|/);
});
