// Explizites semantisches Treffer-Feedback in der echten Alpine-App: dieselbe
// Direktive öffnet keine Navigation, persistiert +1/-1 und nimmt sie zurück.
const { test, expect } = require('../e2e/_helpers/fixtures');

async function seedBeat(page) {
  const bookId = await page.evaluate(() => window.Alpine.store('nav').selectedBookId);
  return page.evaluate(async (bookId) => {
    const post = (url, body) => fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }).then(r => r.json());
    const act = await post('/plot/acts', { book_id: bookId, name: 'Feedback-Akt' });
    const beat = await post('/plot/beats', { book_id: bookId, act_id: act.id, titel: 'Gregor Samsa', status: 'im_buch' });
    const job = await post('/jobs/beat-anchor', { book_id: bookId });
    for (let i = 0; i < 50; i++) {
      await new Promise(r => setTimeout(r, 100));
      const state = await fetch(`/jobs/${job.jobId}`).then(r => r.json());
      if (state.status === 'done') return { actId: act.id, beatId: beat.id };
      if (state.status === 'error' || state.status === 'cancelled') throw new Error(state.error || state.status);
    }
    throw new Error('Anchor-Timeout');
  }, bookId);
}

// Der Daumen-Klick startet einen asynchronen Request; erst die Antwort macht das
// Label in der DB sichtbar. Ohne dieses Warten liest der nächste Status-Abruf
// manchmal noch vor dem Schreibvorgang (Race, unabhängig von der App-Latenz).
async function clickAndAwaitFeedback(page, button, method) {
  const wait = page.waitForResponse(r => new URL(r.url()).pathname === '/semantic-learning'
    && r.request().method() === method);
  await button.click();
  const response = await wait;
  expect(response.status(), await response.text()).toBe(200);
}

test('semantic feedback: Daumen persistieren Label, Wechsel und Zurücknehmen', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
  const ids = await seedBeat(page);
  const modelKey = await page.evaluate(() => fetch('/semantic-learning/status').then(r => r.json()).then(j => j.modelKey));

  try {
    // Der FTS-Fallback trägt bewusst keine Lernmetadaten. Für den Komponententest
    // injizieren wir eine semantische Belegversion in derselben realen Board-Route.
    await page.route('**/plot?book_id=*', async route => {
      const response = await route.fetch();
      const data = await response.json();
      const beat = (data.beats || []).find(b => b.id === ids.beatId);
      if (beat?.occ_top?.[0]) {
        beat.occ_top[0].source = 'semantic';
        beat.occ_top[0].feedback = {
          task: 'beat', modelKey,
          queryHash: 'b'.repeat(64), targetHash: 'c'.repeat(64),
          features: { cos: 0.6, baseScore: 0.6 }, label: 0, priority: 1,
        };
      }
      await route.fulfill({ response, json: data });
    });
    await page.evaluate(() => window.__app.togglePlotCard());
    const card = page.locator(`.card--plot .plot-beat[data-beat-id="${ids.beatId}"]:visible`).first();
    await expect(card).toBeVisible();
    const chip = card.locator('.plot-beat-anchor--confirmed').first();
    const feedback = page.locator('.plot-occ-popover .plot-occ-row .semantic-feedback').first();
    // Das Popover schliesst bei jedem Scroll (attachDismiss). Auf einer
    // ausgelasteten Maschine kommt das Scroll-Ereignis vom Ins-Bild-Scrollen
    // erst nach dem Klick an und schliesst es sofort wieder — erst scrollen,
    // dann klicken, und nur nachklicken, solange das Popover zu ist.
    await chip.scrollIntoViewIfNeeded();
    await expect(async () => {
      if (!await page.locator('.plot-occ-popover .plot-occ-row').first().isVisible()) await chip.click();
      await expect(feedback).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 15000 });
    const up = feedback.locator('button:has(use[href*="thumbs-up"])');
    const down = feedback.locator('button:has(use[href*="thumbs-down"])');
    await clickAndAwaitFeedback(page, up, 'PUT');
    await expect(up).toHaveAttribute('aria-pressed', 'true');
    let status = await page.evaluate(() => fetch('/semantic-learning/status').then(r => r.json()));
    let task = status.tasks.find(t => t.task === 'beat');
    expect([task.labels, task.positives, task.negatives]).toEqual([1, 1, 0]);

    await clickAndAwaitFeedback(page, down, 'PUT');
    await expect(down).toHaveAttribute('aria-pressed', 'true');
    status = await page.evaluate(() => fetch('/semantic-learning/status').then(r => r.json()));
    task = status.tasks.find(t => t.task === 'beat');
    expect([task.labels, task.positives, task.negatives]).toEqual([1, 0, 1]);

    await clickAndAwaitFeedback(page, down, 'DELETE');
    await expect(down).toHaveAttribute('aria-pressed', 'false');
    status = await page.evaluate(() => fetch('/semantic-learning/status').then(r => r.json()));
    task = status.tasks.find(t => t.task === 'beat');
    expect(task.labels).toBe(0);
  } finally {
    await page.evaluate((id) => fetch(`/plot/acts/${id}`, { method: 'DELETE' }), ids.actId);
  }
});

