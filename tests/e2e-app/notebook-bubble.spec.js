// Notebook-Editor, Bubble-Toolbar (Inline-Formate auf einer Markierung):
// Zusagen, die nur mit echtem contenteditable, echter Maus/Tastatur und dem
// vollen Shell-CSS sichtbar sind (docs/notebook-editor.md, «Toolbar»).
//
//   1. Scrollt die Markierung aus dem Bild, geht die Bubble zu (statt am Rand
//      zu parken); schrumpft das sichtbare Band, ebenso.
//   2. Synonym-Knopf nach derselben Wortregel wie die Aktion (geht’s,
//      kombinierende Zeichen).
//   3. Querverweis- und Ablage-Knopf sehen aus wie ihre Nachbarn.
//   4. Mehrzeilig vorwärts markiert: unter der letzten Zeile, nicht über dem
//      ganzen Block; bei Touch unter der Markierung.
//   5. Erst nach dem Loslassen: kein Mitspringen während Maus-Ziehen oder
//      Shift+Pfeil.
//   6. Ein Neuzeichnen je Frame, nicht je `selectionchange`.
//   7. Tastatur: Alt+F10 hinein, Pfeile, Esc zurück (Markierung bleibt), Esc
//      im Editor blendet aus; Fett/Kursiv zeigen ihren Zustand.

const { test, expect } = require('./_helpers/warm-app');
const { EDIT_SEL, enterNotebookEdit } = require('./_helpers/notebook');

const BUBBLE = '.edit-bubble-toolbar';

// Inhalt setzen (ohne input-Event → nichts wird gespeichert) und eine
// Markierung von `[sel, off]` bis `[sel, off]` (Textknoten des ersten Kinds).
async function seedSelect(page, html, from, to) {
  await page.evaluate(({ html, from, to, EDIT_SEL }) => {
    const editEl = document.querySelector(EDIT_SEL);
    editEl.innerHTML = html;
    editEl.focus();
    const text = (sel) => {
      const el = editEl.querySelector(sel);
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      return w.nextNode();
    };
    const r = document.createRange();
    const s = document.getSelection();
    s.removeAllRanges();
    if (to) {
      s.setBaseAndExtent(text(from[0]), from[1], text(to[0]), to[1]);
    } else {
      r.setStart(text(from[0]), from[1]);
      r.collapse(true);
      s.addRange(r);
    }
  }, { html, from, to, EDIT_SEL });
}

const rectOf = (page, sel) => page.evaluate((s) => {
  const r = document.querySelector(s).getBoundingClientRect();
  return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
}, sel);

const manyParas = (n) => Array.from({ length: n }, (_, i) => `<p id="p${i}">Absatz ${i} mit etwas Text darin.</p>`).join('');

test('Bubble schliesst, wenn die Markierung aus dem Bild scrollt', async ({ page }) => {
  await enterNotebookEdit(page);
  await seedSelect(page, manyParas(80), ['#p2', 0], ['#p2', 6]);
  await expect(page.locator(BUBBLE)).toBeVisible();
  await page.evaluate((s) => document.querySelector(`${s} #p79`).scrollIntoView({ block: 'end' }), EDIT_SEL);
  await expect(page.locator(BUBBLE)).toBeHidden();
  // Zurückgescrollt: wieder da.
  await page.evaluate((s) => document.querySelector(`${s} #p2`).scrollIntoView({ block: 'center' }), EDIT_SEL);
  await expect(page.locator(BUBBLE)).toBeVisible();
});

