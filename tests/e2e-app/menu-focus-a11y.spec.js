// Browser-Verhalten, das keine Attrappe nachstellt: wohin focus() die Marke in
// einem Textfeld setzt, und der MutationObserver für `.internal-link`.
const { test, expect } = require('../e2e/_helpers/fixtures');

test('Menü zu: die Schreibmarke steht wieder dort, wo das Menü aufging', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
  const at = await page.evaluate(async () => {
    const { menuFocusOrigin, restoreMenuFocus } = await import('/js/menu-keys.js');
    document.body.innerHTML = '<div id="ed" contenteditable="true">Hallo Welt</div><div id="mn"><input id="it"></div>';
    document.body.style.visibility = 'visible';
    const ed = document.getElementById('ed');
    ed.focus();
    window.getSelection().collapse(ed.firstChild, 5);
    const origin = menuFocusOrigin(null, null);
    document.getElementById('it').focus();
    window.getSelection().removeAllRanges();
    restoreMenuFocus(origin, document.getElementById('mn'));
    const sel = window.getSelection();
    return { active: document.activeElement.id, offset: sel.anchorOffset, inText: sel.anchorNode === ed.firstChild };
  });
  expect(at).toEqual({ active: 'ed', offset: 5, inText: true });
});

test('.internal-link verliert die Klasse: Rolle und Tabstopp gehen mit, eigene Attribute bleiben', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__app);
  const res = await page.evaluate(async () => {
    const tick = () => new Promise(r => setTimeout(r, 0));
    document.body.insertAdjacentHTML('beforeend', '<div id="a" class="internal-link"></div><div id="b" class="internal-link" role="link" tabindex="-1"></div>');
    await tick();
    const attrs = () => ['a', 'b'].map(id => [document.getElementById(id).getAttribute('role'), document.getElementById(id).getAttribute('tabindex')]);
    const on = attrs();
    for (const id of ['a', 'b']) document.getElementById(id).classList.remove('internal-link');
    await tick();
    const off = attrs();
    document.getElementById('a').classList.add('internal-link');
    await tick();
    return { on, off, again: attrs()[0] };
  });
  expect(res).toEqual({
    on: [['button', '0'], ['link', '-1']], off: [[null, null], ['link', '-1']], again: ['button', '0'],
  });
});
