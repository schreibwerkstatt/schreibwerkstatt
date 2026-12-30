// Find-Leiste (Notebook-Editor) vs. Leiste neben dem Editor: die Leiste ist
// position:fixed und an die Editor-Karte gekoppelt. Oeffnet eine Leiste
// (Abschnitts-Chat, Ideen), schrumpft die Editor-Karte — die Find-Leiste muss
// mitwandern, sonst steht sie ueber dem Panel. Beim Schliessen muss sie
// zurueckwandern.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

// Rechte Kante der Find-Leiste und der Editor-Karte.
async function geo(page) {
  return page.evaluate(() => {
    const find = document.querySelector('.edit-find');
    const card = document.querySelector('#editor-card');
    if (!find || !card) return null;
    const f = find.getBoundingClientRect();
    const c = card.getBoundingClientRect();
    return { findRight: f.right, cardRight: c.right };
  });
}

// Klebt die Find-Leiste an der rechten Kante der Editor-Karte (12px Abstand)?
async function anchored(page) {
  return page.evaluate(() => {
    const find = document.querySelector('.edit-find');
    const card = document.querySelector('#editor-card');
    if (!find || !card) return false;
    const f = find.getBoundingClientRect();
    const c = card.getBoundingClientRect();
    return Math.abs((c.right - 12) - f.right) < 1.5;
  });
}

// Editor im Edit-Modus oeffnen (die Find-Leiste existiert nur dort).
async function openEditor(page) {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async () => { await window.__app.selectPage(window.Alpine.store('nav').pages[0]); });
  await page.waitForFunction(() => window.__app.showEditorCard === true, null, { timeout: 15000 });
  await page.evaluate(() => window.__app.startEdit());
  await page.waitForSelector('#editor-card .page-content-view--editing', { timeout: 15000 });
}

test('Find-Leiste wandert mit der Editor-Karte, wenn eine Leiste aufgeht', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 800 });
  await openEditor(page);

  await page.keyboard.press('Control+F');
  await expect(page.locator('.edit-find')).toBeVisible();

  const before = await geo(page);
  expect(await anchored(page), 'Find-Leiste klebt nicht an der Editor-Karte').toBe(true);

  // Abschnitts-Chat geht auf: die Editor-Karte wird schmaler.
  await page.evaluate(() => window.__app.toggleChatCard());
  await expect(page.locator('#chat-card')).toBeVisible();
  await expect.poll(async () => (await geo(page)).cardRight).toBeLessThan(before.cardRight);
  await expect.poll(() => anchored(page), { message: 'Find-Leiste zieht nicht nach' }).toBe(true);

  // Chat schliessen: die Find-Leiste muss zurueckwandern.
  await page.evaluate(() => window.__app.toggleChatCard());
  await expect(page.locator('#chat-card')).toBeHidden();
  await expect.poll(async () => (await geo(page)).cardRight).toBeCloseTo(before.cardRight, 0);
  await expect.poll(() => anchored(page), { message: 'Find-Leiste kommt nicht zurueck' }).toBe(true);
});

test('Find-Leiste wandert auch mit der Ideen-Karte mit', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 800 });
  await openEditor(page);

  await page.keyboard.press('Control+F');
  await expect(page.locator('.edit-find')).toBeVisible();
  const before = await geo(page);

  await page.evaluate(() => window.__app.toggleIdeenCard());
  await expect(page.locator('#ideen-card')).toBeVisible();
  await expect.poll(async () => (await geo(page)).cardRight).toBeLessThan(before.cardRight);
  await expect.poll(() => anchored(page), { message: 'Find-Leiste zieht nicht nach' }).toBe(true);

  await page.evaluate(() => window.__app.toggleIdeenCard());
  await expect(page.locator('#ideen-card')).toBeHidden();
  await expect.poll(async () => (await geo(page)).cardRight).toBeCloseTo(before.cardRight, 0);
  await expect.poll(() => anchored(page), { message: 'Find-Leiste kommt nicht zurueck' }).toBe(true);
});

