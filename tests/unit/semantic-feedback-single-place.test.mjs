// Semantisches Treffer-Feedback ist ein gemeinsames UI-Muster: eine Direktive
// und eine Optik für Suche, Beats, Motive und Redundanz, keine Daumen-Kopien.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { JS_DIR, PARTIALS_DIR, assertStyledOnlyIn, rel, walk } from './_helpers/scan.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');

const consumers = [
  'public/partials/search.html',
  'public/partials/reference-verwandt.html',
  // Beat-Popover und Motiv-Detail teilen ihre Zeile (Belege + ausgeblendete)
  // als Fragment; die Motiv-Zeile steht auch im Zell-Detail des Verlaufsbands.
  'public/partials/plot-occ-row.html',
  'public/partials/motiv-occ-row.html',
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
  assertStyledOnlyIn({
    pattern: /\.semantic-feedback(?:\s|[.{:,-])/, owners: ['public/css/components/semantic-feedback.css'],
    message: 'eigene Optik des Treffer-Feedbacks — gehoert nach components/semantic-feedback.css',
  });
});

test('Daumen stehen nur in der Direktive (und an der Chat-Antwort)', () => {
  const OWN = ['public/js/semantic-feedback.js', 'public/partials/chat-feedback.html'];
  const found = [...walk(PARTIALS_DIR, '.html'), ...walk(JS_DIR, { ext: '.js', skipDirs: ['vendor'] })]
    .filter((f) => /icons\.svg#thumbs-|['"`]thumbs-(?:up|down)/.test(fs.readFileSync(f, 'utf8'))).map(rel).sort();
  assert.deepEqual(found, OWN, 'Treffer bewerten ueber x-semantic-feedback');
});
