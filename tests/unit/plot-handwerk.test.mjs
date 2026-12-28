// Plot-Chat: Massstab, Buchrahmen und Werkstand (public/js/prompts/plot-handwerk.js)
// im gebauten Prompt, und dass der Job sie aus den Einstellungen des Buchs füllt.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('plot-handwerk');
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';

const { plotBuchrahmenLines, plotWerkstandLine } = await import('../../public/js/prompts/plot-handwerk.js');
const { buildPlotChatSystemPrompt } = await import('../../public/js/prompts.js');

test('Massstab in beiden Pfaden, im stabilen Block', () => {
  for (const mode of ['agent', 'classic']) {
    const [stable, volatile] = buildPlotChatSystemPrompt('Buch', { mode });
    for (const re of [/PASSEND VOR WIRKUNGSVOLL/, /NICHT DAS ERSTBESTE/, /BOARD GEGEN TEXT/, /UMFANG:/]) assert.match(stable.text, re, mode);
    assert.doesNotMatch(volatile.text, /MASSSTAB/);
  }
});

test('Buchrahmen: nur gesetzte Angaben, ohne jede Angabe kein Block', () => {
  assert.deepEqual(plotBuchrahmenLines(null), []);
  assert.deepEqual(plotBuchrahmenLines({ genreSchwerpunkt: '', klappentext: '  ', abgeschlossen: false }), []);
  const t = plotBuchrahmenLines({ genreSchwerpunkt: 'Logik der Auflösung', reihe: 'Aare-Krimis', reihenBand: '2', abgeschlossen: true }).join('\n');
  assert.match(t, /Logik der Auflösung/);
  assert.match(t, /«Aare-Krimis», Band 2/);
  assert.match(t, /abgeschlossen markiert/);
  assert.doesNotMatch(t, /Zielgruppe|Klappentext/);
});

test('Werkstand: Rest bis zum Zielumfang, leer ohne Ziel oder Text', () => {
  assert.equal(plotWerkstandLine(null), '');
  assert.equal(plotWerkstandLine({ zeichen: 500000 }), '');
  assert.equal(plotWerkstandLine({ zeichen: 0, zielZeichen: 100000 }), '');
  assert.match(plotWerkstandLine({ zeichen: 1210000, zielZeichen: 2000000, termin: '2027-03-31' }),
    /1210000 von 2000000 Zeichen \(61 %\), Zieltermin 2027-03-31\. Verbleibender Raum: 790000 Zeichen/);
  assert.match(plotWerkstandLine({ zeichen: 99900, zielZeichen: 100000 }), /weniger als 1000 Zeichen/);
  assert.match(plotWerkstandLine({ zeichen: 120000, zielZeichen: 100000 }), /Zielumfang ist erreicht/);
});

test('Job: Bucheinstellungen und Publikationsdaten stehen im Prompt, der Werkstand nur im Vorspann', async () => {
  require('../../db/migrations');
  const { db } = require('../../db/connection');
  const appUsers = require('../../db/app-users');
  const { getPrompts } = require('../../routes/jobs/shared');
  const { plotChatContext } = require('../../routes/jobs/plot-chat');
  const USER = 'handwerk@example.com';
  const BOOK = 81177;
  const now = new Date().toISOString();
  appUsers.createUser({ email: USER });
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run(BOOK, 'Rahmenbuch', now, now);
  db.prepare(`INSERT INTO book_settings (book_id, language, region, updated_at, buchtyp, buch_kontext, zeitlinie_real, orte_real, goal_target_chars)
              VALUES (?, 'de', 'CH', ?, 'gesellschaft', 'Chronist erzählt trocken', 1, 1, 2000000)`).run(BOOK, now);
  require('../../db/book-publication').patchMeta(BOOK, { zielgruppe: 'Erwachsene', description: 'Ein Mann verschwindet.' });
  db.prepare('INSERT INTO pages (page_id, book_id, page_name, updated_at) VALUES (?, ?, ?, ?)').run(811771, BOOK, 'A', now);
  db.prepare('INSERT INTO page_stats (page_id, book_id, chars) VALUES (?, ?, ?)').run(811771, BOOK, 500000);

  const base = await plotChatContext({ id: 1, book_id: BOOK }, USER);
  const p = await getPrompts(USER);
  const [stable, volatile] = p.buildPlotChatSystemPrompt('Rahmenbuch', { mode: 'agent', ...base });
  assert.match(stable.text, /Sozialkritische Schärfe/);
  assert.match(stable.text, /Zielgruppe: «Erwachsene»/);
  assert.match(stable.text, /Ein Mann verschwindet/);
  assert.match(stable.text, /Chronist erzählt trocken/);
  assert.match(stable.text, /REALE ZEITLINIE:/);
  assert.match(stable.text, /REALE SCHAUPLÄTZE:/);
  assert.doesNotMatch(stable.text, /WERKSTAND/, 'ändert sich täglich, gehört nicht in den Cache-Präfix');
  assert.match(volatile.text, /WERKSTAND: geschrieben: 500000 von 2000000 Zeichen \(25 %\)/);
});
