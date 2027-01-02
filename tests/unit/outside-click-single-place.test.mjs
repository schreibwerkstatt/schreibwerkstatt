// «Klick daneben schliesst» an wenigen Orten (docs/design/menues-popover.md «Was neben
// dem Klick schliesst»): ein eigenes Dropdown oder Popover verrät sich daran, dass es
// diesen Klick selbst abfängt.
//
// Geprüft wird:
//   1. Markup: `@click.outside` (auch mousedown/pointerdown, `.away`) nur mit
//      `$editOutside` (Inline-Bearbeiten) oder an einem Bestandselement mit Grund;
//   2. JS: `mousedown`/`pointerdown` am Dokument nur in den geteilten Mechaniken oder mit
//      Grund. `click` am Dokument bleibt frei, das nutzen viele Delegationen.
//
// Ein Eintrag ohne Treffer ist rot: die Listen schrumpfen mit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JS_DIR, assertNoStale, htmlElements, htmlFiles, rel, stripHtmlComments, stripJsComments, walk, lineOf } from './_helpers/scan.mjs';

const MARKUP = {
  'avatar-menu.html .avatar-menu-wrap': 'Altbestand: Kontomenü, könnte auf menu() umziehen',
  'color-picker.html .color-picker__popover': 'Farbwahl am Formularfeld, selbst ein geteilter Baustein',
  'editor-caret-panels.html .edit-cite-panel': 'Quellenangabe und Querverweis am Cursor',
  'editor-entities-panel.html .entity-popover': 'Steckbrief an einer Markierung im Lesetext',
  'editor-figur-lookup.html .figur-lookup': 'Steckbrief per Ctrl/Cmd-Klick auf einen Namen im Text',
  'editor-synonyme.html .synonym-picker': 'Synonyme am Wort, ersetzt die Markierung',
  'editor-toolbar.html .edit-link-bar': 'Link an der Markierung',
  'editor-toolbar.html .edit-slash-menu': 'Slash-Menü, filtert beim Weitertippen im Text',
  'header-sprint.html .header-sprint': 'laufende Uhr im App-Kopf mit eigener Bedienung',
  'index.html .header-today-ring-wrap': 'Tagesziel im App-Kopf, nur Anzeige',
  'komplett-status.html .komplett-status-wrap': 'Statuspanel, öffnet auch beim Überfahren',
  'plot-anchor-popover.html .plot-occ-popover': 'Fundstellen mit Textauszug (action-menu-Gate: Inhalts-Popover)',
};
const SCRIPT = {
  'action-menu.js': 'geteilte Mechanik',
  'combobox.js': 'geteilte Mechanik',
  'menu.js': 'geteilte Mechanik',
  'picker-popover.js': 'geteilte Mechanik',
  'word-popover/parts.js': 'geteilte Mechanik',
  'tooltip.js': 'Tooltip weicht jedem Druck',
  'book/passage-highlight.js': 'Hervorhebung endet mit dem nächsten Druck, kein Popover',
  'editor/notebook/toolbar/bubble-gesture.js': 'merkt sich die Geste für die Auswahlleiste',
  'cards/editor-entities-card.js': 'LanguageTool stoppt den Klick, @click.outside käme nicht an',
  'cards/editor-style-marks-card.js': 'Wort-Popover: Umschalten an derselben Markierung',
  'cards/editor-synonyme/controller.js': 'Picker ohne Alpine, bindet Klick daneben und Tasten gemeinsam',
};

test('Markup fängt den Klick daneben nur mit Grund selbst ab', () => {
  const seen = new Set();
  const bad = [];
  for (const file of htmlFiles()) {
    for (const el of htmlElements(stripHtmlComments(readFileSync(file, 'utf8')))) {
      const handlers = [...el.attrs.matchAll(/(?:@|x-on:)(?:click|mousedown|pointerdown|touchstart)[\w.-]*\.(?:outside|away)[\w.-]*="([^"]*)"/g)];
      if (!handlers.some((h) => !h[1].includes('$editOutside('))) continue;
      const keys = el.cls.map((c) => `${file.split('/').pop()} .${c}`);
      const known = keys.find((k) => MARKUP[k]);
      if (known) seen.add(known); else bad.push(`${rel(file)}:${el.line}  <${el.tag} class="${el.cls.join(' ')}">`);
    }
  }
  assert.deepEqual(bad, [], `menu(), action-menu, picker-popover oder combobox nehmen:\n  ${bad.join('\n  ')}`);
  assertNoStale(MARKUP, seen);
});

test('JS lauscht am Dokument nur in den geteilten Mechaniken auf den Druck daneben', () => {
  const seen = new Set();
  const bad = [];
  // Share-Reader: eigene Seite ohne Alpine und ohne die Bausteine der App.
  for (const file of walk(JS_DIR, { ext: '.js', skipDirs: ['vendor', 'share-reader'] })) {
    const src = stripJsComments(readFileSync(file, 'utf8'));
    for (const m of src.matchAll(/\b(?:document|document\.body|document\.documentElement)\.addEventListener\(\s*['"](?:mousedown|pointerdown|touchstart)['"]/g)) {
      const key = rel(file).replace('public/js/', '');
      if (SCRIPT[key]) seen.add(key); else bad.push(`${rel(file)}:${lineOf(src, m.index)}`);
    }
  }
  assert.deepEqual(bad, [], `geteilte Mechanik nehmen (menu.js, action-menu.js, picker-popover.js, word-popover/):\n  ${bad.join('\n  ')}`);
  assertNoStale(SCRIPT, seen);
});
