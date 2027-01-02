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

test('langsame erste Review-Antwort überschreibt den neueren Anspruch nicht', async ({ page }) => {
  await page.addInitScript(() => {
    let inner;
    let firstReview = true;
    window.__releaseInitial = new Promise((resolve) => { window.__release = resolve; });
    Object.defineProperty(window, 'fetch', {
      configurable: true,
      get() {
        return (url, opts) => {
          const pending = inner(url, opts);
          const isReview = (!(opts && opts.method) || opts.method === 'GET') && /\/review\?/.test(String(url));
          if (isReview && firstReview) {
            firstReview = false;
            return pending.then(async (response) => { await window.__releaseInitial; return response; });
          }
          return pending;
        };
      },
      set(fn) { inner = fn; },
    });
  });
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.locator('.share-menu__trigger').click();
  await page.locator('.share-identity-bar__btn').click();
  await page.locator('#share-name-modal .share-review__pick', { hasText: 'Anna' }).click();
  await expect(page.locator('#share-feedback .share-feedback__submit')).toBeVisible();
  await page.evaluate(() => window.__release());
  await expect(page.locator('#share-feedback .share-feedback__submit')).toBeVisible();
});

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

test('Abschliessen, wenn der Link kein Review-Link mehr ist → eigener Text', async ({ page }) => {
  await gotoReview(page, ME_ANNA);
  await page.evaluate(() => { window.__doneResponse = { status: 400, body: { error_code: 'NOT_REVIEW_LINK' } }; });
  await page.locator('#share-feedback .share-feedback__submit').click();
  await expect(page.locator('#share-feedback .share-comments__status')).toHaveText('review_ended');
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

// ── Mail-Abgleich und Schlussnotiz ───────────────────────────────────────────
const failReaderName = (page) => page.evaluate(() => {
  const orig = window.fetch;
  window.__readerNameFail = true;
  window.fetch = (u, o) => (window.__readerNameFail && String(u).endsWith('/reader-name')
    ? Promise.resolve(new Response('{}', { status: 500 })) : orig(u, o));
});

test('Wähler: gescheiterter Mail-Abgleich wird gemeldet und beim nächsten Mal nachgeholt', async ({ page }) => {
  await gotoReview(page);
  await failReaderName(page);
  await page.locator('#share-feedback .share-review__email').fill('anna@example.ch');
  await page.locator('#share-feedback .share-review__pick', { hasText: 'Anna' }).click();
  await expect(page.locator('#share-feedback .share-comments__status')).toHaveText('identity_sync_failed');
  await page.evaluate(() => { window.__readerNameFail = false; });
  await page.locator('#share-feedback .share-identity-bar__btn').click();
  await page.locator('#share-name-modal .share-review__pick', { hasText: 'Anna' }).click();
  await expect.poll(async () => (await calls(page, '/reader-name')).length).toBe(1);
  expect((await calls(page, '/reader-name'))[0].body.reader_email).toBe('anna@example.ch');
});

test('Wähler: scheitert der Anspruch zuerst, zieht der zweite Versuch die Mail trotzdem nach', async ({ page }) => {
  await gotoReview(page);
  await page.evaluate(() => {
    const orig = window.fetch;
    let first = true;
    window.fetch = (u, o) => {
      if (String(u).endsWith('/review/claim') && first) { first = false; return Promise.resolve(new Response('{}', { status: 500 })); }
      return orig(u, o);
    };
  });
  const picker = page.locator('#share-feedback .share-review__picker');
  await picker.locator('.share-review__email').fill('anna@example.ch');
  await picker.locator('.share-review__pick', { hasText: 'Anna' }).click();
  await expect(picker.locator('.share-comments__status')).toHaveText('form_error');
  await picker.locator('.share-review__pick', { hasText: 'Anna' }).click();
  await expect.poll(async () => (await calls(page, '/reader-name')).length).toBe(1);
});

const note = (page) => page.locator('#share-feedback textarea');
const DONE = (done_note) => ({
  reviewers: [{ id: 1, name: 'Anna', claimed: true, mine: true, done: true, ...(done_note === undefined ? {} : { done_note }) }],
  me: { id: 1, name: 'Anna', done: true },
});

test('Schlussnotiz überlebt Neuladen und Namenswechsel', async ({ page }) => {
  await gotoReview(page, ME_ANNA);
  await note(page).fill('Lange Notiz');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(note(page)).toHaveValue('Lange Notiz');
  await page.locator('#share-feedback .share-identity-bar__btn').click();
  await page.locator('#share-name-modal .share-review__pick', { hasText: 'Anna' }).click();
  await expect(page.locator('#share-name-modal')).toHaveCount(0);
  await expect(note(page)).toHaveValue('Lange Notiz');
});

for (const [label, serverNote] of [['ohne done_note vom Server', undefined], ['mit done_note vom Server', 'Wichtige Notiz']]) {
  test(`Schlussnotiz steht nach «Wieder öffnen» im Feld (${label})`, async ({ page }) => {
    await gotoReview(page, ME_ANNA);
    await note(page).fill('Wichtige Notiz');
    await page.evaluate((st) => { window.__reviewState = st; }, DONE(serverNote));
    await page.locator('#share-feedback .share-feedback__submit').click();
    await expect(page.locator('#share-feedback .share-review__done')).toBeVisible();
    // Der Server leert die Notiz beim Wiederöffnen.
    await page.evaluate((st) => { window.__reviewState = st; }, ME_ANNA);
    await page.locator('#share-feedback .share-composer__cancel').click();
    await expect(note(page)).toHaveValue('Wichtige Notiz');
    await page.locator('#share-feedback .share-feedback__submit').click();
    await expect.poll(async () => (await calls(page, '/review/done')).length).toBe(3);
    expect((await calls(page, '/review/done'))[2].body.note).toBe('Wichtige Notiz');
  });
}

for (const [label, initial, selector] of [
  ['Abschliessen', ME_ANNA, '#share-feedback .share-review__done'],
  ['Wieder öffnen', DONE('Gespeicherte Notiz'), '#share-feedback textarea'],
]) {
  test(`${label}: erfolgreiches Schreiben gilt auch, wenn der Abgleich danach scheitert`, async ({ page }) => {
    await gotoReview(page, initial);
    await page.evaluate(() => {
      const orig = window.fetch;
      window.__doneResponse = { status: 200, body: { ok: true } };
      window.fetch = (u, o) => {
        const read = (!(o && o.method) || o.method === 'GET') && /\/review\?/.test(String(u));
        return read ? Promise.resolve(new Response('{}', { status: 500 })) : orig(u, o);
      };
    });
    const button = page.locator(label === 'Abschliessen'
      ? '#share-feedback .share-feedback__submit'
      : '#share-feedback .share-composer__cancel');
    await button.click();
    await expect(page.locator(selector)).toBeVisible();
    if (label === 'Abschliessen') await expect(page.locator('#share-feedback .share-feedback__submit')).toHaveCount(0);
    else await expect(page.locator(selector)).toHaveValue('Gespeicherte Notiz');
  });
}

test('Schlussnotiz eines früheren Abschlusses (anderer Tab) kommt vom Server', async ({ page }) => {
  await gotoReview(page, DONE('Notiz von gestern'));
  await page.evaluate((st) => { window.__reviewState = st; }, ME_ANNA);
  await page.locator('#share-feedback .share-composer__cancel').click();
  await expect(note(page)).toHaveValue('Notiz von gestern');
});

test('Schlussnotiz überlebt einen verlorenen Anspruch', async ({ page }) => {
  await gotoReview(page, ME_ANNA);
  await note(page).fill('Lange Notiz');
  await page.evaluate(() => {
    window.__doneResponse = { status: 409, body: { error_code: 'REVIEWER_NOT_CLAIMED' } };
    window.__reviewState = { reviewers: [{ id: 1, name: 'Anna', claimed: true, mine: false, done: false }], me: null };
  });
  await page.locator('#share-feedback .share-feedback__submit').click();
  page.on('dialog', (d) => d.accept());
  await page.locator('#share-feedback .share-review__pick').click();
  await expect(note(page)).toHaveValue('Lange Notiz');
});

test('Auswahl: eigener Knopf für den Änderungsvorschlag, kommt im richtigen Modus', async ({ page }) => {
  await gotoReview(page, ME_ANNA);
  await selectInB1(page);
  await expect(page.locator('.share-sel-btn')).toBeVisible();
  await page.locator('.share-sel-suggest').click();
  await expect(page.locator('.share-composer__suggestion')).toBeVisible();
  await expect(page.locator('.share-sel')).toBeHidden();
});

test('Stelle streichen: leeres Feld sagt es vorher und sendet suggestion_delete', async ({ page }) => {
  await gotoReview(page, ME_ANNA);
  await selectInB1(page);
  await page.locator('.share-sel-suggest').click();
  const hint = page.locator('.share-replace-field__hint');
  await expect(hint).toHaveText('');
  await page.locator('.share-replace-field__erase').click();
  await expect(hint).toHaveText('suggestion_erase_hint');
  await expect(page.locator('.share-composer__suggestion')).toHaveValue('');
  await page.locator('.share-composer .share-composer__submit').click();
  await expect.poll(async () => (await calls(page, '/comment')).length).toBe(1);
  const [{ body }] = await calls(page, '/comment');
  expect(body.suggestion_delete).toBe(true);
  expect('suggestion' in body).toBe(false);
});

test('Drossel: die Meldung nennt die Wartezeit', async ({ page }) => {
  await page.addInitScript(() => { window.__postResponse = { status: 429, body: { error_code: 'RATE_LIMITED', retry_after: 200 } }; });
  await gotoReview(page, ME_ANNA);
  await selectInB1(page);
  await page.locator('.share-sel-btn').click();
  await page.locator('.share-composer__body').last().fill('Hm');
  await page.locator('.share-composer .share-composer__submit').click();
  await expect(page.locator('.share-composer .share-comments__status')).toHaveText('comment_rate_limited_min');
});

test('Streifen am Kopf: führt zur Namenswahl, verschwindet nach der Wahl', async ({ page }) => {
  await gotoReview(page);
  const bar = page.locator('#share-review-bar');
  await expect(bar).toBeVisible();
  await bar.locator('.share-composer__submit').click();
  await page.locator('#share-name-modal .share-review__pick', { hasText: 'Anna' }).click();
  await expect(bar).toHaveCount(0);
});

test('Streifen am Kopf: weggeklickt bleibt er auch nach dem Neuladen weg', async ({ page }) => {
  await gotoReview(page);
  await page.locator('.share-review-bar__close').click();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('#share-feedback .share-review__picker')).toBeVisible();
  await expect(page.locator('#share-review-bar')).toHaveCount(0);
});
