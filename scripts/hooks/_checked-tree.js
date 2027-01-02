'use strict';
// Merkt sich den letzten Stand des Arbeitsbaums, den das Turn-Ende ganz geprueft hat:
//   tests/.tmp/stop-gate.json    Kennung, Zeitpunkt, Hash je Datei, rote Pruefungen
//   <snapBase>/checked-<kennung> der Stand selbst als Kopie
// Gruen muss er nicht sein: bei mehreren Sitzungen ist fast immer eine gerade mitten
// in einer Aenderung. `red` nennt darum je roter Pruefung die Sitzungen, denen sie
// gehoert (leer = unbekannt). Auf dieser Basis ordnet stop-run-unit-tests.js neues Rot
// zu. Im Zweifel (unlesbar, Kopie weg) heisst es immer „pruefen".

const fs = require('node:fs');
const path = require('node:path');
const { snapBase } = require('../tree-snapshot');

const stateFile = (root) => path.join(root, 'tests', '.tmp', 'stop-gate.json');

/** { fingerprint, at, files, red, tree } oder null; `tree` ist null, wenn die Kopie fehlt. */
function readChecked(root) {
  try {
    const s = JSON.parse(fs.readFileSync(stateFile(root), 'utf8'));
    return s.fingerprint && s.files && s.red ? { ...s, tree: s.tree && fs.existsSync(s.tree) ? s.tree : null } : null;
  } catch { return null; }
}

/** Uebernimmt die gepruefte Kopie als neue Basis. Best effort: sonst laeuft die Suite eben erneut. */
function rememberChecked(root, snap, at, red = {}) {
  try {
    const base = snapBase(root);
    const tree = path.join(base, `checked-${snap.fingerprint.slice(0, 16)}`);
    const before = readChecked(root)?.tree;
    fs.rmSync(tree, { recursive: true, force: true });
    fs.renameSync(snap.dir, tree);
    fs.mkdirSync(path.dirname(stateFile(root)), { recursive: true });
    const tmp = `${stateFile(root)}.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify({ fingerprint: snap.fingerprint, at, tree, red, files: snap.files }));
    fs.renameSync(tmp, stateFile(root));
    // Den Vorgaenger behalten: eine andere Sitzung kann ihn gerade als Basis lesen.
    for (const n of fs.readdirSync(base)) {
      const p = path.join(base, n);
      if (n.startsWith('checked-') && p !== tree && p !== before) fs.rmSync(p, { recursive: true, force: true });
    }
  } catch { /* siehe oben */ }
}

module.exports = { readChecked, rememberChecked };
