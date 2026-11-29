// Tripwire fuer public/CLAUDE.md «Enter in Textfeldern»: Enter als Absenden/
// Speichern an einem <input>/<textarea> laeuft nur ueber die Magic `$enter`
// (public/js/utils/keys.js#handleEnterKey, registriert in app/register-cards.js).
// Sie ignoriert Enter waehrend einer IME-Komposition (`isComposing`, Safari:
// `keyCode 229`) — dort bestaetigt Enter die Zeichenwahl. Ein rohes
// `@keydown.enter="save()"` sendet mitten in der Komposition, ein
// `@keydown.enter.prevent` verschluckt zusaetzlich die Uebernahme.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { handleEnterKey } from '../../public/js/utils/keys.js';

const REPO_ROOT = new URL('../../', import.meta.url).pathname;

// Alle Templates: index.html + jedes Partial, auch in Unterordnern.
// Bewusst KEINE Ausnahmeliste ganzer Dateien: eine Datei-Ausnahme («wird
// parallel umgebaut») liess genau die rohen Enter-Handler durch, die sie
// decken sollte — und blieb stehen, als der Umbau kam. Ein Feld, das Enter
// wirklich anders braucht, nimmt `$enter` mit einer eigenen Aktion.
function walkHtml(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walkHtml(full, out);
    else if (entry.endsWith('.html')) out.push(relative(REPO_ROOT, full));
  }
  return out;
}
const FILES = ['public/index.html', ...walkHtml(join(REPO_ROOT, 'public', 'partials'))];

const FIELD_RE = /<(input|textarea)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
// keydown/keyup/keypress: auch ein Enter auf keyup sendet mitten in der Komposition.
const ENTER_RE = /(?:@|x-on:)key(?:down|up|press)\.enter((?:\.[\w-]+)*)="([^"]*)"/g;

