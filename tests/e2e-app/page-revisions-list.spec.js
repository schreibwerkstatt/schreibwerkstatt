// Revisionsliste gegen die ECHTE App: zwei echte Saves (Text, dann nur
// Formatierung) erzeugen zwei Revisionen, die Liste buendelt sie zu einer
// Sitzung, der Viewer vergleicht in beide Richtungen, Anheften + Name landen
// im Abschnitt «Angeheftet», und Wiederherstellen ist im Edit-Modus gesperrt.
//
// WARUM DIESE SCHICHT: Liste, Zeile und Viewer sind String-Includes in einem
// Template mit verschachteltem collapsible/combobox-Scope — verschluckte
// Alpine-Expression-Fehler und falsch aufgeloeste Scope-Variablen sieht nur
// die gebootete App.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

// Eigener, frischer Abschnitt: die Seed-Abschnitte haben frühere Specs derselben
// Shard-Sitzung schon gespeichert, deren Saves fielen sonst in dieselbe Sitzung.
async function openFreshPage(page) {
  await bootApp(page);
  await selectSeededBook(page);
  const pid = await page.evaluate(async () => {
    const nav = window.Alpine.store('nav');
    const first = nav.pages[0];
    const r = await fetch('/content/pages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book_id: nav.selectedBookId, chapter_id: first.chapter_id || undefined, name: 'E2E Revisionsliste', html: '<p>Ausgangstext.</p>' }),
    });
    if (!r.ok) throw new Error('createPage ' + r.status);
    const created = await r.json();
    nav.pages = [...nav.pages, { ...created, chapterName: first.chapterName }];
    await window.__app.selectPage(nav.pages[nav.pages.length - 1]);
    return created.id;
  });
  await page.waitForFunction(() => window.__app.showEditorCard === true, null, { timeout: 15000 });
  await page.waitForSelector('.page-revisions-bar', { state: 'attached', timeout: 15000 });
  return pid;
}

// Zwei Saves ueber den echten Repo-Pfad: erst Text, dann nur Fett.
async function twoSaves(page, pid) {
  await page.evaluate(async (id) => {
    const contentRepo = await window.__testContentRepo();
    const cur = await contentRepo.loadPage(id, { fresh: true });
    // Drei feste Absaetze davor: der Vergleich laesst unveraenderte Bloecke
    // jenseits des Kontexts aus — so steht sicher eine aufklappbare Luecke da.
    const html1 = `${cur.html}<p>Vorlauf eins.</p><p>Vorlauf zwei.</p><p>Vorlauf drei.</p><p>Revisionstest Absatz.</p>`;
    const s1 = await contentRepo.savePage(id, { html: html1, expected_updated_at: cur.updated_at });
    const html2 = html1.replace('Revisionstest Absatz.', 'Revisionstest <strong>Absatz</strong>.');
    await contentRepo.savePage(id, { html: html2, expected_updated_at: s1.updated_at });
    await window.__app._refetchCurrentPage();
  }, pid);
}

const t = (page, key, params) => page.evaluate(([k, p]) => window.__app.t(k, p), [key, params]);

