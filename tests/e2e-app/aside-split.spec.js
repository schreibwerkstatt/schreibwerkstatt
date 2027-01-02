// Split mit Leiste (layout/aside-split.css) in der echten App: Editor links,
// Seiten-Chat bzw. Referenz rechts in DERSELBEN Leiste. Geprüft wird, was nur
// mit vollem CSS und echtem Template-Baum stimmt:
//   - die Leiste steht neben dem Editor, in der Breite aus `--aside-w`;
//   - sie deckelt sich auf die Viewport-Höhe und scrollt als Ganzes, auch wenn
//     ihr Inhalt viel höher ist (sonst wäre ihr Ende — Eingabefeld — erst am
//     Seitenende erreichbar, während sie klebt);
//   - Im niedrigen Fenster teilen Chat und Referenz den Platz (`asideSlot`), der Split bleibt stehen.
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook } = require('./_helpers/app');

test('Leiste neben dem Editor: Breite, Viewport-Deckel, ein Platz für Chat und Referenz', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 700 });
  await bootApp(page);
  await selectSeededBook(page);

  await page.evaluate(async () => {
    const nav = window.Alpine.store('nav');
    await window.__app.selectPage(nav.pages[0]);
  });
  await expect(page.locator('#editor-card')).toBeVisible();

  await page.evaluate(() => window.__app.toggleChatCard());
  const chat = page.locator('#chat-card');
  await expect(chat).toBeVisible();

  const geo = await page.evaluate(() => {
    const ed = document.querySelector('#editor-card').getBoundingClientRect();
    const ch = document.querySelector('#chat-card').getBoundingClientRect();
    return { edRight: ed.right, chLeft: ch.left, chWidth: ch.width, vw: innerWidth };
  });
  expect(geo.chLeft, 'Leiste steht rechts neben dem Editor').toBeGreaterThan(geo.edRight);
  // --aside-w = clamp(380px, 30vw, 560px)
  expect(Math.round(geo.chWidth)).toBe(Math.round(Math.min(560, Math.max(380, geo.vw * 0.3))));

  // Inhalt weit über Viewport-Höhe: die Leiste darf trotzdem nicht höher werden
  // als der Klebe-Rahmen (innerHeight − --sticky-top − --sticky-bottom).
  await page.locator('#chat-messages').evaluate(el => { el.style.minHeight = '2000px'; });
  const cap = await chat.evaluate((el) => ({
    height: el.getBoundingClientRect().height,
    max: innerHeight - 24 - 24,
    scrolls: el.scrollHeight > el.clientHeight && getComputedStyle(el).overflowY === 'auto',
  }));
  expect(cap.height, 'Leiste deckelt sich auf den Viewport').toBeLessThanOrEqual(cap.max + 1);
  expect(cap.scrolls, 'Leiste scrollt als Ganzes').toBe(true);
  await page.locator('#chat-messages').evaluate(el => { el.style.minHeight = ''; });

  // Niedriges Fenster, kein Platz für zwei: die Referenz löst den Chat ab; der Split bleibt.
  await page.setViewportSize({ width: page.viewportSize().width, height: 650 });
  await page.evaluate(() => window.__app.toggleReferenceCard());
  await expect(page.locator('#reference-card')).toBeVisible();
  await expect(chat).toBeHidden();
  expect(await page.evaluate(() => window.__app.asideSlot)).toBe('reference');
  const refLeft = await page.locator('#reference-card').evaluate(el => el.getBoundingClientRect().left);
  expect(refLeft).toBeGreaterThan(geo.edRight);

  // Schliessen räumt den Platz, der Editor nimmt die volle Breite.
  await page.evaluate(() => window.__app.toggleReferenceCard());
  await expect(page.locator('#reference-card')).toBeHidden();
  expect(await page.evaluate(() => window.__app.editorAsideOpen)).toBe(false);
});

