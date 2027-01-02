const { test, expect } = require('./_helpers/fixtures');

// Lesestand am Review-Link (public/js/share-reader/review-progress.js):
// Weiterlesen vom Server, Marker «Bis hier geprüft», Entwürfe über den Tab hinaus.
const URL = '/tests/fixtures/share-review-harness.html?long=1';
const KEY = 'sw_share_pos_TESTTOKEN';
const AT = '2027-01-01T08:00:00.000Z';

const anna = (extra = {}) => {
  const me = { id: 1, name: 'Anna', claimed: true, mine: true, done: false, position: null, marker: null, ...extra };
  return { reviewers: [me], me };
};
const calls = (page, suffix) => page.evaluate((s) => window.__calls.filter(c => c.method === 'POST' && c.url.endsWith(s)), suffix);
async function open(page, state, local) {
  await page.addInitScript(({ state, local, key }) => {
    window.__reviewState = state || undefined;
    if (local && !localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(local));
    window.__beacons = [];
    navigator.sendBeacon = (url, blob) => { blob.text().then(x => window.__beacons.push({ url, body: JSON.parse(x) })); return true; };
  }, { state, local, key: KEY });
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
}
const scrollToBid = (page, bid) => page.evaluate((b) => document.querySelector(`[data-bid="${b}"]`).scrollIntoView({ behavior: 'instant' }), bid);
const select = (page, from, to = from) => page.evaluate(([a, b]) => {
  const s = document.querySelector(`[data-bid="${a}"]`).firstChild;
  const e = document.querySelector(`[data-bid="${b}"]`).firstChild;
  const r = document.createRange();
  r.setStart(s, 0); r.setEnd(e, 8);
  const sel = window.getSelection();
  sel.removeAllRanges(); sel.addRange(r);
}, [from, to]);

test('Stelle vom anderen Gerät wird zum Weiterlesen angeboten', async ({ page }) => {
  await open(page, anna({ position: { bid: 'c30', off: 0, pct: 50, at: AT } }));
  await page.locator('.share-resume__btn').click();
  await expect.poll(() => page.evaluate(() => Math.abs(
    document.querySelector('[data-bid="c30"]').getBoundingClientRect().top - document.querySelector('.share-header').getBoundingClientRect().bottom))).toBeLessThan(40);
});

test('neuerer Stand vom Server schlägt die lokale Stelle, gleicher Stand nicht', async ({ page }) => {
  const server = { bid: 'c30', off: 0, pct: 50, at: AT };
  await open(page, anna({ position: server }), { bid: 'c10', off: 0, frac: 0.1, at: '2026-12-30T08:00:00.000Z' });
  await expect.poll(() => page.evaluate((k) => JSON.parse(localStorage.getItem(k)).bid, KEY)).toBe('c30');
  // Gleiche Serverzeit, lokal weitergelesen: lokal bleibt und wird nachgemeldet.
  await page.evaluate(([k, at]) => localStorage.setItem(k, JSON.stringify({ bid: 'c40', off: 0, frac: 0.6, at })), [KEY, AT]);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect.poll(async () => (await calls(page, '/review/position')).map(c => c.body.bid)).toEqual(['c40']);
  expect(await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).bid, KEY)).toBe('c40');
});

test('gelesene Stelle geht an den Server, am Ende mit 100 %, ohne Namen gar nicht', async ({ page }) => {
  await open(page, anna());
  await expect(page.locator('#share-review-progress')).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(async () => (await calls(page, '/review/position')).length).toBe(1);
  const [c] = await calls(page, '/review/position');
  expect(c.body.pct).toBe(100);
  // Beim Verlassen per Beacon, weil der Mindestabstand noch läuft.
  await scrollToBid(page, 'c20');
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await expect.poll(() => page.evaluate(() => window.__beacons.filter(b => b.url.endsWith('/review/position')).length)).toBe(1);
});

test('ohne gewählten Namen meldet der Reader nichts', async ({ page }) => {
  await open(page, null);
  await expect(page.locator('#share-review-bar')).toBeVisible();
  await scrollToBid(page, 'c30');
  await expect.poll(() => page.evaluate((k) => localStorage.getItem(k), KEY)).not.toBeNull();
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  expect(await calls(page, '/review/position')).toEqual([]);
  expect(await page.evaluate(() => window.__beacons.filter(b => b.url.includes('/review/')))).toEqual([]);
  await expect(page.locator('#share-review-progress')).toHaveCount(0);
});

