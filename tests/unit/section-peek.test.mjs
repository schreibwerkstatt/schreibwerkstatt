// «Abschnitt daneben» und «zum vorherigen Abschnitt»: Tastenlogik und Auswahl
// (cards/section-peek-card.js, editor/section-nav.js). Zusammenspiel: tests/e2e-app/section-peek.spec.js.
import test from 'node:test';
import assert from 'node:assert/strict';

const { peekActionForKey, sectionPeekMethods } = await import('../../public/js/cards/section-peek-card.js');
const { isSectionBackKey, sectionNavMethods } = await import('../../public/js/editor/section-nav.js');

globalThis.document = { body: {} }; // isTextEntry vergleicht mit document.body

const key = (k, o = {}) => ({ key: k, target: { tagName: 'DIV' }, ...o });

test('Tasten der Leiste', () => {
  assert.equal(peekActionForKey(key('j'), true), 'next');
  assert.equal(peekActionForKey(key('K'), true), 'prev');
  assert.equal(peekActionForKey(key('/', { shiftKey: true }), true), 'choose', 'DE/CH: Shift+7');
  assert.equal(peekActionForKey(key('Enter'), true), 'swap');
  assert.equal(peekActionForKey(key('Enter'), false), null, 'Enter auf einem Knopf gehört dem Knopf');
  assert.equal(peekActionForKey(key('j', { ctrlKey: true }), true), null);
  assert.equal(peekActionForKey(key('J', { shiftKey: true }), true), null);
  assert.equal(peekActionForKey(key('ArrowDown'), true), null, 'Scrollen bleibt beim Browser');
});

test('B in der Leiste bleibt dort: der Editor wechselt den Abschnitt nicht', () => {
  const press = (o) => {
    let stopped = false;
    const calls = [];
    const target = { tagName: 'DIV', closest: () => null };
    sectionPeekMethods.onPeekKeydown.call(
      { _peekBody: () => target, peekStep: (d) => calls.push(d), peekChoose: () => calls.push('choose'), peekSwap: () => calls.push('swap') },
      { target, preventDefault() {}, stopPropagation() { stopped = true; }, ...o });
    return { stopped, calls };
  };
  assert.deepEqual(press({ key: 'b' }), { stopped: true, calls: [] });
  assert.equal(press({ key: 'b', metaKey: true }).stopped, false);
  assert.equal(press({ key: 'End', altKey: true }).stopped, false, 'Alt+Ende gilt überall');
});

test('Zurück: B nur beim Lesen, Alt+Ende auch beim Bearbeiten', () => {
  assert.equal(isSectionBackKey(key('b'), false), true);
  assert.equal(isSectionBackKey(key('b'), true), false);
  assert.equal(isSectionBackKey(key('b', { metaKey: true }), false), false, '⌘+B ist fett');
  assert.equal(isSectionBackKey(key('b', { target: { tagName: 'INPUT' } }), false), false);
  assert.equal(isSectionBackKey(key('End', { altKey: true }), true), true);
  assert.equal(isSectionBackKey(key('End'), false), false);
});

test('vorheriger Abschnitt: der letzte andere, den es im Buch noch gibt', () => {
  const root = { ...sectionNavMethods, currentPage: { id: 1 }, recentPageIds: [1, 9, 3, 2], $store: { nav: { pages: [{ id: 1 }, { id: 2 }, { id: 3 }] } } };
  assert.equal(root.previousSection().id, 3, '9 ist gelöscht oder aus einem anderen Buch');
  assert.equal({ ...root, recentPageIds: [1] }.previousSection(), null);
});

test('Nachbar eines beliebigen Abschnitts, unabhängig vom offenen', () => {
  const tree = [{ type: 'chapter', pages: [{ id: 1 }, { id: 2 }] }, { type: 'page', pages: [{ id: 3 }] }];
  const root = { ...sectionNavMethods, currentPage: { id: 1 }, $store: { nav: { tree, pages: [] } } };
  assert.equal(root.sectionNeighbor(1, 2).id, 3);
  assert.equal(root.sectionNeighbor(-1, 2).id, 1);
  assert.equal(root.sectionNeighbor(1, 3) ?? null, null);
});
