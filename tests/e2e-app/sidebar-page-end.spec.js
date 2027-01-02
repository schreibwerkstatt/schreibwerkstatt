// Klebender Seitenbaum am Seitenende (layout/base.css, layout/sidebar.css):
// der untere Rand des Body und der untere Klebe-Abstand sind derselbe Wert
// (`--sticky-bottom`). Ist der Rand grösser, schiebt das Ende von `.layout` die
// Leiste nach oben — bei nachladenden Listen (list-window.js) springt sie dann
// bei jedem Einholen des Listenendes hin und her.
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook } = require('./_helpers/app');

for (const jobBar of [0, 80]) {
  test(`Seitenbaum bleibt am Seitenende stehen (Job-Leiste ${jobBar}px)`, async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 700 });
    await bootApp(page);
    await selectSeededBook(page);

    const geo = await page.evaluate(async (bar) => {
      const root = document.documentElement;
      const main = document.querySelector('.layout-main');
      const side = document.querySelector('.layout-sidebar');
      const tree = side.querySelector('.page-tree');
      const oldBar = root.style.getPropertyValue('--job-queue-h');
      const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      root.style.setProperty('--job-queue-h', `${bar}px`);
      main.style.minHeight = '3000px'; // lange Karte
      tree.style.minHeight = '3000px'; // Baum füllt die Leiste
      window.scrollTo({ top: 1000, behavior: 'instant' });
      await frame();
      const middle = side.getBoundingClientRect().top;
      window.scrollTo({ top: root.scrollHeight, behavior: 'instant' });
      await frame();
      const out = {
        middle,
        end: side.getBoundingClientRect().top,
        rest: root.scrollHeight - innerHeight - scrollY,
        bottomGap: innerHeight - side.getBoundingClientRect().bottom,
      };
      main.style.minHeight = '';
      tree.style.minHeight = '';
      root.style.setProperty('--job-queue-h', oldBar);
      window.scrollTo({ top: 0, behavior: 'instant' });
      return out;
    }, jobBar);

    expect(geo.rest, 'am Seitenende').toBeLessThanOrEqual(1);
    expect(geo.middle, 'klebt mitten in der Seite').toBeCloseTo(24, 0);
    expect(geo.end, 'klebt am Seitenende auf derselben Höhe').toBeCloseTo(geo.middle, 0);
    expect(geo.bottomGap, 'endet über der Job-Leiste').toBeGreaterThanOrEqual(jobBar);
  });
}

// Dieselbe Regel für die Leiste rechts (layout/aside-split.css): ein eigener
// unterer Aussenabstand der Karte zählt beim Kleben mit und schöbe sie hoch.
test('Rechte Leiste in voller Höhe bleibt am Seitenende stehen', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 700 });
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(() => window.__app.selectPage(window.Alpine.store('nav').pages[0]));
  await expect(page.locator('#editor-card')).toBeVisible();
  await page.evaluate(() => window.__app.toggleChatCard());
  await expect(page.locator('#chat-card')).toBeVisible();

  const geo = await page.evaluate(async () => {
    const root = document.documentElement;
    const editor = document.querySelector('#editor-card');
    const aside = document.querySelector('#chat-card');
    const messages = document.querySelector('#chat-messages');
    const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    editor.style.minHeight = '3000px'; // langer Abschnitt
    messages.style.minHeight = '2000px'; // Leiste füllt ihren Deckel
    // Einblende-Animation der Karte verschiebt sie noch um einige Pixel.
    await Promise.all(aside.getAnimations().map(an => an.finished));
    window.scrollTo({ top: 1000, behavior: 'instant' });
    await frame();
    const middle = aside.getBoundingClientRect().top;
    window.scrollTo({ top: root.scrollHeight, behavior: 'instant' });
    await frame();
    const out = {
      middle,
      end: aside.getBoundingClientRect().top,
      height: aside.getBoundingClientRect().height,
      rest: root.scrollHeight - innerHeight - scrollY,
    };
    editor.style.minHeight = '';
    messages.style.minHeight = '';
    window.scrollTo({ top: 0, behavior: 'instant' });
    return out;
  });

  expect(geo.rest, 'am Seitenende').toBeLessThanOrEqual(1);
  expect(geo.height, 'Leiste füllt den Klebe-Rahmen').toBeCloseTo(700 - 24 - 24, 0);
  expect(geo.middle, 'klebt mitten im Abschnitt').toBeCloseTo(24, 0);
  expect(geo.end, 'klebt am Seitenende auf derselben Höhe').toBeCloseTo(geo.middle, 0);
});

