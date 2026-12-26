'use strict';
// Welche Dateien hat ein Tool-Aufruf geschrieben? Gemeinsamer Unterbau von
// post-edit-checks.js.
//   Edit/Write/MultiEdit → tool_input.file_path.
//   Bash                 → geaenderte Dateien laut `git status`, deren mtime in
//                          die Laufzeit des Aufrufs faellt (duration_ms). Ein
//                          sed/python/heredoc nennt seine Ziele nicht im Payload.
// Mehrere Sitzungen teilen einen Checkout: laeuft ein Bash-Aufruf lange, kann eine
// Datei der Nachbar-Sitzung mit hineingeraten. Die Pruefungen warnen darum nur.

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
// mtime-Aufloesung + Zeit zwischen Tool-Ende und Hook-Start.
const SLACK_MS = 1500;

/** Repo-relativer Pfad mit '/', oder null ausserhalb des Repos. */
function toRel(file, root = ROOT) {
  const rel = path.relative(root, path.resolve(root, file)).split(path.sep).join('/');
  return !rel || rel.startsWith('../') || path.isAbsolute(rel) ? null : rel;
}

/** Geaenderte + neue Dateien des Arbeitsbaums (repo-relativ, ohne geloeschte). */
function dirtyFiles(root = ROOT) {
  const res = spawnSync('git', ['status', '--porcelain', '-z', '-uall', '--no-renames'], {
    cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  });
  if (res.status !== 0) return [];
  return res.stdout.split('\0').filter(Boolean)
    .filter((l) => !l.slice(0, 2).includes('D'))
    .map((l) => l.slice(3));
}

function touchedFiles(payload, { root = ROOT, now = Date.now() } = {}) {
  const input = payload.tool_input || {};
  if (payload.tool_name !== 'Bash') {
    const rel = input.file_path ? toRel(input.file_path, root) : null;
    return rel ? [rel] : [];
  }
  if (input.run_in_background) return []; // laeuft noch; das Turn-Ende prueft nach
  const since = now - (Number(payload.duration_ms) || 0) - SLACK_MS;
  return dirtyFiles(root).filter((rel) => {
    try { return fs.statSync(path.join(root, rel)).mtimeMs >= since; } catch { return false; }
  });
}

module.exports = { ROOT, toRel, dirtyFiles, touchedFiles };
