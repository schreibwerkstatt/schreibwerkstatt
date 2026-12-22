// Slash-Menü des NOTEBOOK-Editors gegen die ECHTE App: Tastatur, Fokus,
// Scrollen und Klick daneben — nur mit echtem contenteditable, teleportiertem
// Menü und vollem CSS (`max-height`, internes Scrollen) prüfbar. DOM-Logik ohne
// Editing-Default: tests/unit/notebook-slash-menu.test.mjs.
//
//   1. ↓ hält den aktiven Eintrag im intern scrollenden Menü sichtbar.
//   2. Klick in ein anderes Eingabefeld: der Fokus bleibt dort, «/…» bleibt als
//      Text im Trigger-Block.
//   3. Esc im leeren Block lässt «/» + Getipptes als Text stehen; ein Filter
//      ohne Treffer ebenso; Backspace auf leerem Filter nimmt den «/» zurück.
//   4. Datum aus dem Menü in einer Listenzeile bleibt in der Liste.
//   5. Kürzel stehen neben Trennlinie und Datum.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { EDIT_SEL, enterNotebookEdit } = require('./_helpers/notebook');

async function seed(page, html, caretSel) {
  await page.evaluate(({ html, caretSel, EDIT_SEL }) => {
    localStorage.removeItem('slash:recent');
    const editEl = document.querySelector(EDIT_SEL);
    editEl.innerHTML = html;
    editEl.focus();
    const r = document.createRange();
    r.selectNodeContents(editEl.querySelector(caretSel));
    r.collapse(false);
    const sel = document.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  }, { html, caretSel, EDIT_SEL });
}

async function openSlash(page) {
  await page.keyboard.press('/');
  await page.waitForSelector('.edit-slash-menu', { state: 'visible', timeout: 5000 });
}

const html = (page) => page.evaluate((s) => document.querySelector(s).innerHTML.replace(/\s+data-bid="[^"]*"/g, ''), EDIT_SEL);

test('↓ hält den aktiven Eintrag im Menü sichtbar', async ({ page }) => {
  await enterNotebookEdit(page);
  await seed(page, '<p>A</p><p><br></p>', 'p + p');
  await openSlash(page);
  const menu = page.locator('.edit-slash-menu');
  const overflow = await menu.evaluate((m) => m.scrollHeight > m.clientHeight + 4);
  expect(overflow, 'Menü scrollt intern (sonst prüft der Test nichts)').toBe(true);
  const count = await page.locator('.edit-slash-item').count();
  for (let i = 0; i < count - 1; i++) {
    await page.keyboard.press('ArrowDown');
    const inView = await menu.evaluate((m) => {
      const a = m.querySelector('.edit-slash-item--active');
      const mr = m.getBoundingClientRect();
      const ar = a.getBoundingClientRect();
      return ar.top >= mr.top - 1 && ar.bottom <= mr.bottom + 1;
    });
    expect(inView, `Eintrag ${i + 1} sichtbar`).toBe(true);
  }
  // Umlauf auf den ersten Eintrag: wieder ganz oben.
  await page.keyboard.press('ArrowDown');
  expect(await menu.evaluate((m) => m.scrollTop)).toBe(0);
});

test('Klick in ein anderes Feld: Fokus bleibt dort, «/…» bleibt als Text', async ({ page }) => {
  await enterNotebookEdit(page);
  await page.evaluate(() => {
    const inp = document.createElement('input');
    inp.id = 'slash-outside-input';
    inp.className = 'test-outside';
    document.body.appendChild(inp);
  });
  await seed(page, '<p>A</p><p><br></p>', 'p + p');
  await openSlash(page);
  await page.keyboard.type('ta');
  await page.locator('#slash-outside-input').click();
  await expect(page.locator('.edit-slash-menu')).toBeHidden();
  expect(await page.evaluate(() => document.activeElement?.id)).toBe('slash-outside-input');
  expect(await html(page)).toBe('<p>A</p><p>/ta<br></p>');
});

test('Esc im leeren Block lässt «/» stehen; kein Treffer ebenso; Backspace nimmt ihn zurück', async ({ page }) => {
  await enterNotebookEdit(page);
  await seed(page, '<p>A</p><p><br></p>', 'p + p');
  await openSlash(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('.edit-slash-menu')).toBeHidden();
  await page.keyboard.type('x');
  expect(await html(page)).toMatch(/^<p>A<\/p><p>\/x(<br>)?<\/p>$/);

  await seed(page, '<p>A</p><p><br></p>', 'p + p');
  await openSlash(page);
  await page.keyboard.type('qq');
  await expect(page.locator('.edit-slash-menu')).toBeHidden();
  expect(await html(page)).toMatch(/^<p>A<\/p><p>\/qq(<br>)?<\/p>$/);

  await seed(page, '<p>A</p><p><br></p>', 'p + p');
  await openSlash(page);
  await page.keyboard.press('Backspace');
  await expect(page.locator('.edit-slash-menu')).toBeHidden();
  expect(await html(page)).toBe('<p>A</p><p><br></p>');
});

test('Datum aus dem Menü in einer Listenzeile bleibt in der Liste', async ({ page }) => {
  await enterNotebookEdit(page);
  await seed(page, '<ul><li>Eins</li></ul>', 'li');
  await page.keyboard.press('Enter');
  await openSlash(page);
  await page.keyboard.type('heute');
  await page.keyboard.press('Enter');
  await page.keyboard.type(' x');
  const out = await html(page);
  expect(out).toMatch(/^<ul><li>Eins<\/li><li>\d[^<]* x<\/li><\/ul>$/);
});

test('Kürzel stehen neben Trennlinie und Datum', async ({ page }) => {
  await enterNotebookEdit(page);
  await seed(page, '<p>A</p><p><br></p>', 'p + p');
  await openSlash(page);
  const kbd = await page.locator('.edit-slash-item').evaluateAll((els) => els
    .filter((el) => el.querySelector('.edit-slash-kbd')?.offsetParent)
    .map((el) => [...el.classList].find((c) => c.startsWith('edit-slash-item--') && c !== 'edit-slash-item--active')));
  expect(kbd.sort()).toEqual(['edit-slash-item--heute', 'edit-slash-item--hr', 'edit-slash-item--jetzt']);
});
