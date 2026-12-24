// Synonym-Controller des OTA-Editor-Bundles (cards/editor-synonyme/controller.js),
// so gemountet wie im nativen Mac-Focus-Writer: Kürzel öffnet den Picker direkt,
// ↑/↓ + Enter, Escape endet beim Picker (erreicht den Host nicht), keine
// Ersetzung an einer inzwischen veränderten Stelle, Abbruch während der
// POST-Antwort räumt den Job ab.

const { test, expect } = require('./_helpers/fixtures');

const HARNESS = '/tests/fixtures/synonym-controller-harness.html';

async function open(page, query = '') {
  await page.goto(HARNESS + query, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__harnessReady === true);
  // Caret ins zweite «arm».
  await page.evaluate(() => {
    const el = document.getElementById('editor');
    el.focus();
    const t = el.querySelector('p').firstChild;
    const r = document.createRange();
    r.setStart(t, t.data.lastIndexOf('arm') + 1);
    r.collapse(true);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  });
  await page.keyboard.press('Control+Shift+S');
}

const text = (page) => page.evaluate(() => document.querySelector('#editor p').textContent);

test('Kürzel öffnet den Picker direkt, beide Quellen laden', async ({ page }) => {
  await open(page);
  await expect(page.locator('.synonym-menu')).toHaveCount(0);
  const picker = page.locator('.synonym-picker');
  await expect(picker).toBeVisible();
  await expect(picker.locator('.synonym-word')).toHaveText(['mittellos', 'besitzlos']);
  expect(await page.evaluate(() => window.__aiCalls)).toBe(1);
  await page.evaluate(() => window.__resolveAi([{ wort: 'bedürftig', hinweis: '' }]));
  await expect(picker.locator('.synonym-word')).toHaveText(['mittellos', 'besitzlos', 'bedürftig']);
});

test('↑/↓ + Enter übernimmt; Escape schliesst und erreicht den Host nicht', async ({ page }) => {
  await open(page);
  const picker = page.locator('.synonym-picker');
  await expect(picker.locator('.synonym-word')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  expect(await page.evaluate(() => window.__hostEscapes)).toBe(0);

  await open(page);
  await expect(picker.locator('.synonym-word')).toHaveCount(2);
  await page.keyboard.press('ArrowUp');       // zyklisch: letzter Eintrag
  await expect(picker.locator('.synonym-entry--active .synonym-word')).toHaveText('besitzlos');
  await page.keyboard.press('Enter');
  await expect(picker).toHaveCount(0);
  expect(await text(page)).toBe('Er ist arm, sehr besitzlos.');
});

test('Enter ohne Auswahl bleibt beim Editor', async ({ page }) => {
  await open(page);
  await expect(page.locator('.synonym-picker .synonym-word')).toHaveCount(2);
  const handled = await page.evaluate(() => {
    const ev = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    document.getElementById('editor').dispatchEvent(ev);
    return ev.defaultPrevented;
  });
  expect(handled).toBe(false);
  await expect(page.locator('.synonym-picker')).toBeVisible();
});

test('Wort überschrieben, während der Picker offen ist → Klick ersetzt nichts', async ({ page }) => {
  await open(page);
  const picker = page.locator('.synonym-picker');
  await expect(picker.locator('.synonym-word')).toHaveCount(2);
  await page.keyboard.type('reich');          // Kürzel hat das Wort markiert
  expect(await text(page)).toBe('Er ist arm, sehr reich.');
  await picker.locator('.synonym-entry').first().click();
  await expect(picker).toHaveCount(0);
  expect(await text(page)).toBe('Er ist arm, sehr reich.');
});

test('Standard-KI-Weg: Picker zu, während POST unterwegs war → Job wird gelöscht', async ({ page }) => {
  let releasePost;
  const postGate = new Promise((r) => { releasePost = r; });
  const deletes = [];
  await page.route('**/jobs/synonym', async (route) => {
    await postGate;
    await route.fulfill({ json: { jobId: 'syn-ctl' } });
  });
  await page.route('**/jobs/syn-ctl', (route) => {
    if (route.request().method() === 'DELETE') deletes.push('syn-ctl');
    return route.fulfill({ json: { id: 'syn-ctl', status: 'running' } });
  });
  await open(page, '?ai=default');
  await expect(page.locator('.synonym-picker')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.synonym-picker')).toHaveCount(0);
  releasePost();
  await expect.poll(() => deletes.length).toBe(1);
});
