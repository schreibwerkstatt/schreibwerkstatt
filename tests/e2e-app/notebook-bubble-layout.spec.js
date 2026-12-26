// Notebook-Editor, Bubble-Toolbar: Lage im echten Layout, Hover-Hinweis und
// wirkungslose Knöpfe (docs/notebook-editor.md, «Toolbar»). Der Ablauf
// (Loslassen, Tastatur, Anker) steht in notebook-bubble.spec.js.
//
//   1. Aus dem Schreibfeld gescrollt = weg, auch wenn die Stelle noch im
//      Fenster läge (dort stehen Titel und Seiten-Toolbar).
//   2. Verschiebt sich das Layout ohne Scroll, zieht die Bubble mit.
//   3. Beim Ziehen von Text ist sie aus und fängt den Drop nicht ab.
//   4. Schmales Handy: nichts ragt rechts hinaus.
//   5. Strg+K: das Link-Feld hat den Fokus, bevor getippt wird — sonst ersetzt
//      die Adresse den markierten Text (trat in Firefox auf).
//   6. Touch: kein klebender Hover, der wie «gedrückt» aussieht.
//   7. Unter der Markierung zeigt der Tooltip nach unten, nicht über sie.
//   8. Fett/Kursiv, wo die Absatzart es schon setzt: inaktiv mit Begründung.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { EDIT_SEL, enterNotebookEdit, selectRange } = require('./_helpers/notebook');

const BUBBLE = '.edit-bubble-toolbar';
const BOLD = `${BUBBLE} .edit-bubble-btn--bold`;
const ITALIC = `${BUBBLE} .edit-bubble-btn--italic`;
const PARAS = '<p id="a">Ein ziemlich kurzer Satz hier.</p><p id="b">Zweiter Absatz.</p><p id="c">Dritter Absatz.</p>';

const setHtml = (page, html) => page.evaluate(({ html, s }) => {
  const ed = document.querySelector(s);
  ed.innerHTML = html;
  ed.focus({ preventScroll: true });
}, { html, s: EDIT_SEL });

const rects = (page) => page.evaluate((sel) => {
  const box = (r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width });
  const g = document.getSelection();
  return {
    bubble: box(document.querySelector(sel).getBoundingClientRect()),
    sel: g.rangeCount ? box(g.getRangeAt(0).getBoundingClientRect()) : null,
  };
}, BUBBLE);

// Abstand der Bubble-Unterkante zur Markierung darunter, 0 = direkt darüber.
const gapAbove = async (page) => { const r = await rects(page); return Math.abs(r.sel.top - r.bubble.bottom); };

test('aus dem Schreibfeld gescrollt: Bubble weg, nicht über Titel und Toolbar', async ({ page }) => {
  await enterNotebookEdit(page);
  await setHtml(page, Array.from({ length: 60 }, (_, i) => `<p id="p${i}">Absatz ${i} mit etwas Text darin.</p>`).join(''));
  await selectRange(page, '#p5', 0, '#p5', 8);
  await expect(page.locator(BUBBLE)).toBeVisible();
  const pos = await page.evaluate((s) => {
    let box = document.querySelector(s);
    while (box && !(/auto|scroll/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight + 5)) box = box.parentElement;
    if (!box || box === document.body || box === document.documentElement) return null;
    const p = document.querySelector('#p5');
    const top = box.getBoundingClientRect().top;
    box.scrollTop += p.getBoundingClientRect().top - (top - 60);
    const r = p.getBoundingClientRect();
    return { selBottom: r.bottom, boxTop: top };
  }, EDIT_SEL);
  expect(pos, 'Schreibfeld scrollt selbst').toBeTruthy();
  expect(pos.selBottom).toBeGreaterThan(0);
  expect(pos.selBottom).toBeLessThan(pos.boxTop);
  await expect(page.locator(BUBBLE)).toBeHidden();
  await page.evaluate(() => document.querySelector('#p5').scrollIntoView({ block: 'center' }));
  await expect(page.locator(BUBBLE)).toBeVisible();
});

