'use strict';
// Retrieval-Eval — NICHT Teil von `npm test`. Misst, ob die semantische Suche zu
// einer Frage den richtigen Abschnitt findet: derselbe Aufruf wie das Chat-Werkzeug
// `search_similar` (lib/semantic-retrieval.js#semanticQuery), gegen eine Prod-Kopie.
// Anleitung, Datenschutz, Kosten: eval/retrieval/README.md.
//
//   npm run eval:retrieval -- --prepare=/pfad/prod.db                    Eval-DB anlegen
//   npm run eval:retrieval -- --summaries --db=… --book=1 --max-usd=3    Inhaltsangaben + Index (kostet)
//   npm run eval:retrieval -- --db=… --cases=/pfad/cases.json --label=ohne --kinds=page
//   npm run eval:retrieval -- --db=… --cases=… --label=mit --kinds=page,summary
//   npm run eval:retrieval -- --db=… --cases=… --label=norerank --set=rerank.enabled=false
//   npm run eval:retrieval -- --db=… --compare=ohne,mit

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const arg = (name) => { const a = args.find(x => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };
const flag = (name) => args.includes(`--${name}`);
const argsAll = (name) => args.filter(x => x.startsWith(`--${name}=`)).map(x => x.slice(name.length + 3));

// Kinds des Chat-Werkzeugs (routes/jobs/chat-tools/tools-similar.js#BOOK_KINDS).
const CHAT_KINDS = ['page', 'summary', 'scene', 'figure', 'location', 'fact'];
// Grobe Vorab-Schätzung der Inhaltsangaben-Kosten: Zeichen je Token und Opus-Eingabepreis.
const CHARS_PER_TOKEN_EST = 3.5;

function die(msg) { console.error(`\n  ${msg}\n`); process.exit(2); }
function outDirFor(db) { const d = path.join(path.dirname(path.resolve(db)), 'eval-retrieval-out'); fs.mkdirSync(d, { recursive: true }); return d; }
const pct = (x) => `${(x * 100).toFixed(0).padStart(3)} %`;

async function main() {
  require('dotenv').config({ path: path.join(ROOT, '.env'), quiet: true });

  if (arg('prepare')) {
    const source = path.resolve(arg('prepare'));
    const target = path.resolve(arg('db') || path.join(path.dirname(source), 'eval-retrieval.db'));
    const { prepareEvalDb } = require('../eval/pagechat/prepare');
    const r = prepareEvalDb({ source, target, localDb: path.join(ROOT, 'schreibwerkstatt.db'), by: 'eval-retrieval' });
    console.log(`\n  Eval-DB: ${target}\n  ${r.removed} Zugangsdaten entfernt, eingesetzt aus der lokalen DB: ${r.injected.join(', ') || '—'}\n`);
    return;
  }

  const dbArg = arg('db');
  if (!dbArg) die('--db=<Eval-DB> fehlt (anlegen mit --prepare=<Prod-Kopie>).');
  const evalDb = path.resolve(dbArg);
  if (!fs.existsSync(evalDb)) die(`Eval-DB fehlt: ${evalDb}`);
  const outDir = outDirFor(evalDb);

  if (arg('compare')) return compare(outDir, arg('compare').split(','));
  if (flag('summaries')) return buildSummaries(evalDb, outDir);
  return run(evalDb, outDir);
}

function ownerOf(db, bookId) {
  const row = db.prepare("SELECT user_email FROM book_access WHERE book_id = ? AND role = 'owner' LIMIT 1").get(bookId);
  if (!row) die(`Buch ${bookId}: kein Owner in book_access.`);
  return row.user_email;
}

async function waitJob(jobs, jobId, timeoutMs = 60 * 60 * 1000) {
  const t0 = Date.now();
  for (;;) {
    const job = jobs.get(jobId);
    if (job && ['done', 'error', 'cancelled'].includes(job.status)) return job;
    if (Date.now() - t0 > timeoutMs) throw new Error('Timeout');
    await new Promise(r => setTimeout(r, 1000));
  }
}

// Inhaltsangaben (KI, kostet) und danach den Index-Lauf (Embeddings, Delta) für
// EIN Buch — schreibt bewusst in die Eval-DB: die Läufe danach lesen beides.
async function buildSummaries(evalDb, outDir) {
  const bookId = Number(arg('book'));
  if (!Number.isInteger(bookId) || bookId <= 0) die('--book=<id> fehlt.');
  const maxUsd = Number(arg('max-usd') || 3);
  process.env.DB_PATH = evalDb;
  process.env.LOG_DIR = outDir;
  const { db } = require('../db/schema');
  const appSettings = require('../lib/app-settings');
  if (!appSettings.get('ai.claude.api_key')) die('Kein Claude-Key in der Eval-DB (--prepare setzt ihn aus der lokalen DB).');
  const email = ownerOf(db, bookId);

  const chars = db.prepare('SELECT COALESCE(SUM(LENGTH(body_html)), 0) AS n FROM pages WHERE book_id = ?').get(bookId).n;
  const { costUsd } = require('../lib/pricing');
  const model = appSettings.get('ai.claude.model');
  const est = costUsd({ provider: 'claude', model, tokensIn: Math.round(chars / CHARS_PER_TOKEN_EST) }) || 0;
  console.log(`\n  Inhaltsangaben Buch ${bookId} · ${model} · HTML ${chars.toLocaleString('de-CH')} Zeichen · Obergrenze (Standardmodell, die Stufe light ist meist billiger) ≤ ${est.toFixed(2)} $ · Deckel ${maxUsd.toFixed(2)} $`);
  if (est > maxUsd) die(`Schätzung über dem Deckel — --max-usd anheben oder abbrechen.`);

  const sh = require('../routes/jobs/shared');
  const { runPageSummariesJob } = require('../routes/jobs/page-summaries');
  const { runEmbedIndexJob } = require('../routes/jobs/embed-index');
  const since = new Date().toISOString();

  const sumId = sh.createJob('page-summaries', bookId, email, 'job.label.pageSummaries');
  sh.enqueueJob(sumId, () => runPageSummariesJob(sumId, bookId, email, { manual: true }));
  const sumJob = await waitJob(sh.jobs, sumId);
  const spent = db.prepare('SELECT COALESCE(SUM(usd), 0) AS usd FROM ai_cost_ledger WHERE ts >= ?').get(since).usd;
  console.log(`  Inhaltsangaben: ${sumJob.status}${sumJob.error ? ` (${sumJob.error})` : ''} · ${JSON.stringify(sumJob.result || {})} · ${spent.toFixed(2)} $`);
  if (sumJob.status !== 'done') process.exit(1);

  const idxId = sh.createJob('embed-index', bookId, null, 'job.label.embedIndex', null, bookId);
  sh.enqueueJob(idxId, () => runEmbedIndexJob(idxId, bookId, null));
  const idxJob = await waitJob(sh.jobs, idxId);
  console.log(`  Index-Lauf: ${idxJob.status}${idxJob.error ? ` (${idxJob.error})` : ''} · ${JSON.stringify(idxJob.result || {})}\n`);
  process.exit(idxJob.status === 'done' ? 0 : 1);
}

function loadCases() {
  const file = arg('cases');
  if (!file) die('--cases=<datei> fehlt (liegt neben der Eval-DB, nicht im Repo — enthält Buchinhalt).');
  const data = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
  if (!Number.isInteger(data.book_id) || !Array.isArray(data.cases)) die('cases: { book_id, cases: [{ id, q, pages: [page_id…] }] } erwartet.');
  let cases = data.cases;
  const only = (arg('only') || '').split(',').filter(Boolean);
  if (only.length) cases = cases.filter(c => only.includes(c.id));
  return { bookId: data.book_id, cases };
}

async function run(evalDb, outDir) {
  const label = arg('label');
  if (!label || !/^[\w.-]+$/.test(label)) die('--label=<name> fehlt (Buchstaben, Ziffern, . _ -).');
  const { bookId, cases } = loadCases();
  const kinds = arg('kinds') ? arg('kinds').split(',').filter(Boolean) : CHAT_KINDS;
  const topK = Number(arg('topk') || 20);
  if (arg('gate') && !['on', 'off'].includes(arg('gate'))) die('--gate=on|off');

  // Setting-Varianten auf einer Wegwerf-Kopie — die Eval-DB bleibt unverändert.
  const overrides = argsAll('set').map(s => {
    const i = s.indexOf('=');
    if (i < 1) die(`--set erwartet key=wert: ${s}`);
    const key = s.slice(0, i), raw = s.slice(i + 1);
    let value; try { value = JSON.parse(raw); } catch { value = raw; }
    return { key, value };
  });
  let dbPath = evalDb;
  if (overrides.length) {
    dbPath = path.join(outDir, `work-${label}.db`);
    fs.copyFileSync(evalDb, dbPath);
    const { validateValue, isKnownKey } = require('../lib/app-settings/registry');
    const Database = require('better-sqlite3');
    const wdb = new Database(dbPath);
    for (const { key, value } of overrides) {
      if (!isKnownKey(key)) die(`Unbekanntes Setting: ${key}`);
      validateValue(key, value);
      wdb.prepare('INSERT OR REPLACE INTO app_settings (key, value_json, encrypted, updated_at, updated_by) VALUES (?, ?, 0, ?, ?)')
        .run(key, JSON.stringify(value), new Date().toISOString(), 'eval-retrieval');
    }
    wdb.close();
  }

  process.env.DB_PATH = dbPath;
  process.env.LOG_DIR = outDir;
  const { db } = require('../db/schema');
  const retrieval = require('../lib/semantic-retrieval');
  const { getPageWithChapter } = require('../db/book-chat/text');
  const { firstRelevantRank, recallAt, summarize, hitPageId } = require('../eval/retrieval/metrics');
  if (!retrieval.indexReady(bookId)) die(`Buch ${bookId}: kein vollständiger Index unter dem aktiven Embedding-Modell.`);
  const email = ownerOf(db, bookId);
  const nSummaries = db.prepare("SELECT COUNT(DISTINCT entity_id) AS n FROM semantic_chunks WHERE book_id = ? AND kind = 'summary'").get(bookId).n;

  console.log(`\n  Retrieval-Eval · Lauf «${label}» · Buch ${bookId} · ${cases.length} Fälle · kinds ${kinds.join(',')} · topK ${topK} · Tor ${arg('gate') === 'on' ? 'an' : 'aus'} · Inhaltsangaben im Index: ${nSummaries}`);
  for (const o of overrides) console.log(`  Setting ${o.key} = ${JSON.stringify(o.value)}`);
  console.log('');

  const title = (pid) => { const r = getPageWithChapter(pid); return r ? `${r.chapter_name || '—'} / ${r.page_name || pid}` : String(pid); };
  const results = [];
  for (const c of cases) {
    const t0 = Date.now();
    let hits = [];
    let error = null;
    try {
      hits = await retrieval.semanticQuery(bookId, c.q, {
        kinds, topK, perEntity: retrieval.PASSAGES_PER_ENTITY, user: email,
        rerankGate: arg('gate') === 'on', // wie search_similar: Reranker ordnet nur
      });
    } catch (e) { error = e.message; }
    const rank = error ? null : firstRelevantRank(hits, c.pages);
    const top = hits.slice(0, 5).map(h => ({ kind: h.kind, page_id: hitPageId(h), title: hitPageId(h) ? title(hitPageId(h)) : `${h.kind}:${h.entity_id}` }));
    results.push({ id: c.id, typ: c.typ || null, rank, recall10: recallAt(hits, c.pages, 10), ms: Date.now() - t0, error, top,
      kinds_top10: hits.slice(0, 10).map(h => h.kind) });
    console.log(`  ${c.id.padEnd(5)} ${rank == null ? '  —' : String(rank).padStart(3)}  ${error ? `FEHLER ${error}` : `→ ${top[0]?.title || '—'}`}`);
  }

  // Ein Endpunkt-Fehler ist kein «nicht gefunden»: der Lauf misst dann den Ausfall,
  // nicht die Suche. Ergebnis trotzdem schreiben (zur Diagnose), aber nicht werten.
  const failed = results.filter(r => r.error);
  if (failed.length) {
    fs.writeFileSync(path.join(outDir, `run-${label}.failed.json`), JSON.stringify({ label, results }, null, 2));
    console.error(`\n  Lauf ungültig: ${failed.length}/${results.length} Fälle mit Fehler (${failed[0].error}). Nichts gewertet.\n`);
    process.exit(1);
  }

  const summary = summarize(results.map(r => r.rank));
  const byTyp = {};
  for (const typ of [...new Set(results.map(r => r.typ).filter(Boolean))]) {
    byTyp[typ] = summarize(results.filter(r => r.typ === typ).map(r => r.rank));
  }
  const out = { label, bookId, kinds, topK, overrides, nSummaries, at: new Date().toISOString(), summary, byTyp, results };
  fs.writeFileSync(path.join(outDir, `run-${label}.json`), JSON.stringify(out, null, 2));
  console.log(`\n  hit@1 ${pct(summary['hit@1'])} · hit@5 ${pct(summary['hit@5'])} · hit@10 ${pct(summary['hit@10'])} · hit@20 ${pct(summary['hit@20'])} · MRR ${summary.mrr.toFixed(3)} · verfehlt ${summary.missed}/${summary.n}`);
  for (const [typ, s] of Object.entries(byTyp)) console.log(`    ${typ.padEnd(10)} n=${s.n} hit@1 ${pct(s['hit@1'])} hit@5 ${pct(s['hit@5'])} MRR ${s.mrr.toFixed(3)}`);
  console.log(`  → ${path.join(outDir, `run-${label}.json`)}\n`);
  process.exit(0);
}

// Zwei Läufe nebeneinander: Kennzahlen und je Fall der Rang, mit Gewinnern/Verlierern.
function compare(outDir, labels) {
  if (labels.length !== 2) die('--compare=<a>,<b> erwartet genau zwei Labels.');
  const [a, b] = labels.map(l => {
    const f = path.join(outDir, `run-${l}.json`);
    if (!fs.existsSync(f)) die(`Lauf fehlt: ${f}`);
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  });
  const row = (name, x, y, fmt) => console.log(`  ${name.padEnd(8)} ${fmt(x).padStart(8)} ${fmt(y).padStart(8)}`);
  console.log(`\n  ${''.padEnd(8)} ${a.label.padStart(8)} ${b.label.padStart(8)}`);
  for (const k of ['hit@1', 'hit@3', 'hit@5', 'hit@10', 'hit@20']) row(k, a.summary[k], b.summary[k], pct);
  row('MRR', a.summary.mrr, b.summary.mrr, v => v.toFixed(3));
  const byId = new Map(b.results.map(r => [r.id, r]));
  const better = [], worse = [];
  for (const ra of a.results) {
    const rb = byId.get(ra.id);
    if (!rb) continue;
    const va = ra.rank ?? 999, vb = rb.rank ?? 999;
    if (vb < va) better.push(`${ra.id} ${ra.rank ?? '—'}→${rb.rank ?? '—'}`);
    if (vb > va) worse.push(`${ra.id} ${ra.rank ?? '—'}→${rb.rank ?? '—'}`);
  }
  console.log(`\n  besser in «${b.label}» (${better.length}): ${better.join(', ') || '—'}`);
  console.log(`  schlechter in «${b.label}» (${worse.length}): ${worse.join(', ') || '—'}\n`);
}

main().catch(e => { console.error(e); process.exit(1); });
