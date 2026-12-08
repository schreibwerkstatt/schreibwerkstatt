'use strict';
// Komplettanalyse-Eval — NICHT Teil von `npm test` (echte KI-Calls; über Claude kostet
// jeder Lauf Geld, über den lokalen Provider Stunden). Lässt den echten Job über die
// echte Queue auf einer Wegwerf-Kopie der Eval-DB laufen und zählt am gespeicherten
// Katalog nach. Anleitung, Kosten, Datenschutz: eval/komplett/README.md.
//
//   npm run eval:komplett -- --prepare=/pfad/prod.db                          Eval-DB anlegen
//   npm run eval:komplett -- --db=… --book=102 --provider=openai-compat --label=qwen
//   npm run eval:komplett -- --db=… --book=102 --provider=claude --label=opus --max-usd=4
//   npm run eval:komplett -- --db=… --book=102 --provider=claude --label=x --dry   nur Grösse, keine Calls
//   npm run eval:komplett -- --db=… --compare=qwen,opus                       Kennzahlen nebeneinander

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const arg = (name) => { const a = args.find(x => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };
const flag = (name) => args.includes(`--${name}`);
const argsAll = (name) => args.filter(x => x.startsWith(`--${name}=`)).map(x => x.slice(name.length + 3));
const usd = (n) => `${(n || 0).toFixed(2)} $`;

// Kataloge des Buchs, die ein frischer Lauf neu aufbaut. Kinder (Relationen, Aliase,
// Szenen-Figuren, Ereignisse je Figur …) hängen per ON DELETE CASCADE daran.
const CATALOG_TABLES = ['figure_scenes', 'figures', 'locations', 'world_facts', 'songs', 'zeitstrahl_events'];
// Caches und Checkpoints der Komplettanalyse: ohne Löschen wäre der Lauf ein Cache-HIT.
const CACHE_TABLES = ['chapter_extract_cache', 'ungrouped_extract_cache', 'job_checkpoints'];

function die(msg) { console.error(`\n  ${msg}\n`); process.exit(2); }
function outDirFor(db) { const d = path.join(path.dirname(path.resolve(db)), 'eval-komplett-out'); fs.mkdirSync(d, { recursive: true }); return d; }

async function main() {
  require('dotenv').config({ path: path.join(ROOT, '.env'), quiet: true });

  if (arg('prepare')) {
    const source = path.resolve(arg('prepare'));
    const target = path.resolve(arg('db') || path.join(path.dirname(source), 'eval-komplett.db'));
    const { prepareEvalDb, INJECT_KEYS } = require('../eval/pagechat/prepare');
    const r = prepareEvalDb({
      source, target, localDb: path.join(ROOT, 'schreibwerkstatt.db'),
      inject: [...INJECT_KEYS, 'ai.openai-compat.api_key'], by: 'eval-komplett',
    });
    console.log(`\n  Eval-DB: ${target}\n  ${r.removed} Zugangsdaten entfernt, eingesetzt aus der lokalen DB: ${r.injected.join(', ') || '—'}\n`);
    return;
  }

  const dbArg = arg('db');
  if (!dbArg) die('--db=<Eval-DB> fehlt (anlegen mit --prepare=<Prod-Kopie>).');
  const evalDb = path.resolve(dbArg);
  if (!fs.existsSync(evalDb)) die(`Eval-DB fehlt: ${evalDb}`);
  const outDir = outDirFor(evalDb);
  if (arg('compare')) return compare(outDir, arg('compare').split(','));
  return run(evalDb, outDir);
}

async function run(evalDb, outDir) {
  const label = arg('label');
  if (!label || !/^[\w.-]+$/.test(label)) die('--label=<name> fehlt (Buchstaben, Ziffern, . _ -).');
  const bookId = parseInt(arg('book'), 10);
  if (!bookId) die('--book=<id> fehlt.');
  const provider = arg('provider');
  // llama.cpp, vLLM, LocalAI & Co. laufen über `openai-compat`; ein eigener Provider «llama» existiert nicht.
  if (!['claude', 'openai-compat', 'ollama'].includes(provider)) die('--provider=claude|openai-compat|ollama fehlt.');
  const maxUsd = Number(arg('max-usd') || 3);
  const keepCatalog = flag('keep-catalog');

  // Wegwerf-Kopie: der Lauf schreibt Katalog, Caches und Ledger.
  const work = path.join(outDir, `work-${label}.db`);
  fs.copyFileSync(evalDb, work);
  const overrides = argsAll('set').map(s => {
    const i = s.indexOf('=');
    if (i < 1) die(`--set erwartet key=wert: ${s}`);
    const key = s.slice(0, i), raw = s.slice(i + 1);
    let value; try { value = JSON.parse(raw); } catch { value = raw; }
    return { key, value };
  });
  const { validateValue, isKnownKey } = require('../lib/app-settings/registry');
  const Database = require('better-sqlite3');
  const wdb = new Database(work);
  wdb.pragma('foreign_keys = ON');
  const book = wdb.prepare('SELECT name, owner_email FROM books WHERE book_id = ?').get(bookId);
  if (!book) die(`Buch ${bookId} fehlt in der Eval-DB.`);
  for (const { key, value } of overrides) {
    if (!isKnownKey(key)) die(`Unbekanntes Setting: ${key}`);
    validateValue(key, value);
    wdb.prepare('INSERT OR REPLACE INTO app_settings (key, value_json, encrypted, updated_at, updated_by) VALUES (?, ?, 0, ?, ?)')
      .run(key, JSON.stringify(value), new Date().toISOString(), 'eval-komplett');
  }
  // Provider wie in der App: die Prompt-Variante (cloud/lokal) und der Job-Record folgen
  // dem Provider des KONTOS (lib/prompts-loader.js#getPrompts, createJob), nicht einem
  // explizit mitgegebenen. Darum hier global setzen und Profil-Zuweisungen des Kontos lösen
  // — sonst liefe ein lokaler Lauf mit Cloud-Prompts.
  wdb.prepare('INSERT OR REPLACE INTO app_settings (key, value_json, encrypted, updated_at, updated_by) VALUES (?, ?, 0, ?, ?)')
    .run('ai.provider', JSON.stringify(provider), new Date().toISOString(), 'eval-komplett');
  wdb.prepare('INSERT OR REPLACE INTO app_settings (key, value_json, encrypted, updated_at, updated_by) VALUES (?, ?, 0, ?, ?)')
    .run('ai.user_api.enabled', 'false', new Date().toISOString(), 'eval-komplett');
  if (book.owner_email) wdb.prepare('UPDATE app_users SET ai_profile_id = NULL WHERE email = ?').run(book.owner_email);
  const cleared = {};
  for (const t of [...CACHE_TABLES, ...(keepCatalog ? [] : CATALOG_TABLES)]) {
    cleared[t] = wdb.prepare(`DELETE FROM ${t} WHERE book_id = ?`).run(bookId).changes;
  }
  wdb.close();

  process.env.DB_PATH = work;
  process.env.LOG_DIR = path.join(outDir, `log-${label}`);
  fs.mkdirSync(process.env.LOG_DIR, { recursive: true });
  const appSettings = require('../lib/app-settings');
  if (provider === 'claude' && !appSettings.get('ai.claude.api_key')) die('Kein Claude-Key in der Eval-DB (--prepare setzt ihn aus der lokalen DB).');
  if (provider === 'openai-compat' && !appSettings.get('ai.openai-compat.host')) die('Kein openai-compat-Host in der Eval-DB.');

  const sh = require('../routes/jobs/shared');
  const { runKomplettAnalyseJob } = require('../routes/jobs/komplett');
  const { prepareBookText } = require('../routes/jobs/komplett/book-text');
  const { providerClass } = require('../lib/ai');
  const { tierModel } = require('../routes/jobs/shared/model-tier');
  const { komplettTextOpts } = require('../routes/jobs/komplett/job-shared');
  const { collectMetrics, collectCost } = require('../eval/komplett/metrics');
  const { db } = require('../db/schema');
  const email = book.owner_email || null;

  // Buchtext wie der Job ihn sieht — für Grösse/Kostenschätzung und den Zitat-Abgleich.
  // Aufbereitung nach Provider-KLASSE wie im Job (job-komplett.js#isCloudModel): ein
  // gehostetes openai-compat-Modell (`ai.openai-compat.cloud`) bekommt den Cloud-Text.
  const { chMap, pages } = await sh.loadOrderedBookContents(bookId);
  const pageContents = await sh.loadPageContents(pages, chMap, 30, null, null, komplettTextOpts(bookId, email));
  const { totalChars, fullBookText } = prepareBookText(pageContents, { cloud: providerClass(provider) === 'cloud', log: { info() {}, warn() {} } });
  // Modell der Stufe, auf der der Job läuft (Zuordnung `ai.<provider>.tier.job.komplett-analyse`).
  const model = tierModel('komplett-analyse', provider);

  console.log(`\n  Komplettanalyse-Eval · Lauf «${label}» · Buch ${bookId} «${book.name}» · ${pages.length} Abschnitte, ${totalChars} Zeichen`);
  console.log(`  Provider ${provider} (${model || '?'})${provider === 'claude' ? ` · Deckel ${usd(maxUsd)}` : ''} · ${keepCatalog ? 'mit Bestandskatalog (Anker)' : 'frischer Katalog'}`);
  for (const o of overrides) console.log(`  Setting ${o.key} = ${JSON.stringify(o.value)}`);
  console.log(`  Geleert: ${Object.entries(cleared).filter(([, n]) => n).map(([t, n]) => `${t} ${n}`).join(', ') || '—'}\n`);

  if (flag('dry')) {
    const bookTok = Math.round(totalChars / 2.1);
    console.log(`  Trockenlauf: Buch ≈ ${bookTok} Tokens. Grobe Claude-Schätzung: das Buch geht als 1h-Cache-Präfix`);
    console.log(`  einmal schreibend und je Folge-Call lesend durch; Output je Phase 5–30K Tokens. Keine KI-Calls.\n`);
    for (const ext of ['', '-wal', '-shm']) fs.rmSync(work + ext, { force: true });
    return;
  }

  const sinceIso = new Date().toISOString();
  const jobId = sh.createJob('komplett-analyse', bookId, email, 'job.label.komplett');
  const t0 = Date.now();
  // Provider undefined wie die Route: der Job löst ihn selbst auf (oben gesetzt).
  sh.enqueueJob(jobId, () => runKomplettAnalyseJob(jobId, bookId, book.name, email, undefined));

  // Kostendeckel (nur Claude bucht Geld): aus den laufenden Token-Zählern des Jobs — das
  // Ledger schreibt der Job erst an seinem Ende (db/cost-ledger.js#recordJobLedger).
  // Abbruch über denselben Weg wie der «Abbrechen»-Knopf.
  const { costUsd } = require('../lib/pricing');
  const liveUsd = (j) => (j?.provider ? costUsd({
    provider: j.provider, model: j.model, tokensIn: j.tokensIn || 0, tokensOut: j.tokensOut || 0,
    cacheReadIn: j.cacheReadIn || 0, cacheCreationIn: j.cacheCreationIn || 0, cacheCreation1hIn: j.cacheCreation1hIn || 0,
  }) : 0);
  let stopReason = null;
  let lastStatus = '';
  let job;
  for (;;) {
    job = sh.jobs.get(jobId);
    if (job && ['done', 'error', 'cancelled'].includes(job.status)) break;
    const spent = liveUsd(job);
    if (!stopReason && spent > maxUsd) {
      stopReason = `Kostendeckel überschritten (${usd(spent)})`;
      sh.cancelJob(jobId, email);
    }
    const st = `${job?.progress ?? 0}% ${job?.statusText || ''}${spent ? ` · ${usd(spent)}` : ''}`;
    if (st !== lastStatus) { console.log(`  · ${Math.round((Date.now() - t0) / 1000)} s  ${st}`); lastStatus = st; }
    await new Promise(r => setTimeout(r, 2000));
  }
  const ms = Date.now() - t0;
  const cost = collectCost(db, { bookId, sinceIso });
  const metrics = job.status === 'done'
    ? collectMetrics(db, { bookId, email, bookText: fullBookText, pages: pages.map(p => ({ id: p.id, chapter_id: p.chapter_id })) })
    : null;
  const result = {
    label, created: sinceIso, bookId, provider, model, overrides, keepCatalog, totalChars,
    status: job.status, error: job.error || null, stopReason, ms,
    tokens: { in: job.tokensIn ?? null, out: job.tokensOut ?? null, cacheRead: job.cacheReadIn ?? null }, liveUsd: liveUsd(job),
    warnings: job.result?.warnings || [], cost, metrics,
  };
  const file = path.join(outDir, `${label}.json`);
  fs.writeFileSync(file, JSON.stringify(result, null, 1));
  if (!flag('keep-work')) for (const ext of ['', '-wal', '-shm']) fs.rmSync(work + ext, { force: true });
  summarize(result);
  console.log(`  Ergebnis: ${file}\n  Log: ${process.env.LOG_DIR}\n`);
}

function summarize(r) {
  console.log(`\n  ── «${r.label}»: ${r.status}${r.error ? ` (${r.error})` : ''}${r.stopReason ? ` — ${r.stopReason}` : ''} · ${(r.ms / 60000).toFixed(1)} min · ${usd(r.cost.usd)} · ${r.tokens?.in ?? '?'}↑ ${r.tokens?.out ?? '?'}↓`);
  if (!r.metrics) return;
  for (const [k, v] of Object.entries(r.metrics)) console.log(`     ${k.padEnd(28)} ${typeof v === 'object' ? JSON.stringify(v) : v}`);
  if (r.warnings.length) console.log(`     Warnungen: ${r.warnings.map(w => w.key || w).join(', ')}`);
}

function compare(outDir, labels) {
  if (labels.length < 2) die('--compare=<a>,<b>[,…] erwartet mindestens zwei Läufe.');
  const runs = labels.map(l => JSON.parse(fs.readFileSync(path.join(outDir, `${l}.json`), 'utf8')));
  const rows = [
    ['Status', r => r.status],
    ['Dauer (min)', r => (r.ms / 60000).toFixed(1)],
    ['Kosten', r => usd(r.cost.usd)],
    ['Tokens ↑/↓', r => `${r.tokens?.in ?? '—'} / ${r.tokens?.out ?? '—'}`],
    ...Object.keys(runs.find(r => r.metrics)?.metrics || {}).map(k => [k, r => {
      const v = r.metrics?.[k];
      return v == null ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    }]),
  ];
  const w = Math.max(...labels.map(l => l.length), 14);
  console.log(`\n  ${''.padEnd(28)} ${labels.map(l => l.padEnd(w)).join(' ')}`);
  for (const [name, f] of rows) console.log(`  ${name.padEnd(28)} ${runs.map(r => String(f(r)).padEnd(w)).join(' ')}`);
  console.log('');
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
