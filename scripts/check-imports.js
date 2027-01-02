#!/usr/bin/env node
'use strict';
// Import-Gate: findet Symbole, die ein Modul BENUTZT, aber nicht IMPORTIERT —
// der Fehler, der beim Aufteilen von Modulen entsteht (Symbol wandert in eine
// neue Datei, der Import bleibt zurueck) — und die Gegenrichtung: ein Import
// bzw. Namespace-Zugriff auf einen Export, den das Zielmodul nicht (mehr) hat
// (Facade vergisst beim Split den Re-Export).
//
// Geprueft werden BEIDE Haelften des Projekts, weil der Fehler in beiden
// entsteht und in beiden erst spaet auffliegt:
//   public/js  (Browser-ESM) — schlaegt erst zur Laufzeit zu, oft in einem
//              selten betretenen Codepfad, und kommt darum typischerweise erst
//              aus dem Prod-Error-Tracker zurueck.
//   server.js+logger.js+lib+db+routes (Server-CJS) — `node --check` sieht es nicht (die Datei ist
//              syntaktisch gueltig), und ein Modul laedt fehlerfrei: erst der
//              Aufruf der betroffenen Funktion wirft ReferenceError. Ein
//              Facade-Split kann so eine Domaene still zerlegen.
//
// Verfahren: `tsc` je Bereich laufen lassen und AUSSCHLIESSLICH diese Diagnosen
// auswerten:
//   TS2304 / TS2552  "Cannot find name 'x'" (ohne / mit Namensvorschlag)
//   TS2305 / TS2724  "Module has no exported member 'x'" (ohne / mit Vorschlag) —
//                    ESM-`import { x }` und destrukturiertes CJS-`require`
//   TS2459 / TS2460  das Symbol steht noch in der Datei, fehlt aber im Export
//   TS2613 / TS2614  Default- und benannter Import verwechselt
//   TS2339           NUR wenn der Typ ein Modul-Namespace ist
//                    ("... on type 'typeof import(...)'"): `mod.x` auf ein
//                    `require`/`import * as` ohne diesen Export. Jedes andere
//                    TS2339 ist gewoehnliches Typ-Rauschen und bleibt verworfen.
//   TS2339 / TS2551  auf 'Promise<…>' — Zugriff auf das Ergebnis eines
//                    async-Aufrufs ohne `await` (liefert still undefined)
//   TS2300 / TS2323 / TS2393 / TS2451  doppelter Name: in einem Objekt-Literal
//                    gewinnt still die letzte Methode, die erste ist tot
//   TS2588           Zuweisung an `const` (wirft erst beim Ausfuehren)
//   TS2448           Zugriff auf let/const vor der Deklaration
// Alle uebrigen Typfehler
// (das Projekt ist nicht getypt) werden verworfen — das hier ist kein Typecheck
// und soll keiner werden. Echte Browser-Globals (Alpine, vis, Chart) stehen in
// public/js/_globals.d.ts, JSDoc-Typnamen des Servers in _globals-server.d.ts.
//
// Tempo: beide Bereiche laufen gleichzeitig und lokal inkrementell. Der
// Zwischenstand liegt unter node_modules/.cache/check-imports (tsc prueft ihn
// gegen Inhalts-Hashes); jeder Lauf arbeitet auf einer eigenen Kopie und tauscht
// sie am Ende atomar ein, weil mehrere Sitzungen gleichzeitig pruefen. CI prueft
// immer ohne Zwischenstand.
//
// Exit 0 = keine fehlenden Imports. Exit 1 = Treffer oder Werkzeugfehler.

const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const AREAS = [
  { key: 'public', label: 'public/js', project: path.join(ROOT, 'public', 'js', 'tsconfig.check.json'),
    globals: 'public/js/_globals.d.ts', globalsWhat: 'ein Browser-Global' },
  { key: 'server', label: 'server.js + logger.js + lib + db + routes', project: path.join(ROOT, 'tsconfig.check.json'),
    globals: '_globals-server.d.ts', globalsWhat: 'ein JSDoc-Typname' },
];