test('Ersetzen springt zum nächsten Treffer, nicht an den Anfang', async ({ page }) => {
  await openEditor(page);
  // Andere Specs desselben Shards bearbeiten den Seed-Abschnitt. Für die
  // Treffernavigation einen eigenen, bekannten Text setzen statt ihn zu erwarten.
  await page.locator('#editor-card .page-content-view--editing').fill('e e e e e e e');
  await page.keyboard.press('Control+F');
  await expect(page.locator('.edit-find')).toBeVisible();
  const data = () => page.evaluate(() => {
    const d = window.Alpine.$data(document.querySelector('.edit-find'));
    return { n: d.findMatches.length, i: d.findIndex };
  });

  await page.locator('.edit-find-input').first().fill('e');
  await expect.poll(async () => (await data()).n, { timeout: 5000 }).toBeGreaterThan(4);
  await page.evaluate(() => window.Alpine.$data(document.querySelector('.edit-find'))._selectFindMatch(2));
  const before = await data();

  // Ersatz enthält den Suchbegriff: der eingefügte Text darf nicht der nächste
  // Treffer sein — weiter geht es beim alten Treffer 3, jetzt auf Index 5.
  await page.locator('.edit-find-input--replace').fill('EEE');
  await page.locator('.edit-find .find-btn--text').nth(0).click();
  await expect.poll(async () => (await data()).n, { timeout: 5000 }).toBe(before.n + 2);
  expect((await data()).i).toBe(5);
});

// Langer Abschnitt, User steht unten, der erste Treffer steht in der ersten
// Zeile eines Absatzes, der höher ist als die Editor-Box. Zentriert wird der
// Treffer selbst, nicht sein Absatz — sonst landet er über der Oberkante.
// Im Edit-Modus scrollt das contenteditable selbst, nicht das Fenster.
test('Erster Treffer oben in langem Absatz wird sichtbar gescrollt', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 800 });
  await openEditor(page);
  await page.evaluate(() => {
    const el = document.querySelector('#editor-card .page-content-view--editing');
    const long = 'Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor. '.repeat(36);
    let h = '';
    for (let i = 0; i < 6; i++) h += '<p>Kurz.</p>';
    h += '<p>ZIELWORT am Anfang. ' + long + '</p>';
    for (let i = 0; i < 30; i++) h += '<p>' + long + '</p>';
    el.innerHTML = h;
    el.scrollTop = el.scrollHeight;
  });

  await page.keyboard.press('Control+F');
  await page.locator('.edit-find-input').first().fill('ZIELWORT');

  const visible = () => page.evaluate(() => {
    const d = window.Alpine.$data(document.querySelector('.edit-find'));
    const m = d.findMatches[d.findIndex];
    if (!m) return false;
    const r = document.createRange();
    r.setStart(m.startNode, m.startOffset);
    r.setEnd(m.endNode, m.endOffset);
    const t = r.getBoundingClientRect();
    const box = document.querySelector('#editor-card .page-content-view--editing').getBoundingClientRect();
    return t.top >= box.top && t.bottom <= box.bottom && t.top >= 0 && t.bottom <= window.innerHeight;
  });
  await expect.poll(visible, { timeout: 5000, message: 'Treffer liegt ausserhalb des sichtbaren Bereichs' }).toBe(true);
});