// Griff an der Spaltengrenze (aside-resize.js): Ziehen nach links verbreitert
// die Leiste, die Breite gilt für alle Leisten und überlebt einen Reload;
// Doppelklick setzt auf `--aside-w` zurück.
test('Leiste per Griff verbreitern, gespeichert, Doppelklick zurück', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 800 });
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async () => {
    await window.__app.selectPage(window.Alpine.store('nav').pages[0]);
    window.__app.toggleChatCard();
  });
  const chat = page.locator('#chat-card');
  await expect(chat).toBeVisible();
  const handle = page.locator('.main-aside-split.aside-split--beside > .aside-split-handle');
  await expect(handle).toBeVisible();
  await expect(handle).not.toHaveAttribute('aria-label', 'aside.resizeHandle');
  // In Ruhe sichtbar: der Strich steht im Fenster, auch bei langem Abschnitt.
  const mark = await handle.evaluate(el => {
    const cs = getComputedStyle(el, '::before');
    return { w: parseFloat(cs.width), h: parseFloat(cs.height), op: parseFloat(cs.opacity), scale: new DOMMatrix(cs.transform).a, pos: cs.position };
  });
  expect(mark).toEqual({ w: 4, h: 40, op: 0.35, scale: 0.5, pos: 'sticky' });
  // Einblend-Animation der Karte abwarten, sonst verschiebt sich die Geometrie
  // zwischen Messen und Ziehen.
  await page.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished.catch(() => {}))));

  const before = await chat.evaluate(el => el.getBoundingClientRect().width);
  const hb = await handle.boundingBox();
  // Griff sitzt im Spaltenabstand, links von der Leiste.
  const chLeft = await chat.evaluate(el => el.getBoundingClientRect().left);
  expect(hb.x + hb.width).toBeLessThanOrEqual(chLeft + 1);

  await page.mouse.move(hb.x + hb.width / 2, hb.y + 40);
  const tip = page.locator('.tip-layer');
  await expect(tip).toHaveClass(/tip-visible/);
  await expect(tip).toContainText(await page.evaluate(() => window.__app.t('colResize.tip')));
  // Zuwendung hebt nur den Strich hervor, nicht die spaltenhohe Trefferfläche.
  await expect.poll(() => handle.evaluate(el => getComputedStyle(el, '::before').opacity)).toBe('1');
  await expect(handle).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await page.mouse.down();
  await expect(tip, 'kein Tooltip während des Ziehens').not.toHaveClass(/tip-visible/);
  await page.mouse.move(hb.x + hb.width / 2 - 150, hb.y + 40, { steps: 5 });
  await page.mouse.up();
  const after = await chat.evaluate(el => el.getBoundingClientRect().width);
  expect(Math.round(after - before)).toBe(150);
  expect(await page.evaluate(() => localStorage.getItem('aside-width'))).toBe(String(Math.round(after)));

  // Esc während des Ziehens: wie vorher, und die Leiste bleibt offen.
  const hbEsc = await handle.boundingBox();
  await page.mouse.move(hbEsc.x + 3, hbEsc.y + 40);
  await page.mouse.down();
  await page.mouse.move(hbEsc.x - 80, hbEsc.y + 40, { steps: 3 });
  expect(Math.round(await chat.evaluate(el => el.getBoundingClientRect().width))).toBeGreaterThan(Math.round(after) + 50);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(Math.round(await chat.evaluate(el => el.getBoundingClientRect().width))).toBe(Math.round(after));
  expect(await page.evaluate(() => localStorage.getItem('aside-width'))).toBe(String(Math.round(after)));

  // Über den 50vw-Deckel hinaus: die gespeicherte Breite folgt dem Bild.
  const hb2 = await handle.boundingBox();
  await page.mouse.move(hb2.x + 3, hb2.y + 40);
  await page.mouse.down();
  await page.mouse.move(0, hb2.y + 40, { steps: 5 });
  await page.mouse.up();
  const capped = await chat.evaluate(el => el.getBoundingClientRect().width);
  expect(Math.round(capped)).toBe(800);
  expect(await page.evaluate(() => localStorage.getItem('aside-width'))).toBe('800');

  await handle.dblclick();
  expect(Math.round(await chat.evaluate(el => el.getBoundingClientRect().width))).toBe(Math.round(before));
  expect(await page.evaluate(() => localStorage.getItem('aside-width'))).toBeNull();
});

