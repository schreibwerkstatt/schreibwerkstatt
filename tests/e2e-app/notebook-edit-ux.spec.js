// Notebook-Editor, Bearbeiten-Modus gegen die ECHTE App: Rückmeldung und Wege,
// die am Template-Baum und am vollen CSS hängen.
//
//   1. Der Speicherstatus sagt nach dem Tippen «noch nicht gespeichert» statt
//      weiter den letzten Serverstand, und wechselt nach dem Speichern zurück.
//   2. Abschnitts-Chat, Referenz, Ideen und Ablage gehen auch im
//      Bearbeiten-Modus per Knopf auf; der Edit-Modus und der Text bleiben.
//   3. Auf dem Handy steht Speichern samt Statuspunkt in der Leiste direkt über
//      dem Text (der Kartenkopf scrollt dort aus dem Bild).
//   4. «Ansicht»-Menü: Schalter behalten ihre Beschriftung, der Zustand steht
//      im Häkchen; die Zoomstufe ist ablesbar.
//   5. Eine angeklickte Trennlinie blendet den Cursor nur aus, solange sie markiert ist.
//   6. «⋯»-Menü per Tastatur geöffnet: der Fokus steht auf dem ersten sichtbaren Eintrag.
//   7. Moduswechsel: unter dem Zeiger liegt danach nie der Lektorat-Knopf, wo
//      vorher Bearbeiten oder Abbrechen war (ein Fehlklick startet einen KI-Lauf).
const { test, expect } = require('./_helpers/warm-app');
const { EDIT_SEL, enterNotebookEdit } = require('./_helpers/notebook');

const ACTIONS = '#editor-card .card-actions';
const VIEW = '.page-editor-toolbar__view';
const INDICATOR = '#editor-card .card-subline .save-indicator';

let created = [];
const fresh = (page, name) => enterNotebookEdit(page, { freshPage: name, onCreated: (id) => created.push(id) });

test.afterEach(async ({ page }) => {
  const ids = created;
  created = [];
  await page.evaluate(async (list) => {
    const { contentRepo } = await import('/js/repo/content.js');
    for (const id of list) await contentRepo.deletePage(id).catch(() => {});
  }, ids);
});

async function typeAtEnd(page, text) {
  await page.locator(EDIT_SEL).focus();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(text);
}

test('Speicherstatus: Tippen → «noch nicht gespeichert», Speichern → «gespeichert»', async ({ page }) => {
  await fresh(page, 'UX Status');
  await expect(page.locator(INDICATOR)).toHaveClass(/save-indicator--saved/);
  await typeAtEnd(page, ' Mehr');
  await expect(page.locator(INDICATOR)).toHaveClass(/save-indicator--dirty/);
  const label = await page.evaluate(() => window.__app.t('edit.status.dirty'));
  await expect(page.locator(`${INDICATOR} .save-indicator__text`)).toHaveText(label);
  await page.evaluate(() => window.__app.quickSave());
  await expect(page.locator(INDICATOR)).toHaveClass(/save-indicator--saved/);
});

test('Leisten öffnen im Bearbeiten-Modus per Knopf, Text und Edit-Modus bleiben', async ({ page }) => {
  await fresh(page, 'UX Leisten');
  await typeAtEnd(page, ' Mehr');
  const label = (k) => page.evaluate((key) => window.__app.t(key), k);
  const flag = (f) => page.evaluate((k) => window.__app[k], f);

  await page.locator(ACTIONS).getByRole('button', { name: await label('editor.btn.chat'), exact: true }).click();
  await expect.poll(() => flag('showChatCard')).toBe(true);
  await page.locator(ACTIONS).getByRole('button', { name: await label('editor.btn.reference'), exact: true }).click();
  await expect.poll(() => flag('showReferenceCard')).toBe(true);
  await page.locator(`${ACTIONS} button[aria-haspopup="menu"]`).click();
  await page.locator(`${ACTIONS} [role="menuitemcheckbox"]`, { hasText: await label('ideen.title') }).click();
  await expect.poll(() => flag('showIdeenCard')).toBe(true);
  // Die Ablage steht nicht im ⋯-Menü, sondern im App-Kopf.
  await page.locator('.header-ablage-btn').click();
  await expect.poll(() => flag('ablagePanelOpen')).toBe(true);
  await expect(page.locator(EDIT_SEL)).toContainText('Start. Mehr');
});

