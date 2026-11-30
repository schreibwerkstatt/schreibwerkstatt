// Gate fuer die Schliess-Gesten nativer Dialoge (DESIGN.md «Modal-Shell»):
// Esc und Klick daneben laufen bei JEDEM `<dialog>` ueber denselben Kern
// `bindDialogDismiss` (public/js/modal.js) — entweder ueber das Primitiv
// `x-data="modal(…)"` oder, bei Dialogen mit eigener Karten-Logik, ueber die
// Directive `x-dialog-dismiss="…"`. Der Kern schliesst nur, wenn der Zeiger
// auf dem Backdrop gedrueckt UND losgelassen wurde; eine handverdrahtete
// `$event.target === $el`-Pruefung verwirft dagegen eine Eingabe, sobald eine
// Textauswahl neben dem Dialog endet, und jeder Dialog schloss anders.
//
// Ausnahmen mit Grund stehen in ALLOW.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const REPO_ROOT = new URL('../../', import.meta.url).pathname;
const PUBLIC = join(REPO_ROOT, 'public');
const SKIP_DIRS = new Set(['vendor', 'fonts']);
const rel = (p) => relative(REPO_ROOT, p);

// Datei + Klasse des Dialogs → Begruendung.
const ALLOW = {
  'public/index.html offline-rescue-dialog':
    'Rettungsdialog gehoert zum stabilisierten Offline-Modul (docs/stabilisiert.md); Umstellung nur mit Prod-Beleg/Auftrag und test:offline',
};

function walk(dir, ext, out = []) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, ext, out);
    else if (ext.test(entry)) out.push(full);
  }
  return out;
}

const stripHtmlComments = (s) => s.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '));

// Oeffnendes Tag ab `start` lesen, Anfuehrungszeichen-bewusst (Attribute
// enthalten `=>` und `>`-Vergleiche).
function readTag(src, start) {
  let q = null;
  for (let i = start; i < src.length; i++) {
    const c = src[i];
    if (q) { if (c === q) q = null; continue; }
    if (c === '"' || c === "'") q = c;
    else if (c === '>') return src.slice(start, i + 1);
  }
  return src.slice(start);
}

function dialogTags() {
  const out = [];
  for (const file of walk(PUBLIC, /\.html$/)) {
    const src = stripHtmlComments(readFileSync(file, 'utf8'));
    const re = /<dialog\b/g;
    let m;
    while ((m = re.exec(src))) {
      const tag = readTag(src, m.index);
      const cls = (tag.match(/\bclass="([^"]*)"/) || [, ''])[1].split(/\s+/).pop();
      const line = src.slice(0, m.index).split('\n').length;
      out.push({ file: rel(file), cls, line, tag });
    }
  }
  return out;
}

test('jedes <dialog> schliesst ueber modal() oder x-dialog-dismiss', () => {
  const tags = dialogTags();
  assert.ok(tags.length >= 8, `zu wenige <dialog> gefunden (${tags.length}) — Scanner kaputt?`);
  const bad = tags.filter((t) => !ALLOW[`${t.file} ${t.cls}`]
    && !/\bx-data="modal\(/.test(t.tag) && !/\bx-dialog-dismiss="/.test(t.tag));
  assert.deepEqual(bad.map((t) => `${t.file}:${t.line} .${t.cls}`), [],
    'Dialog ohne gemeinsamen Schliess-Kern — `x-data="modal(…)"` (praesentativ) oder ' +
    '`x-dialog-dismiss="ausdruck()"` (eigene Karten-Logik) setzen, siehe DESIGN.md «Modal-Shell».');
});

test('kein handverdrahtetes Esc/Backdrop am <dialog>', () => {
  const bad = [];
  for (const t of dialogTags()) {
    if (ALLOW[`${t.file} ${t.cls}`]) continue;
    if (/@cancel\b|x-on:cancel\b/.test(t.tag)) bad.push(`${t.file}:${t.line} .${t.cls}: @cancel`);
    if (/\$event\.target\s*===\s*\$el/.test(t.tag)) bad.push(`${t.file}:${t.line} .${t.cls}: Backdrop-Pruefung`);
    if (/@keydown\.escape\b/.test(t.tag)) bad.push(`${t.file}:${t.line} .${t.cls}: @keydown.escape`);
  }
  assert.deepEqual(bad, [], 'Esc/Klick daneben gehoeren in x-dialog-dismiss bzw. modal():\n' + bad.join('\n'));
});

test("addEventListener('cancel') nur im Kern", () => {
  const bad = [];
  for (const file of walk(join(PUBLIC, 'js'), /\.(js|mjs)$/)) {
    if (rel(file) === 'public/js/modal.js') continue;
    const src = readFileSync(file, 'utf8');
    // Nur Dialog-Empfaenger — `<input type=file>` feuert ebenfalls `cancel`.
    if (/(?:dlg|[dD]ialog\w*)\??\.addEventListener\(\s*['"]cancel['"]/.test(src)) bad.push(rel(file));
  }
  assert.deepEqual(bad, [], "Eigener cancel-Listener — bindDialogDismiss aus modal.js nutzen:\n" + bad.join('\n'));
});

test('Allowlist ist nicht verwaist', () => {
  const tags = new Set(dialogTags().map((t) => `${t.file} ${t.cls}`));
  const stale = Object.keys(ALLOW).filter((k) => !tags.has(k));
  assert.deepEqual(stale, [], 'Allowlist-Eintrag ohne Dialog — entfernen:\n' + stale.join('\n'));
});