test('Revisionsliste: Sitzung, Vergleich, Anheften, Sperre im Edit-Modus', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && /Alpine|Expression/i.test(m.text())) errors.push(m.text()); });
  // Nutzungs-Event der Viewer-Sitzung (docs/usage-events.md): eins je Oeffnen–Schliessen.
  const views = [];
  page.on('request', (r) => {
    if (new URL(r.url()).pathname !== '/usage/event') return;
    const body = JSON.parse(r.postData() || '{}');
    if (body.event === 'revision.view') views.push(body.meta);
  });

  const pid = await openFreshPage(page);
  try {
    await twoSaves(page, pid);
    await expect.poll(async () => (await page.evaluate(() =>
      window.Alpine.$data(document.querySelector('.page-revisions-bar')).revisions.length))).toBeGreaterThanOrEqual(2);

    await page.locator('.page-revisions-bar .collapsible-toggle').first().click();

    // Das Geraet steht auch dann, wenn die Liste nur eines kennt; ohne Geraet
    // faellt mit ihm das Trennkomma nach der Quelle weg.
    const source = page.locator('.page-revisions-day .page-revisions-row__source').first();
    const client = page.locator('.page-revisions-day .page-revisions-row__client').first();
    const sep = () => source.evaluate((el) => getComputedStyle(el, '::after').content);
    const setClient = (name) => page.evaluate((n) => {
      const c = window.Alpine.$data(document.querySelector('.page-revisions-bar'));
      window.__revsBefore ??= c.revisions;
      c.revisions = window.__revsBefore.map((r) => ({ ...r, client: n }));
    }, name);
    await setClient('Geraet A');
    await expect(client).toBeVisible();
    expect(await sep()).toBe('","');
    await setClient(null);
    await expect(client).toBeHidden();
    expect(await sep()).toBe('none');
    await page.evaluate(() => {
      window.Alpine.$data(document.querySelector('.page-revisions-bar')).revisions = window.__revsBefore;
    });

    // Beide Saves derselben Sitzung → eine Kopfzeile mit Zaehl-Toggle.
    const groupToggle = page.locator('.page-revisions-group-toggle').first();
    await expect(groupToggle).toBeVisible();
    await expect(groupToggle).toContainText(await t(page, 'editor.revisions.group.count', { n: 2 }));
    const rows = page.locator('.page-revisions-day > .history-item--clickable');
    const before = await rows.count();
    await groupToggle.click();
    await expect(rows).toHaveCount(before + 1);
    await expect(page.locator('.page-revisions-row--child')).toHaveCount(1);

    // Viewer auf der juengsten Version: nur Formatierung geaendert → eine
    // Zeile «Formatierung geaendert» statt «kein Unterschied».
    await rows.first().click();
    const dlg = page.locator('dialog.revision-viewer');
    await expect(dlg).toBeVisible();
    await dlg.locator('.revision-viewer__tabs .tabs-btn').nth(1).click();
    const formatRow = dlg.locator('.revision-diff-body .diff-cell--format.diff-cell--right');
    await expect(formatRow).toContainText('Revisionstest Absatz.');
    await expect(formatRow.locator('.diff-format-mark')).toHaveText(await t(page, 'editor.revisions.viewer.diffFormat'));
    // Die unveraenderten Bloecke davor stehen hinter einem Knopf und klappen auf.
    const skip = dlg.locator('.revision-diff-body button.diff-cell--skip').first();
    await expect(skip).toBeVisible();
    const hidden = dlg.locator(`.revision-diff-body [data-diff-skip-cell="${await skip.getAttribute('data-diff-skip')}"]`).first();
    await expect(hidden).toBeHidden();
    await skip.click();
    await expect(skip).toHaveAttribute('aria-expanded', 'true');
    await expect(hidden).toBeVisible();
    await dlg.locator('.revision-viewer__compare .tabs-btn').nth(1).click();
    await expect(dlg.locator('.revision-viewer__hint').filter({ hasText: await t(page, 'editor.revisions.viewer.noChangesCurrent') })).toBeVisible();

    // Vorgaengerin im Vergleich: Text-Save davor → echter Unterschied.
    await dlg.locator('.revision-viewer__nav .confirm-dialog-btn').first().click();
    await dlg.locator('.revision-viewer__compare .tabs-btn').first().click();
    await expect(dlg.locator('.revision-diff-body .diff-add').first()).toBeVisible();

    // Anheften + Name.
    await dlg.locator('.revision-viewer__pin').click();
    const label = dlg.locator('.revision-viewer__label');
    await expect(label).toBeVisible();
    await label.fill('Meilenstein E2E');
    await label.press('Enter');
    const pinnedHead = page.locator('.page-revisions-section__head');
    await expect(pinnedHead).toBeVisible();
    await expect(page.locator('.page-revisions-section .page-revisions-label')).toHaveText('Meilenstein E2E');
    await expect(label).toHaveValue('Meilenstein E2E');
    await dlg.locator('.revision-viewer__close').click();
    await expect(dlg).toBeHidden();
    // Erste Sitzung: Vergleich, auch gegen den aktuellen Stand, ein Schritt zurueck.
    await expect.poll(() => views.length).toBe(1);
    expect(views[0]).toEqual({ diff: 'yes', current: 'yes', steps: 1 });

    // Tastatur: die Uhrzeit ist der Oeffnen-Knopf der Zeile.
    const openBtn = page.locator('.page-revisions-section .page-revisions-row__open').first();
    await openBtn.focus();
    await page.keyboard.press('Enter');
    await expect(dlg).toBeVisible();
    // Tab-Leiste nach WAI-ARIA: → wechselt den Tab und nimmt den Fokus mit,
    // statt durch die Revisionen zu blaettern.
    const tabs = dlg.locator('.revision-viewer__tabs [role="tab"]');
    await tabs.first().focus();
    await page.keyboard.press('ArrowRight');
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(tabs.nth(1)).toBeFocused();
    await expect(dlg.locator('[role="tabpanel"]:visible')).toHaveCount(1);
    // Esc speichert einen getippten Namen, statt ihn zu verwerfen.
    await label.fill('Meilenstein Esc');
    await page.keyboard.press('Escape');
    await expect(dlg).toBeHidden();
    await expect(page.locator('.page-revisions-section .page-revisions-label')).toHaveText('Meilenstein Esc');
    await expect.poll(() => views.length).toBe(2);
    expect(views[1]).toEqual({ diff: 'yes', current: 'no', steps: 0 });

    // Edit-Modus sperrt Wiederherstellen (Puffer kennt den Restore nicht).
    await page.evaluate(() => { window.__app.editMode = true; });
    const restoreBtn = page.locator('.page-revisions-day > .history-item--clickable').first().locator('.btn-toggle-saved').first();
    await expect(restoreBtn).toBeDisabled();
    await page.evaluate(() => { window.__app.editMode = false; });
    await expect(restoreBtn).toBeEnabled();

    // Aufraeumen: Anheften loesen, damit Folge-Specs auf derselben DB nichts erben.
    await page.evaluate(async (id) => {
      const c = window.Alpine.$data(document.querySelector('.page-revisions-bar'));
      for (const r of c.pinnedRevs) await c.setPinned(r, false);
    }, pid);
    await expect(pinnedHead).toHaveCount(0);

    expect(errors).toEqual([]);
  } finally {
    await page.evaluate(async (id) => { await fetch('/content/pages/' + id, { method: 'DELETE' }); }, pid);
  }
});
