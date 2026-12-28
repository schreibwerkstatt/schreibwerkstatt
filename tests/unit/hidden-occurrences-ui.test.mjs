// 👍 auf eine vom Lernmodell ausgeblendete Fundstelle: der Server setzt sie auf
// hidden = 0 (routes/semantic-learning.js → `unhidden`), das UI zieht sofort nach —
// Beat-Popover und Motiv-Detail zeigen sie als Beleg, nicht erst nach dem
// nächsten Lauf. Doku: docs/semantic-learning.md#ausgeblendete-fundstellen
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promoteHiddenBeatOcc } from '../../public/js/book/plot/constants.js';
import { unhideMotifOcc } from '../../public/js/book/motiv/detail.js';
import { sameFeedbackTarget } from '../../public/js/utils/semantic-feedback-target.js';

const fb = (q, t) => ({ task: 'beat', modelKey: 'm', queryHash: q, targetHash: t, label: 0 });

test('sameFeedbackTarget vergleicht Modell, Anfrage und Ziel', () => {
  assert.equal(sameFeedbackTarget(fb('a', 'b'), { ...fb('a', 'b'), label: 1 }), true);
  assert.equal(sameFeedbackTarget(fb('a', 'b'), fb('a', 'c')), false);
  assert.equal(sameFeedbackTarget(fb('a', 'b'), { ...fb('a', 'b'), modelKey: 'x' }), false);
  assert.equal(sameFeedbackTarget(null, fb('a', 'b')), false);
});

test('Beat: eingeblendete Fundstelle wandert in die Belege, Zähler und Rerank folgen', () => {
  const beat = {
    occ_count: 0, occ_top: [], occ_best_rerank: null,
    occ_hidden: [
      { page_id: 1, score: 0.6, rerank: 0.4, feedback: fb('q', 't1') },
      { page_id: 2, score: 0.5, rerank: 0.2, feedback: fb('q', 't2') },
    ],
    occ_hidden_count: 2,
  };
  const patch = promoteHiddenBeatOcc(beat, fb('q', 't1'));
  assert.deepEqual(patch.occ_top.map(o => o.page_id), [1]);
  assert.equal(patch.occ_top[0].feedback.label, 1);
  assert.equal(patch.occ_count, 1);
  assert.equal(patch.occ_best_rerank, 0.4);
  assert.deepEqual(patch.occ_hidden.map(o => o.page_id), [2]);
  assert.equal(patch.occ_hidden_count, 1);
  assert.equal(promoteHiddenBeatOcc(beat, fb('q', 'nope')), null, 'unbekannte Fundstelle: nichts');
});

test('Beat: Belege bleiben nach Rerank, dann Cosinus geordnet', () => {
  const beat = {
    occ_count: 1, occ_top: [{ page_id: 9, score: 0.7, rerank: 0.1 }], occ_best_rerank: 0.1,
    occ_hidden: [{ page_id: 1, score: 0.5, rerank: 0.3, feedback: fb('q', 't') }], occ_hidden_count: 1,
  };
  const patch = promoteHiddenBeatOcc(beat, fb('q', 't'));
  assert.deepEqual(patch.occ_top.map(o => o.page_id), [1, 9]);
  assert.equal(patch.occ_best_rerank, 0.3);
});

test('Motiv: eingeblendete Fundstelle verliert das hidden-Flag, Rest unverändert', () => {
  const occ = [
    { id: 1, hidden: false, feedback: fb('q', 'a') },
    { id: 2, hidden: true, feedback: fb('q', 'b') },
    { id: 3, hidden: true, feedback: fb('q', 'c') },
  ];
  const next = unhideMotifOcc(occ, fb('q', 'b'));
  assert.notEqual(next, occ, 'neues Array (Memo-Schlüssel)');
  assert.deepEqual(next.map(o => [o.id, o.hidden]), [[1, false], [2, false], [3, true]]);
  assert.equal(next[1].feedback.label, 1);
  assert.equal(unhideMotifOcc(occ, fb('q', 'zz')), null);
});

test('Beat: der am Volltext geprüfte Abschnitt bleibt zuoberst', () => {
  const beat = {
    occ_count: 1, occ_top: [{ page_id: 9, score: null, rerank: null, geprueft: true }], occ_best_rerank: null,
    occ_hidden: [{ page_id: 1, score: 0.5, rerank: 0.9, feedback: fb('q', 't') }], occ_hidden_count: 1,
  };
  assert.deepEqual(promoteHiddenBeatOcc(beat, fb('q', 't')).occ_top.map(o => o.page_id), [9, 1]);
});
