'use strict';
// Teilt die App-Specs (tests/e2e-app/) fuer `npm run test:ci` in zwei Saetze:
//
//   buendel — gegen das Prod-Bündel (BUNDLE_DIR): eine Handvoll statt ~1000
//             Modul-Requests pro App-Boot, und genau die Shell, die Prod ausliefert.
//   einzel  — gegen die Einzeldateien unter public/.
//
// Why: eine Spec, die selbst `import('/js/…')` ruft, bekaeme neben dem Bündel eine
// ZWEITE Instanz des Moduls mit eigenem Zustand — sie waere rot oder, schlimmer,
// gruen ohne Aussage. Sie laeuft darum gegen die Einzeldateien, ohne Pflegeliste.
// Haengt eine Spec anders an den Einzeldateien (z. B. an den <link>-Tags), traegt
// sie den Marker `@einzeldateien` in einem Kommentar.
//
// Die Import-Regel gilt nur fuer die Spec selbst, nicht fuer _helpers/: dort legt
// `contentRepo` nur Testdaten an, und die Specs laden danach ueber die App nach.
//
// playwright.app.config.js liest den Satz aus APP_SPEC_SET; ohne die Variable
// laeuft alles (test:smoke, einzelne Specs).

const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'tests', 'e2e-app');
const SINGLE_RE = /import\(\s*['"`]\/js\/|@einzeldateien/;
// Der Karten-Rundgang laeuft in beiden Saetzen: er prueft jede Fassung der Shell.
const BOTH = ['smoke.spec.js'];
// Was die App-Suite zusaetzlich in Firefox faehrt (playwright.app.config.js).
const FIREFOX_MATCH = ['**/smoke.spec.js', '**/focus-editor-app.spec.js', '**/focus-acceptance-app.spec.js', '**/focus-msg-thread-app.spec.js', '**/focus-blocks-app.spec.js', '**/notebook-*.spec.js'];

function appSpecSets(dir = DIR) {
  const all = fs.readdirSync(dir).filter((f) => f.endsWith('.spec.js')).sort();
  const einzel = all.filter((f) => BOTH.includes(f) || SINGLE_RE.test(fs.readFileSync(path.join(dir, f), 'utf8')));
  const buendel = all.filter((f) => BOTH.includes(f) || !einzel.includes(f));
  return { all, einzel, buendel };
}

/** testMatch-Muster eines Satzes; ohne `name` die ganze Suite. */
function testMatchFor(name) {
  if (!name) return '**/*.spec.js';
  const files = appSpecSets()[name];
  if (!files || name === 'all') throw new Error(`APP_SPEC_SET: unbekannter Satz «${name}» (buendel | einzel)`);
  return files.map((f) => `**/${f}`);
}

module.exports = { appSpecSets, testMatchFor, FIREFOX_MATCH };
