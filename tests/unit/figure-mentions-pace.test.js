'use strict';
// Erwähnungen eines langen Abschnitts bei vielen Figuren: der Schreiber gibt zwischen
// den Figuren ab, damit andere User nicht warten (lib/CLAUDE.md «Server nie blockieren»).
// Gemessen am Buch «Buddenbrooks»: 112 000 Zeichen und 130 Figuren waren 125 ms am Stück.
const test = require('node:test');
const assert = require('node:assert/strict');
const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('figure-mentions-pace');
require('../../db/migrations');
const { db } = require('../../db/connection');
const { computeFigureMentions, writeFigureMentionsForPageAllUsers, loadBookFiguresForMentions } = require('../../lib/figure-mentions');

test('viele Figuren, langer Abschnitt: gleiches Ergebnis, kurze Stücke', async () => {
  const now = new Date().toISOString();
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at) VALUES (1, ?, ?, ?)').run('B', now, now);
  db.prepare('INSERT INTO pages (page_id, book_id, page_name, body_html, updated_at) VALUES (11, 1, ?, ?, ?)').run('eins', '', now);
  const fig = db.prepare('INSERT INTO figures (book_id, fig_id, name, updated_at) VALUES (1, ?, ?, ?)');
  for (let i = 0; i < 300; i++) fig.run(`f${i}`, `Gestalt${i} Muster${i}`, now);
  const text = 'Gestalt7 sah Muster9 und ging mit Gestalt8 Muster8 heim. '.repeat(8000);
  const figures = loadBookFiguresForMentions(1);

  const t0 = performance.now();
  const direct = computeFigureMentions(text, figures);
  const directMs = performance.now() - t0;

  let last = performance.now(), max = 0, on = true;
  const tick = () => { const n = performance.now(); max = Math.max(max, n - last); last = n; if (on) setImmediate(tick); };
  setImmediate(tick);
  const n = await writeFigureMentionsForPageAllUsers(11, 1, text, figures);
  max = Math.max(max, performance.now() - last);
  on = false;

  assert.equal(n, direct.length);
  assert.deepEqual(
    db.prepare('SELECT figure_id, count, first_offset FROM page_figure_mentions WHERE page_id = 11 ORDER BY figure_id').all(),
    [...direct].sort((a, b) => a.figure_id - b.figure_id));
  assert.ok(max < directMs / 2, `längste Pause ${Math.round(max)} ms, am Stück ${Math.round(directMs)} ms`);
});
