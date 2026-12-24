// Blog-Sync-Dialoge (partials/sync-dialogs.html) gegen die ECHTE App.
//
// Warum hier: beide Dialoge haengen am Root und werden lazy geladen; frueher
// lag der Konflikt-Diff in der Buchorganizer-Karte und blieb unsichtbar, wenn er
// bei geschlossenem Organizer (aus dem Notebook-Editor) aufging. Das sieht nur
// die gebootete App mit vollem CSS und echtem Template-Baum.
// Server-Seite des Blogs (/links, /remote) per page.route: geprueft wird das
// Frontend, nicht WordPress.

const { test, expect } = require('@playwright/test');
const { attachConsoleGuard } = require('../e2e/_helpers/console-guard.js');
const { bootApp, selectSeededBook } = require('./_helpers/app.js');

async function connectFakeBlog(page, { linked = true, conflict = false, pushedAt = null, remoteHtml = '<p>Alter Satz im Blog.</p>' } = {}) {
  const { bookId, pageId } = await page.evaluate(() => ({
    bookId: Alpine.store('nav').selectedBookId,
    pageId: (Alpine.store('nav').pages || [])[0]?.id,
  }));
  expect(pageId).toBeTruthy();
  const past = '2020-01-01T00:00:00.000Z';
  const future = '2999-01-01T00:00:00.000Z';
  await page.route(`**/blog/${bookId}/links`, route => route.fulfill({
    json: {
      connected: true, baseUrl: 'https://wp.example',
      links: linked ? [{
        page_id: pageId, blog_id: 1, wp_post_id: 77, wp_status: 'draft',
        last_pulled_at: past, last_pushed_at: pushedAt || past,
        conflict_state: conflict ? 'detected' : null, locked_blocks: null,
      }] : [],
    },
  }));
  await page.route(`**/blog/${bookId}/pages/${pageId}/remote`, route => route.fulfill({
    json: { remoteId: 77, title: 'Im Blog', html: remoteHtml, modifiedAt: future },
  }));
  await page.evaluate(() => window.__blogCard.loadLinks());
  await page.waitForFunction(() => window.__blogCard?.connected === true);
  return { bookId, pageId };
}

test('Push-Dialog: Vorschau gegen den Blog, Status, Veroeffentlichen/Planen; Esc schliesst', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  await selectSeededBook(page);
  const { pageId } = await connectFakeBlog(page);

  await page.evaluate((id) => window.__blogCard.push(id), pageId);
  const dlg = page.locator('dialog.sync-push-dialog').first();
  await expect(dlg).toBeVisible();
  await expect(dlg.locator('.badge--remote-draft')).toBeVisible();
  // Diff: der Blogstand steht als entfernt (del) im Wort-Diff.
  await expect(dlg.locator('.sync-push-diff del, .sync-push-diff .diff-del').first()).toBeVisible();
  await expect(dlg.getByRole('button', { name: /veröffentlichen|publish/i })).toBeVisible();
  await expect(dlg.locator('input[type="datetime-local"]')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(dlg).toBeHidden();
  expect(await page.evaluate(() => window.__blogCard.pushDialog)).toBeNull();
  guard.assertClean();
});

// Der Abschnitt in `nav.pages` kann einen alten `updated_at` tragen (Baum im
// Hintergrund ersetzt, danach im Editor gespeichert): das Listing hält den
// Beitrag dann für synchron. Der Dialog darf darauf nicht bauen — sonst bot er
// nur «Pushen und veröffentlichen» an, und ein zweiter Push ging live.
test('Push-Dialog: veralteter Listing-Stand, Text weicht ab → «Entwurf aktualisieren» bleibt', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  await selectSeededBook(page);
  const { pageId } = await connectFakeBlog(page, { pushedAt: '2999-01-01T00:00:00.000Z' });
  expect(await page.evaluate((id) => {
    const p = Alpine.store('nav').pages.find(x => x.id === id);
    return window.__blogCard.statusFor(p);
  }, pageId)).toBe('synced');

  await page.evaluate((id) => window.__blogCard.push(id), pageId);
  const dlg = page.locator('dialog.sync-push-dialog').first();
  await expect(dlg).toBeVisible();
  const update = dlg.getByRole('button', { name: /entwurf aktualisieren|update draft/i });
  await expect(update).toBeEnabled();
  // Der hervorgehobene Knopf ist das Aktualisieren, nie das Veröffentlichen.
  await expect(dlg.locator('.confirm-dialog-btn--primary')).toHaveText(/entwurf aktualisieren|update draft/i);
  guard.assertClean();
});

