'use strict';
// Naechtlicher Demo-Reset (deploy/demo-reset.sh): der Golden-Snapshot ersetzt die
// Live-DB, der KI-Verbrauch darf dabei nicht auf den Stand des Snapshots fallen —
// sonst wird aus dem Monatsbudget des oeffentlichen Demo-Kontos ein Tagesbudget.
//
// Gefahren wird das echte Script gegen echte DB-Dateien. `systemctl` und `sleep`
// sind exportierte Bash-Funktionen: das Script setzt PATH selbst, ein Stub im
// PATH kaeme nie dran.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const Database = require('better-sqlite3');

const { useTmpDb } = require('./_helpers/tmp-db');
const { makeTmpDir } = require('./_helpers/tmp-dir');
useTmpDb('demo-reset-ledger');
require('../../db/migrations');
const { db } = require('../../db/connection');

const SCRIPT = path.join(__dirname, '../../deploy/demo-reset.sh');
const DEMO = 'demo@x.test';
const dir = makeTmpDir('demo-reset');

const INS = `INSERT INTO ai_cost_ledger (ts, user_email, source, type, usd, source_ref)
             VALUES (?, ?, 'chat', 'book', ?, ?)`;

// Instanz-Verzeichnis: Golden und Live stammen aus demselben Schema, Live ist aus
// Golden hervorgegangen (gemeinsame Zeile `chatmsg:1`).
async function instance(name) {
  const d = path.join(dir, name);
  fs.mkdirSync(d);
  const p = { dir: d, live: path.join(d, 'live.db'), golden: path.join(d, 'golden.db'), env: path.join(d, '.env') };
  await db.backup(p.golden);
  edit(p.golden, g => {
    g.pragma('journal_mode = WAL');
    g.prepare(INS).run('2026-12-21T10:00:00.000Z', DEMO, 1, 'chatmsg:1');
  });
  fs.copyFileSync(p.golden, p.live);
  fs.writeFileSync(path.join(d, '.demo-instance'), '');
  fs.writeFileSync(p.env, `DEMO_EMAIL=${DEMO}\nDEMO_DB_FILE=${p.live}\nDEMO_GOLDEN_DB=${p.golden}\nDEMO_SERVICE=demo-test\n`);
  return p;
}

function edit(file, fn) {
  const h = new Database(file);
  try { return fn(h); } finally { h.close(); }
}

function reset(p) {
  return spawnSync('bash', [SCRIPT, 'reset', p.env], {
    encoding: 'utf8',
    env: {
      ...process.env,
      'BASH_FUNC_systemctl%%': '() { echo "systemctl $*"; return 0; }',
      'BASH_FUNC_journalctl%%': '() { return 0; }',
      'BASH_FUNC_sleep%%': '() { return 0; }',
    },
  });
}

const usd = file => edit(file, h => h.prepare(
  'SELECT ROUND(COALESCE(SUM(usd), 0), 4) AS s FROM ai_cost_ledger WHERE user_email = ?').get(DEMO).s);

test('Reset behaelt den Verbrauch seit dem Snapshot, Inhalte fallen zurueck', async () => {
  const p = await instance('basis');
  edit(p.live, h => {
    h.prepare(INS).run('2026-12-26T10:00:00.000Z', DEMO, 4, 'chatmsg:2');
    h.prepare("INSERT INTO books (name, created_at, updated_at) VALUES ('Vom Besucher', '2026-12-26', '2026-12-26')").run();
  });
  const r = reset(p);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(usd(p.live), 5);
  assert.equal(edit(p.live, h => h.prepare("SELECT COUNT(*) AS n FROM books WHERE name = 'Vom Besucher'").get().n), 0);
  assert.equal(usd(p.golden), 1, 'der Snapshot selbst bleibt unveraendert');
});

test('Mehrere Resets zaehlen keine Zeile doppelt', async () => {
  const p = await instance('mehrfach');
  edit(p.live, h => h.prepare(INS).run('2026-12-26T10:00:00.000Z', DEMO, 4, 'chatmsg:2'));
  for (let i = 0; i < 3; i++) assert.equal(reset(p).status, 0);
  assert.equal(usd(p.live), 5);
});

test('Nach dem Reset neu vergebene Nachrichten-IDs buchen weiter', async () => {
  // Der Snapshot setzt auch die AUTOINCREMENT-Zaehler zurueck: `chatmsg:2` gibt es
  // danach ein zweites Mal, und der Recorder schreibt mit INSERT OR IGNORE.
  const p = await instance('ids');
  edit(p.live, h => h.prepare(INS).run('2026-12-26T10:00:00.000Z', DEMO, 4, 'chatmsg:2'));
  reset(p);
  edit(p.live, h => h.prepare(INS.replace('INSERT', 'INSERT OR IGNORE')).run('2026-12-27T10:00:00.000Z', DEMO, 3, 'chatmsg:2'));
  assert.equal(usd(p.live), 8);
  reset(p);
  assert.equal(usd(p.live), 8);
});

test('Nicht eingespielte WAL-Transaktionen der Live-DB zaehlen mit', async () => {
  const p = await instance('wal');
  const h = new Database(p.live);
  h.pragma('wal_autocheckpoint = 0');
  h.prepare(INS).run('2026-12-26T10:00:00.000Z', DEMO, 4, 'chatmsg:2');
  const crash = path.join(p.dir, 'crash');
  fs.copyFileSync(p.live, crash);
  fs.copyFileSync(`${p.live}-wal`, `${crash}-wal`);
  h.close();
  fs.renameSync(crash, p.live);
  fs.renameSync(`${crash}-wal`, `${p.live}-wal`);
  assert.equal(reset(p).status, 0);
  assert.equal(usd(p.live), 5);
});

test('Aelteres Schema im Snapshot: gemeinsame Spalten reichen', async () => {
  const p = await instance('schema');
  edit(p.golden, g => g.exec('ALTER TABLE ai_cost_ledger DROP COLUMN web_searches'));
  edit(p.live, h => h.prepare(INS).run('2026-12-26T10:00:00.000Z', DEMO, 4, 'chatmsg:2'));
  assert.equal(reset(p).status, 0);
  assert.equal(usd(p.live), 5);
});

test('Unlesbare Live-DB: Reset laeuft durch, meldet den Verlust aber als Fehler', async () => {
  const p = await instance('defekt');
  fs.writeFileSync(p.live, 'keine datenbank'.repeat(400));
  const r = reset(p);
  assert.equal(usd(p.live), 1, 'die Demo steht auf dem Snapshot');
  assert.notEqual(r.status, 0, 'die Unit muss als gescheitert erscheinen');
  assert.match(r.stdout + r.stderr, /Verbrauch/);
});

test('Scheitert die Kopie des Snapshots, bleibt der laufende Dienst unberuehrt', async () => {
  // Ein Verzeichnis am Zielpfad laesst das Anlegen scheitern — wie eine volle Platte.
  const p = await instance('kopie');
  fs.mkdirSync(`${p.live}.next`);
  const r = reset(p);
  assert.notEqual(r.status, 0);
  assert.doesNotMatch(r.stdout, /systemctl stop/, 'ohne fertige Kopie darf die Demo nicht stehen');
  assert.equal(usd(p.live), 1, 'die Live-DB bleibt lesbar');
});
