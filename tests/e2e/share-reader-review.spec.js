const { test, expect } = require('./_helpers/fixtures');

// Share-Reader im Review-Modus: Reviewer-Wähler (Mail, «vergeben»-Rückfrage),
// verlorener Anspruch beim Abschliessen, Vorschlags-Umschalter im Composer.
// Treibt share-reader.js + share-reader/review.js gegen den Fetch-Stub des
// Harness (tests/fixtures/share-review-harness.html).
const URL = '/tests/fixtures/share-review-harness.html';

const ME_ANNA = {
  reviewers: [
    { id: 1, name: 'Anna', claimed: true, mine: true, done: false },
    { id: 2, name: 'Ben', claimed: true, mine: false, done: false },
  ],
  me: { id: 1, name: 'Anna', done: false },
};
const calls = (page, suffix) => page.evaluate((s) => window.__calls.filter(c => c.method === 'POST' && c.url.endsWith(s)), suffix);

async function gotoReview(page, state) {
  if (state) await page.addInitScript((st) => { window.__reviewState = st; }, state);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
}

// Text im Absatz b1 markieren (ganzer Absatz ohne `sub`).
const selectInB1 = (page, sub) => page.evaluate((s) => {
  const tn = document.querySelector('[data-bid="b1"]').firstChild;
  const i = s ? tn.textContent.indexOf(s) : 0;
  const r = document.createRange();
  r.setStart(tn, i); r.setEnd(tn, s ? i + s.length : tn.textContent.length);
  const sel = window.getSelection();
  sel.removeAllRanges(); sel.addRange(r);
}, sub);

test('Wähler: optionale Mail wird mit dem Namen gespeichert und nachgezogen', async ({ page }) => {
  await gotoReview(page);
  const picker = page.locator('#share-feedback .share-review__picker');
  await picker.locator('.share-review__email').fill('anna@example.ch');
  await picker.locator('.share-review__pick', { hasText: 'Anna' }).click();
  await expect.poll(async () => (await calls(page, '/reader-name')).length).toBe(1);
  const [sync] = await calls(page, '/reader-name');
  expect(sync.body.reader_email).toBe('anna@example.ch');
  expect(await page.evaluate(() => localStorage.getItem('sw_share_reader_email'))).toBe('anna@example.ch');
  await expect(page.locator('#share-feedback .share-feedback__submit')).toBeVisible();
});

test('Wähler: ungültige Mail blockiert den Anspruch', async ({ page }) => {
  await gotoReview(page);
  const picker = page.locator('#share-feedback .share-review__picker');
  await picker.locator('.share-review__email').fill('kein-mail');
  await picker.locator('.share-review__pick', { hasText: 'Anna' }).click();
  await expect(picker.locator('.share-name-modal__error')).toHaveText('email_invalid');
  expect((await calls(page, '/review/claim')).length).toBe(0);
});

test('Wähler: «vergeben»er Name erst nach Rückfrage', async ({ page }) => {
  await gotoReview(page);
  const ben = page.locator('#share-feedback .share-review__pick', { hasText: 'Ben' });
  await expect(ben.locator('.share-review__pick-taken')).toHaveCount(1);
  page.once('dialog', (d) => d.dismiss());
  await ben.click();
  await page.waitForTimeout(100);
  expect((await calls(page, '/review/claim')).length).toBe(0);
  page.once('dialog', (d) => d.accept());
  await ben.click();
  await expect.poll(async () => (await calls(page, '/review/claim')).length).toBe(1);
});

test('Abschliessen mit verlorenem Anspruch → Erklärung + Wähler', async ({ page }) => {
  await gotoReview(page, ME_ANNA);
  const finish = page.locator('#share-feedback .share-feedback__submit');
  await expect(finish).toBeVisible();
  // Ein anderer Browser hat «Anna» übernommen.
  await page.evaluate(() => {
    window.__doneResponse = { status: 409, body: { error_code: 'REVIEWER_NOT_CLAIMED' } };
    window.__reviewState = {
      reviewers: [
        { id: 1, name: 'Anna', claimed: true, mine: false, done: false },
        { id: 2, name: 'Ben', claimed: true, mine: false, done: false },
      ],
      me: null,
    };
  });
  await finish.click();
  await expect(page.locator('#share-feedback .share-review__pick')).toHaveCount(2);
  await expect(page.locator('#share-feedback .share-review__picker .share-comments__status')).toHaveText('review_not_claimed');
});

