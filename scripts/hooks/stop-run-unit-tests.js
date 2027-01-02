#!/usr/bin/env node
'use strict';
// Stop-Hook: faehrt am Turn-Ende `npm run test:unit` und (bei geaendertem JS)
// gleichzeitig das Import-Gate `npm run test:imports` als lokales Gate, damit die
// drift-/invarianten-gateten Unit-Tests (sw-manifest-drift, squash-drift,
// erd-drift, loc-limits, dedup-tripwire, page-stats-normalization, escape-xss …)
// rot werden, BEVOR committet/gepusht wird — nicht erst in CI.
//
// Mehrere Sitzungen teilen einen Checkout. Darum:
//   • Geprueft wird eine KOPIE des Arbeitsbaums (../tree-snapshot.js): was andere
//     waehrend des Laufs schreiben, kann ihn nicht rot machen.
//   • Kein Lauf ohne Anlass: gleicher Stand wie beim letzten Lauf (_checked-tree.js),
//     oder seither haben nur andere Sitzungen geschrieben (_session-ledger.js) —
//     die pruefen ihre Aenderungen an ihrem eigenen Turn-Ende. Ebenso, wenn diese
//     Sitzung nachweislich nur gelesen hat.
//   • Laeuft die Suite schon fuer eine andere Sitzung, faehrt dieser Hook nur die
//     von den eigenen Dateien betroffenen Tests: der laufende Lauf prueft einen
//     aelteren Stand, und zwei volle Suiten nebeneinander ueberlasten den Gast.
//   • Neues Rot wird einer Sitzung zugeordnet (_attribution.js) und mit dem Stand
//     gemerkt. Eigenes blockt, bis es behoben ist; fremdes wird einmal gemeldet und
//     blockt dafuer die andere Sitzung an deren Turn-Ende.
//
// Gruen → Exit 0, still. Rot → EINMAL `{"decision":"block"}` auf stdout: der Agent
// bekommt den Grund und muss reagieren, statt den Turn mit rotem Tree zu beenden.
// stderr bei Exit 0 sieht niemand. Genau einmal pro Stop-Kette: beim folgenden Stop
// ist `stop_hook_active` true und der Hook laesst durch, sonst hinge eine Sitzung an
// einem Rot fest, das sie nicht beheben kann. Verbindliches Gate bleibt CI.
//
// Timeout ueber coreutils `timeout`, nicht ueber spawnSync({timeout}): spawnSync
// toetet nur `npm`, `node --test` und seine Worker liefen als Waisen weiter (ein
// Worker wuchs so auf ~20 GB und loeste OOM-Kills im ganzen Gast aus). `timeout`
// signalisiert die ganze Prozessgruppe, `-k` schickt notfalls SIGKILL nach.
//
// Vor der Suite wird public/sw-manifest.js regeneriert: ein veraltetes Manifest
// ist kein Befund, sondern ein generiertes Artefakt, und kostete sonst eine Runde.

const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { dirtyFiles } = require('./_touched');
const { regenFor } = require('./regen-sw-manifest');
const { readChecked, rememberChecked } = require('./_checked-tree');
const { splitByOwner, sessionKey, onlyRead } = require('./_session-ledger');
const { attribute } = require('./_attribution');
const { snapBase, readTree, fingerprintOf, makeSnapshot, makeOverlay, changedBetween, sweep } = require('../tree-snapshot');
const { tryHold } = require('../pw-slot');
const { affectedTests } = require('../affected-tests');

const ROOT = path.resolve(__dirname, '..', '..');
// Unbelastet rund 2 min; mehrere Projekte teilen sich den Gast. Alles zusammen muss
// unter dem `timeout` des Hooks in .claude/settings.json bleiben.
const TEST_TIMEOUT_S = 300;
const IMPORTS_TIMEOUT_S = 90;
const AFFECTED_TIMEOUT_S = 200;
const TOTAL_S = 345;
const MAX_AFFECTED = 60;
const MAX_SESSIONS = 5; // so viele fremde Sitzungen werden bei Rot einzeln nachgeprueft
const TIMED_OUT = 124; // Exit-Code von `timeout`
const IMPORTS = 'npm run test:imports';
// Erzeugt, nicht geschrieben: gehoert keiner Sitzung, entsteht in jeder Kopie neu.
const GENERATED = 'public/sw-manifest.js';

