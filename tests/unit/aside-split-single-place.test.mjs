// Split mit Leiste an genau einem Ort (DESIGN.md „Split mit Leiste").
//
// Hauptinhalt links, klebende Leiste rechts gab es fünfmal, viermal anders
// gebaut: eigene Spaltenbreite, eigener Abstand, Höhendeckel mal an der Leiste,
// mal nur am inneren Verlauf — dort lief die Leiste auf niedrigen Bildschirmen
// über den Viewport, und ihr Eingabefeld war erst am Seitenende erreichbar.
// Die Geometrie steht deshalb nur in layout/aside-split.css; Konsumenten setzen
// `--aside-w` am Split-Element.
//
// Geprüft wird die Form, an der ein Nachbau zu erkennen ist:
//   1. eine klebende Spalte mit Viewport-Höhendeckel (`position: sticky` +
//      `height`/`max-height: …vh`) steht nur in aside-split.css oder — für den
//      Seitenbaum — in sidebar.css;
//   2. `.aside-split*`-Klassen bekommen ihre Geometrie nirgends sonst;
//   3. die Layout-Dateien kennen keine Karten-IDs (eine neue Leistenkarte
//      markiert sich selbst mit `.aside-split-aside`, statt in sidebar.css
//      nachgetragen zu werden);
//   4. die drei Bereiche heissen überall gleich: Seitenbaum (`sidebar`),
//      Hauptbereich (`main`), Leiste (`aside`) — DESIGN.md „Die drei Bereiche";
//   5. Fensterbreiten der Aufteilung stehen in JS nur in app/layout-mq.js;
//   6. welche Leisten es gibt, steht nur in app/aside-modules.js, und jede ist für das
//      Nutzungsprotokoll angemeldet;
//   7. im Markup: jeder Split hat Ziehgriff und `asideSplitClass()`, der Verlauf ist
//      direktes Kind der Leiste, und keine Karte gibt sich eine eigene Höhe;
//   8. Partials ändern den Zustand der Bereiche nur über Methoden;
//   9. Spalten zieht nur column-resize.js, ihre Breiten setzt nur app/layout-prefs.js.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import {
  assertNoStale, cssRules, cssSources, declarations, htmlElements, htmlFiles, lastCompounds, lineOf, rel, REPO_ROOT, stripHtmlComments, walk, stripJsComments
} from './_helpers/scan.mjs';

const HOME = 'public/css/layout/aside-split.css';
const STICKY_COLUMN_OWNERS = new Set([HOME, 'public/css/layout/sidebar.css']);
// Bucheditor: Dreispalten-Raster Inhaltsverzeichnis | Stream | Kommentarschiene
// (docs/book-editor.md) — eine Vollbild-Arbeitsfläche mit eigener Geometrie,
// keine Leiste neben einem Hauptinhalt.
const STICKY_COLUMN_EXCEPTIONS = new Set([
  'public/css/editor/book/book-editor.css|.book-editor-outline',
]);
// Share-Reader: eigenes Token-Set, pre-auth, ohne App-Layout (docs/share-link.md).
const EXCLUDED = ['public/css/share/', 'public/css/share.css'];

// Innerste `selektor { deklarationen }`-Blöcke je Datei (Kommentare entfernt).
const FILES = cssSources({ exclude: EXCLUDED }).map(s => ({ file: s.rel, rules: cssRules(s.text) }));

test('aside-split.css existiert und trägt die Leisten-Geometrie', () => {
  const home = FILES.find(f => f.file === HOME);
  assert.ok(home, `${HOME} fehlt`);
  const b = home.rules;
  assert.ok(b.some(x => /\.aside-split--beside\b/.test(x.selector) && /grid-template-columns/.test(x.body)));
  assert.ok(b.some(x => /\.aside-split-aside\b/.test(x.selector) && /position:\s*sticky/.test(x.body)));
});

test('Klebende Spalte mit Viewport-Deckel nur in aside-split.css / sidebar.css', () => {
  const hits = [];
  for (const { file, rules } of FILES) {
    if (STICKY_COLUMN_OWNERS.has(file)) continue;
    for (const { selector, body } of rules) {
      if (STICKY_COLUMN_EXCEPTIONS.has(`${file}|${selector}`)) continue;
      if (/position:\s*sticky/.test(body) && /(?<![\w-])(?:max-)?height:[^;]*\d[dsl]?vh/.test(body)) {
        hits.push(`${file}: ${selector}`);
      }
    }
  }
  assert.deepEqual(hits, [],
    'Klebende Spalte nachgebaut — Leiste über `.aside-split` + `.aside-split-aside` ' +
    `(layout/aside-split.css), Breite per --aside-w am Split:\n  ${hits.join('\n  ')}`);
});

