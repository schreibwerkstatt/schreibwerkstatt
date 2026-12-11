// Semantisches Treffer-Feedback ist ein gemeinsames UI-Muster: eine Direktive
// und eine Optik für Suche, Beats, Motive und Redundanz, keine Daumen-Kopien.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');

const consumers = [
  'public/partials/search.html',
  'public/partials/reference-verwandt.html',
  // Beat-Popover und Motiv-Detail teilen ihre Zeile (Belege + ausgeblendete)
  // als Fragment.
  'public/partials/plot-occ-row.html',
  'public/partials/motiv-occ-row.html',
  'public/partials/motiv-band.html',
  'public/partials/buchlandkarte-redundanz.html',
];

test('Semantisches Treffer-Feedback: alle Flächen nutzen die eine Direktive', () => {
  for (const file of consumers) {
    const html = read(file);
    assert.match(html, /x-semantic-feedback="[^"]+"><\/span>/, `${file}: leere x-semantic-feedback-Komponente fehlt`);
    assert.doesNotMatch(html, /icons\.svg#thumbs-(?:up|down)/, `${file}: keine eigene Daumen-Optik`);
  }
  const register = read('public/js/app/register-cards.js');
  assert.match(register, /registerSemanticFeedback\(\)/);
  assert.match(register, /registerSemanticLearningStatus\(\)/);
});

test('Semantisches Treffer-Feedback: Optik liegt nur im Komponenten-CSS', () => {
  const cssDir = path.join(root, 'public/css');
  const offenders = [];
  for (const dir of [cssDir, ...fs.readdirSync(cssDir).map(d => path.join(cssDir, d)).filter(d => fs.statSync(d).isDirectory())]) {
    for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.css'))) {
      const full = path.join(dir, file);
      if (full.endsWith(path.join('components', 'semantic-feedback.css'))) continue;
      const text = fs.readFileSync(full, 'utf8');
      if (/\.semantic-feedback(?:\s|[.{:,-])/.test(text)) offenders.push(path.relative(root, full));
    }
  }
  assert.deepEqual(offenders, []);
});
