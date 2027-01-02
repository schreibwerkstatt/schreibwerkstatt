// Reiter «OpenAI-kompatibel» der Admin-Settings gegen die ECHTE App: sichtbar
// Verbindung, Modell-Eckdaten, Denken und die Köpfe der Modellstufen; Stufen-Felder,
// Zuordnung, Betrieb, Sampling und Komplett-Feinsteuerung eingeklappt. Der Zähler am
// Toggle zählt Abweichungen vom Registry-Default, damit ein eigener Wert nicht hinter dem
// Einklappen verschwindet (collapsible + adminSettingsForm).

const { test, expect } = require('./_helpers/warm-app');
const { bootApp, openFold } = require('./_helpers/app');

async function openTab(page) {
  await page.evaluate(async () => { await window.__app.toggleAdminSettingsCard(); });
  const card = page.locator('[x-show="$app.showAdminSettingsCard"]').first();
  await expect(card).toBeVisible();
  await page.evaluate(() => {
    const c = window.Alpine.$data(document.querySelector('[x-data="adminSettingsCard"]'));
    c.adminSettingsTab = 'provider';
    c.adminSettingsProviderSubtab = 'openai-compat';
  });
  return card;
}

const fieldOf = (card, key) => card.locator('.setting-field').filter({ hasText: key }).first();
const setForm = (page, values) => page.evaluate((v) => {
  const c = window.Alpine.$data(document.querySelector('[x-data="adminSettingsCard"]'));
  Object.assign(c.adminSettingsForm, v);
}, values);

test('OpenAI-kompatibel: Grundfelder sichtbar, Rest eingeklappt, Zähler zeigen eigene Werte', async ({ page }) => {
  await bootApp(page);
  const card = await openTab(page);
  const panel = card.locator('[x-bind="panel(\'openai-compat\')"]');
  const folds = panel.locator('.admin-settings-advanced:not(.admin-tier) > .collapsible-toggle');

  for (const key of ['host', 'model', 'api_key', 'context_window', 'max_tokens_out', 'cloud', 'tools',
    'think', 'reasoning_budget']) {
    await expect(fieldOf(card, `ai.openai-compat.${key}`)).toBeVisible();
  }
  for (const key of ['max_parallel', 'timeout_ms', 'temperature', 'think_budget', 'model.tier.max', 'think.tier.max']) {
    await expect(fieldOf(card, `ai.openai-compat.${key}`)).toBeHidden();
  }

  // Zuordnung Job → Stufe, Betrieb, Sampling, Komplettanalyse.
  await expect(folds).toHaveCount(4);
  const badge = (i) => folds.nth(i).locator('.admin-settings-active-badge');

  await setForm(page, { 'ai.openai-compat.timeout_ms': 1800000, 'ai.openai-compat.max_parallel': 2 });
  await expect(badge(1)).toBeVisible();
  await expect(badge(1)).toContainText('2');
  await setForm(page, { 'ai.openai-compat.temperature': 0.15 });
  await expect(badge(2)).toContainText('1');
  await expect(badge(3)).toBeHidden();
  await setForm(page, { 'ai.openai-compat.komplett.extract_max_tokens': 24000 });
  await expect(badge(3)).toContainText('1');

  await folds.nth(3).click();
  await expect(fieldOf(card, 'ai.openai-compat.komplett.extract_max_tokens')).toBeVisible();
});

// Der erste Load stellt den Unterreiter auf den aktiven Provider — aber nicht
// über eine Wahl hinweg, die der User getroffen hat, während er lief.
// Eigener Start: haengt am Ausgangsstand der Karte, den die geteilte App nicht zuruecksetzt.
test.describe('eigener Start', () => {
  test.use({ freshApp: true });
  test('Provider-Reiter gewählt, während die Einstellungen noch laden: die Wahl bleibt', async ({ page }) => {
    await bootApp(page);
    let release;
    const held = new Promise((r) => { release = r; });
    await page.route('**/admin/settings', async (route) => { await held; await route.fallback(); });
    const card = await openTab(page);
    release();
    const panel = card.locator('[x-bind="panel(\'openai-compat\')"]');
    await expect.poll(() => page.evaluate(() =>
      window.Alpine.$data(document.querySelector('[x-data="adminSettingsCard"]')).adminSettingsLoadedOnce)).toBe(true);
    await expect(panel).toBeVisible();
  });
});

