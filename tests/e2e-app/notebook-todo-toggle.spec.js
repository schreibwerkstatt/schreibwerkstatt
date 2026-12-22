// Haken setzen in Checkbox-Listen des NOTEBOOK-Editors, gegen die ECHTE App.
//
// WARUM DIESE SCHICHT: der Haken hängt am nativen Klick auf ein `<input>` im
// contenteditable (dort schluckt der Browser den Toggle), an der Undo-Historie
// des Notebooks, am globalen Strg+Enter («Lektorat starten») in index.html und
// am echten Save-Pfad mit `updated_at`. Nur die gebootete App hat alles davon.
//
// Geprüft:
//   1. Klick im Edit-Modus setzt das `checked`-ATTRIBUT und ist ein eigener
//      Undo-Schritt (toolbar/todo-toggle.js) — Cmd+Z nimmt nur den Haken
//      zurück, nicht das Getippte davor.
//   2. Cmd/Strg+Umschalt+Enter schaltet die Zeile am Caret (bzw. alle Zeilen
//      einer Auswahl), ohne weichen Umbruch und ohne Lektorat-Start;
//      ausserhalb einer Checkbox-Zeile bleibt es der weiche Umbruch.
//   3. «Bearbeiten» mitten im Speichern eines Hakens aus der Leseansicht
//      wartet den Save ab — sonst nähme der nächste Editor-Save den Haken
//      still zurück (edit/lifecycle.js#startEdit, book/page-view.js#_todoIdle).

const { test, expect } = require('../e2e/_helpers/fixtures');
const { EDIT_SEL, enterNotebookEdit, seedCaret, selectRange, readHtml } = require('./_helpers/notebook');

const VIEW_BOX_SEL = '#editor-card .page-view-wrap .page-content-view ul.todo > li.todo-item > input[type="checkbox"]';
const item = (t, checked = false) =>
  `<li class="todo-item"><input type="checkbox"${checked ? ' checked=""' : ''}><span class="todo-text">${t}</span></li>`;
const LIST = `<p>Vorher</p><ul class="todo">${item('Erstens')}${item('Zweitens')}</ul><p>Nachher</p>`;

const editFlags = (page) => page.evaluate((s) =>
  [...document.querySelectorAll(`${s} ul.todo > li > input[type=checkbox]`)].map((b) => b.hasAttribute('checked')), EDIT_SEL);

const savedFlags = (page) => page.evaluate(() => {
  const el = document.createElement('div');
  el.innerHTML = window.__app.originalHtml || '';
  return [...el.querySelectorAll('ul.todo > li.todo-item > input[type="checkbox"]')].map((b) => b.hasAttribute('checked'));
});

let freshPageId = null;

test.afterEach(async ({ page }) => {
  await page.unroute('**/content/pages/*').catch(() => {});
  if (freshPageId == null) return;
  const id = freshPageId;
  freshPageId = null;
  await page.evaluate(async (pid) => {
    window.__app.editDirty = false;
    if (window.__app.editMode) await window.__app.cancelEdit();
    await window.__app.deletePageById(pid, { confirm: false });
  }, id).catch(() => {});
});

