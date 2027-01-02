'use strict';
// Playwright-`globalSetup`: maschinenweiter Deckel auf gleichzeitige
// Playwright-Laeufe (Semaphor mit PW_SLOTS Plaetzen, Default 3).
//
// Mehrere Agent-Sitzungen und beide Projekte (schreibwerkstatt, dot-controlling)
// teilen sich einen Gast. Jede Sitzung startet eigene Laeufe; `workers` begrenzt
// nur innerhalb EINES Laufs. Sieben gleichzeitige Laeufe mit je Browser + Server
// trieben die Box auf Load 60 bei 16 Kernen und 13 GB Swap — jeder Lauf wurde
// langsamer, als haette er gewartet. Ueberzaehlige Laeufe warten darum hier,
// bis ein Platz frei ist.
//
// Ein Platz = eine Sperrdatei in /tmp/playwright-slots/ (fester Pfad, nicht
// os.tmpdir(): Sitzungen koennen verschiedene TMPDIR haben und saehen sich sonst
// nicht). Gehalten wird sie von einem `flock … cat`-Kind, dessen stdin an diesem
// Prozess haengt: endet der Lauf — auch per SIGKILL —, schliesst sich die Pipe,
// `cat` endet und der Platz ist frei. Keine Aufraeumpflicht, keine Leichen.
//
// Jeder Playwright-Prozess nimmt einen Platz. Sammellaeufe, die selbst mehrere
// Playwright-Prozesse parallel starten (scripts/smoke-parallel.js,
// scripts/test-ci.js), nehmen EINEN Platz fuer alle: sie rufen diese Funktion
// selbst auf und setzen danach PW_SLOT_HELD=1 fuer ihre Kinder.
//
//   PW_SLOTS=5 npx playwright test …   mehr Plaetze fuer diesen Lauf
//   PW_SLOTS=0 npx playwright test …   ohne Deckel
// In CI (eigene Box, eigene Steuerung) und ohne `flock` (macOS) ist das ein No-op.
//
// Gleiche Datei in beiden Repos (schreibwerkstatt/scripts/pw-slot.js,
// dot-controlling/tests/support/pw-slot.js) — Pfad und Protokoll muessen gleich
// bleiben, sonst zaehlen die Projekte getrennt.

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const DIR = '/tmp/playwright-slots';
const POLL_MS = 2000;

function tryHold(file) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    let child;
    try {
      child = spawn('flock', ['-n', '-E', '75', file, 'sh', '-c', 'echo locked; exec cat >/dev/null'], {
        stdio: ['pipe', 'pipe', 'ignore'],
      });
    } catch {
      return done('unavailable');
    }
    child.on('error', () => done('unavailable')); // kein flock (macOS) → ohne Deckel
    child.on('exit', () => done(null)); // belegt
    child.stdout.once('data', () => {
      // Haelt die Sperre, solange unser stdin offen ist; den Prozess-Exit
      // soll das Kind aber nicht aufhalten.
      child.stdout.destroy();
      child.stdin.unref?.();
      child.unref();
      done(child);
    });
  });
}

async function acquirePlaywrightSlot() {
  if (process.env.CI || process.env.PW_SLOTS === '0' || process.env.PW_SLOT_HELD) return undefined;
  const slots = Math.max(1, Number(process.env.PW_SLOTS) || 3);
  fs.mkdirSync(DIR, { recursive: true });
  const t0 = Date.now();
  let announced = false;
  for (;;) {
    for (let i = 1; i <= slots; i++) {
      const held = await tryHold(path.join(DIR, `slot-${i}.lock`));
      if (held === 'unavailable') return undefined;
      if (held) {
        if (announced) {
          console.log(`[pw-slot] Platz ${i}/${slots} nach ${Math.round((Date.now() - t0) / 1000)} s frei — Lauf startet.`);
        }
        return async () => { held.stdin.destroy(); held.kill(); };
      }
    }
    if (!announced) {
      announced = true;
      console.log(`[pw-slot] Alle ${slots} Playwright-Plaetze belegt (andere Sitzungen/Projekte) — warte. `
        + 'Ohne Deckel: PW_SLOTS=0.');
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

module.exports = acquirePlaywrightSlot;
// Sperre ohne Aufraeumpflicht, auch fuer hooks/stop-run-unit-tests.js.
module.exports.tryHold = tryHold;