/** Befehl in `cwd` mit Zeitgrenze; loest immer auf. */
function run(cmd, timeoutS, cwd, env = {}) {
  return new Promise((resolve) => {
    const child = spawn('timeout', ['-k', '10', String(Math.max(1, Math.round(timeoutS))), ...cmd], {
      cwd, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, SNAPSHOT_OF: ROOT, UNIT_LOCK_HELD: '1', ...env },
    });
    let out = '';
    child.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
    child.stderr.setEncoding('utf8').on('data', (d) => { out += d; });
    child.on('error', (e) => resolve({ status: 1, out: String(e) }));
    child.on('close', (status, signal) => resolve({ status: signal ? 128 + 9 : status, out: out.trim() }));
  });
}
const npm = (script) => ['npm', 'run', '--silent', script];
const nodeTest = (files, workers) => [process.execPath, '--test', `--test-concurrency=${workers}`, ...files];

const timedOut = (r) => r.status === TIMED_OUT || r.status === 128 + 9;

/**
 * Test-Dateien aus der Fehlerliste von `node --test` („test at <datei>:<zeile>").
 * `pending`: beim Abbruch noch nicht (fertig) gelaufen — kein Befund, nur ungeprueft.
 */
function failedFiles(out) {
  const red = new Set();
  const pending = new Set();
  for (const block of out.split(/^(?=test at )/m)) {
    const file = block.match(/^test at (\S+?\.test\.m?js)(?::\d+)*/)?.[1];
    if (file) (block.includes('Promise resolution is still pending') ? pending : red).add(file);
  }
  return { red: [...red], pending: [...pending].filter((f) => !red.has(f)) };
}

function unitReason(res, timeoutS = TEST_TIMEOUT_S) {
  const { red, pending } = failedFiles(res.out);
  const parts = [timedOut(res)
    ? `npm run test:unit nach ${timeoutS} s abgebrochen (Last ${os.loadavg()[0].toFixed(0)} auf ${os.cpus().length} Kernen)`
    : 'npm run test:unit ist ROT'];
  if (red.length) parts.push(`Rot (${red.length}), einzeln: node --test ${red.slice(0, 15).join(' ')}`);
  if (pending.length) parts.push(`Nicht zu Ende gelaufen (${pending.length}) — kein Befund, aber ungeprueft. Nachholen: node --test --test-concurrency=4 ${pending.join(' ')}`);
  // Die Endzeilen helfen nur bei echtem Rot oder wenn gar keine Datei genannt ist.
  if (red.length || !pending.length) parts.push('Endzeilen:\n' + res.out.split('\n').slice(-40).join('\n'));
  return parts.join('\n');
}

module.exports = { failedFiles, unitReason };

if (require.main === module) {
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => { raw += chunk; });
  process.stdin.on('end', () => { main(raw); });
}

/** Erzeugt das Manifest in einer Kopie neu; true, wenn es sich dabei geaendert hat. */
function regenIn(dir) {
  const script = path.join(dir, 'scripts', 'sw-manifest.js');
  const target = path.join(dir, GENERATED);
  if (!fs.existsSync(script) || !fs.existsSync(target)) return false;
  const before = fs.readFileSync(target, 'utf8');
  spawnSync(process.execPath, [script], { cwd: dir });
  return fs.readFileSync(target, 'utf8') !== before;
}

/** Nachpruefung fuer _attribution.js: voller Stand ('all') oder Basis + Dateien einer Sitzung. */
function rerunner({ base, snap, filesOf, left }) {
  return async (who, items) => {
    const dir = who === 'all' ? snap.dir : path.join(snapBase(ROOT), `overlay-${process.pid}`);
    try {
      if (who !== 'all') {
        makeOverlay(base.tree, snap.dir, filesOf(who), dir);
        regenIn(dir);
      }
      const files = items.filter((i) => i !== IMPORTS && fs.existsSync(path.join(dir, i)));
      const [unit, imports] = await Promise.all([
        files.length ? run(nodeTest(files, 4), left(), dir, { DB_FSYNC: 'off' }) : { status: 0, out: '' },
        items.includes(IMPORTS) ? run(npm('test:imports'), left(), dir, { CI: '1' }) : { status: 0, out: '' },
      ]);
      const red = new Set(unit.status === 0 ? [] : failedFiles(unit.out).red);
      if (imports.status !== 0 && !timedOut(imports)) red.add(IMPORTS);
      return { red, complete: !timedOut(unit) && !timedOut(imports) && (unit.status === 0 || red.size > 0) };
    } finally {
      if (who !== 'all') fs.rmSync(dir, { recursive: true, force: true });
    }
  };
}

