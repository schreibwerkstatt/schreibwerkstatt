#!/usr/bin/env node
'use strict';
// Misst, wie lange eine Aktion die übrigen User anhält (Regel: lib/CLAUDE.md
// «Server nie blockieren»): startet die App auf einer Kopie der lokalen DB, löst die
// schweren Aktionen ohne KI einzeln aus und fragt dabei laufend `GET /ping` ab.
// Massgeblich ist die längste Wartezeit, nicht die Dauer der Aktion.
//
//   npm run perf:server                                 zwei grösste Bücher, alle Aktionen
//   npm run perf:server -- --books 7,10 --only sync,suche
//   npm run perf:server -- --log                        Server-Log am Ende behalten
//
// Die Kopie liegt unter $TMPDIR und wird am Ende gelöscht; ausgegeben werden nur IDs
// und Zahlen. Liegt $TMPDIR im Arbeitsspeicher (tmpfs), fehlt die Zeit der Platte.

const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { Worker } = require('worker_threads');
const { setTimeout: sleep } = require('timers/promises');
const { prepareDb } = require('./perf-server/prepare-db');

const ROOT = path.join(__dirname, '..');
const LIMIT_MS = 50;
const SETTLE_MS = 1000;        // Nachlauf einer Aktion (Index, Live-Meldungen) gehört zu ihr
const JOB_TIMEOUT_MS = 15 * 60 * 1000;