// Paare ohne/mit Namensvorschlag ("Did you mean 'writeNormalSnapshot'?"):
// TypeScript waehlt je nachdem, ob ein aehnlicher Name in Reichweite ist — wer
// nur 2304 (bzw. 2305) prueft, verliert genau die Faelle mit nahem Nachbarnamen.
const MISSING_NAME_CODES = /error TS(?:2304|2552):/;
const MISSING_EXPORT_CODES = /error TS(?:2305|2459|2460|2613|2614|2724):/;
// TS2339 steht auf der ersten Zeile der Diagnose samt Typnamen; die Einschraenkung
// auf `typeof import(` haelt die ~2000 uebrigen TS2339 des ungetypten Codes raus.
const MISSING_NS_MEMBER = /error TS2339:.*typeof import\(/;
const MISSING_AWAIT = /error TS(?:2339|2551):.*on type 'Promise</;
const BROKEN_BINDING = /error TS(?:2300|2323|2393|2448|2451|2588):/;
const isVendor = l => /^(?:public\/)?vendor\/|\/vendor\//.test(l.split('(')[0]);
const isHit = l => MISSING_NAME_CODES.test(l) || MISSING_EXPORT_CODES.test(l) || MISSING_NS_MEMBER.test(l)
  || (!isVendor(l) && (MISSING_AWAIT.test(l) || BROKEN_BINDING.test(l)));

let tscBin;
try {
  // Ueber package.json + bin-Feld: TypeScript 7 gibt bin/tsc nicht in der
  // exports-Map frei, require.resolve('typescript/bin/tsc') scheitert dort.
  const pkgPath = require.resolve('typescript/package.json');
  const pkg = require(pkgPath);
  tscBin = path.join(path.dirname(pkgPath), typeof pkg.bin === 'string' ? pkg.bin : pkg.bin.tsc);
} catch {
  console.error('[check-imports] typescript nicht gefunden — devDependencies fehlen. Fix: npm ci');
  process.exit(1);
}

// Auf einer Kopie (in-snapshot.js) liegt der Zwischenstand nie im geteilten
// node_modules: er traegt Pfade relativ zu seinem Ort und verdraengte den des Checkouts.
const CACHE_DIR = process.env.CHECK_IMPORTS_CACHE
  || path.join(ROOT, ...(process.env.SNAPSHOT_OF ? ['tests', '.tmp'] : ['node_modules', '.cache']), 'check-imports');

function runTsc(area) {
  const args = [tscBin, '-p', area.project, '--pretty', 'false'];
  const cache = path.join(CACHE_DIR, `${area.key}.tsbuildinfo`);
  const own = `${cache}.${process.pid}`;
  const incremental = !process.env.CI;
  if (incremental) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    try { fs.copyFileSync(cache, own); } catch { /* erster Lauf */ }
    args.push('--incremental', '--tsBuildInfoFile', own);
  }
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.setEncoding('utf8').on('data', d => { out += d; });
    child.stderr.setEncoding('utf8').on('data', d => { out += d; });
    child.on('error', error => resolve({ error, out }));
    child.on('close', (code, signal) => {
      if (incremental) {
        try {
          if (signal) fs.rmSync(own, { force: true });
          else fs.renameSync(own, cache);
        } catch { /* ohne Zwischenstand ist der naechste Lauf nur langsamer */ }
      }
      resolve({ out, signal });
    });
  });
}

main();

