// Satzbild des BUCHEDITORS gegen die ECHTE App (volles CSS): Abstände vor/nach
// Kapitel, Unterkapitel und Abschnittstitel, Rangfolge der Schriftgrössen,
// stehender Kapitelkopf und Zustands-Strich am aktiven Abschnitt. Alles
// Geometrie — am CSS-Text nicht ablesbar (`content-visibility` schneidet ab,
// `position: sticky` klebt nur im eigenen Elternelement).

const { test, expect } = require('./_helpers/warm-app');
const { card, data, openBookEditor, settleActivation } = require('./_helpers/book-editor');

const absatz = (n) => '<p>In der Kindheit schienen sie unzertrennbar: Bäche stauen, Wälder erkunden, Hütten bauen. Es war eine Verbindung, die funktionierte.</p>'.repeat(n);
const LANG = 'Ein Kapitel mit einem sehr langen Titel, der in der Textspalte ganz sicher auf zwei Zeilen umbricht';

async function openSample(page, { lang = false } = {}) {
  await page.route(/\/book-editor\/\d+\/contents/, async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    const src = json.pages;
    json.chapters = [
      { id: 9001, name: lang ? LANG : 'Der Vater', parentId: null },
      { id: 9002, name: 'Die Brüder', parentId: 9001 },
      { id: 9004, name: 'Am Wasser', parentId: 9002 },
      { id: 9005, name: 'Zu Hause', parentId: 9001 },
      { id: 9003, name: 'Der Künstler', parentId: null },
    ];
    const mk = (i, pageName, chapterId, html) => ({
      ...src[i % src.length], pageId: 8000 + i, pageName, chapterId,
      chapterName: json.chapters.find((c) => c.id === chapterId).name, html,
    });
    json.pages = [
      mk(0, 'Die zweite Runde', 9001, absatz(2)),
      mk(1, 'Was macht Adrian?', 9001, absatz(12)),
      mk(2, 'Am Bach', 9002, absatz(1) + '<h2>Zwischentitel</h2>' + absatz(12)),
      mk(6, 'Am Steg', 9002, absatz(2)),
      mk(3, 'Das Wehr', 9004, absatz(2)),
      mk(7, 'Die Schleuse', 9004, absatz(2)),
      mk(8, 'Einziger Abschnitt', 9005, absatz(2)), // einziger im Kapitel → kein Titel
      mk(4, 'Der Künstler', 9003, absatz(2)), // heisst wie das Kapitel → kein Titel
      mk(5, 'Das Atelier', 9003, absatz(20)),
    ];
    await route.fulfill({ response: res, json });
  });
  await page.setViewportSize({ width: 1500, height: 900 });
  await openBookEditor(page);
}

// Abstände zwischen den Zeilenkästen, wie Word sie zählt. Die Knopfzeile am
// Abschnittsende (book-editor-page-foot) ist Bedienung, kein Satz: ihre Höhe zählt
// nicht mit, der Raum darum herum schon.
const measure = (page) => card(page).locator('.book-editor-stream').evaluate((stream) => {
  // Übersprungene Zeilen melden sonst ihre geschätzte Höhe.
  for (const row of stream.children) row.style.contentVisibility = 'visible';
  const out = {};
  let prev = null;
  let prevKey = null;
  let prevCard = null;
  let foot = 0;
  for (const el of stream.querySelectorAll('.book-editor-chapter-name, .book-editor-page-name, .book-editor-page-body > *')) {
    if (!el.textContent) continue;
    const box = el.getBoundingClientRect();
    const key = el.closest('.book-editor-page-body') && el.tagName === 'P' ? 'text' : el.textContent;
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (key !== 'text') out[key] = { before: prev === null ? null : box.top - prev - (el.closest('.book-editor-page-card') === prevCard ? 0 : foot), size };
    prevCard = el.closest('.book-editor-page-card');
    foot = prevCard?.querySelector('.book-editor-page-foot')?.offsetHeight || 0;
    if (prevKey && prevKey !== 'text') out[prevKey].after = box.top - prev;
    prev = box.bottom;
    prevKey = key;
  }
  return out;
});

const near = (value, target, what) => expect(Math.abs(value - target), `${what}: ${value} statt ${target}`).toBeLessThanOrEqual(1.5);

test('Abstände: vor dem Titel mehr als danach, je höher die Ebene desto mehr', async ({ page }) => {
  await openSample(page);
  const m = await measure(page);
  near(m['Der Künstler'].before, 72, 'vor Kapitel');
  near(m['Der Künstler'].after, 24, 'nach Kapitel ohne eigenen Abschnittstitel');
  near(m['Zu Hause'].after, 24, 'nach Unterkapitel ohne eigenen Abschnittstitel');
  near(m['Der Vater'].after, 24, 'nach Kapitel');
  near(m['Die Brüder'].before, 52, 'vor Unterkapitel');
  near(m['Die Brüder'].after, 16, 'nach Unterkapitel');
  near(m['Am Wasser'].before, 40, 'vor dritter Ebene');
  near(m['Am Wasser'].after, 12, 'nach dritter Ebene');
  near(m['Was macht Adrian?'].before, 40, 'vor Abschnitt');
  near(m['Was macht Adrian?'].after, 10, 'nach Abschnitt');
});