test('Bubble folgt dem sichtbaren Band, wenn es schrumpft (Tastatur, Zoom)', async ({ page }) => {
  await enterNotebookEdit(page);
  await page.evaluate((s) => { document.querySelector(s).innerHTML = ''; }, EDIT_SEL);
  // Absatz suchen, der im unteren Drittel des Fensters steht.
  await seedSelect(page, manyParas(60), ['#p0', 0], ['#p0', 6]);
  const id = await page.evaluate((s) => {
    const h = window.innerHeight;
    const p = [...document.querySelectorAll(`${s} p`)].find((x) => {
      const r = x.getBoundingClientRect();
      return r.top > h * 0.7 && r.bottom < h - 20;
    });
    return p?.id;
  }, EDIT_SEL);
  expect(id, 'Absatz im unteren Drittel').toBeTruthy();
  await seedSelect(page, await page.evaluate((s) => document.querySelector(s).innerHTML, EDIT_SEL), [`#${id}`, 0], [`#${id}`, 6]);
  await expect(page.locator(BUBBLE)).toBeVisible();
  const vp = page.viewportSize();
  await page.setViewportSize({ width: vp.width, height: Math.round(vp.height * 0.5) });
  await expect(page.locator(BUBBLE)).toBeHidden();
});

test('Synonym-Knopf nach der Wortregel der Aktion (typografischer Apostroph)', async ({ page }) => {
  await enterNotebookEdit(page);
  await seedSelect(page, '<p>So geht’s weiter.</p>', ['p', 3], ['p', 9]);
  await expect(page.locator(BUBBLE)).toBeVisible();
  await expect(page.locator(`${BUBBLE} .edit-bubble-btn--syn`)).toBeVisible();
});

test('Querverweis- und Ablage-Knopf gestaltet wie Link und Beleg', async ({ page }) => {
  await enterNotebookEdit(page);
  await seedSelect(page, '<p>Ein Satz zum Markieren.</p>', ['p', 4], ['p', 8]);
  await expect(page.locator(BUBBLE)).toBeVisible();
  const look = (cls) => page.evaluate((c) => {
    const cs = getComputedStyle(document.querySelector(`.edit-bubble-toolbar .${c}`));
    return [cs.display, cs.paddingLeft, cs.paddingRight, cs.borderLeftWidth, cs.borderLeftStyle].join(' ');
  }, cls);
  const ref = await look('edit-bubble-btn--link');
  expect(await look('edit-bubble-btn--xref')).toBe(ref);
  expect(await look('edit-bubble-btn--idee')).toBe(ref);
  expect(await look('edit-bubble-btn--stash')).toBe(ref);
  expect(await look('edit-bubble-btn--stash-copy')).toBe(ref);
});

test('mehrzeilig vorwärts markiert: Bubble unter der letzten Zeile', async ({ page }) => {
  await enterNotebookEdit(page);
  await seedSelect(page, '<p id="a">Erster Absatz.</p><p id="b">Zweiter Absatz.</p><p id="c">Dritter Absatz.</p>',
    ['#a', 3], ['#c', 7]);
  await expect(page.locator(BUBBLE)).toBeVisible();
  await page.waitForTimeout(100);
  const b = await rectOf(page, BUBBLE);
  const c = await rectOf(page, `${EDIT_SEL} #c`);
  expect(b.top, `Bubble oben ${b.top}, letzte Zeile unten ${c.bottom}`).toBeGreaterThanOrEqual(c.bottom - 1);
});

test('Touch: Bubble unter der Markierung', async ({ page }) => {
  await enterNotebookEdit(page);
  await page.evaluate(() => document.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true })));
  await page.evaluate(() => document.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'touch', bubbles: true })));
  await seedSelect(page, '<p>Ein</p><p>Satz zum Markieren.</p>', ['p:nth-child(2)', 0], ['p:nth-child(2)', 4]);
  await expect(page.locator(BUBBLE)).toBeVisible();
  await page.waitForTimeout(100);
  const b = await rectOf(page, BUBBLE);
  const p = await rectOf(page, `${EDIT_SEL} p:nth-child(2)`);
  expect(b.top).toBeGreaterThanOrEqual(p.bottom - 1);
});