test('OpenAI-kompatibel: Modellstufen mit Thinking je Stufe, Komplett vorbelegt auf «max»', async ({ page }) => {
  await bootApp(page);
  const card = await openTab(page);
  const panel = card.locator('[x-bind="panel(\'openai-compat\')"]');
  const tierFold = (t) => panel.locator(`.admin-tier[data-tier="${t}"]`);
  await expect(panel.locator('.admin-tier')).toHaveCount(4);

  // Vorbelegung: die Komplett-Familie (6 Jobs) auf «max», keine Abweichung.
  await expect(tierFold('max').locator('.admin-tier-count')).toContainText('6');
  const assign = panel.locator('.admin-settings-advanced:not(.admin-tier) > .collapsible-toggle').first();
  await expect(assign.locator('.admin-settings-active-badge')).toBeHidden();

  await tierFold('max').locator('.collapsible-toggle').click();
  for (const key of ['model', 'context_window', 'max_tokens_out', 'timeout_ms', 'think', 'reasoning_budget',
    'think_budget', 'think_temperature']) {
    await expect(fieldOf(card, `ai.openai-compat.${key}.tier.max`)).toBeVisible();
  }
  await setForm(page, { 'ai.openai-compat.model.tier.max': 'qwen-gross' });
  await expect(tierFold('max').locator('.admin-settings-active-badge')).toContainText('qwen-gross');

  // Lektorat auf «standard» umhängen: Zuordnung zählt eine Abweichung, «standard» einen Job.
  await openFold(assign);
  const row = panel.locator('.admin-tier-row[data-key="ai.openai-compat.tier.job.check"]');
  await row.getByRole('radio', { name: /Standard/i }).click();
  await expect(assign.locator('.admin-settings-active-badge')).toContainText('1');
  await expect(tierFold('standard').locator('.admin-tier-count')).toContainText('1');
  const value = await page.evaluate(() => window.Alpine.$data(document.querySelector('[x-data="adminSettingsCard"]'))
    .adminSettingsForm['ai.openai-compat.tier.job.check']);
  expect(value).toBe('standard');
});

// Eigener Start: haengt am Ausgangsstand der Karte, den die geteilte App nicht zuruecksetzt.
test.describe('eigener Start', () => {
  test.use({ freshApp: true });
  test('KI-Profil: Überschreibungen eingeklappt, Badge zählt nur für den Provider sichtbare Felder', async ({ page }) => {
    await bootApp(page);
    const card = await openTab(page);
    await page.evaluate(() => {
      window.Alpine.$data(document.querySelector('[x-data="adminSettingsCard"]')).adminSettingsProviderSubtab = 'profiles';
    });
    await card.getByRole('button', { name: /Profil anlegen|Create profile|Neues Profil/i }).first().click();
    const form = card.locator('fieldset.admin-profiles-form');
    await expect(form).toBeVisible();

    const rowOf = (label) => form.locator('.card-form-row').filter({ hasText: label }).first();
    const toggle = form.locator('.admin-settings-advanced:not(.admin-tier) > .collapsible-toggle');
    const badge = toggle.locator('.admin-settings-active-badge');
    await expect(rowOf(/Thinking/)).toBeVisible();
    await expect(rowOf(/Kontextfenster|Context window/)).toBeHidden();
    await expect(badge).toBeHidden();

    const setProfile = (v) => page.evaluate((x) => {
      Object.assign(window.Alpine.$data(document.querySelector('[x-data="adminSettingsCard"]')).adminProfilesForm, x);
    }, v);
    await setProfile({ provider: 'openai-compat', context_window: 196608, max_parallel: 2, temperature: 0.3 });
    await expect(badge).toContainText('3');
    // Claude zeigt weder Parallelität noch Temperatur → zählen nicht mit.
    await setProfile({ provider: 'claude' });
    await expect(badge).toContainText('1');

    await toggle.click();
    await expect(rowOf(/Kontextfenster|Context window/)).toBeVisible();
  });
});

test('KI-Profil: Modellstufen nur bei openai-compat, Badge je Stufe zählt gesetzte Felder', async ({ page }) => {
  await bootApp(page);
  const card = await openTab(page);
  await page.evaluate(() => {
    window.Alpine.$data(document.querySelector('[x-data="adminSettingsCard"]')).adminSettingsProviderSubtab = 'profiles';
  });
  await card.getByRole('button', { name: /Profil anlegen|Create profile|Neues Profil/i }).first().click();
  const form = card.locator('fieldset.admin-profiles-form');
  const tier = (t) => form.locator(`.admin-tier[data-tier="${t}"]`);
  const setProfile = (v) => page.evaluate((x) => {
    const c = window.Alpine.$data(document.querySelector('[x-data="adminSettingsCard"]'));
    for (const [k, val] of Object.entries(x)) {
      if (k === 'tiers') for (const [t, f] of Object.entries(val)) Object.assign(c.adminProfilesForm.tiers[t], f);
      else c.adminProfilesForm[k] = val;
    }
  }, v);

  await setProfile({ provider: 'openai-compat' });
  await expect(form.locator('.admin-tier')).toHaveCount(3);
  await expect(tier('max')).toBeVisible();
  await setProfile({ tiers: { max: { think: 'on', reasoning_budget: 2000 } } });
  await expect(tier('max').locator('.admin-settings-active-badge')).toContainText('2');
  await tier('max').locator('.collapsible-toggle').click();
  await expect(tier('max').locator('.card-form-row').filter({ hasText: /Denkbudget|Thinking budget/ })).toBeVisible();

  await setProfile({ provider: 'claude' });
  await expect(tier('max')).toBeHidden();
});
