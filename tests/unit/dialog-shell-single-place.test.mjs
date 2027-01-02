// Gate fuer die Dialog-Huelle (DESIGN.md „Dialog-Huelle"): jedes native
// `<dialog>` traegt `.dialog-shell` (Flaeche, Ecken, Schatten, Kopf, Rumpf,
// Fuss aus components/dialog-shell.css); der Konsument liefert nur Breite und
// Rumpf-Inhalt. Ausnahmen stehen begruendet in ALLOW.
//
// Geprueft wird:
//   1. Jedes `<dialog>` in Partials und index.html traegt `dialog-shell` oder
//      eine Klasse aus ALLOW (jeder ALLOW-Eintrag hat noch einen Treffer).
//   2. Ausserhalb von dialog-shell.css setzt kein CSS die Panel-Optik
//      (Hintergrund, Rahmen, Ecken, Schatten, margin, Backdrop) auf eine
//      Dialog-Klasse eines `.dialog-shell`-Dialogs.
//   4. Jeder Dialog zentriert sich selbst (`margin: auto`).
//   3. Jeder Knopf in einer `.dialog-shell__actions`-Leiste ist
//      `.confirm-dialog-btn` (+ `--primary`/`--danger`/`--cancel`).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  assertNoStale, cssRules, cssSources, declarations, htmlFiles, innerOf, lineOf, rel, stripHtmlComments,
} from './_helpers/scan.mjs';

const OWNER_CSS = 'public/css/components/dialog-shell.css';

// Dialoge ohne Huelle — mit Grund.
const ALLOW = {
  'confirm-dialog': 'Rueckfrage (appConfirm/appPrompt/appAlert): kompakt, ohne Kopf- und Fusslinie',
  'book-create-dialog': 'kompakte Ein-Feld-Eingabe in der Optik des Confirm-Dialogs',
  'shortcuts-panel': 'Nachschlage-Overlay der Tastenkuerzel, keine Aktionen',
  'komplett-scope-dialog': 'Komplettanalyse ist stabilisiert (docs/stabilisiert.md)',
  'offline-rescue-dialog': 'Offline/Service Worker ist stabilisiert (docs/stabilisiert.md)',
};

const DIALOG_RE = /<dialog\b(?:[^>"']|"[^"]*"|'[^']*')*>/g;
const classesOf = (tag) => ((tag.match(/\sclass="([^"]*)"/) || [])[1] || '').split(/\s+/).filter(Boolean);

function dialogs() {
  const out = [];
  for (const file of htmlFiles()) {
    const src = stripHtmlComments(readFileSync(file, 'utf8'));
    for (const m of src.matchAll(DIALOG_RE)) {
      out.push({ at: `${rel(file)}:${lineOf(src, m.index)}`, classes: classesOf(m[0]) });
    }
  }
  return out;
}

test('jedes <dialog> traegt .dialog-shell oder steht begruendet in ALLOW', () => {
  const seen = new Set();
  const bad = [];
  const all = dialogs();
  assert.ok(all.length > 8, `nur ${all.length} <dialog> gefunden — Scanner pruefen`);
  for (const { at, classes } of all) {
    if (classes.includes('dialog-shell')) continue;
    const allowed = classes.find((c) => c in ALLOW);
    if (allowed) { seen.add(allowed); continue; }
    bad.push(`${at}  class="${classes.join(' ')}"`);
  }
  assert.deepEqual(bad, [], 'Dialog ohne Huelle — `dialog-shell` setzen (DESIGN.md «Dialog-Hülle»):\n  ' + bad.join('\n  '));
  assertNoStale(ALLOW, seen, 'ALLOW');
});

test('jeder Dialog zentriert sich (margin: auto)', () => {
  const centered = new Set(cssSources().flatMap((s) => cssRules(s.text))
    .filter((r) => declarations(r.body).some((d) => /^margin:\s*auto\b/.test(d.decl)))
    .flatMap((r) => r.selectors).filter((sel) => /^\.[\w-]+$/.test(sel)).map((sel) => sel.slice(1)));
  const bad = dialogs().filter(({ classes }) => !classes.some((c) => centered.has(c))).map(({ at, classes }) => `${at}  class="${classes.join(' ')}"`);
  assert.deepEqual(bad, [], 'ohne `margin: auto` klebt ein showModal()-Dialog links oben (overlays.md)');
});

test('Panel-Optik eines .dialog-shell-Dialogs nur aus dialog-shell.css', () => {
  const consumers = new Set(dialogs()
    .filter((d) => d.classes.includes('dialog-shell'))
    .flatMap((d) => d.classes.filter((c) => c !== 'dialog-shell')));
  const LOOK = /^(background|background-color|border|border-radius|box-shadow|margin)$/;
  const bad = [];
  for (const src of cssSources()) {
    if (src.rel === OWNER_CSS) continue;
    for (const r of cssRules(src.text)) {
      for (const sel of r.selectors) {
        const m = sel.match(/^\.([\w-]+)(\[open\]|::backdrop)?$/);
        if (!m || !consumers.has(m[1])) continue;
        if (m[2] === '::backdrop') { bad.push(`${src.rel}:${r.line}  ${sel}`); continue; }
        for (const { prop, decl } of declarations(r.body)) {
          if (LOOK.test(prop)) bad.push(`${src.rel}:${r.line}  ${sel} { ${decl} }`);
        }
      }
    }
  }
  assert.deepEqual(bad, [], `Panel-Optik kommt aus ${OWNER_CSS} — der Konsument setzt nur --dlg-width/Rumpf:\n  ` + bad.join('\n  '));
});

test('Knoepfe im Dialog-Fuss sind .confirm-dialog-btn', () => {
  const OPEN_RE = /<(div|footer)\b(?:[^>"']|"[^"]*"|'[^']*')*\sclass="[^"]*\bdialog-shell__actions\b/g;
  const BTN_RE = /<(button|a)\b(?:[^>"']|"[^"]*"|'[^']*')*>/g;
  const bad = [];
  for (const file of htmlFiles()) {
    const src = stripHtmlComments(readFileSync(file, 'utf8'));
    for (const m of src.matchAll(OPEN_RE)) {
      const body = innerOf(src, m.index, m[1]);
      for (const b of body.matchAll(BTN_RE)) {
        if (b[1] === 'a' && !/\sclass="/.test(b[0])) continue;
        if (!classesOf(b[0]).includes('confirm-dialog-btn')) {
          bad.push(`${rel(file)}:${lineOf(src, m.index)}  ${b[0].slice(0, 90)}`);
        }
      }
    }
  }
  assert.deepEqual(bad, [], 'Knopf im Dialog-Fuss ohne `.confirm-dialog-btn` (DESIGN.md «Dialog-Fuss»):\n  ' + bad.join('\n  '));
});
