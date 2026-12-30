// Ereignisse-Karte in der echten App: Ladefehler, verwaiste Filter, Meldung im
// Sichtfeld, Menü-Ziel beim Nachladen. Der Zeitstrahl kommt aus page.route.
const { test, expect } = require('../e2e/_helpers/fixtures');

const _ev = (id, year, ereignis, extra = {}) => ({
  id, datum: String(year ?? ''), datum_label: String(year ?? ''), datum_year: year, datum_month: null, datum_day: null,
  datum_ende_year: null, datum_ende_month: null, datum_ende_day: null, story_tag: null,
  datum_unsicher: false, ereignis, typ: 'persoenlich', subtyp: 'umzug', bedeutung: '',
  storyline_id: null, manually_edited: true, sort_order: 0,
  kapitel: [], chapter_ids: [], seiten: [], page_ids: [], figuren: [], ...extra,
});

async function boot(page, state) {
  await page.goto('/');
  await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
  const bookId = await page.evaluate(() => window.Alpine.store('nav').selectedBookId);
  await page.route(new RegExp(`/figures/zeitstrahl/${bookId}(\\?.*)?$`), route => (state.fail
    ? route.fulfill({ status: 500, json: { error_code: 'INTERNAL' } })
    : route.fulfill({ json: { ereignisse: state.events, chronology: null } })));
  await page.route(new RegExp(`/figures/zeitstrahl/${bookId}/\\d+$`), route =>
    route.fulfill({ status: 500, json: { error_code: 'INTERNAL' } }));
  await page.evaluate(() => window.__app.toggleEreignisseCard());
  return page.locator('.card--ereignisse');
}

test('ereignisse: Ladefehler bietet «Erneut versuchen», nicht die Komplettanalyse', async ({ page, consoleGuard }) => {
  consoleGuard.ignore(/reloadZeitstrahl|500/);
  const state = { fail: true, events: [_ev(1, 1985, 'Anna')] };
  const card = await boot(page, state);
  const retry = card.getByRole('button', { name: 'Erneut versuchen' });
  await expect(retry).toBeVisible();
  await expect(card.getByText('Noch keine Analyse-Daten vorhanden.')).toBeHidden();
  state.fail = false;
  await retry.click();
  await expect(card.locator('.gz-item')).toHaveCount(1);
  await expect(retry).toBeHidden();
});

test('ereignisse: Filter, Meldung und Menü bleiben beim richtigen Ereignis', async ({ page, consoleGuard }) => {
  consoleGuard.ignore(/eventMutation|500/);
  const events = Array.from({ length: 60 }, (_, i) => _ev(i + 1, 1950 + i, `Ereignis ${i + 1}`));
  events[0] = _ev(1, 1950, 'Ereignis 1', { datum_label: 'Cuxhaven', datum_unsicher: true });
  const state = { events };
  const card = await boot(page, state);
  const row = (id) => card.locator(`.gz-item[data-event-id="${id}"]`);
  await expect(row(1)).toBeVisible();

  // Wortlaut neben dem abgeleiteten Datum, Datum im Tooltip des Punkts.
  await expect(row(1).locator('.gz-wortlaut')).toHaveText('Cuxhaven');
  await expect(row(2).locator('.gz-wortlaut')).toBeHidden();
  await expect(card.locator('.gz-ev[data-ev-index="1"] .gz-ev-dot')).toHaveAttribute('data-tip', '1951: Ereignis 2');

  // Gemerkte Werte, die es nicht mehr gibt, filtern nicht: die Comboboxen zeigen «Alle …».
  for (const [key, value] of [['figurId', 'weg'], ['subtyp', 'liebe'], ['typ', 'extern']]) {
    await page.evaluate(([k, v]) => { window.Alpine.store('catalogUi').ereignisseFilters[k] = v; }, [key, value]);
    await expect(card.locator('.filter-count')).toHaveText('60 / 60');
  }

  // Menü offen, Liste lädt neu mit einem früheren Ereignis: das Ziel bleibt.
  await row(2).click({ button: 'right' });
  const header = page.locator('.context-menu:visible .context-menu-header');
  await expect(header).toHaveText('Ereignis 2');
  state.events = [_ev(99, 1900, 'Neu davor'), ...events];
  await page.evaluate(() => window.__app._reloadZeitstrahl());
  await expect(card.locator('.filter-count')).toHaveText('61 / 61');
  await expect(header).toHaveText('Ereignis 2');
  // Ziel verschwunden → Menü zu.
  state.events = events.filter(e => e.id !== 2);
  await page.evaluate(() => window.__app._reloadZeitstrahl());
  await expect(page.locator('.context-menu:visible')).toHaveCount(0);

  // Scheitert das Löschen weit unten, steht die Meldung im Bild und als Fehler da.
  await row(40).scrollIntoViewIfNeeded();
  await row(40).click({ button: 'right' });
  await page.locator('.context-menu:visible .context-menu-item--danger').click();
  await page.locator('#app-confirm-dialog').getByRole('button', { name: 'Löschen' }).click();
  const msg = card.locator('.gz-status');
  await expect(msg).toBeInViewport();
  await expect(msg).toHaveClass(/card-status--error/);

  // Ohne ein einziges datiertes Ereignis zeigt die Grafik alles unter «ohne Datum».
  state.events = [_ev(1, null, 'x', { datum_label: '' }), _ev(2, null, 'y', { datum_label: '' })];
  await page.evaluate(() => window.__app._reloadZeitstrahl());
  await expect(card.locator('.gz-item')).toHaveCount(2);
  await expect(card.locator('.gz-ev')).toHaveCount(2);
  await expect(card.locator('.gz-plot-head')).toHaveText('ohne Datum');
});
