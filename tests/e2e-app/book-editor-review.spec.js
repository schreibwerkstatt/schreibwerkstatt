// Bucheditor: Kapitelwahl und Lesefortschritt gegen die ECHTE App — Sichtbarkeit
// der Zeilen, Merken über ein Neuladen, Sprung aus der Suche, Markieren samt
// Speichern (Server stempelt die Stufe auf den gespeicherten Text).

const { test, expect } = require('./_helpers/warm-app');
const { card, data, openBookEditor, typeInFirstBlock } = require('./_helpers/book-editor');

const CH = [{ id: 9001, name: 'Der Vater', parentId: null }, { id: 9003, name: 'Der Künstler', parentId: null }];

// Echte Abschnitte des Seed-Buchs, auf zwei Kapitel verteilt (nur die Anzeige:
// Speichern und Stufe laufen gegen den echten Server).
async function open(page) {
  await page.unroute(/\/book-editor\/\d+\/contents/);
  await page.route(/\/book-editor\/\d+\/contents/, async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    json.chapters = CH;
    const last = json.pages.length - 1;
    json.pages = json.pages.map((p, i) => {
      const c = CH[i === last ? 1 : 0];
      return { ...p, chapterId: c.id, chapterName: c.name, html: i === last ? p.html + '<p>Zebrastreifen</p>' : p.html };
    });
    await route.fulfill({ response: res, json });
  });
  await openBookEditor(page);
}

const visiblePages = (page) => card(page).locator('.book-editor-page-body:visible').count();

// Die Liste schliesst bei jedem Scroll — direkt nach dem Öffnen der Karte läuft
// noch deren eigener. Darum öffnen, bis sie steht.
async function choose(page, name) {
  const box = card(page).locator('.book-editor-scope__chapter');
  await expect(async () => {
    if (!await box.locator('.combobox-option').count()) await box.locator('.combobox-trigger').click();
    await box.locator('.combobox-option', { hasText: name }).click({ timeout: 1000 });
  }).toPass({ timeout: 15000 });
}

test('Kapitel wählen, Suche springt hinaus, Wahl übersteht ein Neuladen', async ({ page }) => {
  await open(page);
  const all = await visiblePages(page);
  expect(all).toBeGreaterThan(1);
  await choose(page, 'Der Vater');
  await expect.poll(() => visiblePages(page)).toBe(all - 1);
  await expect(card(page).locator('.book-editor-chapter-name:visible')).toHaveText(['Der Vater']);

  await card(page).locator('[data-hotkey="find"]').click();
  await card(page).locator('.book-editor-find-input').first().fill('Zebrastreifen');
  await expect.poll(() => data(page, (d) => d.findMatches.length)).toBe(1);
  await expect.poll(() => visiblePages(page)).toBe(all - 1);
  await card(page).locator('.book-editor-find-input').first().press('Enter');
  await expect(card(page).locator('.book-editor-chapter-name:visible')).toHaveText(['Der Künstler']);
  await expect(card(page).getByText('Zebrastreifen')).toBeInViewport();

  await open(page);
  await expect(card(page).locator('.book-editor-chapter-name:visible')).toHaveText(['Der Vater']);
});

test('Tippen und gleich markieren: gespeichert, gezählt, nicht «seither bearbeitet»', async ({ page }) => {
  await open(page);
  await choose(page, 'Ganzes Buch');
  // Die Specs teilen die DB: eine höhere Stufe aus einer anderen Spec bliebe stehen.
  await page.evaluate(async () => {
    const nav = window.Alpine.store('nav');
    for (const p of nav.pages) {
      const r = await fetch('/redaktion/page/' + p.id, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: null }),
      });
      if (!r.ok) throw new Error(`Stand von ${p.id}: ${r.status}`);
    }
    await window.__app.refreshPageStatus(nav.selectedBookId);
  });
  const goal = card(page).locator('.book-editor-scope__goal');
  const before = await data(page, (d) => d.reviewProgress().done);
  await typeInFirstBlock(page, ' Nachtrag');
  const id = await data(page, (d) => d.activePageId);
  await card(page).locator('.book-editor-review-mark:visible').first().click();
  await expect.poll(() => data(page, (d) => d.reviewProgress().done)).toBe(before + 1);
  await expect(goal).toContainText(String(before + 1));
  const server = await page.evaluate(async (pid) => {
    const book = window.Alpine.store('nav').selectedBookId;
    return (await (await fetch('/redaktion/' + book)).json()).pages[pid];
  }, id);
  expect(server).toMatchObject({ status: 'redigiert', stale: false });

  // Neue Runde: alles wieder offen, die Stufe am Server bleibt; Beenden zählt wieder.
  await goal.click();
  await card(page).getByRole('menuitem', { name: 'Neue Runde beginnen' }).click();
  await page.locator('dialog[open], [role="dialog"]:visible, [role="alertdialog"]:visible').getByRole('button', { name: 'Abbrechen' }).click();
  await expect(goal).toContainText('Neue Runde, redigiert: 0 von');
  await goal.click();
  await card(page).getByRole('menuitem', { name: 'Runde beenden' }).click();
  await expect(goal).toHaveText(new RegExp(`^redigiert: ${before + 1} von`));
});
