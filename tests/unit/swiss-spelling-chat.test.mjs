// Schweizer Schreibung in Chats und Synonymen (lib/swiss-spelling-book.js).
// Umgeschrieben wird Modelltext (Antwort, Ersatz, Vorschlagsfelder), nie Bestand
// (Fundstelle `original`, Altwert `before`, Anzeige-`labels`, URLs). Und jede der
// Stellen, an denen ein Chat seine Antwort speichert, läuft durch den Helfer.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { swissSpellingDeep } = require('../../lib/swiss-spelling.js');

const { swissChatOutput, swissVorschlaege } = require('../../lib/swiss-spelling-book.js');

test('swissSpellingDeep lässt skipKeys-Teilbäume unverändert', () => {
  const v = { name: 'Straße', before: { name: 'Straße' }, list: [{ url: 'https://ß.example', t: 'groß' }] };
  swissSpellingDeep(v, { skipKeys: new Set(['before', 'url']) });
  assert.deepEqual(v, { name: 'Strasse', before: { name: 'Straße' }, list: [{ url: 'https://ß.example', t: 'gross' }] });
});

test('swissChatOutput: Antwort und Vorschläge auf ss, Bestand bleibt', () => {
  const proposals = [{ type: 'act_update', name: 'Die große Wende', before: { name: 'Fußweg' }, labels: { act: 'Fußweg' } }];
  const out = swissChatOutput({ antwort: 'Das ist ein großer Schritt.', proposals });
  assert.equal(out.antwort, 'Das ist ein grosser Schritt.');
  assert.equal(out.proposals, proposals, 'in place');
  assert.equal(proposals[0].name, 'Die grosse Wende');
  assert.equal(proposals[0].before.name, 'Fußweg');
  assert.equal(proposals[0].labels.act, 'Fußweg');
});

test('swissVorschlaege: Ersatz/Begründung umgeschrieben, Original nie, ß-Korrektur fällt weg', () => {
  const out = swissVorschlaege([
    { original: 'er lief schnell', ersatz: 'er rannte ins Freie, außer Atem', begruendung: 'Stärkeres Verb, größere Wirkung' },
    { original: 'die Strasse', ersatz: 'die Straße', begruendung: 'Rechtschreibung' },
  ]);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0], { original: 'er lief schnell', ersatz: 'er rannte ins Freie, ausser Atem', begruendung: 'Stärkeres Verb, grössere Wirkung' });
});

test('jede Speicherstelle der fünf Chats und die Synonyme nutzen den Helfer', () => {
  const sites = [
    'routes/jobs/chat/page-chat.js',      // Abschnitts-Chat
    'routes/jobs/chat/book-chat.js',      // Buch-Chat klassisch
    'routes/jobs/agentic-chat/loop.js',   // Buch-, Recherche-, Plot-, Ideen-Chat agentisch
    'routes/jobs/proposal-chat.js',       // Plot-, Ideen-Chat klassisch
    'routes/jobs/synonyme.js',
  ];
  for (const rel of sites) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.match(src, /swissSpellingForBook\(/, `${rel}: Entscheid fehlt`);
  }
  // Keine weitere Stelle schreibt Assistant-Nachrichten ohne den Helfer.
  const all = execInserts();
  for (const rel of all) assert.ok(sites.includes(rel), `${rel} speichert Chat-Antworten ohne ss-Regel`);
});

function execInserts() {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.js') && /INSERT INTO chat_messages[^`]*'assistant'/s.test(fs.readFileSync(p, 'utf8'))) out.push(path.relative(ROOT, p));
    }
  };
  walk(path.join(ROOT, 'routes'));
  return out;
}
