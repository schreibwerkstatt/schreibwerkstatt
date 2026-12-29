// Haelt die Laufzeit der App-Specs (tests/e2e-app/) im Zaum. Ein App-Start je Test
// war knapp die Haelfte ihrer Zeit; ohne Gate kommt das Muster mit jeder neuen
// Datei zurueck. Regeln und Auswege: docs/testing.md, «Eine App je Spec-Datei».
//
//   1. Eine Spec ab MIN_TESTS Tests nutzt `_helpers/warm-app` — oder nennt den Grund:
//      `// @eigener-start: <Grund>`. Specs der stabilisierten Module sind frei.
//   2. Keine Spec importiert `/js/repo/content.js` selbst, sondern nimmt
//      `window.__testContentRepo()`: der Import zwingt sie in den langsamen
//      Einzeldatei-Satz (scripts/app-spec-sets.js).
//
// Die Listen unten sind Altbestand und duerfen nur schrumpfen: ein Eintrag, der
// nicht mehr noetig ist, macht den Test rot. Keine neuen Eintraege.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { MODULES, listModuleFiles } = require('../../scripts/stable-modules.js');
const { collectTimes, timeReport } = require('../../scripts/pw-times.js');
const { makeTmpDir } = require('./_helpers/tmp-dir.js');

const DIR = new URL('../e2e-app/', import.meta.url).pathname;
const MIN_TESTS = 3;

const LEGACY_OWN_START = new Set(`
action-menu.spec.js admin-console.spec.js admin-openai-compat-settings.spec.js admin-usage.spec.js
aside-hotkeys.spec.js board-drag-silent-reload.spec.js book-chat-extras.spec.js book-editor-head.spec.js
book-editor-spacing.spec.js book-editor-undo.spec.js book-editor.spec.js book-organizer-drag-keys.spec.js
book-organizer-layout.spec.js book-series-world-facts.spec.js buchlandkarte-card.spec.js bundle.spec.js
card-loading-skeleton.spec.js catalog-history.spec.js changelog.spec.js context-menu-views.spec.js
entity-merge-row.spec.js ereignisse-edit.spec.js ereignisse-zoom.spec.js figur-werkstatt-mindmap.spec.js
figur-werkstatt-safety.spec.js finetune-profile.spec.js fullscreen-popover-anchoring.spec.js
header-grid.spec.js header-mobile.spec.js history-row-a11y.spec.js idee-capture.spec.js
ideen-board-add.spec.js ideen-board.spec.js job-queue-nav.spec.js kapitel-dashboard.spec.js live-sync.spec.js
manuscript-import.spec.js motiv.spec.js my-books.spec.js my-stats-goal-jumps.spec.js nav-hotkey.spec.js
notebook-block-ids.spec.js notebook-bubble-layout.spec.js notebook-caret-end.spec.js notebook-cite.spec.js
notebook-diagram.spec.js notebook-find-panel.spec.js notebook-image-height.spec.js notebook-image.spec.js
notebook-lost-save-response.spec.js notebook-lt-popover-edit.spec.js notebook-name-complete.spec.js
notebook-page-head.spec.js notebook-readability-gutter.spec.js notebook-remote-after-wake.spec.js
notebook-stt-tts-review.spec.js notebook-style-marks-actions.spec.js notebook-style-marks.spec.js
notebook-style-walk.spec.js notebook-todo-readmode.spec.js notebook-toolbar-review.spec.js
notebook-typing-restyle.spec.js notebook-undo.spec.js notebook-visible-marks.spec.js notebook-xref.spec.js
palette-focus.spec.js palette-jump-targets.spec.js palette-layout.spec.js plot-beat-actions.spec.js
plot-history.spec.js plot-links-pick.spec.js plot-links.spec.js plot-zeit.spec.js recherche-chat.spec.js
recherche-item-menu.spec.js recherche-overview.spec.js recherche-permalink.spec.js recherche-status.spec.js
reference-entity-jump.spec.js run-history.spec.js scroll-jump-mobile.spec.js semantic-feedback.spec.js
server-unreachable.spec.js settings-rail-geometry.spec.js share-review.spec.js shortcut-hint.spec.js
shortcuts-overlay.spec.js smoke.spec.js songs-detail.spec.js stil-mehrsprachig.spec.js
style-hidden-section.spec.js submissions-cover-letter.spec.js szenen-card.spec.js table-action-menu.spec.js
touch-ipad.spec.js unsaved-forms.spec.js usage-events.spec.js view-switch-indicator.spec.js
word-review.spec.js workshop-history.spec.js writing-aids.spec.js
`.trim().split(/\s+/));

