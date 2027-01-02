'use strict';
// Teil von post-edit-checks.js: erinnert an die drift-gateten
// Folge-Artefakte, die laut CLAUDE.md im selben Commit mitgepflegt werden
// muessen — sonst wird der zugehoerige Drift-Test in CI rot bzw. eine Metrik
// erscheint nie in Home Assistant. Reine Reminder (kein Auto-Regen), weil
// squash:regen bei Recreate-Migrationen FORCE_LEGACY_MIGRATIONS=1 braucht und
// docs/erd.md + die HA-Configs handgepflegt sind. No-op + still bei anderen
// Dateien.
//   • db/migrations.js          → squash:regen + docs/erd.md
//   • db/squashed-schema.js     → docs/erd.md
//   • lib/metrics/defs.js       → docs/homeassistant/* + metrics.name.* (i18n)
//   • public/css/**.css (neu)   → <link> in index.html
//   • public/partials/*.html (neu, unverdrahtet) → Wiring + ggf. DESIGN.md-Pattern
//   • Datei des OTA-Editor-Bundles     → npm run check:clients (macOS + Android)
//   • neue Testdatei / neues Doc       → braucht es sie? (CLAUDE.md „Tests", „Doku-Stil")
//   • Route/Schicht der Client-Fläche  → client-contract-Test, ggf. contract:fixtures
// Die CSS-/Partial-Zweige sind selbst-loeschend: sie feuern nur, solange das
// Artefakt fehlt — nicht bei Edits an bereits dokumentierten/verdrahteten Dateien.

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..', '..');

// Neu = nicht in HEAD und eben erst entstanden; sonst meldete jede Bearbeitung
// einer noch nicht committeten Datei sich erneut.
const FRESH_MS = 2 * 60 * 1000;
const isNew = (rel, root) => {
  try { if (Date.now() - fs.statSync(path.join(root, rel)).birthtimeMs > FRESH_MS) return false; } catch { return false; }
  return spawnSync('git', ['cat-file', '-e', `HEAD:${rel}`], { cwd: root }).status !== 0;
};