test('Marker: gilt für den letzten markierten Absatz, Text bleibt unverändert, entfernen geht', async ({ page }) => {
  await open(page, anna());
  await expect(page.locator('#share-review-progress')).toBeVisible();
  await scrollToBid(page, 'c20');
  const before = await page.locator('[data-bid="c21"]').evaluate(n => n.textContent);
  await select(page, 'c20', 'c21');
  await page.locator('.share-sel-mark').click();
  await expect(page.locator('[data-review-mark]')).toHaveAttribute('data-bid', 'c21');
  expect(await page.locator('[data-bid="c21"]').evaluate(n => n.textContent)).toBe(before);
  const [c] = await calls(page, '/review/marker');
  expect(c.body.bid).toBe('c21');
  expect(c.body.pct).toBeGreaterThan(25);
  expect(c.body.pct).toBeLessThan(45);
  await page.locator('#share-review-progress button', { hasText: 'mark_goto' }).click();
  await expect(page.locator('[data-bid="c21"]')).toBeInViewport();
  await page.locator('#share-review-progress button', { hasText: 'mark_remove' }).click();
  await expect(page.locator('[data-review-mark]')).toHaveCount(0);
  expect((await calls(page, '/review/marker'))[1].body.bid).toBe(null);
});

test('angefangener Kommentar übersteht das Schliessen des Tabs und lässt sich oben öffnen', async ({ page, context }) => {
  await open(page, anna());
  await scrollToBid(page, 'c5');
  await select(page, 'c5');
  await page.locator('.share-sel-btn').click();
  await page.locator('#share-composer textarea').last().fill('Halb fertig');
  await page.close();

  const next = await context.newPage();
  await open(next, anna());
  await next.locator('#share-review-progress button', { hasText: 'Absatz 5' }).click();
  await expect(next.locator('#share-composer textarea').last()).toHaveValue('Halb fertig');
  await next.locator('#share-composer .share-composer__submit').click();
  await expect.poll(async () => (await calls(next, '/comment')).length).toBe(1);
  expect((await calls(next, '/comment'))[0].body.anchor_bid).toBe('c5');
  await expect(next.locator('#share-review-progress button', { hasText: 'Absatz 5' })).toHaveCount(0);
});

// Ein anderer Browser hat «Anna» übernommen: der nächste Schreib-Call antwortet 409.
const loseClaim = (page) => page.evaluate(() => {
  window.__placeResponse = { status: 409, body: { error_code: 'REVIEWER_NOT_CLAIMED' } };
  window.__reviewState = { reviewers: [{ id: 1, name: 'Anna', claimed: true, mine: false, done: false }], me: null };
});
async function expectClaimLost(page) {
  await expect(page.locator('#share-review-bar')).toContainText('review_not_claimed');
  await expect(page.locator('#share-feedback .share-review__pick')).toHaveCount(1);
  await expect(page.locator('#share-review-progress')).toHaveCount(0);
}

test('Name auf anderem Gerät übernommen: schon die Lesestelle meldet es', async ({ page }) => {
  // Der Streifen war in diesem Tab schon weggeklickt: die Meldung kommt trotzdem.
  await page.addInitScript(() => sessionStorage.setItem('sw_share_review_bar_TESTTOKEN', '1'));
  await open(page, anna());
  await expect(page.locator('#share-review-progress')).toBeVisible();
  await loseClaim(page);
  await scrollToBid(page, 'c20');
  await expectClaimLost(page);
});

test('Name auf anderem Gerät übernommen: Marker entfernen erklärt es', async ({ page }) => {
  await open(page, anna({ marker: { bid: 'b1', pct: 2, at: AT } }));
  await expect(page.locator('#share-review-progress')).toBeVisible();
  await loseClaim(page);
  await page.locator('#share-review-progress button', { hasText: 'mark_remove' }).click();
  await expectClaimLost(page);
});

test('Telefon: Streifen und Auswahlleiste bleiben im Bild', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.addInitScript(() => localStorage.setItem('sw_share_drafts_composer_TESTTOKEN', JSON.stringify([
    ['c5:0:8', { text: 'x', sugg: null, suggest: false, anchor: { bid: 'c5', start: 0, end: 8, quote: 'Ein ziemlich langer Satz, der auf dem Telefon nicht passt.' } }]])));
  await open(page, anna({ marker: { bid: 'b1', pct: 2, at: AT } }));
  await expect(page.locator('#share-review-progress')).toBeVisible();
  await select(page, 'c1');
  await expect(page.locator('.share-sel-mark')).toBeVisible();
  const right = await page.evaluate(() => Math.max(...[...document.querySelectorAll('#share-review-progress *, .share-sel button')].map(n => n.getBoundingClientRect().right)));
  expect(right).toBeLessThanOrEqual(360);
});
