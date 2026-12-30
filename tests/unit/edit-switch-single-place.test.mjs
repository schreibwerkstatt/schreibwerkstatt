// Gate «Zuerst speichern» (DESIGN.md «Ungespeicherte Eingaben»): wer ein Formular
// aufmacht, während ein anderes derselben Karte offen ist, speichert das offene
// vorher. Der Schlüssel eines `x-unsaved`-Formulars nennt das Feld, an dem es
// hängt; jede Methode, die dieses Feld auf einen Eintrag setzt, läuft in
// `afterUnsaved(…)` oder wartet vorher auf das eigene Speichern.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JS_DIR, htmlFiles, rel, walk } from './_helpers/scan.mjs';

// `<feld>` oder `<datei>#<methode>` → Grund.
const ALLOW = new Map([
  ['book/plot/acts.js#_openActEdit', 'startEditAct ruft sie in afterUnsaved'],
  ['book/plot/threads.js#_openThreadEdit', 'startEditThread ruft sie in afterUnsaved'],
  ['book/figuren-pflege.js#startFigurEdit', 'openFigurEdit speichert vorher'],
  ['book/orte-edit.js#startOrtEdit', 'openOrtEdit speichert vorher (_commitOtherOrtEdit)'],
  ['book/orte-edit.js#startOrtCreate', 'Knopf gesperrt, solange ein Formular offen ist'],
  ['cards/ereignisse/edit.js#startEventEdit', 'openEventEdit speichert vorher'],
  ['cards/ereignisse/edit.js#_rehookEventEdit', 'behält den Entwurf desselben Formulars, nur die ID des Ereignisses ist neu'],
  ['cards/world-facts-card.js#wfStartEdit', 'wfOpenEdit speichert vorher (_wfCommitOther)'],
  ['cards/world-facts-card.js#wfStartCreate', 'Knopf gesperrt, solange ein Formular offen ist'],
  ['cards/world-facts-card.js#_wfSettleGoneEdit', 'behält den Entwurf desselben Formulars'],
  ['book/recherche/items.js#startEdit', 'openDetail speichert die offene Zeile vorher'],
  ['cards/autorenprofil-card.js#startApEdit', 'ein einziges Formular, kein Wechsel zwischen Einträgen'],
  ['user-settings-dict.js#openDictEdit', 'Picker-Popover: der Klick daneben hat das vorige schon geschlossen'],
]);
// Felder, die einen geladenen Stand tragen statt einen Eintrag zu öffnen: das Formular
// steht immer, den Wechsel regelt der Lader (export-profile-slice.js#pickProfile).
const LOADED = new Set(['activeProfile', 'pub', 'pageId', 'adminProfilesForm']);

const KEY_RE = /x-unsaved="\{ key: \(\) => ([^"]*?), (?:draft|dirty):/g;
// Teile des Schlüssels, die kein Formular öffnen.
const NOT_A_FIELD = new Set(['msg', 'visible', 'loading', 'canEdit', 'canEditPublication', 'pubLoaded']);
const SAVES_FIRST = /afterUnsaved\(|settleUnsaved\(|await this\.\w*([cC]ommit|[sS]ave)\w*\(/;

const keyFields = new Set();
for (const f of htmlFiles()) {
  for (const m of readFileSync(f, 'utf8').matchAll(KEY_RE)) {
    for (const id of m[1].matchAll(/(?<![.\w'])([a-zA-Z]\w*)/g)) if (!NOT_A_FIELD.has(id[1]) && !LOADED.has(id[1]) && id[1] !== 'new') keyFields.add(id[1]);
  }
}

function* openers(src, field) {
  const lines = src.split('\n');
  const set = new RegExp(`this\\.${field} = (?!null|''|""|false|undefined|_?empty|closed|EMPTY_|\\{\\};)`);
  let start = 0, name = '';
  lines.forEach((line, i) => {
    const m = /^ {2,4}(?:async )?([\w$]+)\(.*\) \{$/.exec(line);
    if (m) { start = i; name = m[1]; }
    if (set.test(line)) yieldQueue.push({ name, line: i + 1, before: lines.slice(start, i + 1).join('\n') });
  });
  while (yieldQueue.length) yield yieldQueue.shift();
}
const yieldQueue = [];

test('kein Formular geht über einem ungespeicherten anderen auf', () => {
  const bad = [], used = new Set();
  let seen = 0;
  for (const file of walk(JS_DIR, '.js')) {
    const src = readFileSync(file, 'utf8');
    for (const field of keyFields) {
      if (!src.includes(`this.${field} = `)) continue;
      for (const o of openers(src, field)) {
        seen++;
        if (SAVES_FIRST.test(o.before)) continue;
        const id = `${rel(file).replace(/^public\/js\//, '')}#${o.name}`;
        if (ALLOW.has(id)) { used.add(id); continue; }
        bad.push(`${id}:${o.line} (${field})`);
      }
    }
  }
  assert.deepEqual(bad, [], 'in afterUnsaved(…) öffnen');
  assert.deepEqual([...ALLOW.keys()].filter((k) => !used.has(k)), [], 'Ausnahme ohne Treffer');
  assert.ok(seen > 10, `Scan findet nur ${seen} Stellen`);
});