/** Erinnerung als Text oder null. `rel` ist repo-relativ. */
function checkFile(rel, ROOT = REPO_ROOT) {
  const p = '/' + rel;
  const reminders = [];

  if (/\/db\/migrations\.js$/.test(p)) {
    reminders.push(
      'db/migrations.js bearbeitet → vor dem Commit:',
      '  • npm run squash:regen  (Recreate-Migration? dann FORCE_LEGACY_MIGRATIONS=1 npm run squash:regen) — sonst squash-drift.test rot',
      '  • docs/erd.md aktualisieren (neue Tabelle nennen, FK-Kanten in die Uebersicht) — sonst erd-drift.test rot',
    );
  } else if (/\/db\/squashed-schema\.js$/.test(p)) {
    reminders.push(
      'db/squashed-schema.js bearbeitet → neue Tabelle/FK-Kante in docs/erd.md nachfuehren (sonst erd-drift.test rot).',
    );
  }

  // Neue projekteigene CSS-Datei, die noch nirgends eingehaengt ist.
  const cssMatch = p.match(/\/public\/(css\/(?!share\/|tokens\/).+\.css)$/);
  if (cssMatch && isNew(rel, ROOT)) {
    let shell = '';
    try { shell = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8'); } catch { /* ignore */ }
    if (shell && !shell.includes(cssMatch[1])) {
      reminders.push(`Neue CSS-Datei public/${cssMatch[1]} → als <link> in public/index.html einhaengen (Cascade-Order = Lade-Order).`);
    }
  }

  // Neues Partial → ggf. neues UI-Pattern, das laut Regel „UI-Patterns nur aus
  // DESIGN.md" dokumentiert gehoert. Selbst-loeschend: feuert nur, solange das
  // Partial nirgends (ausser in sich selbst) als partial-<name>/@include <name>
  // verdrahtet ist — also genau bei brandneuen, noch nicht eingebundenen Partials.
  const partialMatch = p.match(/\/public\/partials\/(.+)\.html$/);
  if (partialMatch) {
    const name = partialMatch[1];
    const selfFile = path.join(ROOT, 'public', 'partials', `${name}.html`);
    let wired = false;
    try {
      const idx = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
      if (idx.includes(`partial-${name}`)) wired = true;
    } catch { /* ignore */ }
    if (!wired) {
      try {
        const dir = path.join(ROOT, 'public', 'partials');
        for (const f of fs.readdirSync(dir)) {
          if (!f.endsWith('.html')) continue;
          const full = path.join(dir, f);
          if (full === selfFile) continue; // Selbstreferenz im @include-Doku-Kommentar ignorieren
          const txt = fs.readFileSync(full, 'utf8');
          if (txt.includes(`partial-${name}`) || txt.includes(`@include ${name}`)) { wired = true; break; }
        }
      } catch { /* ignore */ }
    }
    if (!wired) {
      reminders.push(
        `Neues Partial public/partials/${name}.html (noch nirgends als partial-${name}/@include ${name} verdrahtet) →`,
        '  • via <div id="partial-' + name + '"> in index.html/ein Eltern-Partial einbinden (oder <!-- @include ' + name + ' --> im Template)',
        '  • bringt es ein neues UI-Pattern? → erst in docs/design/ dokumentieren und in DESIGN.md verlinken (Markup + CSS-Datei + Use-Case), dann verwenden (Regel „UI-Patterns nur aus DESIGN.md")',
      );
    }
  }

  // Datei im OTA-Editor-Bundle (lib/editor-bundle.js: ENTRY_MODULES-Closure +
  // CSS_FILES) → der macOS-Client lädt sie beim nächsten Deploy. Pfad-Näherung
  // statt Closure-Berechnung: der Hook läuft bei jedem Edit und muss schnell sein.
  if (/\/public\/(js\/editor\/(focus|shared)\/|js\/messages\/|js\/cards\/editor-(spellcheck|synonyme)\/|css\/editor\/(focus|shared)\/|css\/tokens\/|css\/editor\/(spellcheck|synonym-menu)\.css)/.test(p)
      || /\/lib\/editor-bundle\.js$/.test(p)) {
    reminders.push(
      'Datei des OTA-Editor-Bundles bearbeitet → vor dem Commit npm run check:clients (Breaking Changes für macOS + Android; Ablauf: docs/focus-editor-acceptance.md#native-clients).',
    );
  }

  // Route/Schicht, die die nativen Clients aufrufen, oder der Vertrag selbst
  // (contract/README.md). Pfad-Näherung wie oben; die Wahrheit ist
  // tests/integration/client-contract.test.js.
  if (/\/routes\/(content\/(pages|books|chapters|assets)|proxies|research|usersettings(\/(account|device-tokens))?|dictionary|booksettings|history\/time-tracking|jobs\/(synonyme|lektorat))\.js$/.test(p)
      || /\/lib\/(content-store\/|page-merge\.js|client-contract\.js|device-(auth|scopes)\.js)/.test(p)
      || /\/contract\/(spec\/|version\.json)/.test(p)) {
    reminders.push(
      'Client-Fläche (macOS/Android) berührt → node --test tests/integration/client-contract.test.js. Gewollte Vertragsänderung: npm run contract:build + contract:fixtures, contract/version.json api +1, contract/CHANGELOG.md (Ablauf: contract/README.md).',
    );
  }

  if (/^tests\/.+\.(test|spec)\.m?js$/.test(rel) && isNew(rel, ROOT)) {
    reminders.push(
      `Neue Testdatei ${rel} → noetig? Prueft schon eine Datei dieses Verhalten, gehoert der Fall dorthin; prueft ihn schon eine andere Schicht, faellt er weg. Sonst Grund im Abschluss nennen (CLAUDE.md „Tests").`,
    );
  } else if (/^docs\/.+\.md$/.test(rel) && isNew(rel, ROOT)) {
    reminders.push(
      `Neues Doc ${rel} → nur auf Wunsch des Users oder beim Aufteilen eines bestehenden. Was der Code zeigt, gehoert nicht hinein (CLAUDE.md „Der Code ist die Doku").`,
    );
  }

  if (/\/lib\/metrics\/defs\.js$/.test(p)) {
    reminders.push(
      'lib/metrics/defs.js bearbeitet → bei neuer /metrics-Kennzahl im selben Commit ergaenzen:',
      '  • metrics.name.<name> in public/js/i18n/{de,en}.json (Anzeigename in /metrics.json)',
      '  • docs/homeassistant/configuration.yaml (REST-Sensor + ggf. abgeleiteter template:-Sensor)',
      '  • docs/homeassistant/dashboard.yaml (Dashboard-Kachel)',
      '  • docs/homeassistant/README.md (Sensor-Uebersicht)',
    );
  }

  return reminders.length ? '[drift-reminder] ' + reminders.join('\n') : null;
}

module.exports = { checkFile };
