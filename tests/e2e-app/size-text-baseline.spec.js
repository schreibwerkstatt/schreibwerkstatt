// Umfangsangaben (`.size-text`) stehen auf der Schrift-Grundlinie des Namens
// ihrer Zeile — Seitenbaum, Buchorganizer, Kapitel-Übersicht. Boxen-Mitte oder
// Oberkante reicht nicht: Name und Umfang haben verschiedene Schriftgrössen.
// (Notebook-Kopf: notebook-subline-baseline.spec.js.)

const { test, expect } = require('./_helpers/warm-app');
const { bootApp } = require('./_helpers/app.js');

// [{ name, diff }] je sichtbarer Zeile: Grundlinie jeder Angabe minus die des Namens.
const measure = (page, rowSel, nameSel, itemSel) => page.evaluate(([rowSel, nameSel, itemSel]) => {
  const probe = (host, before) => {
    const m = document.createElement('span');
    m.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
    host.insertBefore(m, before);
    const y = m.getBoundingClientRect().top;
    m.remove();
    return y;
  };
  const baseline = (el) => {
    if (el.tagName !== 'INPUT') {
      // Eigene Hülle: in einem Flex-Kasten (Zähler) wäre der Messpunkt ein Flex-Item.
      const wrap = document.createElement('span');
      wrap.append(...el.childNodes);
      el.append(wrap);
      const y = probe(wrap, wrap.firstChild);
      el.replaceChildren(...wrap.childNodes);
      return y;
    }
    // Textfeld: gleich gesetzter Kasten an derselben Stelle.
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const box = document.createElement('div');
    box.style.cssText = `position:fixed;left:0;top:0;height:${r.height}px;display:flex;align-items:center;font:${cs.font};`;
    const line = document.createElement('span');
    line.textContent = 'x';
    box.append(line);
    document.body.append(box);
    const y = probe(line, line.firstChild) - box.getBoundingClientRect().top + r.top;
    box.remove();
    return y;
  };
  const vis = (el) => el && el.getClientRects().length > 0;
  return [...document.querySelectorAll(rowSel)].filter(vis).flatMap((row) => {
    const name = row.querySelector(nameSel);
    const y = baseline(name);
    return [...row.querySelectorAll(itemSel)].filter(vis).map((el) => ({
      name: `${(name.value || name.textContent).trim()} / ${el.textContent.trim()}`,
      diff: Math.round((baseline(el) - y) * 100) / 100,
      h: row.getBoundingClientRect().height,
    }));
  });
}, [rowSel, nameSel, itemSel]);

function check(where, rows, tol) {
  expect(rows.length, `${where}: keine Umfangsangabe gefunden`).toBeGreaterThan(0);
  const bad = rows.filter((r) => Math.abs(r.diff) > tol).map((r) => `${r.name}: ${r.diff}px (Zeile ${r.h}px)`);
  expect.soft(bad, `${where}: Grundlinie neben dem Namen`).toEqual([]);
}

test('Umfangsangaben stehen auf der Grundlinie des Namens', async ({ page }) => {
  await bootApp(page);
  await page.waitForFunction(() => Object.keys(window.__app.tokEsts || {}).length > 0);
  // Erste Zeile ohne, zweite mit Ideen-Zähler — beide Fälle müssen sitzen.
  await page.evaluate(() => {
    const ids = window.Alpine.store('nav').pages.map((p) => p.id);
    window.Alpine.store('badges').ideenCounts = { [ids[1]]: 3 };
    return window.Alpine.nextTick();
  });
  check('Baum, Abschnitte', await measure(page, '.page-tree .page-item', '.page-status-dot + span', '.size-text, .count-badge'), 0.6);
  check('Baum, Kapitel', await measure(page, '.tree-chapter-header', '.tree-chapter-name > span', '.size-text'), 0.6);

  await page.evaluate(() => window.__app.toggleBookOrganizerCard());
  await expect(page.locator('.card--organizer .size-text').first()).toBeVisible();
  check('Organizer, Kapitel', await measure(page, '.organizer-chapter-header', '.organizer-name--chapter', '.size-text'), 1);
  check('Organizer, Abschnitte', await measure(page, '.organizer-page', '.organizer-name', '.size-text'), 1);

  await page.evaluate(() => {
    const a = window.__app;
    a.kapitelReviewChapterId = String(window.Alpine.store('nav').pages[0].chapter_id);
    return a.toggleKapitelReviewCard();
  });
  await expect(page.locator('.kapitel-page-row .size-text').first()).toBeVisible();
  check('Kapitel-Übersicht', await measure(page, '.kapitel-page-row', '.kapitel-page-name > span:last-child', '.size-text, .kapitel-page-edited'), 0.6);
});