async function main() {
  let failed = false;
  const results = await Promise.all(AREAS.map(runTsc));
  for (const [i, area] of AREAS.entries()) {
    const res = results[i];

    if (res.error) {
      console.error(`[check-imports] tsc liess sich nicht starten (${area.label}): ${res.error.message}`);
      process.exit(1);
    }

    if (res.signal) {
      console.error(`[check-imports] tsc abgebrochen (${area.label}, ${res.signal}) — das Gate hat NICHTS geprueft.`);
      process.exit(1);
    }

    const lines = res.out.split('\n');

    // Konfigurationsfehler (TS5xxx/TS6xxx) melden sich ohne Datei-Prefix und wuerden
    // sonst als "keine Treffer" durchgehen — dann prueft das Gate stillschweigend
    // nichts mehr.
    const configErrors = lines.filter(l => /^error TS/.test(l));
    if (configErrors.length) {
      console.error(`[check-imports] tsc-Konfigurationsfehler (${area.label}) — das Gate hat NICHTS geprueft:`);
      for (const l of configErrors) console.error(`  ${l}`);
      process.exit(1);
    }

    // Bei einem echten Syntaxfehler (TS1xxx) meldet tsc NUR diesen und prueft im
    // ganzen Bereich nichts weiter — ohne diesen Zweig hiesse das „OK". Fehler in
    // JSDoc-Kommentaren tragen dieselben Nummern, halten die Pruefung aber nicht
    // auf: dann stehen die gewoehnlichen Typfehler des ungetypten Codes daneben.
    const syntax = lines.filter(l => /error TS1\d{3}:/.test(l));
    if (syntax.length && !lines.some(l => /error TS(?!1\d{3}:)\d+:/.test(l))) {
      console.error(`[check-imports] Syntaxfehler in ${area.label} — der Rest des Bereichs wurde NICHT geprueft:\n`);
      for (const l of syntax) console.error(`  ${l}`);
      failed = true;
      continue;
    }

    const hits = lines.filter(isHit);
    if (hits.length) {
      const names = hits.filter(l => MISSING_NAME_CODES.test(l));
      const awaits = hits.filter(l => MISSING_AWAIT.test(l));
      const bindings = hits.filter(l => BROKEN_BINDING.test(l));
      const exports = hits.filter(l => MISSING_EXPORT_CODES.test(l) || MISSING_NS_MEMBER.test(l));
      if (awaits.length) {
        console.error(`[check-imports] ${awaits.length} Zugriff(e) auf ein Promise statt auf sein Ergebnis in ${area.label}:\n`);
        for (const l of awaits) console.error(`  ${l.slice(0, 300)}`);
        console.error('\nFix: `await` vor den Aufruf.\n');
      }
      if (bindings.length) {
        console.error(`[check-imports] ${bindings.length} doppelte(r)/unzulaessige(r) Name(n) in ${area.label}:\n`);
        for (const l of bindings) console.error(`  ${l}`);
        console.error('\nFix: Duplikat entfernen (im Objekt-Literal gewinnt still das letzte) bzw. Zuweisung/Reihenfolge korrigieren.\n');
      }
      if (names.length) {
        console.error(`[check-imports] ${names.length} benutzte(s) Symbol(e) ohne Import in ${area.label}:\n`);
        for (const l of names) console.error(`  ${l}`);
        console.error(`\nFix: fehlenden Import ergaenzen. Ist das Symbol wirklich ${area.globalsWhat},`);
        console.error(`gehoert es nach ${area.globals} — aber nur dann.\n`);
      }
      if (exports.length) {
        console.error(`[check-imports] ${exports.length} Zugriff(e) auf nicht vorhandene Exporte in ${area.label}:\n`);
        for (const l of exports) console.error(`  ${l}`);
        console.error(`\nFix: Export im Zielmodul ergaenzen (Facade: Re-Export vergessen?) oder den`);
        console.error(`Import auf das Modul umstellen, in das das Symbol gewandert ist.\n`);
      }
      failed = true;
      continue;
    }

    console.log(`[check-imports] OK — keine fehlenden Imports/Exporte in ${area.label}.`);
  }

  if (failed) process.exit(1);
}
