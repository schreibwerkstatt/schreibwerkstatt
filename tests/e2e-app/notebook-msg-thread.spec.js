// Nachrichtenverlauf (div.msg-thread) im NOTEBOOK-Editor, gegen die ECHTE App:
// Slash-Einfügen, Enter/Tab/Backspace/Delete in Verlaufszeilen, die schwebende
// Zeilenleiste und die Bildschirm-Anordnung (ausgehend rechts).
//
// WARUM DIESE SCHICHT: wie bei den Blockgrenzen (notebook-block-boundaries.spec.js)
// ersetzt der Editor hier natives contenteditable-Verhalten — nur ein echter
// Browser zeigt, ob Chromium beim Merge zweier verschieden gestylter Zeilen
// Inline-`style` einbäckt. Die Anordnung hängt am echten Stylesheet
// (manuscript-content.css), das ein Fixture-Harness nicht lädt.

const { test, expect } = require('./_helpers/warm-app');
const { enterNotebookEdit, readHtml, expectNoStyle } = require('./_helpers/notebook');

const THREAD = '<p>Vorher</p><div class="msg-thread"><p class="msg-in">Hallo</p><p class="msg-out">Hi</p></div><p>Nachher</p>';

async function seed(page, html, target, pos) {
  await page.evaluate(({ html, target, pos }) => {
    const editEl = document.querySelector('#editor-card .page-content-view--editing');
    editEl.innerHTML = html;
    const el = editEl.querySelector(target);
    editEl.focus({ preventScroll: true });
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(pos === 'start');
    const sel = document.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  }, { html, target, pos });
}

