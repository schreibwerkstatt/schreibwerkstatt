// Nach einem Daumen zeigt die Direktive den Lernstand, solange kein Modell greift
// und die Schwellen (Labels, verschiedene Anfragen) noch nicht erreicht sind —
// sonst wirkt das Bewerten wirkungslos. Server: routes/semantic-learning.js#_progress.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { learningProgressHint } from '../../public/js/utils/semantic-feedback-target.js';

const base = { task: 'beat', active: false, labels: 3, queries: 2, minLabels: 20, minQueries: 8 };

test('unter beiden Schwellen: Hinweis mit beiden Zahlen', () => {
  assert.deepEqual(learningProgressHint(base), {
    key: 'semanticFeedback.progress', params: { labels: 3, minLabels: 20, queries: 2, minQueries: 8 },
  });
});

test('nur die Anfragen fehlen: Hinweis bleibt', () => {
  assert.equal(learningProgressHint({ ...base, labels: 25 })?.key, 'semanticFeedback.progress');
});

test('ohne Anfragen-Grenze (Redundanz): nur Labels zählen', () => {
  assert.deepEqual(learningProgressHint({ ...base, task: 'redundancy', minQueries: 0 }), {
    key: 'semanticFeedback.progressLabels', params: { labels: 3, minLabels: 20 },
  });
  assert.equal(learningProgressHint({ ...base, task: 'redundancy', minQueries: 0, labels: 20 }), null);
});

test('aktives Modell, erreichte Schwellen oder kein Lernstand: kein Hinweis', () => {
  assert.equal(learningProgressHint({ ...base, active: true }), null);
  assert.equal(learningProgressHint({ ...base, labels: 20, queries: 8 }), null);
  assert.equal(learningProgressHint(null), null);
});
