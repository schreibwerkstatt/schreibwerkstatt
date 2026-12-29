'use strict';
// Fundstellen-Auszug = die Stelle der Passage, die zur Anfrage passt, nicht ihr
// Anfang. Gilt für alle Ist-Index-Jobs (Motiv, Beat, Figuren-Kern) und die
// Kandidatenliste der Plot-Werkstatt, weil alle durch lib/anchor-snippet.js gehen.

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('anchor-snippet-window');
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';

require('../../db/migrations');
const { db } = require('../../db/connection');
const appUsers = require('../../db/app-users');
const embed = require('../../lib/embed');
const rerank = require('../../lib/rerank');
const retrieval = require('../../lib/semantic-retrieval');

const USER = 'fenster@example.com';
const BOOK = 81491, PAGE = 814911;
const FILL = 'Er fuhr wie jeden Tag durch die engen Strassen nach Hause und dachte an nichts Besonderes. ';
const KERN = 'Manuel gab ihm wieder keine Antwort und starrte an die Wand.';
const TEXT = `Anfang der Passage. ${FILL.repeat(6)}${KERN} ${FILL.repeat(6)}`.trim();

let hits = [];
retrieval.semanticQuery = async () => hits;
embed.isEnabled = () => true;
let calls = [];
let fail = null;
rerank.isEnabled = () => true;
rerank.rerank = async (query, docs, opts) => {
  calls.push({ query, docs, opts });
  if (fail) throw fail;
  return docs.map((d, index) => ({ index, score: d.includes(KERN) ? 0.9 : 0.01 })).sort((a, b) => b.score - a.score);
};

const { _scanMotif } = require('../../routes/jobs/motif-scan');
const { _anchorBeat } = require('../../routes/jobs/beat-anchor');
const { _anchorKern } = require('../../routes/jobs/figur-anchor');
const { beatCandidates } = require('../../lib/beat-search');
const { makeLiveSnippets } = require('../../lib/anchor-snippet');

const motif = { name: 'Schweigen als Strafe', beschreibung: 'Nichtkommunikation in der Familie', trigger_terms: [] };
const scan = () => _scanMotif(BOOK, motif, true, () => undefined, 40, USER, makeLiveSnippets(BOOK));

test.before(() => {
  appUsers.createUser({ email: USER });
  const now = new Date().toISOString();
  db.prepare("INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, 'Buch', ?, ?)").run(BOOK, now, now);
  db.prepare('INSERT INTO pages (page_id, book_id, page_name, body_html, position, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)')
    .run(PAGE, BOOK, 'Heimweg', `<p>${TEXT}</p>`, now, now);
});
test.beforeEach(() => {
  calls = []; fail = null;
  hits = [{ kind: 'page', entity_id: PAGE, chunk_ix: 0, text: TEXT, semScore: 0.6, rerankScore: 0.5 }];
});

function assertKern(snippet) {
  assert.ok(snippet.includes(KERN), `Auszug zeigt die Stelle nicht: ${snippet.slice(0, 80)}`);
  assert.ok(snippet.length <= 400);
  // Der Sprung an die Stelle sucht die ersten Wörter des Auszugs wörtlich.
  assert.ok(TEXT.includes(snippet), 'wörtlich im Abschnitt, ohne Auslassungspunkte');
}

test('Motiv-Scan: der Auszug zeigt die passende Stelle, nicht den Passagen-Anfang', async () => {
  const [row] = await scan();
  assertKern(row.snippet);
  assert.equal(row.score, 0.6, 'Werte des Treffers bleiben');
  assert.equal(row.rerankScore, 0.5);
  assert.equal(calls.length, 1, 'ein Reranker-Aufruf je Motiv');
  assert.equal(calls[0].opts.background, true);
});

test('Anfrage-Wort am falschen Ort entscheidet nicht: bewertet wird die ganze Passage', async () => {
  hits[0].text = TEXT.replace('Anfang der Passage.', 'In der Familie war es ruhig.');
  db.prepare('UPDATE pages SET body_html = ? WHERE page_id = ?').run(`<p>${hits[0].text}</p>`, PAGE);
  try {
    assert.ok((await scan())[0].snippet.includes(KERN));
  } finally { db.prepare('UPDATE pages SET body_html = ? WHERE page_id = ?').run(`<p>${TEXT}</p>`, PAGE); }
});

test('Beat-Anker, Figuren-Kern und Kandidatenliste ebenso', async () => {
  const beat = { id: 1, titel: 'Die Mauer', beschreibung: '', status: 'im_buch', figure_ids: [] };
  const [b] = await _anchorBeat(BOOK, beat, true, () => undefined, 0, { promote: false, userEmail: USER, snippetFor: makeLiveSnippets(BOOK) });
  assertKern(b.snippet);
  const [k] = await _anchorKern(BOOK, 'Stefan. Wunde', () => undefined, 0, USER, makeLiveSnippets(BOOK));
  assertKern(k.snippet);
  const [c] = await beatCandidates(BOOK, beat, { userEmail: USER });
  assertKern(c.snippet);
});

test('Reranker fällt beim Auszug aus: Fundstelle bleibt, Auszug nach Anfrage-Wörtern', async () => {
  fail = new Error('weg');
  const [row] = await _scanMotif(BOOK, { ...motif, name: 'Antwort' }, true, () => undefined, 40, USER, makeLiveSnippets(BOOK));
  assertKern(row.snippet);
});

test('Abbruch des Jobs wirft', async () => {
  fail = Object.assign(new Error('Abbruch'), { name: 'AbortError' });
  await assert.rejects(scan, { name: 'AbortError' });
});
