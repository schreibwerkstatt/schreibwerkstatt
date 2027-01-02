'use strict';
// Wer hat welche Datei geschrieben? Je Sitzung ein Protokoll, gefuehrt von
// post-edit-checks.js, gelesen vom Turn-Ende (stop-run-unit-tests.js): mehrere
// Sitzungen teilen einen Checkout, und ein Rot soll die Sitzung sehen, die es
// verursacht hat.
//
// Zeile: «<mtime der datei>\t<art>\t<dauer des aufrufs>\t<pfad>», Zeiten in ms.
//   edit   das Werkzeug nennt seine Datei: sicher
//   named  Bash, der Befehl nennt den Dateinamen
//   bash   Bash, nur geschlossen: geaendert, waehrend der Aufruf lief (_touched.js)
//   read   Aufruf, der nichts schreiben konnte (_bash-writes.js); ran: er konnte, ohne Fund
// Ein langer Bash-Aufruf (Testlauf) faengt so auch alles ein, was die Nachbarn derweil
// schreiben. Wem eine Fassung gehoert, entscheidet sich darum erst beim Lesen, wenn die
// Meldungen aller Sitzungen vorliegen: die sicherste Art gewinnt, bei gleicher Art der
// deutlich kuerzere Aufruf. Bleibt es unklar, gehoert sie allen, die sie melden.

const fs = require('node:fs');
const path = require('node:path');

const KEEP_MS = 7 * 24 * 3600 * 1000;
const RANK = { edit: 2, named: 1, bash: 0 };
// So viel kuerzer muss ein Aufruf sein, damit er eine Fassung allein bekommt.
const CLEARLY_SHORTER = 3;

const dirOf = (root) => path.join(root, 'tests', '.tmp', 'sessions');
const safe = (id) => String(id).replace(/[^\w-]/g, '');

function readAll(root) {
  const dir = dirOf(root);
  const out = new Map();
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return out; }
  for (const n of names) {
    const file = path.join(dir, n);
    try {
      if (fs.statSync(file).mtimeMs < Date.now() - KEEP_MS) { fs.rmSync(file, { force: true }); continue; }
      out.set(n, fs.readFileSync(file, 'utf8').split('\n').map((l) => l.split('\t')).filter((c) => c.length === 4 && c[1] in RANK)
        .map(([mtime, kind, ms, rel]) => ({ mtime: Number(mtime), kind, ms: Number(ms), rel })));
    } catch { /* eben weggeraeumt */ }
  }
  return out;
}

/** Traegt geschriebene Dateien ein. `command`/`ms`: Text und Dauer eines Bash-Aufrufs. */
function record(root, sessionId, files, { command = null, ms = 0 } = {}) {
  if (!sessionId) return;
  const lines = [];
  for (const rel of files) {
    let mtime;
    try { mtime = Math.round(fs.statSync(path.join(root, rel)).mtimeMs); } catch { continue; }
    const kind = command === null ? 'edit' : command.includes(path.posix.basename(rel)) ? 'named' : 'bash';
    lines.push(`${mtime}\t${kind}\t${Math.round(ms)}\t${rel}\n`);
  }
  if (!lines.length) return;
  fs.mkdirSync(dirOf(root), { recursive: true });
  fs.appendFileSync(path.join(dirOf(root), safe(sessionId)), lines.join(''));
}

/** Arten der bisherigen Eintraege einer Sitzung; leer, wenn es kein Protokoll gibt. */
function kindsOf(root, sessionId) {
  try {
    return new Set(fs.readFileSync(path.join(dirOf(root), safe(sessionId)), 'utf8').split('\n').filter(Boolean).map((l) => l.split('\t')[1]));
  } catch { return new Set(); }
}

/** Vermerkt einen Bash-Aufruf ohne gemeldete Datei, sofern er am Bild der Sitzung etwas aendert. */
function noteCall(root, sessionId, kind) {
  if (!sessionId) return;
  const kinds = kindsOf(root, sessionId);
  if (kind === 'read' ? kinds.size : [...kinds].some((k) => k !== 'read')) return;
  fs.mkdirSync(dirOf(root), { recursive: true });
  fs.appendFileSync(path.join(dirOf(root), safe(sessionId)), `${Date.now()}\t${kind}\t0\t-\n`);
}

/** true, wenn die Sitzung nachweislich nur gelesen hat; ohne Protokoll ist das unbekannt. */
function onlyRead(root, sessionId) {
  const kinds = kindsOf(root, sessionId || '');
  return kinds.size === 1 && kinds.has('read');
}

/** Sitzungen, denen eine Fassung gehoert; `claims`: [{ id, kind, ms }]. */
function winners(claims) {
  const top = Math.max(...claims.map((c) => RANK[c.kind]));
  const best = claims.filter((c) => RANK[c.kind] === top);
  const shortest = Math.min(...best.map((c) => c.ms));
  return best.filter((c) => c.ms <= shortest * CLEARLY_SHORTER).map((c) => c.id);
}

/**
 * Wem gehoeren die geaenderten Dateien? { mine, others: Map(sitzung → dateien) } aus den
 * Fassungen, die seit `since` geschrieben wurden. Was niemand gemeldet hat, zaehlt als
 * eigen; eine Datei mit mehreren Schreibern gehoert jedem davon.
 */
function splitByOwner(root, sessionId, files, since) {
  const me = safe(sessionId || '');
  const changed = new Set(files);
  const versions = new Map();
  for (const [id, entries] of readAll(root)) {
    for (const e of entries) {
      if (e.mtime < since || !changed.has(e.rel)) continue;
      const key = `${e.mtime}\t${e.rel}`;
      if (!versions.has(key)) versions.set(key, { rel: e.rel, claims: [] });
      versions.get(key).claims.push({ id, kind: e.kind, ms: e.ms });
    }
  }
  const own = new Set();
  const others = new Map();
  for (const { rel, claims } of versions.values()) {
    for (const id of winners(claims)) {
      if (id === me) own.add(rel);
      else if (me) others.set(id, (others.get(id) || new Set()).add(rel));
    }
  }
  const foreign = new Set([...others.values()].flatMap((s) => [...s]));
  return {
    mine: files.filter((f) => own.has(f) || !foreign.has(f)),
    others: new Map([...others].map(([id, s]) => [id, [...s]])),
  };
}

module.exports = { record, noteCall, onlyRead, splitByOwner, sessionKey: safe };
