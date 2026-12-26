'use strict';
// Regeneriert public/sw-manifest.js, sobald ein Shell-Kohaerenz-Asset geschrieben
// wurde — so driftet die content-hash-getriebene SHELL_CACHE-Generation nie vom
// Working Tree weg und der sw-manifest-drift-Test bleibt gruen. Der Asset-Satz
// spiegelt scripts/sw-manifest.js (partials/*.html, js/**.{js,mjs,json},
// css/**.css, icons.svg, index.html); Backend-/Test-/Doku-Aenderungen verschieben
// den Hash nicht. Aufrufer: post-edit-checks.js (je Aenderung, auch per Bash) und
// stop-run-unit-tests.js (vor der Suite).

const { spawnSync } = require('node:child_process');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');

const isShellAsset = (rel) =>
  /^public\/partials\/.+\.html$/.test(rel) ||
  /^public\/js\/.+\.(?:js|mjs|json)$/.test(rel) ||
  /^public\/css\/.+\.css$/.test(rel) ||
  rel === 'public/icons.svg' ||
  rel === 'public/index.html';

function regen() {
  spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'sw-manifest.js')], { cwd: ROOT, encoding: 'utf8' });
}

/** Regeneriert, wenn eine der Dateien (repo-relativ) ein Shell-Asset ist. */
function regenFor(files) {
  if (files.some(isShellAsset)) regen();
}

module.exports = { isShellAsset, regenFor, regen };