test('Rangfolge: Zwischentitel im Text nie grösser als die Gliederung darüber', async ({ page }) => {
  await openSample(page);
  const m = await measure(page);
  const sizes = ['Der Vater', 'Die Brüder', 'Am Wasser', 'Was macht Adrian?', 'Zwischentitel'].map((k) => m[k].size);
  expect(sizes).toEqual([26, 22, 18, 16, 16]);
});

test('Zustands-Strich liegt innerhalb der Zeile und wird nicht abgeschnitten', async ({ page }) => {
  await openSample(page);
  for (const width of [1500, 700]) {
    await page.setViewportSize({ width, height: 900 });
    const g = await card(page).locator('.book-editor-page-card').first().evaluate((el) => {
      const row = el.closest('.book-editor-row').getBoundingClientRect();
      return {
        strich: el.getBoundingClientRect().left + parseFloat(getComputedStyle(el, '::before').left),
        zeile: row.left,
        stream: el.closest('.book-editor-stream').getBoundingClientRect().left,
      };
    });
    expect(g.strich, `Breite ${width}`).toBeGreaterThanOrEqual(g.zeile - 0.5);
    expect(g.zeile, `Breite ${width}: Zeile bleibt im Blatt`).toBeGreaterThanOrEqual(g.stream - 0.5);
  }
});

// Abschnitt so scrollen, dass seine Mitte oben anliegt; liefert, was oben klebt.
const stuckAt = (page, pageId) => page.evaluate(async (id) => {
  const el = document.querySelector(`.card--bookeditor [data-outline-page-id="${id}"]`);
  window.scrollBy(0, el.getBoundingClientRect().top + 150);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const x = el.getBoundingClientRect().left + 20;
  const hit = document.elementFromPoint(x, 20)?.closest('.book-editor-chapter-header');
  const rows = [...document.querySelectorAll('.card--bookeditor .book-editor-row--chapter')]
    .map((r) => r.getBoundingClientRect()).filter((r) => r.top <= 1);
  return { name: hit?.querySelector('.book-editor-chapter-name').textContent ?? null, bottoms: rows.map((r) => Math.round(r.bottom)) };
}, pageId);

test('Kapitelkopf bleibt beim Scrollen stehen, das nächste Kapitel löst ihn ab', async ({ page }) => {
  await openSample(page, { lang: true });
  const vater = await stuckAt(page, 8001);
  expect(vater.name).toBe(LANG);
  const brueder = await stuckAt(page, 8002);
  expect(brueder.name).toBe('Die Brüder');
  // Der umbrochene Kopf darunter schaut nicht hervor: gleiche Unterkante.
  expect(Math.max(...brueder.bottoms) - brueder.bottoms.at(-1)).toBeLessThanOrEqual(1);
  expect((await stuckAt(page, 8005)).name).toBe('Der Künstler');
});

test('Sprung und Cursor landen nicht unter dem stehenden Kapitelkopf', async ({ page }) => {
  await openSample(page);
  await data(page, (d) => d.scrollToBlock(8005));
  const top = () => card(page).locator('[data-outline-page-id="8005"]').evaluate((el) => {
    const bar = Math.max(...[...document.querySelectorAll('.card--bookeditor .book-editor-row--chapter')]
      .map((r) => r.getBoundingClientRect()).filter((r) => r.top <= 1).map((r) => r.bottom));
    return Math.round(el.getBoundingClientRect().top - bar);
  });
  await expect.poll(top).toBeGreaterThanOrEqual(0);
  await expect.poll(top).toBeLessThan(40);

  // Pfeil nach oben über den Bildrand hinaus: die Cursorzeile bleibt sichtbar.
  const body = card(page).locator('[data-book-editor-page="8005"]');
  await body.locator('p').nth(8).scrollIntoViewIfNeeded();
  await body.locator('p').nth(8).click();
  await settleActivation(page);
  await page.evaluate(() => {
    const r = getSelection().getRangeAt(0).getBoundingClientRect();
    window.scrollBy(0, r.top - 90);
  });
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowUp');
  await expect.poll(() => page.evaluate(() => {
    const caret = getSelection().getRangeAt(0).getBoundingClientRect().top;
    const bar = Math.max(...[...document.querySelectorAll('.card--bookeditor .book-editor-row--chapter')]
      .map((r) => r.getBoundingClientRect()).filter((r) => r.top <= 1).map((r) => r.bottom));
    return Math.round(caret - bar);
  })).toBeGreaterThanOrEqual(0);
});