test('410 beim Abschliessen blendet das Kommentieren sofort aus', async ({ page }) => {
  await gotoReview(page, ME_ANNA);
  await page.evaluate(() => { window.__doneResponse = { status: 410, body: { error_code: 'GONE' } }; });
  await page.locator('#share-feedback .share-feedback__submit').click();
  await expect(page.locator('body')).toHaveClass(/share-link-gone/);
});

test('Composer: Umschalter Kommentar/Vorschlag als aria-pressed-Knöpfe', async ({ page }) => {
  await gotoReview(page, ME_ANNA);
  await selectInB1(page, 'im Text');
  await page.locator('.share-sel-btn').click();
  const modes = page.locator('#share-composer .share-composer__mode');
  await expect(modes).toHaveCount(2);
  await expect(page.locator('#share-composer [role="radio"]')).toHaveCount(0);
  await expect(modes.nth(0)).toHaveAttribute('aria-pressed', 'true');
  await modes.nth(1).click();
  await expect(modes.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(modes.nth(0)).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#share-composer .share-composer__suggestion')).toBeVisible();
});

test('Composer: Vorschlag an einer Stelle über 4000 Zeichen gesperrt, mit Hinweis', async ({ page }) => {
  await gotoReview(page, ME_ANNA);
  await page.evaluate(() => {
    document.querySelector('[data-bid="b1"]').textContent = 'Wort '.repeat(900); // 4500 Zeichen
  });
  await selectInB1(page, null);
  await page.locator('.share-sel-btn').click();
  const suggest = page.locator('#share-composer .share-composer__mode').nth(1);
  await expect(suggest).toBeDisabled();
  await expect(page.locator('#share-composer .share-composer__hint')).toHaveText('suggestion_quote_too_long');
  // Kommentieren bleibt möglich, mit dem ganzen Zitat.
  await page.locator('#share-composer textarea:not(.share-composer__suggestion)').fill('Zu lang?');
  await page.locator('#share-composer .share-composer__submit').click();
  await expect.poll(async () => (await calls(page, '/comment')).length).toBe(1);
  expect((await calls(page, '/comment'))[0].body.anchor_quote.length).toBeGreaterThan(4000);
});

test('Serverfehler SUGGESTION_ANCHOR_TOO_LONG bekommt einen eigenen Text', async ({ page }) => {
  await page.addInitScript(() => {
    window.__postResponse = { status: 400, body: { error_code: 'SUGGESTION_ANCHOR_TOO_LONG' } };
  });
  await gotoReview(page, ME_ANNA);
  await selectInB1(page, 'im Text');
  await page.locator('.share-sel-btn').click();
  await page.locator('#share-composer .share-composer__mode').nth(1).click();
  await page.locator('#share-composer .share-composer__suggestion').fill('im Buch');
  await page.locator('#share-composer .share-composer__submit').click();
  await expect(page.locator('#share-composer .share-comments__status')).toHaveText('suggestion_quote_too_long');
});

test('Reviewer-Name mit $-Mustern erscheint wörtlich', async ({ page }) => {
  await page.addInitScript(() => {
    new MutationObserver((_, obs) => {
      const cfg = document.getElementById('share-config');
      if (!cfg) return;
      const c = JSON.parse(cfg.textContent);
      c.i18n = { review_as: 'Du liest als {name}.' };
      cfg.textContent = JSON.stringify(c);
      obs.disconnect();
    }).observe(document, { childList: true, subtree: true });
  });
  await gotoReview(page, { reviewers: [{ id: 1, name: "A$&B$'C", claimed: true, mine: true, done: false }], me: { id: 1, name: "A$&B$'C", done: false } });
  await expect(page.locator('#share-feedback .share-feedback__intro').first()).toContainText("Du liest als A$&B$'C.");
});