test('Kopf-Knöpfe: Bearbeiten steht vorn und auf dem Platz von Abbrechen, Lektorat und Fokus bleiben stehen', async ({ page }) => {
  await fresh(page, 'UX Knopfplatz');
  const left = async (key) => {
    const name = await page.evaluate((k) => window.__app.t(k), key);
    const box = await page.locator(ACTIONS).getByRole('button', { name, exact: true }).boundingBox();
    return Math.round(box.x);
  };
  const edit = { cancel: await left('common.cancel'), check: await left('editor.btn.check'), focus: await left('editor.btn.focusShort') };
  await page.evaluate(() => window.__app.cancelEdit());
  await expect.poll(() => page.evaluate(() => window.__app.editMode)).toBe(false);
  const read = { cancel: await left('editor.btn.edit'), check: await left('editor.btn.check'), focus: await left('editor.btn.focus') };
  expect(read.cancel).toBeLessThan(read.check);
  for (const k of ['cancel', 'check', 'focus']) expect(Math.abs(read[k] - edit[k]), k).toBeLessThanOrEqual(2);
});

test('Handy: Speichern steht in der Leiste am Text und speichert', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await fresh(page, 'UX Handy');
  const save = page.locator('.page-editor-toolbar__save button');
  await expect(save).toBeVisible();
  const rows = await page.evaluate(() => new Set(
    [...document.querySelectorAll('.page-editor-toolbar .icon-btn')].filter((b) => b.offsetParent)
      .map((b) => Math.round(b.getBoundingClientRect().top)),
  ).size);
  expect(rows, 'Leiste bleibt einzeilig').toBe(1);
  await typeAtEnd(page, ' Mobil');
  await expect(page.locator('.page-editor-toolbar__save .save-indicator')).toHaveClass(/save-indicator--dirty/);
  await save.click();
  await expect.poll(() => page.evaluate(() => window.__app.editMode)).toBe(false);
  expect(await page.evaluate(() => window.__app.originalHtml)).toContain('Mobil');
});

test('Desktop: kein zweiter Speichern-Knopf in der Leiste', async ({ page }) => {
  await enterNotebookEdit(page);
  await expect(page.locator('.page-editor-toolbar__save')).toBeHidden();
});

test('Ansicht-Menü: feste Beschriftung, Zustand als Häkchen, Zoomstufe sichtbar', async ({ page }) => {
  await enterNotebookEdit(page);
  await page.locator(`${VIEW} button[aria-haspopup="menu"]`).click();
  const label = await page.evaluate(() => window.__app.t('editor.toolbar.marksOn'));
  const item = page.locator(`${VIEW} [role="menuitemcheckbox"]`, { hasText: label });
  const icon = item.locator('use');
  await expect(item).toHaveAttribute('aria-checked', 'false');
  await expect(icon).toHaveAttribute('href', '/icons.svg#square');
  await item.click();
  await expect(item).toHaveAttribute('aria-checked', 'true');
  await expect(icon).toHaveAttribute('href', '/icons.svg#check');
  await item.click();

  const reset = page.locator(`${VIEW} [role="menuitem"]`, { hasText: await page.evaluate(() => window.__app.t('editor.view.zoomReset')) });
  await expect(reset.locator('.count-badge')).toHaveText(/^100\s?%$/);
  await page.locator(`${VIEW} [role="menuitem"]`, { hasText: await page.evaluate(() => window.__app.t('editor.view.zoomIn')) }).click();
  await expect(reset.locator('.count-badge')).toHaveText(/^110\s?%$/);
  await reset.click();
});

test('Handy: Kopf-Knöpfe auf einer Zeile, Leisten im ⋯-Menü (Lesen und Bearbeiten)', async ({ page }) => {
  // Desktop-Chromium zieht die Scrollleiste ab: 375px hier = 360px auf dem Gerät.
  await page.setViewportSize({ width: 375, height: 740 });
  await fresh(page, 'UX Kopf');
  const label = (k) => page.evaluate((key) => window.__app.t(key), k);
  const heads = () => page.evaluate((sel) => [...document.querySelectorAll(`${sel} .icon-btn`)]
    .filter((b) => b.offsetParent).map((b) => Math.round(b.getBoundingClientRect().top)), ACTIONS);
  const openFromMenu = async (key, flag) => {
    await page.locator(`${ACTIONS} button[aria-haspopup="menu"]`).click();
    const item = page.locator(`${ACTIONS} [role="menuitemcheckbox"]`, { hasText: await label(key) });
    await expect(item).toBeInViewport({ ratio: 1 });
    await item.click();
    await expect.poll(() => page.evaluate((f) => window.__app[f], flag)).toBe(true);
  };

  for (const mode of ['edit', 'view']) {
    if (mode === 'view') {
      await page.evaluate(() => window.__app.cancelEdit());
      await expect.poll(() => page.evaluate(() => window.__app.editMode)).toBe(false);
      // Mit Kommentaren: der Fall mit den meisten Knöpfen im Kopf.
      await page.evaluate(() => { window.__app.pageCommentTotal = 2; window.__app.pageCommentCount = 2; });
    }
    await expect.poll(async () => (await heads()).length, { message: mode }).toBe(4);
    expect(new Set(await heads()).size, `${mode}: eine Zeile`).toBe(1);
    await openFromMenu('editor.btn.reference', 'showReferenceCard');
    await openFromMenu('editor.btn.chat', 'showChatCard');
  }
});

