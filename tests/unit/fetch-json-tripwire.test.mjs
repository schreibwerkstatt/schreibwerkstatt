// Tripwire: kein nachgebautes `fetchJson` im Browser-Code. Das Muster
//   const r = await fetch(url, …); if (!r.ok) throw new Error(`HTTP ${r.status}`);
// ist `fetchJson` bzw. `sendJson` (public/js/utils/net.js) ohne deren Fehlerfelder:
// der Wurf trägt weder `status` noch `code`/`body`, also kann weder `tFetchError`
// den Server-Code übersetzen noch `isNetworkError`/`isRetriableFetchError` Netz-
// ausfall von «Server sagt nein» trennen. Roher `fetch` bleibt erlaubt, wo die
// Antwort selbst gebraucht wird (Status-Zweige 409/423, Blob/Stream, Upload,
// keepalive-Beacon) — dann aber ohne diesen Ersatz-Wurf.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('../../', import.meta.url).pathname;

// Begründete Ausnahmen — eine neue nur mit Grund daneben.
const ALLOW = {
  // fetchText selbst: Text-Antwort, kein JSON.
  'public/js/utils/net.js': 'fetchText ist der Helfer',
  // Lektorat ist stabilisiert (docs/stabilisiert.md): Änderung nur mit Beleg.
  'public/js/editor/lektorat-booking.js': 'stabilisiertes Modul',
  // Teil des OTA-Editor-Bundles der nativen Clients; ein neuer Import dort
  // verlangt check:clients für eine Zeile Gewinn.
  'public/js/editor/shared/quote-normalize/api.js': 'OTA-Bundle-Fläche',
};

const PATTERN = /if \(!(\w+)\.ok\) throw new Error\(`[^`]*HTTP \$\{\1\.status\}`\)/;

function* walk(dir) {
  for (const e of readdirSync(dir)) {
    if (e === 'vendor') continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (e.endsWith('.js')) yield p;
  }
}

test('kein handgeschriebenes `if (!r.ok) throw new Error(`HTTP …`)` neben fetchJson', () => {
  const hits = [];
  for (const file of walk(join(ROOT, 'public/js'))) {
    const rel = relative(ROOT, file);
    if (rel in ALLOW) continue;
    readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      if (PATTERN.test(line)) hits.push(`${rel}:${i + 1}`);
    });
  }
  assert.deepEqual(hits, [], 'fetchJson/sendJson aus utils/net.js verwenden');
});

test('Ausnahmen sind noch nötig (sonst Eintrag streichen)', () => {
  for (const rel of Object.keys(ALLOW)) {
    const src = readFileSync(join(ROOT, rel), 'utf8');
    assert.match(src, PATTERN, `${rel} braucht keine Ausnahme mehr`);
  }
});
