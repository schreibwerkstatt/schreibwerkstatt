#!/usr/bin/env node
'use strict';
// Datenleck-Sperre: keine Datenbank-Kopien, Secrets oder Grossdateien ins Repo.
//
// Das Repo ist öffentlich. Eine Prod-DB-Kopie (Manuskripte, Nutzer-E-Mails,
// Sessions, verschlüsselte API-Keys) rutschte einmal über einen Dateinamen, den
// keine .gitignore-Regel traf, per `git add -A` in einen Release-Commit. Darum
// prüft dieser Check nicht nur Namen, sondern auch den Inhalt (SQLite-Header)
// und die Grösse — eine umbenannte DB fällt so trotzdem.
//
// Modi:
//   --staged  (Default) die gestagten Dateien; läuft als pre-commit-Hook
//             (.githooks/pre-commit, aktiviert per `npm install` → prepare).
//             Zusätzlich gitleaks auf dem gestagten Diff, falls installiert.
//   --all     alle getrackten Dateien; läuft im Unit-Test
//             tests/unit/repo-files-guard.test.mjs, fängt also auch Commits
//             mit --no-verify oder von Rechnern ohne Hook.
//
// Exit 0 = sauber, 1 = Fund (Commit abgebrochen). Ein Fund wird nicht durch
// --no-verify gelöst, sondern durch `git restore --staged <datei>` und Ablage
// ausserhalb des Repos (Scratchpad, ~/backups).

const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const MAX_BYTES = 5 * 1024 * 1024;
const SQLITE_MAGIC = Buffer.from('SQLite format 3\0', 'latin1');

// Pfad-Präfixe, die die Grössengrenze überschreiten dürfen (gebündelte Libs).
const SIZE_ALLOW_PREFIXES = ['public/vendor/'];

// [Muster, Begründung, erlaubte Ausnahmen (Regex auf den Pfad)]
const NAME_RULES = [
  [/\.(db|db3|sqlite|sqlite3)$/i, 'Datenbank-Datei'],
  [/\.(db|db3|sqlite|sqlite3)[-.]/i, 'Datenbank-Kopie/-Journal (z. B. .db-wal, .db.bak-…)'],
  [/(^|\/)backup\//, 'Backup-Ordner'],
  [/(^|\/)\.env(\.[^/]+)?$/, 'Env-Datei mit Secrets', /\.example$/],
  [/\.(pem|key|p12|pfx|keystore|jks)$/i, 'Schlüssel/Zertifikat'],
  [/(^|\/)id_(rsa|ed25519|ecdsa)(\.pub)?$/, 'SSH-Schlüssel'],
  [/\.swbook$/i, 'Buch-Export (Nutzerinhalte)', /^assets\/demo\//],
  [/\.log$/i, 'Log-Datei (Nutzer-E-Mails, Buch-IDs)'],
];

/** @returns {string[]} Gründe, warum die Datei nicht ins Repo darf (leer = ok). */
function checkFile({ path: p, size, head }) {
  const reasons = [];
  for (const [re, why, allow] of NAME_RULES) {
    if (re.test(p) && !(allow && allow.test(p))) reasons.push(why);
  }
  if (head && head.length >= SQLITE_MAGIC.length && head.subarray(0, SQLITE_MAGIC.length).equals(SQLITE_MAGIC)) {
    reasons.push('SQLite-Datenbank (Inhalt), egal wie sie heisst');
  }
  if (typeof size === 'number' && size > MAX_BYTES && !SIZE_ALLOW_PREFIXES.some((pre) => p.startsWith(pre))) {
    reasons.push(`grösser als ${MAX_BYTES / 1024 / 1024} MB (${(size / 1024 / 1024).toFixed(1)} MB)`);
  }
  return reasons;
}

function git(args, opts = {}) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
}

function readHead(abs) {
  try {
    const fd = fs.openSync(abs, 'r');
    try {
      const buf = Buffer.alloc(SQLITE_MAGIC.length);
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      return buf.subarray(0, n);
    } finally { fs.closeSync(fd); }
  } catch { return null; }
}

/** Gestagte Dateien: Grösse aus dem Index, Header aus dem Index-Blob. */
function stagedEntries(root) {
  const out = git(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'], { cwd: root });
  const paths = out.split('\0').filter(Boolean);
  if (!paths.length) return [];
  const sizes = git(['cat-file', '--batch-check=%(objectsize)'], {
    cwd: root, input: paths.map((p) => `:${p}`).join('\n') + '\n',
  }).trim().split('\n');
  return paths.map((p, i) => {
    const size = Number(sizes[i]);
    let head = null;
    const r = spawnSync('git', ['cat-file', 'blob', `:${p}`], { cwd: root, maxBuffer: 1024 * 1024 * 1024 });
    if (r.status === 0) head = r.stdout.subarray(0, SQLITE_MAGIC.length);
    return { path: p, size: Number.isFinite(size) ? size : undefined, head };
  });
}

/** Alle getrackten Dateien: Grösse und Header aus dem Working Tree. */
function trackedEntries(root) {
  return git(['ls-files', '-z'], { cwd: root }).split('\0').filter(Boolean).map((p) => {
    const abs = path.join(root, p);
    let size;
    try { size = fs.statSync(abs).size; } catch { /* im Tree gelöscht */ }
    return { path: p, size, head: size ? readHead(abs) : null };
  });
}

function scan(entries) {
  return entries.map((e) => ({ path: e.path, reasons: checkFile(e) })).filter((f) => f.reasons.length);
}

function runGitleaksStaged(root) {
  const probe = spawnSync('gitleaks', ['version'], { encoding: 'utf8' });
  if (probe.error) {
    process.stderr.write('check-repo-files: gitleaks nicht installiert — Secret-Scan übersprungen.\n');
    return true;
  }
  const r = spawnSync('gitleaks', ['git', '--pre-commit', '--staged', '--redact', '--no-banner', '--log-level', 'warn',
    '--config', path.join(root, '.gitleaks.toml')], { cwd: root, stdio: 'inherit' });
  return r.status === 0;
}

function main() {
  const mode = process.argv.includes('--all') ? 'all' : 'staged';
  const root = git(['rev-parse', '--show-toplevel']).trim();
  const findings = scan(mode === 'all' ? trackedEntries(root) : stagedEntries(root));
  let ok = findings.length === 0;
  if (!ok) {
    process.stderr.write(`\n✖ Datenleck-Sperre: ${findings.length} Datei(en) dürfen nicht ins (öffentliche) Repo:\n`);
    for (const f of findings) process.stderr.write(`  ${f.path}\n      → ${f.reasons.join('; ')}\n`);
    process.stderr.write(mode === 'staged'
      ? '\n  Entfernen: git restore --staged <datei>, Datei ausserhalb des Repos ablegen.\n  Nicht mit --no-verify umgehen — der Unit-Test prüft dasselbe.\n\n'
      : '\n  Entfernen: git rm --cached <datei> und Datei ausserhalb des Repos ablegen.\n\n');
  }
  if (mode === 'staged' && !runGitleaksStaged(root)) ok = false;
  process.exit(ok ? 0 : 1);
}

if (require.main === module) main();

module.exports = { checkFile, scan, trackedEntries, stagedEntries, MAX_BYTES, NAME_RULES };
