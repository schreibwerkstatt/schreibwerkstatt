#!/usr/bin/env node
'use strict';
// Stop-Hook: faehrt am Turn-Ende `npm run test:unit` und (bei geaendertem JS)
// gleichzeitig das Import-Gate `npm run test:imports` als lokales Gate, damit die
// drift-/invarianten-gateten Unit-Tests (sw-manifest-drift, squash-drift,
// erd-drift, loc-limits, dedup-tripwire, page-stats-normalization, escape-xss …)
// rot werden, BEVOR committet/gepusht wird — nicht erst in CI.
//
// Nur wenn der Working Tree Aenderungen hat (git status --porcelain nicht leer) —
// und nur, wenn er sich seit dem letzten gruenen Lauf geaendert hat (_green-tree.js):
// reine Konversations-Turns laufen nicht durch die Suite, auch wenn uncommittete
// Arbeit im Checkout liegt.
// Test-Suite gruen → Exit 0, still. Rot → EINMAL `{"decision":"block"}` auf
// stdout: der Agent bekommt die Endzeilen als Grund und muss reagieren, statt
// den Turn mit rotem Tree zu beenden. stderr bei Exit 0 sieht niemand — weder
// Agent noch User —, der Hinweis waere wirkungslos.
//
// Genau einmal pro Stop-Kette: beim folgenden Stop ist `stop_hook_active` true
// und der Hook laesst durch. Das haelt den Fall aus, dass mehrere parallele
// Sessions einen Checkout teilen und das Rot von einer ANDEREN stammt — die
// blockierte Session prueft, meldet "Fremd-Drift" und darf dann stoppen, statt
// in einer Endlosschleife festzuhaengen. Verbindliches Gate bleibt CI.
// test:unit ist parallel + browserlos (Sekunden), kein E2E/Smoke; der Timeout
// verhindert, dass ein haengender Test den Turn-Abschluss blockiert.
//
// Timeout ueber coreutils `timeout`, nicht ueber spawnSync({timeout}): spawnSync
// toetet nur `npm`, `node --test` und seine Worker liefen als Waisen weiter (ein
// Worker wuchs so auf ~20 GB und loeste OOM-Kills im ganzen Gast aus). `timeout`
// signalisiert die ganze Prozessgruppe, `-k` schickt notfalls SIGKILL nach.
// Die Sperre gegen Doppellaeufe sitzt in scripts/test-unit.sh (greift so auch
// bei direktem `npm run test:unit`). UNIT_LOCK_NOWAIT=1: laeuft die Suite schon
// (andere Session, gleicher Checkout), Exit 75 statt Warten — der laufende Lauf
// prueft denselben Tree.

// Vor der Suite wird public/sw-manifest.js regeneriert: ein veraltetes Manifest
// ist kein Befund, sondern ein generiertes Artefakt, und kostete sonst eine Runde.

const { spawn, spawnSync } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');
const { dirtyFiles } = require('./_touched');
const { regenFor } = require('./regen-sw-manifest');
const { treeFingerprint, isKnownGreen, rememberGreen } = require('./_green-tree');

const ROOT = path.resolve(__dirname, '..', '..');
// Unbelastet rund 2 min; mehrere Projekte teilen sich den Gast. Muss unter dem
// `timeout` des Hooks in .claude/settings.json bleiben.
const TEST_TIMEOUT_S = 300;
const IMPORTS_TIMEOUT_S = 90;
const LOCK_BUSY = 75; // scripts/test-unit.sh: Suite laeuft bereits
const TIMED_OUT = 124; // Exit-Code von `timeout`

/** `npm run <script>` mit Zeitgrenze; loest immer auf. */
function run(script, timeoutS) {
  return new Promise((resolve) => {
    const child = spawn('timeout', ['-k', '10', String(timeoutS), 'npm', 'run', '--silent', script], {
      cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, UNIT_LOCK_NOWAIT: '1' },
    });
    let out = '';
    child.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
    child.stderr.setEncoding('utf8').on('data', (d) => { out += d; });
    child.on('error', (e) => resolve({ status: 1, out: String(e) }));
    child.on('close', (status, signal) => resolve({ status: signal ? 128 + 9 : status, out: out.trim() }));
  });
}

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

function unitReason(res) {
  const { red, pending } = failedFiles(res.out);
  const parts = [timedOut(res)
    ? `npm run test:unit nach ${TEST_TIMEOUT_S} s abgebrochen (Last ${os.loadavg()[0].toFixed(0)} auf ${os.cpus().length} Kernen)`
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

async function main(raw) {
  // stop_hook_active === true: wir haengen bereits in einer Stop-Hook-getriebenen
  // Fortsetzung → nicht erneut blocken (Endlosschleifen-Schutz laut Hook-Vertrag).
  try {
    if (JSON.parse(raw || '{}').stop_hook_active) process.exit(0);
  } catch { /* kein/kaputtes JSON → normal weiter */ }

  // Nur bei Working-Tree-Aenderungen testen (auch wenn nur geloescht wurde).
  const status = spawnSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' });
  if (status.status === 0 && !status.stdout.trim()) process.exit(0); // sauberer Tree → nichts zu pruefen

  regenFor(dirtyFiles());
  const before = treeFingerprint(ROOT);
  if (isKnownGreen(ROOT, before)) process.exit(0); // genau dieser Stand war schon gruen

  const jsChanged = /\.(?:js|mjs|cjs)$/m.test(status.stdout) || /\/$/m.test(status.stdout);
  const [unit, imports] = await Promise.all([
    run('test:unit', TEST_TIMEOUT_S),
    jsChanged ? run('test:imports', IMPORTS_TIMEOUT_S) : { status: 0, out: '' },
  ]);

  const reasons = [];
  if (imports.status !== 0) {
    reasons.push(timedOut(imports)
      ? `npm run test:imports nach ${IMPORTS_TIMEOUT_S} s abgebrochen`
      : 'npm run test:imports ist ROT:\n' + imports.out.slice(0, 4000));
  }
  // LOCK_BUSY: die Suite laeuft bereits (andere Sitzung) → nicht doppeln
  if (unit.status !== 0 && unit.status !== LOCK_BUSY) reasons.push(unitReason(unit));
  if (!reasons.length) {
    // Nur ein eigener gruener Lauf auf einem Stand, der sich dabei nicht geaendert
    // hat (parallele Sitzungen schreiben mit), gilt als geprueft.
    if (unit.status === 0 && before === treeFingerprint(ROOT)) rememberGreen(ROOT, before);
    process.exit(0); // gruen → still stoppen
  }

  process.stdout.write(JSON.stringify({
    decision: 'block',
    reason: '[stop-gate] Pruefe, ob das Rot zu DEINER Arbeit gehoert, und behebe es; '
      + 'stammt es erkennbar aus einer parallelen Session (Fremd-Drift), sag das und beende den Turn.\n'
      + reasons.join('\n\n'),
  }) + '\n', () => process.exit(0));
}