test('Ctrl+F in der Leseansicht: eigene Leiste, nur Suchen, kein Ersetzen', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async () => { await window.__app.selectPage(window.Alpine.store('nav').pages[0]); });
  const view = page.locator('#editor-card .page-content-view:not(.page-content-view--editing)');
  await expect(view).toBeVisible({ timeout: 15000 });
  const word = await view.evaluate((el) => el.textContent.match(/\p{L}{4,}/u)[0]);

  await page.evaluate(() => {
    window.addEventListener('keydown', (e) => { if (e.key === 'f') window.__findPrevented = e.defaultPrevented; });
  });
  await page.keyboard.press('Control+f');
  const input = page.locator('.edit-find .edit-find-input').first();
  await expect(input).toBeFocused();
  expect(await page.evaluate(() => window.__findPrevented)).toBe(true);
  await expect(page.locator('.edit-find-input--replace')).toBeHidden();

  const data = (key) => page.evaluate((k) => {
    const v = window.Alpine.$data(document.querySelector('[x-data="editorFindCard"]'))[k];
    return Array.isArray(v) ? v.length : v;
  }, key);
  await input.fill(word);
  await expect.poll(() => data('findMatches')).toBeGreaterThan(0);
  await page.keyboard.press('Enter');
  await expect(input).toBeFocused();

  // In den Edit-Modus: die Leiste bleibt, sucht im Schreibfeld und kann ersetzen.
  await page.evaluate(() => window.__app.startEdit());
  await expect(page.locator('.edit-find-input--replace')).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const d = window.Alpine.$data(document.querySelector('[x-data="editorFindCard"]'));
    return !!d.findMatches[0]?.startNode?.parentElement?.closest('.page-content-view--editing');
  })).toBe(true);

  // Zurück in die Leseansicht, Esc schliesst.
  await page.evaluate(() => window.__app.cancelEdit());
  await expect(page.locator('.edit-find-input--replace')).toBeHidden();
  await input.focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('.edit-find')).toBeHidden();
  expect(await data('findOpen')).toBe(false);
});

test('Suche der Leseansicht schliesst mit dem Abschnitt', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async () => { await window.__app.selectPage(window.Alpine.store('nav').pages[0]); });
  await expect(page.locator('#editor-card .page-content-view:not(.page-content-view--editing)')).toBeVisible({ timeout: 15000 });
  await page.keyboard.press('Control+f');
  await expect(page.locator('.edit-find')).toBeVisible();
  await page.evaluate(() => window.__app.toggleBookOverviewCard());
  await expect(page.locator('.edit-find')).toBeHidden();
  await expect.poll(() => page.evaluate(() =>
    window.Alpine.$data(document.querySelector('[x-data="editorFindCard"]')).findOpen)).toBe(false);
});

// Das Bild des Diagramms kommt nach dem Text: danach ist der Quelltext ausgeblendet
// und zählt nicht mehr als Treffer.
test('Suche der Leseansicht sucht nach dem Zeichnen der Diagramme neu', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async () => { await window.__app.selectPage(window.Alpine.store('nav').pages[0]); });
  const view = page.locator('#editor-card .page-content-view:not(.page-content-view--editing)');
  await expect(view).toBeVisible({ timeout: 15000 });
  await view.evaluate((el) => {
    el.insertAdjacentHTML('beforeend', '<p>Zwergkoenig eins</p><pre class="mermaid">graph TD; A[Zwergkoenig]</pre><p>Zwergkoenig zwei</p>');
  });
  await page.keyboard.press('Control+f');
  await expect(page.locator('.edit-find')).toHaveAttribute('aria-label', await page.evaluate(() => window.__app.t('find.titleRead')));
  await page.locator('.edit-find .edit-find-input').first().fill('Zwergkoenig');
  const state = () => page.evaluate(() => {
    const d = window.Alpine.$data(document.querySelector('[x-data="editorFindCard"]'));
    return [d.findMatches.length, d.findIndex];
  });
  await expect.poll(state).toEqual([3, 0]);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect.poll(state).toEqual([3, 2]);
  await view.evaluate((el) => {
    const pre = el.querySelector('pre.mermaid');
    pre.classList.add('mermaid--rendered');
    document.dispatchEvent(new CustomEvent('diagrams-drawn'));
  });
  await expect.poll(state).toEqual([2, 1]);
});