test('erst nach dem Loslassen: Maus-Ziehen und Shift+Pfeil', async ({ page }) => {
  await enterNotebookEdit(page);
  await seedSelect(page, '<p>Ein ziemlich langer Satz zum Markieren mit der Maus.</p>', ['p', 0]);
  const p = await rectOf(page, `${EDIT_SEL} p`);
  const y = (p.top + p.bottom) / 2;
  await page.mouse.move(p.left + 4, y);
  await page.mouse.down();
  await page.mouse.move(p.left + 60, y, { steps: 4 });
  await page.mouse.move(p.left + 120, y, { steps: 4 });
  await page.waitForTimeout(150);
  await expect(page.locator(BUBBLE), 'während des Ziehens').toBeHidden();
  await page.mouse.up();
  await expect(page.locator(BUBBLE)).toBeVisible();

  await seedSelect(page, '<p>Ein Satz.</p>', ['p', 0]);
  await expect(page.locator(BUBBLE)).toBeHidden();
  await page.keyboard.down('Shift');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(150);
  await expect(page.locator(BUBBLE), 'Shift noch gedrückt').toBeHidden();
  await page.keyboard.up('Shift');
  await expect(page.locator(BUBBLE)).toBeVisible();
});

test('ein Neuzeichnen je Frame, nicht je selectionchange', async ({ page }) => {
  await enterNotebookEdit(page);
  await seedSelect(page, '<p>Ein Satz zum Markieren.</p>', ['p', 0], ['p', 3]);
  await expect(page.locator(BUBBLE)).toBeVisible();
  const calls = await page.evaluate(async () => {
    const data = window.Alpine.$data(document.querySelector('[x-data="editorToolbarCard"]'));
    let n = 0;
    const orig = data._updateBubble;
    data._updateBubble = function (...a) { n++; return orig.apply(this, a); };
    for (let i = 0; i < 20; i++) document.dispatchEvent(new Event('selectionchange'));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    data._updateBubble = orig;
    return n;
  });
  expect(calls).toBeLessThanOrEqual(2);
});

test('Tastatur: Alt+F10 hinein, Pfeile, Esc zurück; Esc im Editor blendet aus', async ({ page }) => {
  await enterNotebookEdit(page);
  await seedSelect(page, '<p>Ein Satz zum Markieren.</p>', ['p', 4], ['p', 8]);
  await expect(page.locator(BUBBLE)).toBeVisible();

  await page.keyboard.press('Alt+F10');
  await expect(page.locator(`${BUBBLE} .edit-bubble-btn--bold`)).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator(`${BUBBLE} .edit-bubble-btn--italic`)).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  // Enter auf «Fett» wirkt auf die Markierung im Editor.
  await page.keyboard.press('Enter');
  expect(await page.evaluate((s) => document.querySelector(`${s} p`).innerHTML, EDIT_SEL)).toContain('<b>Satz</b>');

  await page.keyboard.press('Alt+F10');
  await page.keyboard.press('Escape');
  const back = await page.evaluate((s) => ({
    inEditor: document.activeElement === document.querySelector(s),
    text: document.getSelection().toString(),
  }), EDIT_SEL);
  expect(back).toEqual({ inEditor: true, text: 'Satz' });
  await expect(page.locator(BUBBLE)).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(page.locator(BUBBLE)).toBeHidden();
  expect(await page.evaluate(() => document.getSelection().toString()), 'Markierung bleibt').toBe('Satz');
});

test('Fett/Kursiv zeigen ihren Zustand (aria-pressed)', async ({ page }) => {
  await enterNotebookEdit(page);
  await seedSelect(page, '<p>Ein <strong>fetter</strong> Satz.</p>', ['strong', 1], ['strong', 4]);
  await expect(page.locator(BUBBLE)).toBeVisible();
  await expect(page.locator(`${BUBBLE} .edit-bubble-btn--bold`)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator(`${BUBBLE} .edit-bubble-btn--italic`)).toHaveAttribute('aria-pressed', 'false');
});