// Lange Sitzungsliste unter dem Verlauf: die Leiste ist auf den Viewport
// gedeckelt, und im Flex-Fluss darf nur der Verlauf schrumpfen (min-height: 0).
// Ohne eigenen Deckel an der Verlaufs-Sektion frässe eine Liste mit vielen
// Sitzungen den Nachrichtenverlauf auf wenige Pixel. Geteilt von allen
// Chat-Leisten — geprüft am Abschnitts-, Recherche- und Ideen-Chat.
test('viele Sitzungen: der Nachrichtenverlauf behält seine Höhe, die Liste kommt in Schritten', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const LONG = 'Lorem ipsum dolor sit amet. '.repeat(120);

  // Beim Öffnen lädt die Karte ihre Sitzungsliste (nach dem Anlegen ein zweites
  // Mal); käme eine Antwort nach dem Einspielen, überschriebe sie die 20 Zeilen.
  let listsInFlight = 0;
  const isList = (r) => /\/chat\/sessions\//.test(r.url());
  page.on('request', (r) => { if (isList(r)) listsInFlight++; });
  page.on('requestfinished', (r) => { if (isList(r)) listsInFlight--; });
  page.on('requestfailed', (r) => { if (isList(r)) listsInFlight--; });

  async function fill(host, prefix) {
    // Ruhe = 300 ms lang keine Ladung unterwegs (die zweite folgt auf die erste).
    let quietSince = 0;
    await expect.poll(() => {
      if (listsInFlight) quietSince = 0;
      else quietSince ||= Date.now();
      return quietSince > 0 && Date.now() - quietSince >= 300;
    }, { intervals: [50] }).toBe(true);
    await page.evaluate(({ host, prefix, LONG }) => {
      const d = window.Alpine.$data(document.querySelector(host));
      d[prefix + 'Messages'] = [
        { id: 1, role: 'user', content: 'Frage' },
        { id: 2, role: 'assistant', content: LONG, context_info: {} },
      ];
      d[prefix + 'Sessions'] = Array.from({ length: 20 }, (_, i) => ({ id: 1000 + i, title: 'Sitzung ' + i, last_message_at: '2026-12-01T10:00:00Z' }));
    }, { host, prefix, LONG });
  }
  async function expectRoomy(card, messages) {
    await expect.poll(() => page.locator(card + ' .chat-session-item').count()).toBe(5); // Rest hinter «Weitere anzeigen»
    const geo = await page.evaluate(({ card, messages }) => {
      const c = document.querySelector(card);
      return {
        msgH: document.querySelector(messages).getBoundingClientRect().height,
        cardH: c.getBoundingClientRect().height,
      };
    }, { card, messages });
    expect(geo.msgH, `${messages}: Verlauf nicht zusammengedrückt`).toBeGreaterThan(230);
    expect(geo.cardH, `${card}: Leiste bleibt im Viewport`).toBeLessThanOrEqual(900 - 48 + 1);
  }

  await page.evaluate(async () => {
    await window.__app.selectPage(window.Alpine.store('nav').pages[0]);
    window.__app.toggleChatCard();
  });
  await expect(page.locator('#chat-card')).toBeVisible();
  // Erst nach dem Laden der eigenen Sitzung einspielen, sonst überschreibt sie den Verlauf.
  await page.waitForFunction(() => !!window.Alpine.$data(document.getElementById('chat-card')).chatSessionId);
  await fill('#chat-card', 'chat');
  await expectRoomy('#chat-card', '#chat-messages');

  await page.evaluate((id) => { location.hash = `#book/${id}/recherche`; }, bookId);
  await expect(page.locator('#recherche-card')).toBeVisible();
  await page.evaluate(() => { window.Alpine.store('config').researchChatEnabled = true; });
  await page.locator('#recherche-card .card-header-aside button[aria-pressed]').first().click();
  await expect(page.locator('#research-chat-card')).toBeVisible();
  await page.waitForFunction(() => window.Alpine.$data(document.querySelector('#recherche-card')).researchChatSessionId != null);
  await fill('#recherche-card', 'researchChat');
  await expectRoomy('#research-chat-card', '#research-chat-messages');

  await page.evaluate(() => window.__app.toggleIdeenBoardCard());
  await expect(page.locator('.card--ideenboard')).toBeVisible();
  await page.locator('.card--ideenboard .card-header button[aria-pressed]').first().click();
  await expect(page.locator('#ideen-chat-card')).toBeVisible();
  await page.waitForFunction(() => window.Alpine.$data(document.querySelector('.card--ideenboard')).ideenChatSessionId != null);
  await fill('.card--ideenboard', 'ideenChat');
  await expectRoomy('#ideen-chat-card', '#ideen-chat-messages');
});

