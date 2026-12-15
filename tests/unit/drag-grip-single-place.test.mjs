// Gate fuer den Drag-Griff (DESIGN.md „Drag-Griff", components/drag-grip.css):
// jeder SortableJS-Griff sieht gleich aus und sitzt gleich. Die Optik hat genau
// einen Ort — `.drag-grip` —, die Feature-Klasse daneben ist nur der `handle`-
// Anker fuer SortableJS.
//
// Geprueft wird:
//   1. Jede `handle: '.x'`-Klasse aus public/js steht im Markup nur an
//      Elementen mit `drag-grip`, `grip-vertical`-Icon und `aria-label` (nie
//      `aria-hidden`, kein Textzeichen wie `⋮⋮`).
//   2. Feature-CSS stylt eine Handle-Klasse hoechstens mit `font-size` (die
//      Zeilenhoehe, falls der Text daneben eine andere Groesse hat).
//   3. Ausserhalb von drag-grip.css gibt es keine Regel auf `.drag-grip`.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JS_DIR, htmlFiles, lineOf, lookViolations, rel, styledOutside, walk } from './_helpers/scan.mjs';

const GRIP_CSS = 'public/css/components/drag-grip.css';

const ALLOWED_PROPS = new Set(['font-size']);

function handleClasses() {
  const out = new Map(); // class → [fundstelle]
  for (const file of walk(JS_DIR, '.js')) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/\bhandle:\s*['"]\.([\w-]+)['"]/g)) {
      if (!out.has(m[1])) out.set(m[1], []);
      out.get(m[1]).push(`${rel(file)}:${lineOf(src, m.index)}`);
    }
  }
  return out;
}

// Element-Oeffnungstag mit der Klasse + Inhalt bis zum passenden Schliesstag
// desselben Tag-Namens (Griffe sind flache <span>s, keine Verschachtelung).
function gripElements(cls) {
  const out = [];
  const re = new RegExp(`<(\\w+)\\b[^>]*\\bclass="([^"]*)"[^>]*>`, 'g');
  for (const file of htmlFiles()) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(re)) {
      const classes = m[2].split(/\s+/);
      if (!classes.includes(cls)) continue;
      const close = src.indexOf(`</${m[1]}>`, m.index);
      out.push({
        where: `${rel(file)}:${lineOf(src, m.index)}`,
        tag: m[0],
        classes,
        inner: src.slice(m.index + m[0].length, close),
      });
    }
  }
  return out;
}

test('jeder SortableJS-Griff ist ein .drag-grip mit Icon und Beschriftung', () => {
  const handles = handleClasses();
  assert.ok(handles.size > 0, 'keine `handle:`-Selektoren gefunden — Extraktion kaputt?');
  const problems = [];
  for (const [cls, src] of handles) {
    const els = gripElements(cls);
    if (!els.length) problems.push(`.${cls} (${src.join(', ')}): kein Element im Markup`);
    for (const el of els) {
      const miss = [];
      if (!el.classes.includes('drag-grip')) miss.push('Klasse drag-grip fehlt');
      if (!el.inner.includes('#grip-vertical')) miss.push('grip-vertical-Icon fehlt');
      if (/\baria-hidden="true"/.test(el.tag)) miss.push('aria-hidden statt Beschriftung');
      if (!/:?aria-label=/.test(el.tag)) miss.push('aria-label fehlt');
      if (/⋮/.test(el.inner)) miss.push('Textzeichen statt Icon');
      if (miss.length) problems.push(`.${cls} @ ${el.where}: ${miss.join(', ')}`);
    }
  }
  assert.equal(problems.length, 0,
    'Drag-Griff weicht vom Muster ab (DESIGN.md „Drag-Griff"):\n  ' + problems.join('\n  '));
});

test('Griff-Optik nur in drag-grip.css — Feature-CSS setzt hoechstens font-size', () => {
  const handles = [...handleClasses().keys()];
  const problems = [
    ...styledOutside({ pattern: /\.drag-grip(?![\w-])/, owners: [GRIP_CSS] })
      .map(hit => `${hit} — .drag-grip wird nur in ${GRIP_CSS} gestylt`),
    ...lookViolations({
      target: (sel) => handles.some(cls => new RegExp(`\\.${cls}(?![\\w-])`).test(sel)),
      props: (p) => !ALLOWED_PROPS.has(p),
      scope: 'any',
    }),
  ];
  assert.equal(problems.length, 0,
    'Griff-Styling ausserhalb der Komponente (DESIGN.md „Drag-Griff"):\n  ' + problems.join('\n  '));
});
