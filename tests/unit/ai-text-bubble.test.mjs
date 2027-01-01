// Leiste an markiertem KI-Text (public/js/cards/ai-text-bubble-card.js): reine Logik
// und Anmeldung der Karten. Verhalten im Browser: tests/e2e-app/ai-text-bubble.spec.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { aiTextFinding } from '../../public/js/cards/ai-text-bubble-card.js';
import { ideeCaptureBody } from '../../public/js/book/idee-capture.js';
import { IDEE_SOURCE_KINDS } from '../../public/js/book/ideen-shared.js';

const PARTIALS = new URL('../../public/partials/', import.meta.url);

test('Idee: markierter Text statt Befundtext, Anker und Herkunft aus der Anmeldung', () => {
  const spec = { kind: 'continuity', ref: 'issue:7', text: 'ganzer Befund', pageId: 4, chapterId: null, title: 'K' };
  assert.deepEqual(aiTextFinding(spec, 'nur das'), { kind: 'continuity', text: 'nur das', pageId: 4, chapterId: null });
  // Ohne den Schlüssel des Befunds: eine markierte Stelle sperrt den Befund nicht.
  const body = ideeCaptureBody({ bookId: 1, ...aiTextFinding(spec, 'nur das') });
  assert.match(body.source.ref, /^h:p4:/);
  assert.equal(aiTextFinding({ title: 'x' }, 't').kind, 'analysis_text');
});

test('Anmeldung: jede Herkunft ist bekannt, jede hat title oder bookless', () => {
  const found = [];
  for (const f of readdirSync(PARTIALS).filter((n) => n.endsWith('.html'))) {
    const src = readFileSync(new URL(f, PARTIALS), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    for (const m of src.matchAll(/x-ai-text="([^"]*)"/g)) found.push([f, m[1]]);
  }
  assert.ok(found.length >= 20, `nur ${found.length} Anmeldungen`);
  for (const [f, expr] of found) {
    const kind = /kind: '([a-z_]+)'/.exec(expr)?.[1];
    if (kind) assert.ok(IDEE_SOURCE_KINDS.includes(kind), `${f}: unbekannte Herkunft ${kind}`);
    assert.match(expr, /title:|bookless: true|^kapitelReviewAiText\(\)$/, `${f}: ${expr}`);
  }
});