test.describe('Notebook — Haken im Edit-Modus', () => {
  test('Klick setzt das Attribut und ist ein eigener Undo-Schritt', async ({ page }) => {
    await enterNotebookEdit(page);
    await seedCaret(page, LIST, '.todo-text', 'end');
    // Seed als Undo-Basis, sonst ginge Cmd+Z bis zum Abschnitt vor dem Seed.
    await page.evaluate(() => window.__app._historyPushNow());
    await page.keyboard.type('abc');
    await page.locator(`${EDIT_SEL} ul.todo input[type=checkbox]`).first().click();
    expect(await editFlags(page)).toEqual([true, false]);
    expect(await page.evaluate(() => window.__app.editDirty)).toBe(true);

    await page.keyboard.press('ControlOrMeta+z');
    expect(await editFlags(page)).toEqual([false, false]);
    expect(await readHtml(page)).toContain('Erstensabc');
  });

  test('Cmd/Strg+Umschalt+Enter schaltet die Zeile am Caret, sonst nichts', async ({ page }) => {
    await enterNotebookEdit(page);
    await seedCaret(page, LIST, '.todo-text', 3);
    await page.keyboard.press('ControlOrMeta+Shift+Enter');
    expect(await editFlags(page)).toEqual([true, false]);
    expect(await readHtml(page)).toBe(LIST.replace('<input type="checkbox"><span class="todo-text">Erstens',
      '<input type="checkbox" checked=""><span class="todo-text">Erstens'));
    expect(await page.evaluate(() => window.__app.checkLoading)).toBeFalsy();

    await page.keyboard.press('ControlOrMeta+Shift+Enter');
    expect(await editFlags(page)).toEqual([false, false]);
  });

  test('Kürzel über eine Auswahl: offene Zeile da → alle abhaken, sonst alle öffnen', async ({ page }) => {
    await enterNotebookEdit(page);
    await seedCaret(page, `<p>Vorher</p><ul class="todo">${item('Erstens', true)}${item('Zweitens')}</ul>`, '.todo-text', 'start');
    await selectRange(page, 'li:nth-child(1) .todo-text', 2, 'li:nth-child(2) .todo-text', 3);
    await page.keyboard.press('ControlOrMeta+Shift+Enter');
    expect(await editFlags(page)).toEqual([true, true]);
    await page.keyboard.press('ControlOrMeta+Shift+Enter');
    expect(await editFlags(page)).toEqual([false, false]);
  });

  test('ausserhalb einer Checkbox-Zeile bleibt das Kürzel der weiche Umbruch', async ({ page }) => {
    await enterNotebookEdit(page);
    await seedCaret(page, '<p>Vorher</p><p>Nachher</p>', 'p', 3);
    // Meta statt Control: Strg+Umschalt+Enter startet ausserhalb einer
    // Checkliste über das globale `@keydown.ctrl.enter` das Lektorat, und das
    // speichert den geteilten Seed-Abschnitt. Der Handler nimmt beide Tasten.
    await page.keyboard.press('Meta+Shift+Enter');
    expect(await readHtml(page)).toBe('<p>Vor<br>her</p><p>Nachher</p>');
  });
});

test.describe('Notebook — Haken aus der Leseansicht vs. Bearbeiten', () => {
  test('«Bearbeiten» während des Haken-Saves verliert den Haken nicht', async ({ page }) => {
    await enterNotebookEdit(page, { freshPage: 'Haken-Wettlauf', onCreated: (id) => { freshPageId = id; } });
    await page.evaluate(({ s, html }) => {
      document.querySelector(s).innerHTML = html;
      window.__app._markEditDirty();
    }, { s: EDIT_SEL, html: `<ul class="todo">${item('Aufgabe')}</ul><p>Text</p>` });
    await page.evaluate(async () => { await window.__app.saveEdit(); });
    await page.waitForFunction(() => window.__app.editMode === false, null, { timeout: 15000 });
    await page.waitForSelector(VIEW_BOX_SEL, { timeout: 15000 });

    // PUT des Hakens verzögern, damit «Bearbeiten» sicher in ihn fällt.
    await page.route('**/content/pages/*', async (route) => {
      if (route.request().method() === 'PUT') await new Promise((r) => setTimeout(r, 800));
      await route.continue();
    });
    await page.locator(VIEW_BOX_SEL).first().click();
    await page.evaluate(() => window.__app.startEdit());
    await page.waitForFunction(() => window.__app.editMode === true, null, { timeout: 15000 });
    await page.unroute('**/content/pages/*');

    // Der Editor muss den Stand MIT Haken zeigen …
    expect(await editFlags(page)).toEqual([true]);
    // … und ein Save daraus nimmt ihn nicht zurück.
    await seedCaret(page, await page.evaluate((s) => document.querySelector(s).innerHTML, EDIT_SEL), 'p', 'end');
    await page.keyboard.type(' mehr');
    await page.evaluate(async () => { await window.__app.saveEdit(); });
    await page.waitForFunction(() => window.__app.editMode === false, null, { timeout: 15000 });
    expect(await savedFlags(page)).toEqual([true]);
  });
});
