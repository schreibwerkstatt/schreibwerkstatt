// `:first-child` auf einer x-for-Zeile greift nie: das `<template x-for>` bleibt
// im DOM stehen und ist selbst das erste Kind, die Zeilen folgen als Geschwister.
// Eine solche Regel ist still tot; richtig ist `:first-of-type`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const PUBLIC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../public');
const files = (dir, ext) => readdirSync(path.join(PUBLIC, dir), { recursive: true })
  .filter(f => f.endsWith(ext)).map(f => path.join(dir, f));

const ATTRS = `(?:"[^"]*"|'[^']*'|[^"'>])*`;
const ROW_RE = new RegExp(`<template\\s(?=${ATTRS}x-for=)${ATTRS}>\\s*<([a-z0-9-]+)(${ATTRS})>`, 'g');

/** Klassen (fest und aus `:class`) und Tag-Namen der Wurzel jeder x-for-Zeile. */
function xForRows(html) {
  const rows = [];
  for (const [, tag, attrs] of html.replace(/<!--[\s\S]*?-->/g, '').matchAll(ROW_RE)) {
    const fixed = attrs.match(/(?:^|\s)class="([^"]*)"/)?.[1] ?? '';
    const bound = attrs.match(/\s:class="([^"]*)"/)?.[1] ?? '';
    const names = [...bound.matchAll(/'([^']*)'/g)].map(m => m[1]).join(' ');
    rows.push({ tag, classes: `${fixed} ${names}`.split(/\s+/).filter(Boolean) });
  }
  return rows;
}

/** Selektor-Glieder `.klasse:first-child` (je Glied die Klassenliste). */
function firstChildClasses(css) {
  return [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/((?:\.[\w-]+)+):first-child/g)]
    .map(m => m[1].split('.').filter(Boolean));
}

const LIST_RE = new RegExp(`<[a-z0-9-]+\\s(${ATTRS})>\\s*<template\\s(?=${ATTRS}x-for=)${ATTRS}>\\s*<([a-z0-9-]+)`, 'g');

/** `liste > tag` je Klasse eines Elements, dessen erstes Kind ein x-for ist. */
function xForLists(html) {
  return [...html.replace(/<!--[\s\S]*?-->/g, '').matchAll(LIST_RE)].flatMap(([, attrs, tag]) =>
    (attrs.match(/(?:^|\s)class="([^"]*)"/)?.[1] ?? '').split(/\s+/).filter(Boolean).map(c => `${c} > ${tag}`));
}

/** Selektor-Glieder `.liste > tag:first-child`. */
function firstChildTags(css) {
  return [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/\.([\w-]+)\s*>\s*([a-z][a-z0-9]*):first-child/g)]
    .map(m => `${m[1]} > ${m[2]}`);
}

test('Erkennung: feste und gebundene Klassen der x-for-Zeile', () => {
  const [row] = xForRows(`<template x-for="a in b.filter(x => x > 1)" :key="a">
    <!-- Notiz --><div class="row" :class="{ 'row--open': a.open }"><i></i></div></template>`);
  assert.deepEqual(row, { tag: 'div', classes: ['row', 'row--open'] });
  assert.deepEqual(firstChildClasses('.row--open:first-child { margin: 0; } /* .x:first-child */'), [['row--open']]);
  assert.deepEqual(xForLists('<ul class="a b"><template x-for="x in y"><li></li></template></ul>'), ['a > li', 'b > li']);
  assert.deepEqual(firstChildTags('.a > li:first-child .x { top: 0; }'), ['a > li']);
});

test('keine :first-child-Regel auf einer Zeile, die aus x-for kommt', () => {
  const partials = files('partials', '.html').map(f => readFileSync(path.join(PUBLIC, f), 'utf8'));
  const rowClasses = new Set(partials.flatMap(xForRows).flatMap(r => r.classes));
  const lists = new Set(partials.flatMap(xForLists));
  assert.ok(rowClasses.size > 50, 'x-for-Zeilen nicht erkannt');
  const dead = files('css', '.css').flatMap(f => {
    const css = readFileSync(path.join(PUBLIC, f), 'utf8');
    return [
      ...firstChildClasses(css).filter(cls => cls.some(c => rowClasses.has(c))).map(cls => cls.join('.')),
      ...firstChildTags(css).filter(l => lists.has(l)),
    ].map(sel => `${f}: .${sel}:first-child`);
  });
  assert.deepEqual(dead, [], 'greift nie, :first-of-type verwenden');
});