function parseArgs(argv) {
  const val = (name) => { const i = argv.indexOf(name); return i < 0 ? '' : String(argv[i + 1] || ''); };
  const list = (name) => val(name).split(',').map(s => s.trim()).filter(Boolean);
  const books = list('--books').map(Number);
  if (books.some(b => !Number.isInteger(b) || b <= 0)) throw new Error('--books erwartet Buch-IDs, z.B. --books 7,10');
  return { books, only: list('--only'), keepLog: argv.includes('--log'), db: val('--db') || process.env.DB_PATH || path.join(ROOT, 'schreibwerkstatt.db') };
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer().once('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

// Keine geerbte Umgebung und `.env` überstimmt: dotenv lässt gesetzte Werte stehen.
function serverEnv(dir, port) {
  return {
    PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: dir,
    DB_PATH: path.join(dir, 'perf.db'), LOG_DIR: dir, PORT: String(port),
    LOCAL_DEV_MODE: 'true', LOCAL_DEV_SEED: 'false', LOCAL_DEV_SEED_SHOWCASE: 'false',
    SESSION_SECRET: 'perf-server', SENTRY_DSN: '', GLITCHTIP_API_TOKEN: '', SW_PARENT_WATCHDOG: '1',
  };
}

async function startServer(dir, port) {
  const child = spawn(process.execPath, ['-r', path.join(__dirname, 'perf-server', 'no-network.js'), 'server.js'],
    { cwd: ROOT, env: serverEnv(dir, port), stdio: 'ignore' });
  for (let i = 0; i < 600; i++) {
    if (child.exitCode != null) throw new Error(`Server beendete sich beim Start (Code ${child.exitCode}), Log: ${dir}`);
    try { if ((await fetch(`http://127.0.0.1:${port}/ping`)).ok) return child; } catch { /* noch nicht bereit */ }
    await sleep(100);
  }
  throw new Error('Server startete nicht innerhalb 60 s');
}

function makeClient(port) {
  const base = `http://127.0.0.1:${port}`;
  let cookie = '';
  async function send(method, url, body) {
    const res = await fetch(base + url, {
      method,
      headers: { ...(cookie && { cookie }), ...(body && { 'content-type': 'application/json' }) },
      body: body && JSON.stringify(body),
    });
    const set = res.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
    if (set) cookie = set;
    const buf = Buffer.from(await res.arrayBuffer());
    if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${buf.toString('utf8', 0, 200)}`);
    return { json: () => JSON.parse(buf.toString('utf8')) };
  }
  const get = (url) => send('GET', url);
  async function job(url, body) {
    const { jobId } = (await send('POST', url, body)).json();
    for (const end = Date.now() + JOB_TIMEOUT_MS; Date.now() < end; await sleep(200)) {
      const j = (await get(`/jobs/${jobId}`)).json();
      if (j.status === 'done') return;
      if (j.status === 'error' || j.status === 'cancelled') throw new Error(`Job ${j.status}: ${JSON.stringify(j.error || null)}`);
    }
    throw new Error('Job-Timeout');
  }
  return { send, get, job };
}

// [Schlüssel für --only, Anzeige, Aktion(client, buch, profile)]
const ACTIONS = [
  ['oeffnen', 'Baum laden', (c, b) => c.get(`/content/books/${b.bookId}/tree`)],
  ['oeffnen', 'Buchübersicht', (c, b) => c.get(`/overview/${b.bookId}`)],
  ['oeffnen', 'Bucheditor laden', (c, b) => c.get(`/book-editor/${b.bookId}/contents`)],
  ['sync', 'Sync, alles neu', (c, b) => c.send('POST', `/sync/book/${b.bookId}`)],
  ['sync', 'Sync, unverändert', (c, b) => c.send('POST', `/sync/book/${b.bookId}`)],
  ['suche', 'Suche, häufiges Wort', (c, b) => c.get(`/search?book_id=${b.bookId}&q=und`)],
  ['suche', 'Suche, nach Datum', (c, b) => c.get(`/search?book_id=${b.bookId}&q=und&sort=updated`)],
  ['suche', 'Suche, ohne Treffer', (c, b) => c.get(`/search?book_id=${b.bookId}&q=${encodeURIComponent('strassenbanhaltestele')}`)],
  ['wortschatz', 'Wortschatz-Scan', (c, b) => c.job('/jobs/lexicon-scan', { book_id: b.bookId })],
  ['wortschatz', 'Wortschatz anzeigen', (c, b) => c.get(`/lexicon/${b.bookId}`)],
  ['speichern', 'Längsten Abschnitt speichern', async (c, b) => {
    const url = `/content/pages/${b.longestPageId}`;
    const page = (await c.get(url)).json();
    await c.send('PUT', url, { html: `${page.html}<p>Messlauf.</p>`, expected_updated_at: page.updated_at, save_reason: 'perf' });
  }],
  ['export', 'Export Text', (c, b) => c.get(`/export/book/${b.bookId}/txt`)],
  ['export', 'Export EPUB', (c, b) => c.job('/jobs/epub-export', { book_id: b.bookId })],
  ['export', 'Export Word', (c, b, p) => c.job('/jobs/docx-export', { book_id: b.bookId, profile_id: p.docx })],
  ['export', 'Export PDF', (c, b, p) => c.job('/jobs/pdf-export', { book_id: b.bookId, profile_id: p.pdf })],
];

async function createProfiles(client) {
  const make = async (kind) => (await client.send('POST', `/${kind}-export/profiles`, { name: `perf-${process.pid}` })).json().id;
  return { docx: await make('docx'), pdf: await make('pdf') };
}

function startPing(port) {
  const worker = new Worker(path.join(__dirname, 'perf-server', 'ping-worker.js'), { workerData: { port } });
  const take = () => new Promise((resolve) => { worker.once('message', resolve); worker.postMessage('take'); });
  return { take, stop: () => worker.terminate() };
}

function row(label, durationMs, samples) {
  const max = Math.max(...samples);
  const over = samples.filter(ms => ms > LIMIT_MS).length;
  const cols = [label.padEnd(30), `${Math.round(durationMs)} ms`.padStart(10), `${Math.round(max)} ms`.padStart(10), String(over).padStart(6)];
  console.log(cols.join('  ') + (max > LIMIT_MS ? '  ✗' : ''));
}

// Andere Prozesse nehmen dem Server Rechenzeit: dieselbe Aktion wartet dann länger.
function warnIfBusy() {
  const load = os.loadavg()[0];
  const cores = os.cpus().length;
  if (load > cores / 2) console.log(`\nAchtung: Last ${load.toFixed(0)} auf ${cores} Kernen — die Wartezeiten sind überhöht, auf ruhiger Maschine wiederholen.`);
}

async function measure(client, ping, books, only, profiles) {
  let failed = 0;
  warnIfBusy();
  await ping.take();
  await sleep(3000);
  console.log(`${'Aktion'.padEnd(30)}  ${'Dauer'.padStart(10)}  ${'Wartezeit'.padStart(10)}  ${`>${LIMIT_MS}ms`.padStart(6)}`);
  row('(Leerlauf)', 3000, await ping.take());
  for (const b of books) {
    console.log(`\nBuch ${b.bookId}: ${b.pages} Abschnitte, ${b.chars} Zeichen, längster ${b.longestChars}`);
    for (const [key, label, run] of ACTIONS) {
      if (only.length && !only.includes(key)) continue;
      await ping.take();
      const t0 = performance.now();
      let error = null;
      try { await run(client, b, profiles); } catch (e) { error = e; failed++; }
      const ms = performance.now() - t0;
      await sleep(SETTLE_MS);
      row(label, ms, await ping.take());
      if (error) console.log(`   FEHLER: ${error.message}`);
    }
  }
  return failed;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const keys = new Set(ACTIONS.map(a => a[0]));
  const unknown = args.only.filter(k => !keys.has(k));
  if (unknown.length) throw new Error(`Unbekannt: ${unknown.join(', ')}. Möglich: ${[...keys].join(', ')}`);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-perf-'));
  let child = null;
  let ping = null;
  // Die Kopie trägt Buchtexte: auch bei Abbruch löschen.
  process.on('exit', () => {
    if (child) child.kill('SIGKILL');
    for (const f of fs.readdirSync(dir)) {
      if (!(args.keepLog && f.endsWith('.log'))) fs.rmSync(path.join(dir, f), { recursive: true, force: true });
    }
    if (args.keepLog) console.log(`\nServer-Log: ${dir}`);
    else fs.rmSync(dir, { recursive: true, force: true });
  });
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(130));

  const books = await prepareDb(args.db, path.join(dir, 'perf.db'), args.books);
  const port = await freePort();
  child = await startServer(dir, port);
  const client = makeClient(port);
  const profiles = await createProfiles(client);
  ping = startPing(port);
  const failed = await measure(client, ping, books, args.only, profiles);
  warnIfBusy();
  await ping.stop();
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(`perf-server: ${e.message}`); process.exit(1); });
