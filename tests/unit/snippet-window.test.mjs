// Ausschnitt eines Suchtreffers (lib/snippet-window.js + lib/snippet-rerank.js):
// das Anfrage-Wort steht im Ausschnitt, er beginnt am Satzanfang, und wo die
// Wörter nicht entscheiden, wählt der Reranker (hier gestubbt).

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('snippet-window');
const { centeredSnippet, snippetCandidates } = require('../../lib/snippet-window');
const rerank = require('../../lib/rerank');
const { snippetsForHits } = require('../../lib/snippet-rerank');

const MAX = 300;
const FILL = 'Es regnete den ganzen Tag ohne Pause. ';
const LONG = FILL.repeat(20);

const orig = { rerank: rerank.rerank, isEnabled: rerank.isEnabled };
test.afterEach(() => Object.assign(rerank, orig));

test('Fundstelle am Ende eines überlangen Satzes steht im Ausschnitt', () => {
  const sentence = `${'und der Wind trieb die Blätter vor sich her, '.repeat(16)}bis der Leuchtturm erlosch.`;
  assert.ok(sentence.length > 2 * MAX);
  const { snippet } = centeredSnippet(`${FILL}${sentence} ${LONG}`, 'Leuchtturm', MAX);
  assert.match(snippet, /Leuchtturm/);
  assert.ok(snippet.length <= MAX + 2);
});

test('Wörter in Nachbarsätzen: das Fenster deckt beide ab und beginnt am Satzanfang', () => {
  const text = `Am Hafen lag Nebel. ${LONG}Der Kapitän zögerte lange. Dann verliess er den Hafen. ${LONG}`;
  const { snippet } = centeredSnippet(text, 'Kapitän Hafen', MAX);
  assert.match(snippet, /Kapitän/);
  assert.match(snippet, /Hafen/);
  assert.match(snippet, /^…(Es regnete|Der Kapitän)/);
});

test('Füllwörter und entfernte Wortverwandte lenken den Ausschnitt nicht', () => {
  const text = `Zwischen den Häusern lag ein Bescheid. ${LONG}Sie wollte Farbe beschaffen. ${LONG}`;
  assert.match(centeredSnippet(text, 'zwischen', MAX).snippet, /^Zwischen den/); // ohne Inhaltswort: Anfang
  assert.match(centeredSnippet(text, 'beschaffen', MAX).snippet, /Farbe beschaffen/);
});

test('snippetCandidates: ohne Anfrage-Wort lückenlos, mit einer Fundstelle genau eines', () => {
  const text = `${LONG}Lena lachte. ${LONG}`.trim();
  const all = snippetCandidates(text, 'Xylophon', MAX);
  assert.equal(all[0].start, 0);
  assert.equal(all.at(-1).end, text.length);
  all.slice(1).forEach((w, i) => assert.ok(w.start <= all[i].end + 1 && w.start > all[i].start));
  assert.ok(all.every(w => w.snippet.length <= MAX + 2));
  assert.equal(snippetCandidates(text, 'Lena', MAX).length, 1);
  // Text ohne Leerzeichen terminiert.
  assert.ok(snippetCandidates('x'.repeat(1000), 'Lena', MAX).length >= 4);
});

test('snippetsForHits: Passage ohne Anfrage-Wort bekommt das passendste Fenster', async () => {
  const text = `${LONG}Der Fremde drückte ihm die Luft ab. ${LONG}`;
  const lena = `${LONG}Lena lachte. ${LONG}`;
  let docs;
  rerank.isEnabled = () => true;
  rerank.rerank = async (_q, d) => {
    docs = d;
    return d.map((t, index) => ({ index, score: /Luft ab/.test(t) ? 1 : 0 })).sort((a, b) => b.score - a.score);
  };
  const timings = {};
  const [a, b, c] = await snippetsForHits([{ text }, { text: lena }, { text: 'Kurz.' }], 'Lena Überfall', MAX, { timings });
  assert.match(a.snippet, /Luft ab/);
  assert.equal(a.snippet.replace(/…/g, ''), text.slice(a.start, a.end).trim());
  assert.match(b.snippet, /Lena lachte/);
  assert.equal(c.snippet, 'Kurz.');
  assert.ok(docs.every(d => !d.includes('Lena') && d !== 'Kurz.'), 'nur Offenes geht an den Reranker');
  assert.equal(timings.snippetWindows, docs.length);
});

test('snippetsForHits: mehrere Fundstellen → der Reranker wählt nur unter ihnen', async () => {
  const text = `Der Brief lag da. ${LONG}Sie verbrannte den Brief im Ofen. ${LONG}`;
  rerank.isEnabled = () => true;
  rerank.rerank = async (_q, d) => {
    assert.ok(d.length === 2 && d.every(t => t.includes('Brief')));
    return [{ index: d.findIndex(t => t.includes('Ofen')), score: 1 }];
  };
  const [r] = await snippetsForHits([{ text }], 'Brief', MAX);
  assert.match(r.snippet, /Brief im Ofen/);
});

test('snippetsForHits: Reranker aus oder ausgefallen → Passagen-Anfang, Abbruch wirft', async () => {
  const hits = [{ text: `Anfang der Passage. ${LONG}` }];
  rerank.isEnabled = () => false;
  assert.match((await snippetsForHits(hits, 'Xylophon', MAX))[0].snippet, /^Anfang der Passage/);
  rerank.isEnabled = () => true;
  rerank.rerank = async () => { throw new Error('Endpunkt weg'); };
  assert.match((await snippetsForHits(hits, 'Xylophon', MAX))[0].snippet, /^Anfang der Passage/);
  rerank.rerank = async () => { throw Object.assign(new Error('x'), { name: 'AbortError' }); };
  await assert.rejects(() => snippetsForHits(hits, 'Xylophon', MAX), { name: 'AbortError' });
});

test('snippetsForHits: langsamer Reranker hält die Treffer nicht auf und wird nur dort abgebrochen', async () => {
  const hits = [{ text: `Anfang der Passage. ${LONG}` }];
  rerank.isEnabled = () => true;
  let seen;
  rerank.rerank = (_q, _d, { signal }) => {
    seen = signal;
    return new Promise((_, reject) => {
      const giveUp = setTimeout(() => reject(new Error('keine Frist')), 1000);
      signal?.addEventListener('abort', () => { clearTimeout(giveUp); reject(signal.reason); });
    });
  };
  const t0 = Date.now();
  const [r] = await snippetsForHits(hits, 'Xylophon', MAX, { deadlineMs: 30 });
  assert.match(r.snippet, /^Anfang der Passage/);
  assert.ok(Date.now() - t0 < 900);
  // Abgebrochenes Signal → lib/rerank.js öffnet den Breaker der Suche nicht.
  assert.equal(seen?.aborted, true);
  // Der Abbruch des Aufrufers wirft weiterhin.
  const ac = new AbortController();
  const run = snippetsForHits(hits, 'Xylophon', MAX, { signal: ac.signal, deadlineMs: 5000 });
  ac.abort();
  await assert.rejects(run, { name: 'AbortError' });
});