// Ränder des Viewport-Deckels am Abschnitts-Chat: knapp an der Breiten-Grenze
// (1280 px, Split gerade aktiv) bei niedrigem Viewport (600 px) mit langem
// Verlauf und langer Sitzungsliste, sowie ganz ohne Gespräch. In beiden Fällen
// bleibt die Leiste im Klebe-Rahmen und ihr Eingabefeld erreichbar: nach dem
// Hinscrollen liegt es im Viewport und wird von nichts verdeckt.
async function openPageChat(page, width, height) {
  await page.setViewportSize({ width, height });
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async () => {
    await window.__app.selectPage(window.Alpine.store('nav').pages[0]);
    window.__app.toggleChatCard();
  });
  await expect(page.locator('#chat-card')).toBeVisible();
  // Die Session-ID steht, bevor die Sitzungsliste geladen ist: erst nach dem ganzen
  // Anlegen einspielen, sonst überschreibt die Server-Antwort die eingespielte Liste.
  await page.waitForFunction(() => {
    const d = window.Alpine.$data(document.getElementById('chat-card'));
    return !!d.chatSessionId && !d._newChatSessionInFlight;
  });
}

async function expectInputReachable(page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished.catch(() => {}))));
  const geo = await page.evaluate(() => {
    const card = document.getElementById('chat-card');
    const ed = document.getElementById('editor-card').getBoundingClientRect();
    const input = card.querySelector('.chat-input');
    input.scrollIntoView({ block: 'nearest' });
    const r = input.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return {
      split: card.getBoundingClientRect().left > ed.right,
      cardH: card.getBoundingClientRect().height,
      max: innerHeight - 24 - 24,
      top: r.top, bottom: r.bottom, vh: innerHeight, h: r.height,
      hit: hit === input,
    };
  });
  expect(geo.split, 'Leiste steht neben dem Editor').toBe(true);
  expect(geo.cardH, 'Leiste deckelt sich auf den Viewport').toBeLessThanOrEqual(geo.max + 1);
  expect(geo.h, 'Eingabefeld nicht zusammengedrückt').toBeGreaterThan(20);
  expect(geo.top, 'Eingabefeld im Viewport (oben)').toBeGreaterThanOrEqual(0);
  expect(geo.bottom, 'Eingabefeld im Viewport (unten)').toBeLessThanOrEqual(geo.vh + 1);
  expect(geo.hit, 'Eingabefeld nicht verdeckt').toBe(true);
}

test('1280×600 mit langem Verlauf und vielen Sitzungen: Eingabe der Leiste bleibt erreichbar', async ({ page }) => {
  await openPageChat(page, 1280, 600);
  const LONG = 'Lorem ipsum dolor sit amet. '.repeat(120);
  await page.evaluate((LONG) => {
    const d = window.Alpine.$data(document.getElementById('chat-card'));
    d.chatMessages = [
      { id: 1, role: 'user', content: 'Frage' },
      { id: 2, role: 'assistant', content: LONG, context_info: {} },
    ];
    d.chatSessions = Array.from({ length: 20 }, (_, i) => ({ id: 1000 + i, title: 'Sitzung ' + i, last_message_at: '2026-12-01T10:00:00Z' }));
  }, LONG);
  await expect.poll(() => page.locator('#chat-card .chat-session-item').count()).toBe(5);
  await expectInputReachable(page);
  const msgH = await page.locator('#chat-messages').evaluate(el => el.getBoundingClientRect().height);
  expect(msgH, 'Verlauf behält sichtbare Höhe').toBeGreaterThan(60);
});

test('0 Gespräche im Abschnitts-Chat: Leiste im Rahmen, Leerhinweis sichtbar, Eingabe erreichbar', async ({ page }) => {
  await openPageChat(page, 1280, 600);
  await page.evaluate(() => {
    const d = window.Alpine.$data(document.getElementById('chat-card'));
    d.chatMessages = [];
    d.chatSessions = [];
  });
  await expect(page.locator('#chat-card .chat-session-item')).toHaveCount(0);
  await expect(page.locator('#chat-messages .card-empty-hint')).toBeVisible();
  await expectInputReachable(page);
});
