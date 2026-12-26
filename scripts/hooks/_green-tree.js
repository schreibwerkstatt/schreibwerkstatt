'use strict';
// Merkt sich den Stand des Arbeitsbaums, auf dem das Turn-Ende zuletzt gruen war,
// damit stop-run-unit-tests.js denselben Stand nicht ein zweites Mal prueft.
// Im Zweifel (git-Fehler, unlesbare Datei) ist der Fingerabdruck null — das heisst
// immer „pruefen".

const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const stateFile = (root) => path.join(root, 'tests', '.tmp', 'stop-gate-green');

function git(root, args) {
  const res = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  return res.status === 0 ? res.stdout : null;
}

/**
 * HEAD + Inhalt aller geaenderten und neuen Dateien + Node-Version + installierte
 * Pakete. Von .gitignore erfasste Dateien (.env, lokale DB) zaehlen nicht mit.
 */
function treeFingerprint(root) {
  const head = git(root, ['rev-parse', 'HEAD']);
  const status = git(root, ['status', '--porcelain', '-z', '-uall', '--no-renames']);
  if (head === null || status === null) return null;
  const hash = crypto.createHash('sha256').update(`${process.version}\0${head}\0`);
  const add = (rel, optional) => {
    let content;
    try { content = fs.readFileSync(path.join(root, rel)); } catch (e) {
      if (!optional || e.code !== 'ENOENT') throw e;
      hash.update(`${rel}\0fehlt\0`);
      return;
    }
    hash.update(`${rel}\0${content.length}\0`).update(content);
  };
  try {
    add('node_modules/.package-lock.json', true);
    for (const entry of status.split('\0').filter(Boolean)) {
      hash.update(`${entry.slice(0, 2)}\0`);
      add(entry.slice(3), entry.slice(0, 2).includes('D'));
    }
  } catch { return null; }
  return hash.digest('hex');
}

function isKnownGreen(root, fingerprint) {
  if (!fingerprint) return false;
  try { return fs.readFileSync(stateFile(root), 'utf8').trim() === fingerprint; } catch { return false; }
}

/** Best effort: laesst sich der Stand nicht merken, laeuft die Suite eben erneut. */
function rememberGreen(root, fingerprint) {
  if (!fingerprint) return;
  try {
    fs.mkdirSync(path.dirname(stateFile(root)), { recursive: true });
    fs.writeFileSync(stateFile(root), fingerprint + '\n');
  } catch { /* siehe oben */ }
}

module.exports = { treeFingerprint, isKnownGreen, rememberGreen };
