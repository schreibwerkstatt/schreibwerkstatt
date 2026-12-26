// Gate «Ungespeicherte Eingaben» (DESIGN.md): jedes Formular meldet sich mit
// `x-unsaved` an, und niemand baut daneben eine eigene Warnung.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../public');
const walk = (dir, ext) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? (e.name === 'vendor' ? [] : walk(path.join(dir, e.name), ext))
    : e.name.endsWith(ext) ? [path.join(dir, e.name)] : []);
const rel = (f) => path.relative(ROOT, f);
const INCLUDE = /<!--\s*@include\s+([\w-]+)\s*-->/g;
const ALL = [path.join(ROOT, 'index.html'), ...walk(path.join(ROOT, 'partials'), '.html')];

// Geprüft wird das zusammengesetzte Partial: ein eingebundenes Fragment steht
// im Formular seines Gastgebers und wird dort (und nur dort) angesehen.
const raw = (f) => fs.readFileSync(f, 'utf8');
const included = new Set(ALL.flatMap(f => [...raw(f).matchAll(INCLUDE)].map(m => m[1])));
const compose = (f, seen = []) => raw(f).replace(INCLUDE, (_, n) =>
  (seen.includes(n) ? '' : compose(path.join(ROOT, 'partials', `${n}.html`), [...seen, n])));
const HTML = ALL.filter(f => !included.has(path.basename(f, '.html')));

const VOID = new Set(['input', 'br', 'hr', 'img', 'col', 'meta', 'link', 'source', 'path', 'circle', 'line', 'rect', 'use', 'polyline', 'polygon', 'wbr']);

// Start-Tags samt offener Vorfahren (attributbewusst: `>` in Anführungszeichen).
function* tags(html) {
  const src = html.replace(/<!--[\s\S]*?-->/g, m => m.replace(/[^\n]/g, ' '));
  const stack = [];
  for (const m of src.matchAll(/<(\/?)([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^"'>])*)>/g)) {
    const [, close, raw, attrs] = m;
    const name = raw.toLowerCase();
    if (close) {
      const i = stack.map(s => s.name).lastIndexOf(name);
      if (i >= 0) stack.length = i;
      continue;
    }
    const tag = { name, attrs, line: src.slice(0, m.index).split('\n').length };
    yield { ...tag, ancestors: [...stack] };
    if (!VOID.has(name) && !/\/\s*$/.test(attrs)) stack.push(tag);
  }
}

const covered = (t) => [t, ...t.ancestors].some(x => /\bx-unsaved=/.test(x.attrs));

// Formulare ohne `x-unsaved`, je mit Grund. Der Schlüssel ist Datei + Merkmal.
const EXEMPT = [
];
const exempt = (file, attrs) => EXEMPT.find(e => e.file === rel(file) && attrs.includes(e.has));

test('jedes Formular mit Speichern-Taste und jedes Textfeld meldet Ungespeichertes', () => {
  const offenders = [];
  for (const f of HTML) {
    for (const t of tags(compose(f))) {
      const form = t.attrs.includes('$editKeys(');
      const text = t.name === 'textarea' && /\bx-model/.test(t.attrs);
      if ((form || text) && !covered(t) && !exempt(f, t.attrs)) {
        offenders.push(`${rel(f)} (zusammengesetzt, Zeile ${t.line}) <${t.name}> ${(t.attrs.match(/x-model[^=]*="[^"]*"|\$editKeys\([^"]{0,60}/) || [''])[0]}`);
      }
    }
  }
  assert.deepEqual(offenders, [], 'ohne x-unsaved (public/js/unsaved.js):\n' + offenders.join('\n'));
});

test('jede Ausnahme trifft noch etwas und nennt ihren Grund', () => {
  for (const e of EXEMPT) {
    assert.ok(e.why.length > 20, `${e.file}: Grund fehlt`);
    const hit = [...tags(compose(path.join(ROOT, e.file)))].some(t => t.attrs.includes(e.has));
    assert.ok(hit, `${e.file}: «${e.has}» gibt es nicht mehr — Ausnahme streichen`);
  }
});

test('x-unsaved: Verwerfen ist überall möglich, ausser die Karte regelt den Wechsel selbst', () => {
  let n = 0;
  for (const f of HTML) {
    for (const t of tags(compose(f))) {
      const expr = t.attrs.match(/\bx-unsaved="([^"]*)"/)?.[1];
      if (!expr) continue;
      n++;
      const at = `${rel(f)} (zusammengesetzt, Zeile ${t.line})`;
      assert.doesNotThrow(() => new Function(`return (${expr})`), `${at}: ungültiger Ausdruck`);
      assert.match(expr, /\b(dirty|draft):/, `${at}: weder dirty noch draft`);
      if (!/\bown: true/.test(expr)) assert.match(expr, /\bcancel:/, `${at}: ohne cancel bliebe «Verwerfen» wirkungslos`);
      if (/\bask:/.test(expr)) assert.match(expr, /\bsave:/, `${at}: ask bietet «Speichern» an`);
    }
  }
  assert.ok(n > 40, `nur ${n} Formulare gefunden — Parser prüfen`);
});

// Andere Warnungen beim Neuladen, je ein eigener Datenbestand.
const OWN_WARNING = {
  'js/unsaved.js': 'der eine Listener',
  'js/app/app-init.js': 'Notebook- und Fokus-Editor: Text liegt im Entwurf',
  'js/app/app-outbox.js': 'Offline-Warteschlange',
};

test('nur unsaved.js warnt beim Neuladen vor offenen Formularen', () => {
  const offenders = walk(path.join(ROOT, 'js'), '.js').filter(f => {
    if (OWN_WARNING[rel(f)]) return false;
    const s = fs.readFileSync(f, 'utf8').replace(/^\s*\/\/.*$/gm, '');
    return /['"]beforeunload['"]/.test(s) && /returnValue|preventDefault/.test(s);
  }).map(rel).filter(f => {
    const s = fs.readFileSync(path.join(ROOT, f), 'utf8');
    const i = s.search(/['"]beforeunload['"]/);
    return /returnValue|preventDefault/.test(s.slice(i, i + 400));
  });
  assert.deepEqual(offenders, [], 'registerUnsaved/x-unsaved statt eigenem beforeunload');
});
