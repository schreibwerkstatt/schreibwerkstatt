// Bucheditor: Block-Level-Merge bei Stale-Write (cards/book-editor/conflict.js).
// Ein anderes Gerät speichert denselben Abschnitt, während er im Bucheditor
// offen ist:
//  - anderer Absatz → still gemergt, beide Änderungen auf dem Server, kein
//    Banner, der Remote-Absatz steht im Block;
//  - derselbe Absatz → Auflösungs-Modal; «Beide behalten» übernimmt beide
//    Fassungen, der Rest bleibt gemergt.

const { test, expect } = require('./_helpers/warm-app');
const { bootSeededBook } = require('./_helpers/app');
const { card, data, settleActivation } = require('./_helpers/book-editor');

test.describe.configure({ mode: 'serial' });

const readPage = (page, id) => page.evaluate(
  async (pid) => (await fetch(`/content/pages/${pid}?__fresh=1`)).json(), id);

// Schreibt wie ein anderes Gerät (ohne Save-Kennung) gegen den aktuellen Stand.
const remoteWrite = (page, id, edit) => page.evaluate(async ([pid, src]) => {
  const cur = await (await fetch(`/content/pages/${pid}?__fresh=1`)).json();
  // eslint-disable-next-line no-new-func
  const html = new Function('h', `return (${src})(h);`)(cur.html);
  const r = await fetch(`/content/pages/${pid}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ html, expected_updated_at: cur.updated_at }),
  });
  return r.status;
}, [id, edit.toString()]);

// Eigenen Abschnitt mit drei Absätzen anlegen (Server vergibt die Block-IDs)
// und den Bucheditor öffnen. Eigener Abschnitt, weil andere Specs desselben
// Laufs den Inhalt des ersten Abschnitts erwarten; afterEach räumt ihn ab.
let createdPageId = null;
async function seedAndOpen(page, tag) {
  await bootSeededBook(page);
  const html = `<p>Eins ${tag}.</p><p>Zwei ${tag}.</p><p>Drei ${tag}.</p>`;
  const created = await page.evaluate(async ([h, name]) => {
    const r = await fetch('/content/pages', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book_id: window.Alpine.store('nav').selectedBookId, name, html: h }),
    });
    return { status: r.status, body: await r.json() };
  }, [html, `Merge ${tag}`]);
  expect(created.status).toBe(200);
  const pageId = created.body.id;
  createdPageId = pageId;
  await page.evaluate(() => window.__app.toggleBookEditorCard());
  const body = card(page).locator(`[data-book-editor-page="${pageId}"]`);
  await expect(body).toContainText(`Zwei ${tag}.`, { timeout: 15000 });
  return { pageId, body };
}

test.afterEach(async ({ page }) => {
  if (createdPageId == null) return;
  const id = createdPageId;
  createdPageId = null;
  await page.evaluate((pid) => fetch(`/content/pages/${pid}`, { method: 'DELETE' }), id).catch(() => {});
});

async function typeAtEndOfParagraph(page, body, n, text) {
  await body.click();
  await expect.poll(() => page.evaluate(() => document.activeElement?.classList?.contains('book-editor-page-body') === true)).toBe(true);
  await settleActivation(page);
  await body.locator('p').nth(n).click();
  await page.keyboard.press('End');
  await page.keyboard.type(text);
}

const blockState = (page, pageId) => data(page, (d, id) => {
  const b = d.blocks.find((x) => x.pageId === id);
  return { dirty: b.dirty, conflict: !!b.conflict, saving: b.saving, modal: d.conflictResolution?.pageId === id };
}, pageId);

test('anderer Absatz remote geändert: still gemergt, beide Änderungen gespeichert', async ({ page }) => {
  const { pageId, body } = await seedAndOpen(page, 'M1');
  // Block aktivieren, dann schreibt das «andere Gerät» Absatz drei.
  await typeAtEndOfParagraph(page, body, 0, ' lokal');
  expect(await remoteWrite(page, pageId, (h) => h.replace('Drei M1.', 'Drei M1 remote.'))).toBe(200);

  await data(page, (d) => d.saveAllDirty());
  await expect.poll(async () => (await blockState(page, pageId)).dirty, { timeout: 15000 }).toBe(false);
  const s = await blockState(page, pageId);
  expect(s.conflict).toBe(false);
  expect(s.modal).toBe(false);

  const server = (await readPage(page, pageId)).html;
  expect(server).toContain('Eins M1. lokal');
  expect(server).toContain('Drei M1 remote.');
  expect(server.match(/<p\b/g).length).toBe(3);
  // Der aktive Block zeigt den gemergten Stand, nicht die alte eigene Fassung.
  await expect(body).toContainText('Drei M1 remote.');
});

test('Undo nach stillem Merge nimmt nur die eigene Änderung zurück, die fremde bleibt', async ({ page }) => {
  const { pageId, body } = await seedAndOpen(page, 'M4');
  await typeAtEndOfParagraph(page, body, 0, ' lokal');
  expect(await remoteWrite(page, pageId, (h) => h.replace('Drei M4.', 'Drei M4 remote.'))).toBe(200);
  await data(page, (d) => d.saveAllDirty());
  await expect.poll(async () => (await blockState(page, pageId)).dirty, { timeout: 15000 }).toBe(false);
  await expect(body).toContainText('Drei M4 remote.');

  // Der Verlauf überlebt den Merge (gehoben, nicht verworfen) …
  expect(await data(page, (d) => d.bookEditorCanUndo())).toBe(true);
  await page.keyboard.press('Control+z');
  // … und das Undo nimmt nur « lokal» heraus, nie den Remote-Absatz.
  await expect(body).not.toContainText('Eins M4. lokal');
  await expect(body).toContainText('Eins M4.');
  await expect(body).toContainText('Drei M4 remote.');
  // Gespeichert wird das Undo regulär — ohne 409, ohne die fremde Änderung zu verlieren.
  await data(page, (d) => d.saveAllDirty());
  await expect.poll(async () => (await readPage(page, pageId)).html, { timeout: 15000 }).not.toContain('lokal');
  const server = (await readPage(page, pageId)).html;
  expect(server).toContain('Drei M4 remote.');
  expect((await blockState(page, pageId)).conflict).toBe(false);
});

test('derselbe Absatz remote geändert: Modal, «Beide behalten» übernimmt beide Fassungen', async ({ page }) => {
  const { pageId, body } = await seedAndOpen(page, 'M2');
  await typeAtEndOfParagraph(page, body, 1, ' lokal');
  // Beide Seiten fügen an derselben Stelle (Absatzende) ein: echte Überlappung,
  // die auch der Wort-Merge nicht auflöst.
  expect(await remoteWrite(page, pageId, (h) => h.replace('Zwei M2.', 'Zwei M2. remote').replace('Eins M2.', 'Eins M2 remote.'))).toBe(200);

  await data(page, (d) => d.saveAllDirty());
  const modal = card(page).locator('.conflict-overlay');
  await expect(modal).toBeVisible({ timeout: 15000 });
  await expect(modal.locator('.conflict-block')).toHaveCount(1);
  // Solange das Modal offen ist, bleibt der Server-Stand unverändert.
  expect((await readPage(page, pageId)).html).not.toContain('lokal');

  await modal.locator('.conflict-block__both').click();
  await modal.locator('.conflict-modal__actions .primary').click();
  await expect(modal).toBeHidden();
  await expect.poll(async () => (await blockState(page, pageId)).dirty, { timeout: 15000 }).toBe(false);
  expect((await blockState(page, pageId)).conflict).toBe(false);

  const server = (await readPage(page, pageId)).html;
  expect(server).toContain('Eins M2 remote.');
  expect(server).toContain('Zwei M2. lokal');
  expect(server).toContain('Zwei M2. remote');
  expect(server).toContain('Drei M2.');
  expect(server.match(/<p\b/g).length).toBe(4);
});

test('Modal abbrechen verwirft nichts: Banner bleibt, «Konflikt lösen …» öffnet es neu', async ({ page }) => {
  const { pageId, body } = await seedAndOpen(page, 'M3');
  await typeAtEndOfParagraph(page, body, 0, ' lokal');
  expect(await remoteWrite(page, pageId, (h) => h.replace('Eins M3.', 'Eins M3. remote'))).toBe(200);

  await data(page, (d) => d.saveAllDirty());
  const modal = card(page).locator('.conflict-overlay');
  await expect(modal).toBeVisible({ timeout: 15000 });
  await modal.locator('.conflict-modal__actions button:not(.primary)').click();
  await expect(modal).toBeHidden();
  const s = await blockState(page, pageId);
  expect(s.conflict).toBe(true);
  expect(s.dirty).toBe(true);
  await expect(body).toContainText('Eins M3. lokal');

  await card(page).locator('.book-editor-conflict:visible button.primary').click();
  await expect(modal).toBeVisible({ timeout: 15000 });
  // «Überall die andere»: Remote-Fassung des kollidierenden Absatzes.
  await modal.locator('.conflict-modal__bulk button').nth(1).click();
  await modal.locator('.conflict-modal__actions .primary').click();
  await expect.poll(async () => (await blockState(page, pageId)).dirty, { timeout: 15000 }).toBe(false);
  const server = (await readPage(page, pageId)).html;
  expect(server).toContain('Eins M3. remote');
  expect(server).not.toContain('lokal');
});

// ── Gleichzeitiges Bearbeiten (book-editor/remote.js, save.js, conflict.js) ──
// Schreibt wie ein anderes Gerät MIT Live-Meldung: Request ohne Tab-Kennung,
// fremde Device-ID — die Collab-Schicht meldet PAGE_REMOTE_CHANGED.
const OTHER_DEVICE = '0f0e0d0c-0b0a-4909-8807-060504030201';
async function streamOpen(page) {
  await expect.poll(() => page.evaluate(async () => {
    const { bookStreamOpen } = await import('/js/event-stream.js');
    return bookStreamOpen(window.Alpine.store('nav').selectedBookId);
  }), { timeout: 10000 }).toBe(true);
}
async function otherDevicePut(page, id, body) {
  const cur = await readPage(page, id);
  const data = { device_id: OTHER_DEVICE, expected_updated_at: cur.updated_at, ...body };
  if (typeof body.edit === 'function') { data.html = body.edit(cur.html); delete data.edit; }
  const res = await page.request.put(`/content/pages/${id}`, { data });
  return res.status();
}

test('Umbenennen anderswo, danach im Bucheditor getippt: der neue Name bleibt', async ({ page }) => {
  const { pageId, body } = await seedAndOpen(page, 'R1');
  await streamOpen(page);
  expect(await otherDevicePut(page, pageId, { name: 'Umbenannt R1' })).toBe(200);
  await typeAtEndOfParagraph(page, body, 0, ' lokal');
  await data(page, (d) => d.saveAllDirty());
  await expect.poll(async () => (await blockState(page, pageId)).dirty, { timeout: 15000 }).toBe(false);
  const server = await readPage(page, pageId);
  expect(server.html).toContain('Eins R1. lokal');
  expect(server.name).toBe('Umbenannt R1');
  await expect.poll(() => data(page, (d, id) => d.blocks.find((b) => b.pageId === id).name, pageId), { timeout: 8000 }).toBe('Umbenannt R1');
});

test('fremder Save in einem anderen Absatz erscheint sofort im ungespeicherten Block', async ({ page }) => {
  const { pageId, body } = await seedAndOpen(page, 'R2');
  await streamOpen(page);
  await typeAtEndOfParagraph(page, body, 0, ' lokal');
  // Autosave anhalten: gezeigt werden soll der Merge OHNE eigenen Save.
  await data(page, (d) => { d._autosave.clearAll(); d._autosave.schedule = () => {}; });
  expect(await otherDevicePut(page, pageId, { edit: (h) => h.replace('Drei R2.', 'Drei R2 remote.') })).toBe(200);
  await expect(body).toContainText('Drei R2 remote.', { timeout: 8000 });
  await expect(body).toContainText('Eins R2. lokal');
  const s = await blockState(page, pageId);
  expect(s.dirty).toBe(true);
  expect(s.conflict).toBe(false);
  expect((await readPage(page, pageId)).html).not.toContain('lokal');
});

test('Kollision mitten im Tippen: übrige Absätze werden trotzdem gespeichert, kein Modal', async ({ page }) => {
  const { pageId, body } = await seedAndOpen(page, 'R3');
  await typeAtEndOfParagraph(page, body, 1, ' lokal');
  await body.locator('p').nth(0).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' auch');
  // Überlappende Änderung (der Wort-Merge löst sie nicht auf).
  expect(await remoteWrite(page, pageId, (h) => h.replace('Zwei R3.', 'Zwei R3!'))).toBe(200);
  // Save während «getippt wird» (letzte Eingabe gerade eben).
  await data(page, (d) => { d._lastInputAt = Date.now(); return d.saveAllDirty(); });
  await expect.poll(async () => (await readPage(page, pageId)).html, { timeout: 15000 }).toContain('Eins R3. auch');
  const server = (await readPage(page, pageId)).html;
  expect(server).toContain('Zwei R3!');
  expect(server).not.toContain('Zwei R3. lokal');
  await expect(body).toContainText('Zwei R3. lokal');
  const s = await blockState(page, pageId);
  expect(s.conflict).toBe(true);
  expect(s.modal).toBe(false);
});