test('Layout verschiebt sich ohne Scroll: Bubble zieht mit', async ({ page }) => {
  await enterNotebookEdit(page);
  await setHtml(page, PARAS);
  await selectRange(page, '#a', 4, '#a', 12);
  await expect(page.locator(BUBBLE)).toBeVisible();
  await expect.poll(() => gapAbove(page)).toBeLessThan(10);

  // Referenz-Leiste daneben: die Spalte wird schmaler.
  const before = await rects(page);
  await page.locator('#editor-card .editor-card__topbar button:has(use[href$="#book-open"]):visible').first().click();
  await expect.poll(async () => Math.abs((await rects(page)).sel.left - before.sel.left)).toBeGreaterThan(20);
  await expect.poll(() => gapAbove(page), { timeout: 3000 }).toBeLessThan(10);

  // Hinweiszeile über dem Text (z. B. «auch auf einem anderen Gerät offen»).
  await page.evaluate((s) => {
    const d = document.createElement('div');
    d.style.height = '45px';
    document.querySelector(s).parentElement.prepend(d);
  }, EDIT_SEL);
  await expect.poll(() => gapAbove(page), { timeout: 3000 }).toBeLessThan(10);
});

test('Text ziehen: Bubble aus, der Drop landet in der Zeile darüber', async ({ page }) => {
  await enterNotebookEdit(page);
  await setHtml(page, `<p id="x">Oberste Zeile mit Text darin.</p>${PARAS}`);
  await selectRange(page, '#a', 4, '#a', 12);
  await expect(page.locator(BUBBLE)).toBeVisible();
  const { sel } = await rects(page);
  const x = await page.locator(`${EDIT_SEL} #x`).boundingBox();
  const y = (sel.top + sel.bottom) / 2;
  await page.mouse.move(sel.left + 15, y);
  await page.mouse.down();
  await page.mouse.move(sel.left + 20, y - 8, { steps: 3 });
  await page.mouse.move(sel.left + 25, x.y + x.height / 2, { steps: 6 });
  await page.waitForTimeout(200);
  await expect(page.locator(BUBBLE), 'während des Ziehens').toBeHidden();
  await page.mouse.up();
  await expect(page.locator(`${EDIT_SEL} p`).first()).toContainText('ziemlich');
  // Danach normal: eine neue Markierung zeigt sie wieder.
  await setHtml(page, PARAS);
  await selectRange(page, '#b', 0, '#b', 7);
  await expect(page.locator(BUBBLE)).toBeVisible();
});

for (const width of [375, 320]) {
  test(`schmales Handy (${width}px): Bubble ganz im Bild`, async ({ page }) => {
    await enterNotebookEdit(page);
    await page.setViewportSize({ width, height: 700 });
    await setHtml(page, PARAS);
    await selectRange(page, '#b', 0, '#b', 7);
    await expect(page.locator(BUBBLE)).toBeVisible();
    await expect.poll(async () => (await rects(page)).bubble.right).toBeLessThanOrEqual(width);
    expect((await rects(page)).bubble.left).toBeGreaterThanOrEqual(0);
    await expect.poll(() => gapAbove(page)).toBeLessThan(10);
  });
}

test('Strg+K gleich nach dem Markieren: getippte Adresse landet im Link-Feld', async ({ page }) => {
  await enterNotebookEdit(page);
  for (let i = 0; i < 6; i++) {
    await setHtml(page, PARAS);
    await selectRange(page, '#a', 4, '#a', 12);
    await expect(page.locator(BUBBLE)).toBeVisible();
    await page.keyboard.press('Control+k');
    await expect(page.locator('.edit-link-bar')).toBeVisible();
    await page.waitForTimeout(200);
    await page.keyboard.type('x.ch');
    expect(await page.evaluate(() => document.querySelector('#a').textContent), `Durchgang ${i}`).toBe('Ein ziemlich kurzer Satz hier.');
    await expect(page.locator('.edit-link-input')).toHaveValue('x.ch');
    await page.keyboard.press('Escape');
    await expect(page.locator('.edit-link-bar')).toBeHidden();
  }
});