export function findOffenders(files, read) {
  const out = [];
  for (const file of files) {
    const src = read(file);
    for (const m of src.matchAll(FIELD_RE)) {
      for (const e of m[2].matchAll(ENTER_RE)) {
        const mods = e[1].split('.').filter(Boolean);
        const line = src.slice(0, m.index).split('\n').length;
        if (!/^\s*\$enter\(\$event,/.test(e[2])) out.push(`${file}:${line} ohne $enter`);
        else if (mods.includes('prevent')) out.push(`${file}:${line} .prevent neben $enter`);
      }
    }
  }
  return out;
}

const read = (f) => readFileSync(join(REPO_ROOT, f), 'utf8');

test('Enter an Textfeldern nur ueber $enter (IME-Guard)', () => {
  const offenders = findOffenders(FILES, read);
  assert.deepEqual(offenders, [],
    `@keydown.enter an <input>/<textarea> → @keydown.enter="$enter($event, () => …)" (ohne .prevent):\n${offenders.join('\n')}`);
});

test('kein handgeschriebener IME-Guard in Templates', () => {
  const hits = [];
  for (const file of FILES) {
    read(file).split('\n').forEach((l, i) => {
      if (/\$event\.isComposing|\$event\.keyCode\s*!==?\s*229/.test(l)) hits.push(`${file}:${i + 1}`);
    });
  }
  assert.deepEqual(hits, [], `IME-Guard steckt in $enter — nicht inline nachbauen:\n${hits.join('\n')}`);
});

test('$enter ist als Magic registriert und nutzt den geteilten Handler', () => {
  const src = readFileSync(join(REPO_ROOT, 'public/js/app/register-cards.js'), 'utf8');
  assert.match(src, /Alpine\.magic\('enter', \(\) => handleEnterKey\)/);
});

test('handleEnterKey: Komposition, Modifier, preventDefault', () => {
  const ev = (o = {}) => {
    const e = { key: 'Enter', isComposing: false, keyCode: 13, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, prevented: false, ...o };
    e.preventDefault = () => { e.prevented = true; };
    return e;
  };
  let n = 0;
  const fire = () => { n++; };
  let e = ev({ isComposing: true }); handleEnterKey(e, fire); assert.equal(n, 0); assert.equal(e.prevented, false);
  e = ev({ keyCode: 229 }); handleEnterKey(e, fire); assert.equal(n, 0); assert.equal(e.prevented, false);
  e = ev(); handleEnterKey(e, fire); assert.equal(n, 1); assert.equal(e.prevented, true);
  e = ev({ shiftKey: true }); handleEnterKey(e, fire); assert.equal(n, 2, 'einzeilig: Umschalt+Enter loest aus');
  e = ev({ shiftKey: true }); handleEnterKey(e, fire, { multiline: true }); assert.equal(n, 2); assert.equal(e.prevented, false);
  e = ev({ metaKey: true }); handleEnterKey(e, fire, { multiline: true }); assert.equal(n, 2);
  e = ev(); handleEnterKey(e, fire, { multiline: true }); assert.equal(n, 3);
});

test('Selbsttest: Detektor schlaegt an', () => {
  const fake = {
    'a.html': '<input @keydown.enter="save()">',
    'b.html': '<input @keydown.enter.prevent="$enter($event, () => save())">',
    'c.html': '<textarea @keydown.enter="$enter($event, () => send(), { multiline: true })"></textarea>',
    'd.html': '<div @keydown.enter.prevent="open()"></div>',
    'e.html': '<input type="text"\n       x-model="x" @keyup.enter="save()">',
  };
  assert.deepEqual(findOffenders(Object.keys(fake), f => fake[f]),
    ['a.html:1 ohne $enter', 'b.html:1 .prevent neben $enter', 'e.html:1 ohne $enter']);
});

// ── JS-Handler ────────────────────────────────────────────────────────────
// Dieselbe Falle im JS: ein `@keydown="onX($event)"` am Feld, das im Handler
// selbst `e.key === 'Enter'` vergleicht, sieht der Template-Detektor oben nicht.
// Jede Datei, die Enter roh vergleicht, prüft auch die Komposition
// (`isImeComposing`/`handleEnterKey` aus utils/keys.js oder ein geteilter
// Handler, der das tut) — oder steht hier mit Grund. Ratsche: die Liste darf
// nur schrumpfen; ein Eintrag «offen» ist noch nicht geprüft.
const JS_ENTER_EXEMPT = {
  'public/js/entity-ref.js': 'Enter/Leertaste auf einem Verweis-Chip, kein Textfeld',
  'public/js/share-reader/thread-render.js': 'Enter/Leertaste auf einer Thread-Zeile, kein Textfeld',
  'public/js/app/boot/internal-links.js': 'Enter/Leertaste auf .internal-link, kein Textfeld',
  'public/js/editor/notebook/toolbar/keydown-delete.js': 'nur über den Dispatcher toolbar/keydown.js, der die Komposition vorher abfängt',
  'public/js/editor/notebook/toolbar/keydown-enter.js': 'nur über den Dispatcher toolbar/keydown.js, der die Komposition vorher abfängt',
  'public/js/editor/notebook/toolbar/msg-thread.js': 'nur über den Dispatcher toolbar/keydown.js, der die Komposition vorher abfängt',
  'public/js/combobox.js': 'offen: Enter im Suchfeld der Combobox',
  'public/js/share-reader/dom.js': 'offen: Cmd/Ctrl+Enter im Kommentarfeld des Share-Readers',
};
const IME_AWARE_RE = /isImeComposing|isComposing|handleEnterKey|handleFindBarKeydown|handleReplaceKeydown/;
const RAW_ENTER_RE = /\.key\s*===?\s*['"]Enter['"]/;

function walkJs(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walkJs(full, out);
    else if (entry.endsWith('.js')) out.push(relative(REPO_ROOT, full));
  }
  return out;
}

test('JS-Handler mit rohem Enter-Vergleich prüfen die IME-Komposition', () => {
  const offenders = [];
  for (const file of walkJs(join(REPO_ROOT, 'public', 'js'))) {
    const src = read(file);
    if (!RAW_ENTER_RE.test(src) || IME_AWARE_RE.test(src)) continue;
    if (!JS_ENTER_EXEMPT[file]) offenders.push(file);
  }
  assert.deepEqual(offenders, [],
    `Enter roh verglichen ohne IME-Guard — isImeComposing(e) aus utils/keys.js prüfen:\n${offenders.join('\n')}`);
});

test('Ausnahmeliste JS-Enter ist aktuell (Ratsche)', () => {
  const stale = Object.keys(JS_ENTER_EXEMPT).filter((f) => {
    let src;
    try { src = read(f); } catch { return true; }
    return !RAW_ENTER_RE.test(src) || IME_AWARE_RE.test(src);
  });
  assert.deepEqual(stale, [], `Eintrag entfernen — Datei hat keinen rohen Enter-Vergleich mehr bzw. prüft IME:\n${stale.join('\n')}`);
});