const LEGACY_CONTENT_IMPORT = new Set(`
live-sync.spec.js notebook-edit-ux.spec.js
`.trim().split(/\s+/));

const testCount = (src) => (src.match(/^[ \t]*test(?:\.(?:only|skip|fixme|slow))?\(\s*['"`]/gm) || []).length;
const usesWarmApp = (src) => /require\(\s*['"]\.\/_helpers\/warm-app(?:\.js)?['"]\s*\)/.test(src);
const hasReason = (src) => /@eigener-start:[ \t]*\S.{9,}/.test(src);
const importsContentRepo = (src) => /import\(\s*['"`]\/js\/repo\/content\.js/.test(src);
const needsWarmApp = (src) => testCount(src) >= MIN_TESTS && !usesWarmApp(src) && !hasReason(src);

const stable = new Set(Object.keys(MODULES).flatMap((m) => listModuleFiles(m).tests).map((f) => path.posix.basename(f)));
const specs = fs.readdirSync(DIR).filter((f) => f.endsWith('.spec.js') && !stable.has(f))
  .map((f) => ({ f, src: fs.readFileSync(path.join(DIR, f), 'utf8') }));

// Offen = verletzt und nicht im Altbestand; ueberholt = im Altbestand, aber sauber (oder weg).
function ratchet(violates, legacy) {
  const bad = specs.filter((s) => violates(s.src)).map((s) => s.f);
  return { open: bad.filter((f) => !legacy.has(f)), stale: [...legacy].filter((f) => !bad.includes(f)) };
}

test('App-Spec mit mehreren Tests teilt sich eine App', () => {
  const { open, stale } = ratchet(needsWarmApp, LEGACY_OWN_START);
  assert.deepEqual(open, [], `ab ${MIN_TESTS} Tests: test/expect aus './_helpers/warm-app' nehmen, `
    + 'oder «// @eigener-start: <Grund>» (docs/testing.md, «Eine App je Spec-Datei»)');
  assert.deepEqual(stale, [], 'erledigt — Eintrag aus LEGACY_OWN_START streichen');
});

test('App-Spec legt Testdaten ohne eigenen Modul-Import an', () => {
  const { open, stale } = ratchet(importsContentRepo, LEGACY_CONTENT_IMPORT);
  assert.deepEqual(open, [], 'statt import(\'/js/repo/content.js\'): await window.__testContentRepo()');
  assert.deepEqual(stale, [], 'erledigt — Eintrag aus LEGACY_CONTENT_IMPORT streichen');
});

test('Erkennung: Zahl der Tests, Marker nur mit Grund', () => {
  const three = "test('a', x);\n  test('b', x);\n  test.skip(`c`, x);\ntest.skip(cond, 'nur Chromium');\n// test('d')\n";
  assert.equal(testCount(three), 3);
  assert.equal(needsWarmApp(three), true);
  assert.equal(needsWarmApp(`const { test } = require('./_helpers/warm-app');\n${three}`), false);
  assert.equal(needsWarmApp(`// @eigener-start: prüft den Kaltstart selbst\n${three}`), false);
  assert.equal(needsWarmApp(`// @eigener-start:\n${three}`), true);
});

test('Testzeit: Summe über alle Shards, nur App-Specs, Warnung erst über der Obergrenze', () => {
  const dir = makeTmpDir('pw-times-');
  const write = (n, o) => fs.writeFileSync(path.join(dir, n), JSON.stringify(o));
  write('1.json', { 'tests/e2e-app/a.spec.js': { ms: 60000, runs: 2 }, 'tests/e2e/h.spec.js': { ms: 9e6, runs: 1 } });
  write('2.json', { 'tests/e2e-app/a.spec.js': { ms: 30000, runs: 1 }, 'tests/e2e-app/b.spec.js': { ms: 120000, runs: 4 } });
  const times = collectTimes(dir);
  assert.deepEqual(times.files.map((e) => [path.basename(e.file), e.ms, e.runs]), [['b.spec.js', 120000, 4], ['a.spec.js', 90000, 3]]);
  assert.equal(times.totalMs, 210000);
  assert.ok(!timeReport(times, 4, { gh: true }).some((l) => l.includes('::warning::')));
  assert.match(timeReport(times, 3, { gh: true }).at(-1), /^::warning::.*3\.5 min/);
  assert.deepEqual(timeReport({ files: [], totalMs: 0, runs: 0 }, 3), []);
});