test('Push-Dialog: nichts zu pushen → Aktualisieren gesperrt, Veröffentlichen nicht hervorgehoben', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  await selectSeededBook(page);
  const localHtml = await page.evaluate(async () => {
    const id = (Alpine.store('nav').pages || [])[0]?.id;
    const { contentRepo } = await import('/js/repo/content.js');
    const p = await contentRepo.loadPage(id, { fresh: true });
    return p.html || p.body_html || '';
  });
  const { pageId } = await connectFakeBlog(page, { pushedAt: '2999-01-01T00:00:00.000Z', remoteHtml: localHtml });

  await page.evaluate((id) => window.__blogCard.push(id), pageId);
  const dlg = page.locator('dialog.sync-push-dialog').first();
  await expect(dlg).toBeVisible();
  await expect(dlg.getByText(/gleich wie im Blog|matches the blog/i)).toBeVisible();
  const primary = dlg.locator('.confirm-dialog-btn--primary');
  await expect(primary).toHaveText(/entwurf aktualisieren|update draft/i);
  await expect(primary).toBeDisabled();
  await expect(dlg.getByRole('button', { name: /pushen und veröffentlichen|push and publish/i })).toBeEnabled();
  guard.assertClean();
});

test('Konflikt-Diff geht auch bei geschlossenem Buchorganizer auf', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  await selectSeededBook(page);
  const { pageId } = await connectFakeBlog(page, { conflict: true });
  expect(await page.evaluate(() => !!window.__app.showBookOrganizerCard)).toBe(false);

  await page.evaluate((id) => window.__blogCard.openConflict(id), pageId);
  const dlg = page.locator('dialog.sync-conflict-dialog').first();
  await expect(dlg).toBeVisible();
  await expect(dlg.locator('.sync-conflict-content').nth(1)).toContainText('Alter Satz im Blog.');
  await dlg.getByRole('button', { name: /abbrechen|cancel/i }).click();
  await expect(dlg).toBeHidden();
  guard.assertClean();
});

test('Konflikt lösen schickt den Stand des Diffs mit; veraltet → Diff neu laden, Dialog bleibt', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  await selectSeededBook(page);
  const { bookId, pageId } = await connectFakeBlog(page, { conflict: true });
  let stamp = 'S1';
  let html = '<p>Alter Satz im Blog.</p>';
  await page.route(`**/blog/${bookId}/pages/${pageId}/remote`, route => route.fulfill({
    json: { remoteId: 77, title: 'Im Blog', html, modifiedAt: '2999-01-01T00:00:00.000Z', remoteStamp: stamp, pageUpdatedAt: 'P1' },
  }));
  const bodies = [];
  await page.route(`**/blog/${bookId}/pages/${pageId}/resolve`, (route) => {
    bodies.push(route.request().postDataJSON());
    if (bodies.length === 1) {
      // Drüben hat jemand geschrieben, seit der Diff geladen wurde.
      stamp = 'S2';
      html = '<p>Neuer Satz im Blog.</p>';
      return route.fulfill({ status: 409, json: { error_code: 'BLOG_RESOLVE_STALE' } });
    }
    return route.fulfill({ json: { ok: true, resolve: 'app' } });
  });

  await page.evaluate((id) => window.__blogCard.openConflict(id), pageId);
  const dlg = page.locator('dialog.sync-conflict-dialog').first();
  await expect(dlg.locator('.sync-conflict-content').nth(1)).toContainText('Alter Satz im Blog.');

  await page.evaluate(() => window.__blogCard.resolveConflict('app'));
  expect(bodies[0].resolve).toBe('app');
  expect(bodies[0].seen_remote_stamp).toBe('S1');
  expect(bodies[0].expected_updated_at).toBeTruthy();
  await expect(dlg).toBeVisible();
  await expect(dlg.locator('.sync-conflict-content').nth(1)).toContainText('Neuer Satz im Blog.');
  expect(await page.evaluate(() => window.__app.$store.jobs.jobToast?.message || ''))
    .toMatch(/geändert|changed/i);

  await page.evaluate(() => window.__blogCard.resolveConflict('app'));
  expect(bodies[1].seen_remote_stamp).toBe('S2');
  await expect(dlg).toBeHidden();
  guard.assertClean();
});
