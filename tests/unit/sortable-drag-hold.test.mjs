// Halt beim Ziehen (public/js/sortable-dnd.js#dragIdle): gegriffen, bis abgelegt
// und gespeichert. Stilles Nachladen der Boards wartet darauf; das Zusammenspiel
// in der App prueft tests/e2e-app/board-drag-silent-reload.spec.js.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { boardSortableOpts, dragHoldOpts, dragIdle, patchSortableOnce } from '../../public/js/sortable-dnd.js';

const evt = () => ({ item: { setAttribute() {}, removeAttribute() {} } });
const settled = async (p) => {
  let done = false;
  p.then(() => { done = true; });
  await new Promise(r => setImmediate(r));
  return done;
};
function deferred() {
  const d = {};
  d.promise = new Promise((res, rej) => { d.resolve = res; d.reject = rej; });
  return d;
}

// SortableJS-Prototyp mit dem, was patchSortableOnce umhuellt.
class FakeSortable {
  _onDragOver() {}
  destroy() { this.destroyed = true; return 'weg'; }
}
patchSortableOnce(FakeSortable);

beforeEach(() => { new FakeSortable().destroy(); assert.equal(dragIdle(), null); });

test('Griff ohne Zug: Halt vom Greifen bis zum Loslassen', async () => {
  const o = dragHoldOpts({ onEnd() {} });
  o.onChoose(evt());
  const idle = dragIdle();
  assert.equal(await settled(idle), false);
  o.onUnchoose(evt());
  assert.equal(dragIdle(), null);
  assert.equal(await settled(idle), true);
});

test('Zug: der Halt faellt erst, wenn das Speichern durch ist', async () => {
  const save = deferred();
  const o = dragHoldOpts({ onEnd: () => save.promise });
  o.onChoose(evt()); o.onStart(evt());
  const idle = dragIdle();
  o.onUnchoose(evt());
  assert.equal(await settled(idle), false, 'unchoose kommt vor end');
  const end = o.onEnd(evt());
  // Das Modell steht am Ziel, das Board bindet neu: der Halt bleibt trotzdem.
  new FakeSortable().destroy();
  assert.equal(await settled(idle), false, 'Speichern laeuft');
  save.resolve();
  await end;
  assert.equal(dragIdle(), null);
  assert.equal(await settled(idle), true);
});

test('gescheitertes Ablegen gibt den Halt frei', async () => {
  const o = dragHoldOpts({ onEnd: async () => { throw new Error('kaputt'); } });
  o.onChoose(evt()); o.onStart(evt()); o.onUnchoose(evt());
  await assert.rejects(o.onEnd(evt()), /kaputt/);
  assert.equal(dragIdle(), null);
});

test('destroy() mitten im Zug gibt den Halt frei (Sortable meldet dann kein end)', async () => {
  const o = dragHoldOpts({ onEnd() {} });
  o.onChoose(evt()); o.onStart(evt());
  const idle = dragIdle();
  const s = new FakeSortable();
  assert.equal(s.destroy(), 'weg');
  assert.equal(s.destroyed, true);
  assert.equal(dragIdle(), null);
  assert.equal(await settled(idle), true);
});

test('ein neuer Griff loest den alten ab, dessen spaetes Ende laesst den neuen stehen', async () => {
  const save = deferred();
  const o = dragHoldOpts({ onEnd: () => save.promise });
  o.onChoose(evt()); o.onStart(evt()); o.onUnchoose(evt());
  const first = dragIdle();
  const end = o.onEnd(evt());
  o.onChoose(evt());
  assert.equal(await settled(first), true);
  const second = dragIdle();
  save.resolve();
  await end;
  assert.equal(dragIdle(), second, 'der neue Griff haelt weiter');
  o.onUnchoose(evt());
  assert.equal(dragIdle(), null);
});

test('Karten-Boards bekommen den Halt ueber boardSortableOpts', () => {
  const o = boardSortableOpts(FakeSortable, { onEnd() {} });
  o.onChoose(evt());
  assert.notEqual(dragIdle(), null);
  o.onUnchoose(evt());
  assert.equal(dragIdle(), null);
});

// ── Gate ────────────────────────────────────────────────────────────────────
const BOOK = new URL('../../public/js/book/', import.meta.url).pathname;
const read = (r) => readFileSync(join(BOOK, r), 'utf8');

test('jedes stille Nachladen einer Karte mit Ziehen wartet auf den Halt', () => {
  const loaders = ['ideen-board/actions.js', 'recherche/board.js', 'motiv/lifecycle.js', 'plot/lifecycle.js'];
  for (const f of loaders) {
    assert.match(read(f), /const idle = silent && dragIdle\(\);\s*\n\s*if \(idle\) \{ await idle;/, f);
  }
  // Ein weiteres Modul mit Ziehen UND stillem Laden gehoert in die Liste.
  for (const dir of readdirSync(BOOK)) {
    if (!statSync(join(BOOK, dir)).isDirectory()) continue;
    const src = readdirSync(join(BOOK, dir)).filter(n => n.endsWith('.js')).map(n => read(`${dir}/${n}`)).join('\n');
    if (!/new Sortable\(/.test(src) || !/\{ silent = false/.test(src)) continue;
    assert.ok(loaders.some(l => l.startsWith(`${dir}/`)), `${dir}: Ziehen + stilles Laden ohne dragIdle`);
  }
});

// Ein Block-Rumpf ohne `return` liesse den Halt vor dem Speichern fallen.
test('onEnd der Boards reicht das Promise seines Speicherns weiter', () => {
  for (const f of ['ideen-board/actions.js', 'recherche/status.js', 'motiv/dnd.js', 'plot/dnd.js']) {
    const src = read(f);
    const ends = [...src.matchAll(/\n( *)onEnd: \(evt\) => (?:(\{)([\s\S]*?)\n\1\}|(\S.*))/g)];
    assert.ok(ends.length > 0, `${f}: kein onEnd gefunden`);
    for (const m of ends) {
      if (m[2]) assert.match(m[3], /return this\.\w+SortEnd\(/, `${f}: onEnd ohne return`);
      else assert.match(m[4], /^this\.\w+SortEnd\(evt\),$/, f);
    }
  }
});
