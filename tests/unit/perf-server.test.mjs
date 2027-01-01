// scripts/perf-server.js arbeitet auf einer Kopie mit echten Buchtexten: die Kopie darf
// keine Zugangsdaten tragen, und der Server darf nur Loopback erreichen.

import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import Database from 'better-sqlite3';

const require = createRequire(import.meta.url);
const { stripSecrets, pickBooks } = require('../../scripts/perf-server/prepare-db.js');
const { waitUntilReady } = require('../../scripts/perf-server/wait-until-ready.js');
const { targetHost, isAllowed } = require('../../scripts/perf-server/no-network.js');

test('Kopie: Schlüssel, Dienste und Verbindungen weg, übrige Einstellungen bleiben', () => {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE app_settings (key TEXT PRIMARY KEY, value_json TEXT);
    CREATE TABLE ai_profiles (id INTEGER, host TEXT, api_key TEXT);
    CREATE TABLE blog_connections (id INTEGER); CREATE TABLE device_tokens (id INTEGER);
    INSERT INTO ai_profiles VALUES (1, 'https://ki.example', 'geheim');
    INSERT INTO blog_connections VALUES (1); INSERT INTO device_tokens VALUES (1);`);
  const ins = db.prepare("INSERT INTO app_settings VALUES (?, '1')");
  for (const k of ['ai.claude.api_key', 'ai.claude.admin_api_key', 'embed.host', 'embed.enabled',
    'websearch.searxng.url', 'ai.claude.max_tokens_out', 'app.timezone']) ins.run(k);
  stripSecrets(db);
  assert.deepEqual(db.prepare('SELECT key FROM app_settings ORDER BY key').pluck().all(),
    ['ai.claude.max_tokens_out', 'app.timezone']);
  assert.deepEqual(db.prepare('SELECT host, api_key FROM ai_profiles').get(), { host: 'http://127.0.0.1:9', api_key: null });
  assert.equal(db.prepare('SELECT COUNT(*) FROM blog_connections').pluck().get(), 0);
  assert.equal(db.prepare('SELECT COUNT(*) FROM device_tokens').pluck().get(), 0);
});

test('Buchwahl: meiste Abschnitte und längster Abschnitt, ohne Doppel', () => {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE pages (page_id INTEGER, book_id INTEGER, body_html TEXT);
    INSERT INTO pages VALUES (1, 1, 'a'), (2, 1, 'b'), (3, 2, 'lang genug');`);
  assert.deepEqual(pickBooks(db), [1, 2]);
  db.exec("INSERT INTO pages VALUES (4, 1, 'mit Abstand der längste')");
  assert.deepEqual(pickBooks(db), [1]);
});

test('Netzsperre: erkennt das Ziel jeder Aufrufform', () => {
  assert.equal(targetHost([{ host: 'api.example', port: 443 }]), 'api.example');
  assert.equal(targetHost([[{ host: 'api.example', port: 443 }, null]]), 'api.example');
  assert.equal(targetHost([443, '10.0.0.5']), '10.0.0.5');
  assert.equal(targetHost([3000]), null);
  assert.equal(targetHost(['/run/x.sock']), null);
  for (const h of [null, 'localhost', '127.0.0.1', '::1']) assert.ok(isAllowed(h), String(h));
  for (const h of ['10.0.0.5', 'api.example', '127.0.0.1.example', 'localhost.example']) assert.ok(!isAllowed(h), h);
});

test('Netzsperre: fetch nach aussen scheitert, Loopback geht', async () => {
  await assert.rejects(fetch('http://192.0.2.1:81/'), (e) => /nach aussen gesperrt/.test(e.cause?.message));
  const server = net.createServer(s => s.end('HTTP/1.1 200 OK\r\ncontent-length: 2\r\nconnection: close\r\n\r\nok'));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try { assert.equal(await (await fetch(`http://127.0.0.1:${server.address().port}/`)).text(), 'ok'); } finally { server.close(); }
});

test('Start: ein Server, der nicht rechtzeitig antwortet, bleibt nicht stehen', async () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  const gone = once(child, 'exit');
  // Port 9 (discard) nimmt auf Loopback nichts an.
  await assert.rejects(waitUntilReady(child, 9, { timeoutMs: 300 }), /nicht innerhalb/);
  const [, signal] = await gone;
  assert.equal(signal, 'SIGKILL');
});