// Unterkanten der SICHTBAREN Karten, nicht ihrer Hüllen: der Aussenabstand der
// `.card` gilt nur zwischen gestapelten Karten. Bliebe er an der letzten Karte
// einer Spalte stehen, endeten Baum, Text und Leiste auf verschiedener Höhe.
async function openSection(page, width, { chat }) {
  await page.setViewportSize({ width, height: 700 });
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(() => window.__app.selectPage(window.Alpine.store('nav').pages[0]));
  await expect(page.locator('#editor-card')).toBeVisible();
  if (chat) {
    await page.evaluate(() => window.__app.toggleChatCard());
    await expect(page.locator('#chat-card')).toBeVisible();
  }
}

for (const chat of [true, false]) {
  test(`Seitenende: Spalten schliessen unten bündig ab (${chat ? 'mit' : 'ohne'} Leiste)`, async ({ page }) => {
    await openSection(page, 1400, { chat });
    const geo = await page.evaluate(async (withChat) => {
      const q = (s) => document.querySelector(s);
      const cards = { baum: q('#partial-sidebar > .card'), text: q('#editor-card') };
      if (withChat) cards.chat = q('#chat-card');
      const fill = [q('.layout-sidebar .page-tree'), q('#editor-card'), ...(withChat ? [q('#chat-messages')] : [])];
      const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      for (const el of fill) el.style.minHeight = '3000px';
      await Promise.all(Object.values(cards).flatMap(c => c.getAnimations()).map(an => an.finished));
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
      await frame();
      const out = Object.fromEntries(Object.entries(cards).map(([k, c]) => [k, Math.round(c.getBoundingClientRect().bottom)]));
      for (const el of fill) el.style.minHeight = '';
      window.scrollTo({ top: 0, behavior: 'instant' });
      return out;
    }, chat);
    expect(geo).toEqual({ baum: 676, text: 676, ...(chat ? { chat: 676 } : {}) });
  });
}

// aside-drop.js: ganz oben beginnen beide unter dem App-Kopf und sind um diesen Weg kürzer.
test('Langer Baum endet auf jeder Scrollhöhe im Fenster, bündig mit der Leiste', async ({ page }) => {
  await openSection(page, 1400, { chat: true });
  const geo = await page.evaluate(async () => {
    const q = (s) => document.querySelector(s);
    const tree = q('.layout-sidebar .page-tree');
    const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    tree.style.minHeight = '3000px';
    q('#editor-card').style.minHeight = '3000px';
    for (const an of q('#chat-card').getAnimations()) an.finish();
    const out = [];
    for (const top of [0, 60, 1000, 0]) {
      window.scrollTo({ top, behavior: 'instant' });
      await frame();
      out.push(['#partial-sidebar > .card', '#chat-card'].map(s => Math.round(q(s).getBoundingClientRect().bottom)));
    }
    tree.style.minHeight = '';
    q('#editor-card').style.minHeight = '';
    return out;
  });
  for (const [baum, chat] of geo) {
    expect(baum, JSON.stringify(geo)).toBe(chat);
    expect(Math.abs(baum - 676), JSON.stringify(geo)).toBeLessThanOrEqual(1);
  }
  // Die Striche beider Griffe stehen auf gleicher Höhe, in der Fenstermitte.
  const marks = await page.evaluate(() => ['.sidebar-resize-handle', '.aside-split--beside > .aside-split-handle'].map(s => {
    const cs = getComputedStyle(document.querySelector(s), '::before');
    return [cs.position, cs.top];
  }));
  expect(marks).toEqual([['sticky', '330px'], ['sticky', '330px']]);
});

test('Leiste unter dem Text (960–1279 px): der Abstand dazwischen bleibt', async ({ page }) => {
  await openSection(page, 1100, { chat: true });
  const gap = await page.evaluate(async () => {
    const ed = document.querySelector('#editor-card');
    const ch = document.querySelector('#chat-card');
    await Promise.all([ed, ch].flatMap(c => c.getAnimations()).map(an => an.finished));
    return ch.getBoundingClientRect().top - ed.getBoundingClientRect().bottom;
  });
  expect(Math.round(gap)).toBe(16);
});