test('Touch: ausgeschaltetes «Fett» sieht nicht weiter aktiv aus', async ({ browser, browserName, baseURL }) => {
  test.skip(browserName !== 'chromium', 'isMobile gibt es nur in Chromium');
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 700 }, baseURL });
  const page = await ctx.newPage();
  await enterNotebookEdit(page);
  await setHtml(page, PARAS);
  await selectRange(page, '#b', 0, '#b', 7);
  await expect(page.locator(BUBBLE)).toBeVisible();
  const bg = (sel) => page.evaluate((s) => getComputedStyle(document.querySelector(s)).backgroundColor, sel);
  await page.locator(BOLD).tap();
  await expect(page.locator(BOLD)).toHaveAttribute('aria-pressed', 'true');
  await page.locator(BOLD).tap();
  await expect(page.locator(BOLD)).toHaveAttribute('aria-pressed', 'false');
  // Der emulierte Hover kommt erst rund 300 ms nach dem Tap.
  await page.waitForTimeout(600);
  expect(await bg(BOLD)).toBe(await bg(ITALIC));
  await ctx.close();
});

test('Tooltip der Knöpfe auf der Seite, die der Markierung abgewandt ist', async ({ page }) => {
  await enterNotebookEdit(page);
  await setHtml(page, PARAS);
  const tip = () => page.evaluate(() => {
    const r = document.querySelector('.tip-layer.tip-visible')?.getBoundingClientRect();
    return r ? { top: r.top, bottom: r.bottom } : null;
  });
  // Mehrzeilig vorwärts: Bubble darunter, Tooltip unter der Bubble.
  await selectRange(page, '#a', 4, '#b', 8);
  await expect(page.locator(BUBBLE)).toBeVisible();
  await page.locator(`${BUBBLE} .edit-bubble-btn--link`).hover();
  await expect.poll(tip).toBeTruthy();
  expect((await tip()).top).toBeGreaterThanOrEqual((await rects(page)).bubble.bottom - 4);
  // Einzeilig: Bubble darüber, Tooltip darüber.
  await page.mouse.move(5, 5);
  await selectRange(page, '#b', 0, '#b', 7);
  await expect.poll(() => gapAbove(page)).toBeLessThan(10);
  await page.locator(`${BUBBLE} .edit-bubble-btn--link`).hover();
  await expect.poll(tip).toBeTruthy();
  expect((await tip()).bottom).toBeLessThanOrEqual((await rects(page)).bubble.top + 4);
});

test('Fett in der Überschrift, Kursiv im Zitat: inaktiv, wo der Knopf nichts bewirkt', async ({ page }) => {
  await enterNotebookEdit(page);
  await setHtml(page, '<h2 id="h">Titel hier</h2><blockquote><p id="q">Zitat hier</p></blockquote><p id="n">Normaler Text.</p>'
    + '<h2 id="hs"><strong>Fetter Titel</strong></h2>');
  const state = async () => ({
    bold: await page.locator(BOLD).getAttribute('aria-disabled'),
    italic: await page.locator(ITALIC).getAttribute('aria-disabled'),
    pressed: await page.locator(BOLD).getAttribute('aria-pressed'),
  });
  await selectRange(page, '#h', 0, '#h', 5);
  await expect(page.locator(BUBBLE)).toBeVisible();
  await expect.poll(state).toEqual({ bold: 'true', italic: null, pressed: 'false' });
  await expect(page.locator(BOLD)).toHaveAttribute('data-tip', /schon fett|already bold/i);
  await selectRange(page, '#q', 0, '#q', 5);
  await expect.poll(state).toEqual({ bold: null, italic: 'true', pressed: 'false' });
  // Überschrift bis in den Fliesstext: dort wirkt «Fett».
  await selectRange(page, '#h', 0, '#n', 5);
  await expect.poll(state).toEqual({ bold: null, italic: null, pressed: 'false' });
  // Eigenes <strong> in der Überschrift lässt sich entfernen.
  await selectRange(page, '#hs strong', 0, '#hs strong', 12);
  await expect.poll(async () => (await state()).bold).toBe(null);
  await page.locator(BOLD).click();
  expect(await page.evaluate(() => document.querySelector('#hs').innerHTML)).toBe('Fetter Titel');
});