const list = (files, n = 8) => files.slice(0, n).join(', ') + (files.length > n ? ` … +${files.length - n}` : '');

async function main(raw) {
  const t0 = Date.now();
  const left = () => TOTAL_S - (Date.now() - t0) / 1000;
  let payload = {};
  try { payload = JSON.parse(raw || '{}'); } catch { /* kein/kaputtes JSON → normal weiter */ }
  // Bereits in einer Stop-Hook-getriebenen Fortsetzung → nicht erneut blocken
  // (Endlosschleifen-Schutz laut Hook-Vertrag).
  if (payload.stop_hook_active) process.exit(0);
  if (onlyRead(ROOT, payload.session_id)) process.exit(0); // nichts geschrieben → nichts zu pruefen

  // Nur bei Working-Tree-Aenderungen testen (auch wenn nur geloescht wurde).
  const status = spawnSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' });
  if (status.status === 0 && !status.stdout.trim()) process.exit(0); // sauberer Tree → nichts zu pruefen

  regenFor(dirtyFiles());
  const me = sessionKey(payload.session_id || '');
  const ownRed = (red) => Object.keys(red).filter((i) => red[i].includes(me));
  const owners = (base, files) => splitByOwner(ROOT, me, files.filter((f) => f !== GENERATED), base.at);
  const live = readTree(ROOT);
  const last = readChecked(ROOT);
  const same = last?.fingerprint === fingerprintOf(ROOT, live);
  if (same && !Object.keys(last.red).length) process.exit(0); // genau dieser Stand war gruen
  if (last && me && !ownRed(last.red).length) {
    if (same) process.exit(0); // rot, aber nicht durch diese Sitzung
    const d = owners(last, changedBetween(last.files, live));
    if (d.others.size && !d.mine.length) process.exit(0); // seither nur fremde Aenderungen
  }

  sweep(ROOT);
  // Dieselbe Sperre wie `npm run test:unit`; faellt mit dem Ende dieses Prozesses.
  const lock = await tryHold(`/tmp/${path.basename(ROOT)}-unit-tests.lock`);
  const base = readChecked(ROOT); // ein Lauf kann eben erst fertig geworden sein
  const at = Date.now();
  // Unter der Sperre ein fester Ordner: nur so passt der Zwischenstand des Import-Gates.
  const exclusive = lock && lock !== 'unavailable';
  const snap = makeSnapshot(ROOT, path.join(snapBase(ROOT), exclusive ? 'stop' : `stop-${process.pid}`));
  if (regenIn(snap.dir)) snap.fingerprint = null; // Nachbar schrieb gerade ein Asset: pruefen ja, merken nein
  const { mine, others } = base ? owners(base, changedBetween(base.files, snap.files)) : { mine: dirtyFiles(), others: new Map() };

  const jsChanged = /\.(?:js|mjs|cjs)$/m.test(status.stdout) || /\/$/m.test(status.stdout);
  const affected = lock ? [] : affectedTests(mine, snap.dir).run.slice(0, MAX_AFFECTED);
  const unitTimeout = lock ? TEST_TIMEOUT_S : AFFECTED_TIMEOUT_S;
  const [unit, imports] = await Promise.all([
    lock ? run(npm('test:unit'), unitTimeout, snap.dir)
      : affected.length ? run(nodeTest(affected, 3), unitTimeout, snap.dir, { DB_FSYNC: 'off' }) : { status: 0, out: '' },
    jsChanged
      ? run(npm('test:imports'), IMPORTS_TIMEOUT_S, snap.dir, exclusive ? { CHECK_IMPORTS_CACHE: path.join(snapBase(ROOT), 'imports-cache') } : { CI: '1' })
      : { status: 0, out: '' },
  ]);
  const finish = (answer, red) => {
    if (red && lock && snap.fingerprint) rememberChecked(ROOT, snap, at, red);
    fs.rmSync(snap.dir, { recursive: true, force: true });
    if (!answer) process.exit(0);
    process.stdout.write(JSON.stringify(answer) + '\n', () => process.exit(0));
  };
  if (unit.status === 0 && imports.status === 0) return finish(null, {}); // gruen → still stoppen

  const reasons = [];
  if (imports.status !== 0) {
    reasons.push(timedOut(imports)
      ? `npm run test:imports nach ${IMPORTS_TIMEOUT_S} s abgebrochen`
      : 'npm run test:imports ist ROT:\n' + imports.out.slice(0, 4000));
  }
  if (unit.status !== 0) reasons.push(unitReason(unit, unitTimeout));
  const block = (lead) => ({ decision: 'block', reason: `[stop-gate] ${lead}\n${reasons.join('\n\n')}` });
  const unclear = block('Pruefe, ob das Rot zu DEINER Arbeit gehoert, und behebe es; '
    + 'stammt es erkennbar aus einer parallelen Session (Fremd-Drift), sag das und beende den Turn.');

  // Unvollstaendig (Zeitgrenze, Abbruch ohne Dateinamen): nichts zuordnen, nichts merken.
  const { red: redFiles, pending } = unit.status === 0 ? { red: [], pending: [] } : failedFiles(unit.out);
  if (timedOut(unit) || timedOut(imports) || pending.length || (unit.status !== 0 && !redFiles.length)) return finish(unclear, null);
  const items = [...(imports.status ? [IMPORTS] : []), ...redFiles];
  if (!base) return finish(unclear, Object.fromEntries(items.map((i) => [i, []])));

  // Schon im letzten Lauf rot → der Besitzer bleibt. Neu rot → zuordnen.
  const owned = Object.fromEntries(items.filter((i) => base.red[i]).map((i) => [i, base.red[i]]));
  const fresh = items.filter((i) => !owned[i]);
  let flaky = [];
  if (fresh.length && others.size) {
    if (!base.tree || left() < 30) return finish(unclear, null);
    const filesOf = (who) => (who === me ? mine : others.get(who));
    try {
      const res = await attribute({ items: fresh, me, others: [...others.keys()].slice(0, MAX_SESSIONS), rerun: rerunner({ base, snap, filesOf, left }) });
      Object.assign(owned, res.owners);
      flaky = res.flaky;
    } catch { return finish(unclear, null); }
  } else for (const i of fresh) owned[i] = [me];

  const own = ownRed(owned);
  const alone = own.filter((i) => owned[i].length === 1);
  const together = own.filter((i) => owned[i].length > 1);
  const foreign = Object.keys(owned).filter((i) => !own.includes(i));
  const notes = [];
  if (alone.length) notes.push(`Rot schon mit DEINEN Aenderungen allein (beheben): ${list(alone, 15)}`);
  if (together.length) notes.push(`Rot erst im ZUSAMMENSPIEL deiner und fremder Aenderungen (jede Seite allein ist gruen): ${list(together, 15)}`);
  if (own.length) {
    if (foreign.length) notes.push(`Nicht von dir, nicht anfassen: ${list(foreign, 15)}`);
    if (flaky.length) notes.push(`Unter Last rot, einzeln gruen: ${list(flaky, 15)}`);
    if (others.size) notes.push(`Andere Sitzungen haben seit dem letzten Lauf geschrieben: ${list([...new Set([...others.values()].flat())])}.`);
    return finish(block(notes.join('\n')), owned);
  }
  // Nur Neues melden: bekanntes fremdes Rot stuende sonst an jedem Turn-Ende.
  const news = foreign.filter((i) => fresh.includes(i));
  if (news.length) notes.push(`rot durch eine andere Sitzung: ${list(news)}`);
  if (flaky.length) notes.push(`unter Last rot, einzeln gruen: ${list(flaky)}`);
  return finish(notes.length ? { systemMessage: `[stop-gate] Eigene Aenderungen gruen — ${notes.join('; ')}.` } : null, owned);
}
