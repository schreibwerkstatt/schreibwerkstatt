'use strict';
// Eingefrorener Stand des Arbeitsbaums fuer Testlaeufe.
//
// Mehrere Sitzungen teilen einen Checkout. Ein Lauf, der den lebenden Baum liest,
// sieht halbe Aenderungen der anderen und wird an Stellen rot, die niemand
// kaputtgemacht hat. Darum laufen Turn-Ende (hooks/stop-run-unit-tests.js) und
// die npm-Testbefehle (in-snapshot.js) auf einer Kopie.
//
// Die Kopie enthaelt, was git kennt oder kennen wuerde (getrackt + neu, ohne
// .gitignore: keine .env, keine DBs — wie ein CI-Checkout), node_modules als
// Symlink und ein EIGENES .git: eigener HEAD, eigener Index, eigene Refs, nur die
// Objekte kommen per `alternates` aus dem Original. Tests duerfen darin git rufen,
// ohne Index oder Refs des echten Checkouts anzufassen. Kein Worktree, kein Branch.

const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DAY = 24 * 3600 * 1000;

const git = (root, ...args) => execFileSync('git', args, {
  cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
});
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

/** Ablage aller Kopien eines Checkouts. /var/tmp statt /tmp: dort waere es RAM. */
function snapBase(root) {
  return path.join(process.env.SNAPSHOT_DIR || '/var/tmp', `${path.basename(root)}-snap-${sha(root).slice(0, 8)}`);
}

const listFiles = (root) => [...new Set(git(root, 'ls-files', '-z', '-co', '--exclude-standard').split('\0'))].filter(Boolean);

/** Inhalt (bzw. Linkziel) einer Datei, oder null, wenn sie fehlt oder ein Ordner ist. */
function readEntry(abs) {
  try {
    const st = fs.lstatSync(abs);
    if (st.isSymbolicLink()) return { link: fs.readlinkSync(abs) };
    return st.isFile() ? { data: fs.readFileSync(abs), mode: st.mode } : null;
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null;
    throw e;
  }
}
const hashEntry = (e) => (e.link === undefined ? sha(e.data) : `link:${e.link}`);

function writeEntry(abs, e) {
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  if (e.link === undefined) fs.writeFileSync(abs, e.data, { mode: e.mode });
  else fs.symlinkSync(e.link, abs);
}

/** { rel: Hash } aller Dateien; mit `into` werden dieselben Bytes dorthin geschrieben. */
function readTree(root, into = null) {
  const files = {};
  for (const rel of listFiles(root)) {
    const e = readEntry(path.join(root, rel));
    if (!e) continue;
    files[rel] = hashEntry(e);
    if (into) writeEntry(path.join(into, rel), e);
  }
  return files;
}

/** Kennung eines Stands: HEAD, Inhalt aller Dateien, Node-Version, installierte Pakete. */
function fingerprintOf(root, files) {
  const pkgs = readEntry(path.join(root, 'node_modules', '.package-lock.json'));
  return sha(JSON.stringify([process.version, git(root, 'rev-parse', 'HEAD').trim(), pkgs ? hashEntry(pkgs) : null,
    Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1))]));
}

function ownGit(root, dir) {
  const real = (p) => path.resolve(root, git(root, 'rev-parse', '--git-path', p).trim());
  const g = path.join(dir, '.git');
  fs.mkdirSync(path.join(g, 'objects', 'info'), { recursive: true });
  fs.mkdirSync(path.join(g, 'refs'), { recursive: true });
  fs.writeFileSync(path.join(g, 'objects', 'info', 'alternates'), real('objects') + '\n');
  fs.writeFileSync(path.join(g, 'HEAD'), git(root, 'rev-parse', 'HEAD'));
  fs.writeFileSync(path.join(g, 'config'), '[core]\n\trepositoryformatversion = 0\n\tbare = false\n');
  fs.writeFileSync(path.join(g, 'packed-refs'), git(root, 'for-each-ref', '--format=%(objectname) %(refname)'));
  for (const f of ['index', 'info/exclude']) {
    try {
      fs.mkdirSync(path.dirname(path.join(g, f)), { recursive: true });
      fs.copyFileSync(real(f), path.join(g, f));
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  // `node_modules/` in .gitignore trifft nur Ordner, hier ist es ein Symlink.
  fs.appendFileSync(path.join(g, 'info', 'exclude'), '\n/node_modules\n');
}

function linkModules(root, dir) {
  const nm = path.join(root, 'node_modules');
  if (fs.existsSync(nm)) fs.symlinkSync(fs.realpathSync(nm), path.join(dir, 'node_modules'), 'dir');
}

/** Legt die Kopie in `dir` an (vorher geleert). Liefert { dir, files, fingerprint }. */
function makeSnapshot(root, dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const files = readTree(root, dir);
  linkModules(root, dir);
  ownGit(root, dir);
  return { dir, files, fingerprint: fingerprintOf(root, files) };
}

/** `base` als Kopie nach `dir`, darin nur die Dateien `rels` auf dem Stand von `from`. */
function makeOverlay(base, from, rels, dir) {
  makeSnapshot(base, dir);
  for (const rel of rels) {
    const abs = path.join(dir, rel);
    fs.rmSync(abs, { force: true });
    const e = readEntry(path.join(from, rel));
    if (e) writeEntry(abs, e);
  }
  return dir;
}

/** Dateien, deren Inhalt sich zwischen zwei Staenden unterscheidet (auch neu/geloescht). */
const changedBetween = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((f) => a[f] !== b[f]).sort();

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

/** Raeumt Kopien weg (`<name>-<pid>`), deren Prozess nicht mehr laeuft. */
function sweep(root) {
  const base = snapBase(root);
  let names = [];
  try { names = fs.readdirSync(base); } catch { return; }
  for (const n of names) {
    const pid = Number(n.match(/^(?:run|stop|overlay)-(\d+)$/)?.[1]);
    if (pid && !alive(pid)) fs.rmSync(path.join(base, n), { recursive: true, force: true });
  }
}

module.exports = { DAY, alive, snapBase, readTree, fingerprintOf, makeSnapshot, makeOverlay, changedBetween, sweep };
