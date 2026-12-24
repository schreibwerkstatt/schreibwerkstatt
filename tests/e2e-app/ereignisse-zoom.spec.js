// Ereignisse-Karte in der echten App: Jahres-Zoom über einen „+N"-Marker des
// Bands (Chip mit × in der Filterleiste), «Bearbeitung verwerfen»/«Löschen» im
// Aktionsmenü nur bei gepflegten Ereignissen, Chronologie-Umschalter und das
// aus einer Altersangabe gerechnete Jahr. Der Zeitstrahl kommt aus page.route.
const { test, expect } = require('../e2e/_helpers/fixtures');

const _ev = (id, year, ereignis, extra = {}) => ({
  id, datum: String(year ?? ''), datum_label: String(year ?? ''), datum_year: year, datum_month: null, datum_day: null,
  datum_ende_year: null, datum_ende_month: null, datum_ende_day: null, story_tag: null,
  datum_unsicher: false, ereignis, typ: 'persoenlich', subtyp: 'wendepunkt', bedeutung: '',
  storyline_id: null, manually_edited: false, sort_order: 0,
  kapitel: [], chapter_ids: [], seiten: [], page_ids: [], figuren: [], ...extra,
});

async function openCard(page, payload) {
  await page.goto('/');
  await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
  const bookId = await page.evaluate(() => window.Alpine.store('nav').selectedBookId);
  const state = { payload, calls: [] };
  await page.route(new RegExp(`/figures/zeitstrahl/${bookId}(\\?.*)?$`), route => route.fulfill({ json: state.payload }));
  await page.route(new RegExp(`/figures/zeitstrahl/${bookId}/\\d+(/reset)?$`), async route => {
    const url = route.request().url();
    const id = Number(url.replace(/\/reset$/, '').split('/').pop());
    const method = route.request().method();
    state.calls.push(`${method} ${id}${url.endsWith('/reset') ? ' reset' : ''}`);
    if (method === 'DELETE') state.payload.ereignisse = state.payload.ereignisse.filter(e => e.id !== id);
    else state.payload.ereignisse = state.payload.ereignisse.map(e => (e.id === id ? { ...e, manually_edited: false } : e));
    await route.fulfill({ json: { ok: true } });
  });
  await page.evaluate(() => window.__app.toggleEreignisseCard());
  await expect(page.locator('.card--ereignisse .gz-item').first()).toBeVisible();
  return state;
}

test('ereignisse: «+N» zoomt auf seine Jahre, × hebt den Zoom auf', async ({ page }) => {
  const events = [_ev(1, 1950, 'Früh')];
  let id = 2;
  for (let i = 0; i < 20; i++) events.push(_ev(id++, 1999, `Neunundneunzig ${i}`));
  events.push(_ev(id++, 2005, 'Spät'));
  events.push(_ev(id++, null, 'Ohne Datum', { datum_label: 'unbekannt' }));
  await openCard(page, { ereignisse: events, chronology: null });
  const card = page.locator('.card--ereignisse');
  await expect(card.locator('.gz-timeline-hint')).toHaveText(/^1 Ereignis ohne Jahr wird/);
  await expect(card.locator('.gz-item[data-event-id="' + (id - 1) + '"] .gz-datum')).toHaveText('ohne Datum');

  const more = card.locator('.gz-band-marker--more');
  await expect(more).toHaveCount(1);
  await more.click();
  const chip = card.locator('.filter-bar .chip');
  await expect(chip).toBeVisible();
  await expect(chip.locator('.chip-text')).toHaveText('1999');
  await expect(card.locator('.gz-item')).toHaveCount(20);
  await expect(card.locator('.gz-item--selected')).toHaveCount(1);
  await page.screenshot({ path: 'tests/.tmp/ereignisse-zoom.png' });

  await chip.locator('.chip-remove').click();
  await expect(chip).toBeHidden();
  await expect(card.locator('.gz-item')).toHaveCount(23);
});

test('ereignisse: Verwerfen/Löschen nur bei gepflegten Ereignissen', async ({ page }) => {
  const state = await openCard(page, {
    ereignisse: [_ev(1, 1985, 'KI-Ereignis'), _ev(2, 1990, 'Gepflegt', { manually_edited: true })],
    chronology: null,
  });
  const card = page.locator('.card--ereignisse');
  const menu = page.locator('.context-menu[x-ref="actionMenu"]').last();

  await card.locator('.gz-item[data-event-id="1"]').click({ button: 'right' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Bearbeitung verwerfen' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await card.locator('.gz-item[data-event-id="2"]').click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Bearbeitung verwerfen' }).click();
  await page.locator('#app-confirm-dialog').getByRole('button', { name: 'Bearbeitung verwerfen' }).click();
  await expect(card.locator('.gz-item[data-event-id="2"] .gz-manual-badge')).toHaveCount(0);
  expect(state.calls).toEqual(['POST 2 reset']);
});

test('ereignisse: Altersangabe und Chronologie-Umschalter', async ({ page }) => {
  const chap = { chapter_id: 1, name: 'Eins', minYear: 1990, maxYear: 1990 };
  await openCard(page, {
    ereignisse: [
      _ev(1, 1990, 'Sicher'),
      _ev(2, 1999, 'Erster Kuss', { datum_label: 'mit 13', datum_unsicher: true, datum_aus_alter: true }),
    ],
    chronology: { minYear: 1990, maxYear: 1990, endYear: 1990, chapters: [chap] },
    chronologyEstimated: { minYear: 1990, maxYear: 1999, endYear: 1999, chapters: [{ ...chap, maxYear: 1999 }] },
  });
  const card = page.locator('.card--ereignisse');
  await expect(card.locator('.gz-item[data-event-id="2"] .gz-datum')).toHaveText('ca. 1999 (mit 13)');
  const total = card.locator('.gz-chronology-total-value');
  await expect(total).toHaveText('1990');
  await card.locator('.gz-chronology-estimated [role="switch"]').click();
  await expect(total).toHaveText(/1990\s*–\s*1999/);
});