test('semantic feedback: vom Lernmodell ausgeblendete Beat-Fundstellen bleiben korrigierbar', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
  const ids = await seedBeat(page);
  const modelKey = await page.evaluate(() => fetch('/semantic-learning/status').then(r => r.json()).then(j => j.modelKey));
  try {
    // Board-Antwort so umbauen, wie sie nach einem Lauf mit aktivem Modell
    // aussieht, das die einzige Fundstelle verworfen hat: kein Beleg, eine
    // ausgeblendete Fundstelle.
    await page.route('**/plot?book_id=*', async route => {
      const response = await route.fetch();
      const data = await response.json();
      const beat = (data.beats || []).find(b => b.id === ids.beatId);
      const occ = beat?.occ_top?.[0];
      if (occ) {
        occ.source = 'semantic';
        occ.feedback = {
          task: 'beat', modelKey, queryHash: 'd'.repeat(64), targetHash: 'e'.repeat(64),
          features: { cos: 0.5, baseScore: 0.5 }, label: 0, priority: 0.5,
        };
        Object.assign(beat, { occ_count: 0, occ_top: [], occ_hidden: [occ], occ_hidden_count: 1 });
      }
      await route.fulfill({ response, json: data });
    });
    await page.evaluate(() => window.__app.togglePlotCard());
    const card = page.locator(`.card--plot .plot-beat[data-beat-id="${ids.beatId}"]:visible`).first();
    await expect(card).toBeVisible();
    const drift = card.locator('button.plot-beat-anchor--drift');
    await expect(drift).toBeVisible();
    await drift.scrollIntoViewIfNeeded();
    const toggle = page.locator('.plot-occ-popover .plot-occ-hidden-toggle');
    await expect(async () => {
      if (!await toggle.isVisible()) await drift.click();
      await expect(toggle).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 15000 });
    await expect(toggle).not.toContainText('semanticFeedback.');
    await toggle.click();
    const feedback = page.locator('.plot-occ-popover .plot-occ-hidden .plot-occ-row .semantic-feedback').first();
    await expect(feedback).toBeVisible();
    // Erst nach der Klapp-Animation klicken: währenddessen ist das Panel
    // overflow:hidden, Playwright scrollte es zum Daumen — und jedes Scrollen
    // schliesst das Popover (attachDismiss).
    await expect.poll(() => page.locator('.plot-occ-hidden .collapse-panel').evaluate(el =>
      (!el.style.height || el.style.height === 'auto') && el.style.overflow !== 'hidden')).toBe(true);
    // Aufgeklappt wächst das Popover; es misst neu und bleibt ganz im Bild —
    // sonst schlösse das Hinscrollen zum Daumen es wieder.
    await expect.poll(() => page.locator('.plot-occ-popover').evaluate(el => {
      const r = el.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= window.innerHeight;
    })).toBe(true);
    // Die Fundstelle ist hier nur in der Board-Antwort ausgeblendet, nicht in der
    // DB — die Antwort meldet sie darum so, wie der Server es für eine echte
    // ausgeblendete Zeile täte (routes/semantic-learning.js → `unhidden`).
    await page.route('**/semantic-learning', async route => {
      if (route.request().method() !== 'PUT') return route.continue();
      const response = await route.fetch();
      const json = await response.json();
      await route.fulfill({ response, json: { ...json, unhidden: json.label === 1 ? 1 : 0 } });
    });
    await clickAndAwaitFeedback(page, feedback.locator('button:has(use[href*="thumbs-up"])'), 'PUT');
    const status = await page.evaluate(() => fetch('/semantic-learning/status').then(r => r.json()));
    expect(status.tasks.find(t => t.task === 'beat').positives).toBe(1);
    // 👍 macht die Fundstelle sofort zum Beleg: raus aus der ausgeblendeten
    // Liste, rein in die Belege, das Drift-Badge verschwindet.
    await expect(page.locator('.plot-occ-popover .plot-occ-hidden')).toHaveCount(0);
    await expect(page.locator('.plot-occ-popover .plot-occ-row')).toHaveCount(1);
    await expect(drift).toHaveCount(0);
  } finally {
    await page.evaluate((id) => fetch(`/plot/acts/${id}`, { method: 'DELETE' }), ids.actId);
  }
});

test('semantic learning status: Profil-Reiter «Lernstand» zeigt alle vier Lernaufgaben', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
  await page.evaluate(() => window.__app.toggleUserSettingsCard());
  const card = page.locator('[x-show="$app.showUserSettingsCard"]').first();
  await expect(card).toBeVisible();
  await card.locator('.tabs-btn', { hasText: /^(Lernstand|Learning)$/ }).click();
  const status = card.locator('.semantic-learning-status');
  await expect(status).toBeVisible();
  await expect(status.locator('.semantic-learning-status-row')).toHaveCount(4);
  await expect(status).not.toContainText('semanticLearning.');
});

test('semantic learning status: Semantik-Tab zeigt den Stand aller Konten', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
  const all = await page.evaluate(() => fetch('/admin/semantic-learning/status').then(r => r.json()));
  await page.evaluate(async () => { await window.__app.toggleAdminSettingsCard(); });
  const card = page.locator('[x-show="$app.showAdminSettingsCard"]').first();
  await expect(card).toBeVisible();
  await card.locator('.tabs-btn', { hasText: /^(Semantik|Semantics)$/ }).click();
  const section = card.locator('section[x-bind="panel(\'embed\')"]');
  await expect(section).toBeVisible();
  const status = section.locator('.semantic-learning-status');
  await expect(status).toBeVisible();
  if (all.accounts.length) {
    await expect(status.locator('.semantic-learning-status-account')).toHaveCount(all.accounts.length);
    await expect(status.locator('.semantic-learning-status-row')).toHaveCount(all.accounts.length * 4);
  } else {
    await expect(status.locator('.muted-msg')).toBeVisible();
  }
  await expect(status).not.toContainText('semanticLearning.');
});