const caretColor = (page) => page.locator(EDIT_SEL).evaluate((el) => getComputedStyle(el).caretColor);
const HIDDEN_CARET = 'rgba(0, 0, 0, 0)';

test('Trennlinie angeklickt, gespeichert, neu bearbeitet: der Cursor ist sichtbar', async ({ page }) => {
  await fresh(page, 'UX Trennlinie');
  await page.evaluate((s) => {
    const el = document.querySelector(s);
    el.insertAdjacentHTML('beforeend', '<hr><p>Danach</p>');
    el.dispatchEvent(new InputEvent('input', { bubbles: true }));
  }, EDIT_SEL);
  await page.locator(`${EDIT_SEL} hr`).dispatchEvent('click');
  expect(await caretColor(page)).toBe(HIDDEN_CARET);
  await page.evaluate(() => window.__app.saveEdit());
  await expect.poll(() => page.evaluate(() => window.__app.editMode)).toBe(false);
  await page.evaluate(() => window.__app.startEdit());
  await expect(page.locator(EDIT_SEL)).toBeVisible();
  expect(await caretColor(page)).not.toBe(HIDDEN_CARET);
});

test('Trennlinie angeklickt, neuer Stand ersetzt sie: der Cursor ist sichtbar', async ({ page }) => {
  await fresh(page, 'UX Trennlinie Merge');
  const color = await page.evaluate(async (s) => {
    const { patchEditorHtml } = await import('/js/editor/notebook/edit/patch-html.js');
    const el = document.querySelector(s);
    el.innerHTML = '<p>a</p><hr><p>b</p>';
    el.querySelector('hr').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const before = getComputedStyle(el).caretColor;
    patchEditorHtml(el, '<p>a</p><hr><p>b</p>', '<p>a</p><p>b</p>');
    return [before, getComputedStyle(el).caretColor];
  }, EDIT_SEL);
  expect(color[0]).toBe(HIDDEN_CARET);
  expect(color[1]).not.toBe(HIDDEN_CARET);
});

for (const width of [1280, 375]) {
  test(`«⋯»-Menü per Tastatur (${width}px): Fokus auf dem ersten sichtbaren Eintrag`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await fresh(page, `UX Menü ${width}`);
    await page.locator(`${ACTIONS} button[aria-haspopup="menu"]`).focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate((s) => {
      const first = [...document.querySelectorAll(`${s} .context-menu-item`)].find((b) => b.getClientRects().length && !b.disabled);
      return !!first && first === document.activeElement;
    }, ACTIONS)).toBe(true);
  });
}

test('Strg+S zweimal schnell: speichert und schliesst den Bearbeiten-Modus, einmal bleibt offen', async ({ page }) => {
  const id = await fresh(page, 'UX Doppel-S');
  const editing = () => page.evaluate(() => window.__app.editMode);
  await typeAtEnd(page, ' Eins');
  await page.keyboard.press('Control+s');
  await expect(page.locator(INDICATOR)).toHaveClass(/save-indicator--saved/);
  await page.waitForTimeout(800);
  expect(await editing()).toBe(true);

  await typeAtEnd(page, ' Zwei');
  await page.keyboard.press('Control+s');
  await page.keyboard.press('Control+s');
  await expect.poll(editing).toBe(false);
  const html = await page.evaluate(async (pid) => {
    const { contentRepo } = await import('/js/repo/content.js');
    return (await contentRepo.loadPage(pid, { fresh: true })).html;
  }, id);
  expect(html).toContain('Eins Zwei');
});