test('.aside-split*-Geometrie nur in aside-split.css', () => {
  const GEOMETRY = /(grid-template-columns|position:\s*sticky|max-height|overflow-y)/;
  const hits = [];
  for (const { file, rules } of FILES) {
    if (file === HOME) continue;
    for (const { selector, body } of rules) {
      if (/\.aside-split/.test(selector) && GEOMETRY.test(body)) hits.push(`${file}: ${selector}`);
    }
  }
  assert.deepEqual(hits, [],
    'Leisten-Geometrie ausserhalb von aside-split.css — stattdessen --aside-w ' +
    `am Split-Element setzen:\n  ${hits.join('\n  ')}`);
});

test('Layout-Dateien kennen keine Karten-IDs', () => {
  const hits = [];
  for (const { file, rules } of FILES) {
    if (!file.startsWith('public/css/layout/')) continue;
    for (const { selector } of rules) {
      if (/#[\w-]+-card\b/.test(selector)) hits.push(`${file}: ${selector}`);
    }
  }
  assert.deepEqual(hits, [],
    'Karte in einer Layout-Datei verdrahtet — die Karte markiert sich mit ' +
    `.aside-split-aside / .aside-split-scroll:\n  ${hits.join('\n  ')}`);
});

test('Die drei Bereiche heissen überall gleich', () => {
  // Zweitnamen → Name. UI-Texte (i18n) und Palette-Suchwörter sind keine interne Benennung.
  const NAMES = [
    [/Seitenleiste/g, '«Seitenbaum» (bzw. «Leiste» / «Kommentarleiste»)'],
    // Nur das deutsche Wort im Text, nicht der Code-Name (`sidebarMode`, `closeSidebarDrawer`).
    [/(?<![\w$.#])Sidebars?\b(?!\()/g, '«Seitenbaum»'],
    [/Abschnittsbaum/g, '«Seitenbaum»'],
    [/Hauptspalte/g, '«Hauptbereich»'],
    [/rechtes Panel/g, '«Leiste»'],
  ];
  // Diese Datei, das UI-Verzeichnis (nennt die Zweitnamen als verboten), gelaufene Migrationen.
  const SKIP = new Set(['tests/unit/aside-split-single-place.test.mjs', 'scripts/ui-wortschatz.js', 'db/migrations.js']);
  const skipDirs = ['vendor', 'i18n', 'node_modules', '.tmp', 'migrations'];
  const files = ['public', 'docs', 'lib', 'routes', 'db', 'tests', 'scripts']
    .flatMap(d => walk(join(REPO_ROOT, d), { ext: /\.(?:js|mjs|css|html|md)$/, skipDirs }))
    .concat(join(REPO_ROOT, 'DESIGN.md'), join(REPO_ROOT, 'CLAUDE.md'));
  const hits = [];
  for (const file of files) {
    if (SKIP.has(rel(file))) continue;
    const src = readFileSync(file, 'utf8');
    for (const [re, name] of NAMES) {
      for (const m of src.matchAll(re)) hits.push(`${rel(file)}:${lineOf(src, m.index)} «${m[0]}» → ${name}`);
    }
  }
  assert.deepEqual(hits, [], `Zweitname für einen Bereich (DESIGN.md «Die drei Bereiche»):\n  ${hits.join('\n  ')}`);
});

const JS = walk(join(REPO_ROOT, 'public/js'), { ext: /\.js$/, skipDirs: ['vendor'] })
  .map(f => ({ file: rel(f), src: readFileSync(f, 'utf8') }));

test('Fensterbreiten der Aufteilung in JS nur in app/layout-mq.js', () => {
  const hits = JS.filter(({ file }) => file !== 'public/js/app/layout-mq.js')
    .flatMap(({ file, src }) => [...src.matchAll(/\((?:min|max)-width:\s*(?:959|960|1079|1080|1279|1280)(?:\.98)?px\)/g)].map(m => `${file}:${lineOf(src, m.index)}`));
  assert.deepEqual(hits, [], `statt dessen layoutFits() oder $store.shell (app/layout-mq.js):\n  ${hits.join('\n  ')}`);
});

test('Leisten nur in app/aside-modules.js aufgezählt, jede im Nutzungsprotokoll', async () => {
  const { ASIDE_MODULES, ASIDE_SLOTS } = await import('../../public/js/app/aside-modules.js');
  // Drei verschiedene Namen dicht beieinander sind eine Liste.
  const name = `(?:'(?:${ASIDE_SLOTS.join('|')})'|(?<![\\w.])(?:${ASIDE_SLOTS.join('|')}):)`;
  const list = new RegExp(`${name}(?:[^;\\n]{0,60}?${name}){2}`, 'g');
  const own = new Set(['public/js/app/aside-modules.js']);
  const hits = JS.filter(({ file }) => !own.has(file) && /^public\/js\/(app|editor|ablage)\//.test(file))
    .flatMap(({ file, src }) => [...src.replace(/\/\/.*$/gm, '').matchAll(list)]
      .filter(m => new Set(m[0].match(new RegExp(`\\b(?:${ASIDE_SLOTS.join('|')})\\b`, 'g'))).size >= 3)
      .map(m => `${file}: ${m[0]}`));
  assert.deepEqual(hits, [], `Liste der Leisten nachgebaut:\n  ${hits.join('\n  ')}`);
  const panels = readFileSync(join(REPO_ROOT, 'lib/usage-events.js'), 'utf8').match(/const PANELS = enumOf\(([^)]*)\)/)[1];
  const index = readFileSync(join(REPO_ROOT, 'public/index.html'), 'utf8');
  for (const m of ASIDE_MODULES) {
    assert.ok(panels.includes(`'${m.slot}'`), `${m.slot} fehlt in PANELS (lib/usage-events.js)`);
    assert.ok(index.includes(`id="partial-${m.partial}"`), `${m.slot}: kein Platz für das Partial in index.html`);
  }
});

test('Zustand der Leisten, der Ablage und der Board-Chats schreibt nur app/aside-change.js', () => {
  const write = /\.(?:asideSlot|asideSecond|asideRecent|asideZoom|ablagePanelOpen|ablageOnTop)\s*=(?!=)|boardChats[^;\n]*(?<![=!<>])=(?![=>])|Object\.assign\([^;\n]*(?:boardChats|stateOf\()|stateOf\([^)]*\)\.\w+\s*=(?!=)/g;
  const hits = JS.filter(({ file }) => file !== 'public/js/app/aside-change.js')
    .flatMap(({ file, src }) => [...src.matchAll(write)].map(m => `${file}:${lineOf(src, m.index)}`));
  assert.deepEqual(hits, [], `statt dessen changeAsides()/moveAsides():\n  ${hits.join('\n  ')}`);
});

test('Split und Leiste im Markup: Griff, Klassen, Verlauf als direktes Kind, keine eigene Höhe', () => {
  const els = htmlFiles().flatMap(f => htmlElements(stripHtmlComments(readFileSync(f, 'utf8'))).map(e => Object.assign(e, { at: `${rel(f)}:${e.line}` })));
  const splits = els.filter(e => e.cls.includes('aside-split'));
  const scrolls = els.filter(e => e.cls.includes('aside-split-scroll'));
  assert.ok(splits.length >= 6 && scrolls.length >= 10, 'Splits nicht gefunden, Gate wäre blind');
  const bad = [
    ...splits.filter(e => !/\sx-aside-resize\b/.test(e.attrs)).map(e => `${e.at}: Split ohne x-aside-resize`),
    ...splits.filter(e => !/\s:class="[^"]*asideSplitClass\(/.test(e.attrs)).map(e => `${e.at}: Split ohne :class="asideSplitClass(…)"`),
    ...els.filter(e => /\baside-split--(?:beside|solo|zoom)\b/.test(e.attrs)).map(e => `${e.at}: Zustand setzt app/window-layout.js`),
    ...scrolls.filter(e => !e.parent?.cls.includes('aside-split-aside')).map(e => `${e.at}: .aside-split-scroll ist kein direktes Kind der Leiste`),
  ];
  assert.deepEqual(bad, [], `docs/design/bereiche.md «Split mit Leiste»:\n  ${bad.join('\n  ')}`);

  const allow = {
    '.chat-messages': 'Buch-Chat steht auch ohne Leiste; in der Leiste hebt aside-split.css den Deckel auf',
    '.ablage-popover > .ablage-scroll': 'schwebende Ablage ohne Spalte',
  };
  const own = new Set([...scrolls, ...els.filter(e => e.cls.includes('aside-split-aside'))].flatMap(e => e.cls)
    .filter(c => !/^(?:card|card-section|card--tagebuchRueckblick)$|^aside-split/.test(c)));
  const seen = new Set();
  const sized = FILES.filter(f => f.file !== HOME).flatMap(f => f.rules.flatMap(r => r.selectors
    .filter(sel => (lastCompounds(sel)[0].match(/\.[\w-]+/g) || []).some(c => own.has(c.slice(1))) && !lastCompounds(sel)[0].includes('::'))
    .filter(() => declarations(r.body).some(d => /^(?:min-|max-)?height$|^overflow(?:-y)?$/.test(d.prop)))
    .filter(sel => { seen.add(sel); return !allow[sel]; })
    .map(sel => `${f.file}:${r.line}  ${sel}`)));
  assert.deepEqual(sized, [], `Höhe und Scrollen der Leiste regelt nur ${HOME}:\n  ${sized.join('\n  ')}`);
  assertNoStale(allow, seen);
});

test('Partials schreiben den Zustand der Bereiche nicht selbst', () => {
  const write = /\b(?:asideSlot|asideSecond|asideRecent|asideZoom|ablagePanelOpen|ablageOnTop|sidebarHidden|sidebarDrawerOpen)\s*=(?!=)|\bboardChats\.[\w.]+\s*=(?!=)/g;
  const hits = htmlFiles().flatMap((f) => {
    const src = stripHtmlComments(readFileSync(f, 'utf8'));
    return [...src.matchAll(write)].map(m => `${rel(f)}:${lineOf(src, m.index)}  ${m[0]}`);
  });
  assert.deepEqual(hits, [], `Methode der Wurzel rufen (toggle…/close…), sie geht über aside-change.js bzw. sidebar.js:\n  ${hits.join('\n  ')}`);
});

test('Spalten ziehen nur über column-resize.js, ihre Breiten setzt nur layout-prefs.js', () => {
  const GRIP = 'public/js/column-resize.js';
  const PREFS = 'public/js/app/layout-prefs.js';
  const code = JS.map(j => ({ file: j.file, src: stripJsComments(j.src) }));
  // Ein Griff verrät sich daran, dass dieselbe Datei dem Zeiger folgt und eine Breite schreibt.
  const follows = /addEventListener\(\s*['"](?:pointer|mouse|touch)move['"]/;
  const sizes = /\.style\.(?:width|flexBasis|gridTemplateColumns)\s*=(?!=)|setProperty\(\s*['"](?:width|flex-basis|grid-template-columns|--[\w-]*-(?:w|width|live))['"]/;
  const grip = code.find(j => j.file === GRIP).src;
  assert.ok(follows.test(grip) && sizes.test(grip), 'Muster trifft den eigenen Griff nicht mehr, Gate wäre blind');
  const vars = [...code.find(j => j.file === PREFS).src.matchAll(/cssVar:\s*'(--[\w-]+)'/g)].map(m => m[1]);
  assert.ok(vars.length >= 3, 'Variablen in layout-prefs.js nicht gefunden, Gate wäre blind');
  const setsVar = new RegExp(`(?:set|remove)Property\\(\\s*['"\`](?:${vars.join('|')})['"\`]`);
  const hits = [
    ...code.filter(j => j.file !== GRIP && follows.test(j.src) && sizes.test(j.src)).map(j => `${j.file}: eigener Spaltengriff → bindColumnResize()`),
    ...code.filter(j => j.file !== PREFS && setsVar.test(j.src)).map(j => `${j.file}: setzt eine Breite der Aufteilung → setLayoutPref()`),
    ...FILES.filter(f => !['public/css/components/col-resize.css', 'public/css/layout/twocolumn.css'].includes(f.file))
      .flatMap(f => f.rules.filter(r => /cursor:\s*(?:col|row|ew|ns)-resize/.test(r.body)).map(r => `${f.file}:${r.line}: ${r.selector} → .col-resize-handle`)),
  ];
  assert.deepEqual(hits, [], `bereiche.md «Aufteilung merken»:\n  ${hits.join('\n  ')}`);
});