test.describe('Notebook — Nachrichtenverlauf', () => {
  test('Slash-Menü legt den Verlauf an, Enter/Tab/Doppel-Enter bedienen ihn', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, '<p>Vorher</p><p><br></p>', 'p:last-child', 'start');
    await page.keyboard.press('/');
    await page.waitForSelector('.edit-slash-menu', { state: 'visible', timeout: 5000 });
    await page.locator('.edit-slash-item--msgthread').click();
    await page.waitForTimeout(100);
    expect(await readHtml(page)).toBe('<p>Vorher</p><div class="msg-thread"><p class="msg-in"><br></p></div>');

    await page.keyboard.type('bist du da?');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await page.keyboard.type('gleich');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Danach');
    expect(await readHtml(page)).toBe('<p>Vorher</p><div class="msg-thread"><p class="msg-in">bist du da?</p>'
      + '<p class="msg-out">gleich</p></div><p>Danach</p>');
    await expectNoStyle(page, 'nach dem Tippen');
  });

  test('Tab wechselt nur die Seite, nie zu Absender oder Zeit', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, THREAD, '.msg-in', 'end');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    expect(await readHtml(page)).toContain('<p class="msg-in">Hallo</p>');
    await page.keyboard.press('Shift+Tab');
    expect(await readHtml(page)).toContain('<p class="msg-out">Hallo</p>');
    await seed(page, '<div class="msg-thread"><p class="msg-name">Lena</p></div>', '.msg-name', 'end');
    await page.keyboard.press('Tab');
    expect(await readHtml(page)).toBe('<div class="msg-thread"><p class="msg-in">Lena</p></div>');
  });

  test('Enter mitten in der Zeile teilt sie, die Art bleibt', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, THREAD, '.msg-out', 'end');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Enter');
    expect(await readHtml(page)).toBe('<p>Vorher</p><div class="msg-thread"><p class="msg-in">Hallo</p>'
      + '<p class="msg-out">H</p><p class="msg-out">i</p></div><p>Nachher</p>');
  });

  // Ein Schnitt am Rand einer Formatierung liess `<em></em>` zurück: die Zeile
  // galt als nicht leer, bekam keinen <br>-Slot und schrumpfte aufs Padding.
  test('Shift+Enter in der leeren neuen Zeile setzt keinen Umbruch vor die Nachricht', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, '<div class="msg-thread"><p class="msg-name">Tom</p><p class="msg-in">Probe sitzen.</p></div><p>Danach</p>',
      '.msg-in', 'end');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('Kleiderschrank');
    // Mitten in einer Nachricht bleibt Shift+Enter ein Umbruch.
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('liegt');
    expect(await readHtml(page)).toBe('<div class="msg-thread"><p class="msg-name">Tom</p><p class="msg-in">Probe sitzen.</p>'
      + '<p class="msg-in">Kleiderschrank<br>liegt</p></div><p>Danach</p>');
  });

  test('Enter am Rand einer Formatierung: neue Zeile hat volle Höhe', async ({ page }) => {
    await enterNotebookEdit(page);
    const lineHeights = () => page.evaluate(() => [...document
      .querySelectorAll('#editor-card .page-content-view--editing .msg-thread > p')].map(p => p.offsetHeight));

    await seed(page, '<div class="msg-thread"><p class="msg-in">hallo <em>du</em></p></div>', '.msg-in em', 'end');
    await page.keyboard.press('Enter');
    expect(await readHtml(page)).toBe('<div class="msg-thread"><p class="msg-in">hallo <em>du</em></p><p class="msg-in"><br></p></div>');
    let [full, fresh] = await lineHeights();
    // ±2 px: Firefox rundet eine Zeile mit Kursivschnitt einen Pixel höher;
    // der Fehler war ein Einbruch aufs Blasen-Padding (~11 px).
    expect(Math.abs(fresh - full), 'leere Zeile so hoch wie eine beschriebene').toBeLessThanOrEqual(2);

    await seed(page, '<div class="msg-thread"><p class="msg-in"><b>hallo</b> du</p></div>', '.msg-in b', 'start');
    await page.keyboard.press('Enter');
    expect(await readHtml(page)).toBe('<div class="msg-thread"><p class="msg-in"><br></p><p class="msg-in"><b>hallo</b> du</p></div>');
    [fresh, full] = await lineHeights();
    expect(Math.abs(fresh - full)).toBeLessThanOrEqual(2);

    // Die leere Zeile verlässt den Verlauf mit dem nächsten Enter wie jede andere.
    await seed(page, '<div class="msg-thread"><p class="msg-in">hallo</p><p class="msg-in"><em></em></p></div>', '.msg-in:last-child', 'start');
    await page.keyboard.press('Enter');
    expect(await readHtml(page)).toBe('<div class="msg-thread"><p class="msg-in">hallo</p></div><p><br></p>');
  });

  test('Backspace/Delete verschmelzen Zeilen ohne Inline-style', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, THREAD, '.msg-out', 'start');
    await page.keyboard.press('Backspace');
    expect(await readHtml(page)).toBe('<p>Vorher</p><div class="msg-thread"><p class="msg-in">HalloHi</p></div><p>Nachher</p>');
    await expectNoStyle(page, 'Backspace');

    await seed(page, THREAD, '.msg-in', 'end');
    await page.keyboard.press('Delete');
    expect(await readHtml(page)).toBe('<p>Vorher</p><div class="msg-thread"><p class="msg-in">HalloHi</p></div><p>Nachher</p>');
    await expectNoStyle(page, 'Delete');

    // Grenze: Backspace am Anfang der ersten Zeile verlässt den Verlauf.
    await seed(page, THREAD, '.msg-in', 'start');
    await page.keyboard.press('Backspace');
    expect(await readHtml(page)).toBe('<p>Vorher</p><p>Hallo</p><div class="msg-thread"><p class="msg-out">Hi</p></div><p>Nachher</p>');
    await expectNoStyle(page, 'Grenze');
  });

  test('Zeilenleiste: erscheint im Verlauf, setzt die Art, verschwindet ausserhalb', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, THREAD, '.msg-in', 'end');
    const bar = page.locator('.edit-msg-bar');
    await expect(bar).toBeVisible();
    await expect(bar.locator('.edit-msg-btn--active')).toHaveText(/Eingang|Incoming/);
    await bar.locator('.edit-msg-btn').nth(2).click();
    expect(await readHtml(page)).toContain('<p class="msg-name">Hallo</p>');
    // Caret blieb im Editor: weitertippen landet in derselben Zeile.
    await page.keyboard.type('!');
    expect(await readHtml(page)).toContain('<p class="msg-name">Hallo!</p>');

    await seed(page, THREAD, ':scope > p:last-of-type', 'end');
    await expect(bar).toBeHidden();
  });

  // Nur wenn Tab dasselbe getan hätte wie der Klick.
  test('Zeilenleiste: Kürzel-Hinweis nur beim Seitenwechsel einer einzelnen Zeile', async ({ page }) => {
    await enterNotebookEdit(page);
    const btn = (i) => page.locator('.edit-msg-bar .edit-msg-btn').nth(i);
    const hint = page.locator('.shortcut-hint');
    const expectNoHint = async () => { await page.waitForTimeout(400); await expect(hint).toHaveCount(0); };

    await seed(page, THREAD, '.msg-in', 'end');
    await expect(btn(0)).toHaveClass(/--active/);
    await btn(0).click(); // schon Eingang
    await expectNoHint();
    await btn(1).click(); // Eingang → Ausgang
    await expect(hint.locator('kbd')).toHaveText('Tab');
    await expect(hint.locator('.shortcut-hint-label')).toHaveText(/^(Seite wechseln|Switch side):$/);
    await expect(hint).toHaveCount(0, { timeout: 8000 });

    await btn(2).click(); // Absender: kein Kürzel
    await expectNoHint();
    await btn(1).click(); // Absender → Ausgang: Tab ergäbe Eingang
    await expectNoHint();

    // Mehrere Zeilen: Tab dreht jede einzeln, der Klick gibt allen dieselbe Art.
    await seed(page, THREAD, '.msg-in', 'end');
    await page.evaluate(() => {
      const lines = document.querySelectorAll('#editor-card .page-content-view--editing .msg-thread > p');
      document.getSelection().setBaseAndExtent(lines[0].firstChild, 0, lines[1].firstChild, 2);
    });
    await page.waitForTimeout(400);
    await btn(1).click();
    expect(await readHtml(page)).not.toContain('class="msg-in"');
    await expectNoHint();
  });

  // Die Vollbild-Karte liegt als CSS-Overlay über <body>; der Tooltip-Layer muss
  // darüber liegen, sonst ist die Leiste sichtbar, ihr Tooltip aber verdeckt.
  test('Zeilenleiste: Tooltip bleibt im Vollbild sichtbar', async ({ page }) => {
    await enterNotebookEdit(page);
    await page.evaluate(() => { window.__app.pageEditorFullscreen = true; });
    await page.waitForSelector('#editor-card.editor-card--fullscreen');
    await seed(page, THREAD, '.msg-in', 'end');
    const btn = page.locator('.edit-msg-bar .edit-msg-btn').nth(1);
    await expect(btn).toBeVisible();
    await btn.hover();
    await expect(page.locator('.tip-layer.tip-visible')).toBeVisible();
    const onTop = await page.evaluate(() => {
      const layer = document.querySelector('.tip-layer');
      const r = layer.getBoundingClientRect();
      layer.style.pointerEvents = 'auto';
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      layer.style.pointerEvents = '';
      return layer.contains(hit);
    });
    expect(onTop, 'Tooltip liegt über der Vollbild-Karte').toBe(true);
  });

  test('Bildschirm: ausgehend rechts, eingehend links', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, THREAD, '.msg-in', 'end');
    const geo = await page.evaluate(() => {
      const t = document.querySelector('#editor-card .page-content-view--editing .msg-thread').getBoundingClientRect();
      const i = document.querySelector('#editor-card .page-content-view--editing .msg-in').getBoundingClientRect();
      const o = document.querySelector('#editor-card .page-content-view--editing .msg-out').getBoundingClientRect();
      return { tl: t.left, tr: t.right, il: i.left, ir: i.right, ol: o.left, or: o.right };
    });
    expect(Math.abs(geo.il - geo.tl)).toBeLessThan(2);
    expect(Math.abs(geo.or - geo.tr)).toBeLessThan(2);
    expect(geo.ol).toBeGreaterThan(geo.tl + (geo.tr - geo.tl) / 2);
  });

  test('Absender steht auf der Seite seiner Nachricht, Tab nimmt ihn mit', async ({ page }) => {
    await enterNotebookEdit(page);
    const NAMED = '<div class="msg-thread"><p class="msg-name">Lena</p><p class="msg-in">Hallo</p>'
      + '<p class="msg-name">Tom</p><p class="msg-meta">14:32</p><p class="msg-out">Hi</p></div>';
    await seed(page, NAMED, '.msg-out', 'end');
    const side = () => page.evaluate(() => {
      const root = document.querySelector('#editor-card .page-content-view--editing');
      const t = root.querySelector('.msg-thread').getBoundingClientRect();
      const mid = t.left + t.width / 2;
      return [...root.querySelectorAll('.msg-name')].map((n) => (n.getBoundingClientRect().left > mid ? 'right' : 'left'));
    });
    expect(await side()).toEqual(['left', 'right']);
    // Tab auf der Nachricht wechselt die Seite — der Name wandert mit.
    await page.keyboard.press('Tab');
    expect(await side()).toEqual(['left', 'left']);
    await page.keyboard.press('Tab');
    expect(await side()).toEqual(['left', 'right']);
    // Hinweis kursiv, Absender nicht: am Bildschirm unterscheidbar.
    const styles = await page.evaluate(() => {
      const root = document.querySelector('#editor-card .page-content-view--editing');
      return ['.msg-name', '.msg-meta'].map((s) => getComputedStyle(root.querySelector(s)).fontStyle);
    });
    expect(styles).toEqual(['normal', 'italic']);
  });

  test('Enter nach einem Absender über einer ausgehenden Nachricht schreibt ausgehend', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, '<div class="msg-thread"><p class="msg-name">Tom</p><p class="msg-out">Hi</p></div>', '.msg-name', 'end');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Neu');
    expect(await readHtml(page)).toBe('<div class="msg-thread"><p class="msg-name">Tom</p>'
      + '<p class="msg-out">Neu</p><p class="msg-out">Hi</p></div>');
  });

  // Kurzweg zum Absender: «Name:» + Enter. Undo nimmt nur die Umwandlung zurück.
  test('«Name:» + Enter wird Absender, Cmd+Z nimmt nur die Umwandlung zurück', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, '<div class="msg-thread"><p class="msg-out">Hi</p></div>', '.msg-out', 'end');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Tante Rosa:');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Wann kommst du?');
    expect(await readHtml(page)).toBe('<div class="msg-thread"><p class="msg-out">Hi</p>'
      + '<p class="msg-name">Tante Rosa</p><p class="msg-out">Wann kommst du?</p></div>');

    await seed(page, '<div class="msg-thread"><p class="msg-in">Hi</p></div>', '.msg-in', 'end');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Anna:');
    await page.keyboard.press('Enter');
    expect(await readHtml(page)).toBe('<div class="msg-thread"><p class="msg-in">Hi</p>'
      + '<p class="msg-name">Anna</p><p class="msg-in"><br></p></div>');
    await page.keyboard.press('ControlOrMeta+z');
    expect(await readHtml(page)).toBe('<div class="msg-thread"><p class="msg-in">Hi</p>'
      + '<p class="msg-in">Anna:</p><p class="msg-in"><br></p></div>');
  });

  test('Text nach dem Doppelpunkt oder Caret mitten in der Zeile: bleibt Nachricht', async ({ page }) => {
    await enterNotebookEdit(page);
    await seed(page, '<div class="msg-thread"><p class="msg-in">Achtung: Zug fällt aus</p></div>', '.msg-in', 'end');
    await page.keyboard.press('Enter');
    expect(await readHtml(page)).toBe('<div class="msg-thread"><p class="msg-in">Achtung: Zug fällt aus</p>'
      + '<p class="msg-in"><br></p></div>');

    await seed(page, '<div class="msg-thread"><p class="msg-in">Anna:</p></div>', '.msg-in', 'end');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Enter');
    expect(await readHtml(page)).toBe('<div class="msg-thread"><p class="msg-in">Anna</p>'
      + '<p class="msg-in">:</p></div>');
  });
});
