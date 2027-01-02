// «Mit nächstem Abschnitt zusammenführen» gegen die ECHTE App: Rechtsklick im
// Seitenbaum, Rückfrage, Server-Merge, Baum ohne den aufgenommenen Abschnitt.
// Hier statt im Harness, weil der Weg Root (Kontextmenü, tree-context-menu.js),
// Store (nav.pages als Nachbarschaft), Seitenbaum-Template und Server zusammen braucht.
// Legt zwei eigene Abschnitte am Ende des ersten Kapitels an — die Seed-
// Abschnitte teilen sich alle Specs.

const { test, expect } = require('./_helpers/warm-app');
const { attachConsoleGuard } = require('../e2e/_helpers/console-guard.js');
const { bootApp, selectSeededBook } = require('./_helpers/app.js');

test('Abschnitt per Rechtsklick mit dem nächsten zusammenführen', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  await selectSeededBook(page);

  const ids = await page.evaluate(async () => {
    const item = window.Alpine.store('nav').tree.find(i => i.type === 'chapter' && !i.solo && i.pages.length > 0);
    const stamp = Date.now();
    const mk = async (name, html) => {
      const r = await fetch('/content/pages', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chapter_id: Number(item.id), name, html }),
      });
      return (await r.json()).id;
    };
    const a = await mk(`Merge A ${stamp}`, '<p>Erster Teil.</p>');
    const b = await mk(`Merge B ${stamp}`, '<p>Zweiter Teil.</p>');
    await window.__app.loadPages({ fresh: true });
    const fresh = window.Alpine.store('nav').tree.find(i => String(i.id) === String(item.id));
    fresh.open = true;
    window.__confirms = [];
    window.__app.appConfirm = async (o) => { window.__confirms.push(o.message); return true; };
    return { a, b };
  });

  const rowA = page.locator(`.page-item[data-page-id="${ids.a}"]`);
  const rowB = page.locator(`.page-item[data-page-id="${ids.b}"]`);
  await expect(rowA).toBeVisible();
  await expect(rowB).toBeVisible();

  // Am letzten Abschnitt des Kapitels gibt es keinen Nachbarn — kein Eintrag.
  await rowB.click({ button: 'right' });
  await expect(page.locator('.pagetree-context-menu [role="menuitem"]', { hasText: 'Mit nächstem Abschnitt zusammenführen' })).toBeHidden();
  await page.keyboard.press('Escape');

  await rowA.click({ button: 'right' });
  await page.locator('.pagetree-context-menu [role="menuitem"]', { hasText: 'Mit nächstem Abschnitt zusammenführen' }).click();

  await expect(rowB).toHaveCount(0);
  await expect(rowA).toBeVisible();
  const state = await page.evaluate(async ({ a, b }) => {
    const pa = await (await fetch('/content/pages/' + a, { cache: 'no-store' })).json();
    const pb = await fetch('/content/pages/' + b, { cache: 'no-store' });
    return { html: pa.html, bStatus: pb.status, confirms: window.__confirms.length };
  }, ids);
  expect(state.confirms).toBe(1);
  expect(state.html).toMatch(/Erster Teil\..*Zweiter Teil\./s);
  expect(state.bStatus).toBe(404);
  // Umfang: A traegt danach den Umfang beider Teile, B hat keinen Eintrag mehr.
  const est = await page.evaluate(({ a, b }) => ({ a: window.__app.tokEsts?.[a], b: window.__app.tokEsts?.[b] }), ids);
  expect(est.b).toBeUndefined();
  expect(est.a?.chars).toBe('Erster Teil. Zweiter Teil.'.length);
  // Aufräumen: das Seed-Kapitel teilen sich alle Specs.
  await page.evaluate(async (id) => { await fetch('/content/pages/' + id, { method: 'DELETE' }); }, ids.a);
  guard.assertClean();
});

// Ungespeicherter Block im Bucheditor (auch ausgeblendet): der Server-Merge
// naehme die alte Fassung, der Block stuende danach als «anderswo gelöscht».
// Ausblenden speichert dirty-Bloecke (onHide); liegen bleibt ein Stand, der nur
// als Entwurf gesichert ist (offline) oder im Konflikt steht — hier offline.
test('Zusammenführen verweigert, solange der Bucheditor ungespeicherte Änderungen am Abschnitt hält', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  await selectSeededBook(page);

  const ids = await page.evaluate(async () => {
    const item = window.Alpine.store('nav').tree.find(i => i.type === 'chapter' && !i.solo && i.pages.length > 0);
    const stamp = Date.now();
    const mk = async (name, html) => {
      const r = await fetch('/content/pages', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chapter_id: Number(item.id), name, html }),
      });
      return (await r.json()).id;
    };
    const a = await mk(`Halt A ${stamp}`, '<p>Erster Teil.</p>');
    const b = await mk(`Halt B ${stamp}`, '<p>Zweiter Teil.</p>');
    await window.__app.loadPages({ fresh: true });
    window.__confirms = [];
    window.__app.appConfirm = async (o) => { window.__confirms.push(o.message); return true; };
    return { a, b, chapterId: item.id };
  });

  // Bucheditor laden, B als nur lokal gesichert markieren, Karte schliessen.
  await page.evaluate(() => window.__app.toggleBookEditorCard());
  const blockOf = (id) => window.Alpine.$data(document.querySelector('.card--bookeditor'))
    .blocks.find(x => x.kind === 'page' && x.pageId === id);
  await expect.poll(() => page.evaluate(`(${blockOf})(${ids.b}) != null`), { timeout: 15000 }).toBe(true);
  await page.evaluate(`(${blockOf})(${ids.b}).offline = true`);
  await page.evaluate(() => window.__app.toggleBookEditorCard());
  await page.evaluate((cid) => {
    const fresh = window.Alpine.store('nav').tree.find(i => String(i.id) === String(cid));
    fresh.open = true;
  }, ids.chapterId);

  const rowA = page.locator(`.page-item[data-page-id="${ids.a}"]`);
  await expect(rowA).toBeVisible();
  await rowA.click({ button: 'right' });
  await page.locator('.pagetree-context-menu [role="menuitem"]', { hasText: 'Mit nächstem Abschnitt zusammenführen' }).click();

  await expect.poll(() => page.evaluate(() => window.__app.status || ''), { timeout: 3000 })
    .toMatch(/Bearbeitung/);
  expect(await page.evaluate(() => window.__confirms.length)).toBe(0);
  await expect(page.locator(`.page-item[data-page-id="${ids.b}"]`)).toBeVisible();

  // Aufräumen: Markierung weg, damit der Bucheditor in Folge-Specs nicht hält.
  await page.evaluate(`(${blockOf})(${ids.b}).offline = false`);
  await page.evaluate(async ({ a, b }) => {
    for (const id of [a, b]) await fetch('/content/pages/' + id, { method: 'DELETE' });
  }, ids);
  guard.assertClean();
});
