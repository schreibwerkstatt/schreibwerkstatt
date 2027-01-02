// Umfangsangaben (`.size-text`) stehen auf der Schrift-Grundlinie des Namens
// ihrer Zeile — Seitenbaum, Buchorganizer, Kapitel-Übersicht. Boxen-Mitte oder
// Oberkante reicht nicht: Name und Umfang haben verschiedene Schriftgrössen.
// Im Seitenbaum gilt das für einzeilige Namen, bei umbrochenen die Mitte.
// (Notebook-Kopf: notebook-subline-baseline.spec.js.)

const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook } = require('./_helpers/app.js');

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
      wrapped: name.offsetHeight > 1.5 * 1.3 * parseFloat(getComputedStyle(name).fontSize),
    }));
  });
}, [rowSel, nameSel, itemSel]);

// Baum: Plaketten und Kürzel, die andere Specs des Shards hinterlassen, können einen
// Namen umbrechen; umbrochene prüft der Test unten eigens.
const oneLine = (rows) => rows.filter((r) => !r.wrapped);

function check(where, rows, tol) {
  expect(rows.length, `${where}: keine Umfangsangabe gefunden`).toBeGreaterThan(0);
  const bad = rows.filter((r) => Math.abs(r.diff) > tol).map((r) => `${r.name}: ${r.diff}px (Zeile ${r.h}px)`);
  expect.soft(bad, `${where}: Grundlinie neben dem Namen`).toEqual([]);
}

test('Umfangsangaben stehen auf der Grundlinie des Namens', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  await page.waitForFunction(() => Object.keys(window.__app.tokEsts || {}).length > 0);
  // Erste Zeile ohne, zweite mit Ideen-Zähler — beide Fälle müssen sitzen.
  await page.evaluate(() => {
    const ids = window.Alpine.store('nav').pages.map((p) => p.id);
    Object.assign(window.Alpine.store('badges'), { ideenCounts: { [ids[1]]: 3 }, rechercheCounts: {}, shareCommentCounts: {} });
    return window.Alpine.nextTick();
  });
  await expect(page.locator('.page-tree .page-item .count-badge:visible')).toHaveText(['3']);
  check('Baum, Abschnitte', oneLine(await measure(page, '.page-tree .page-item', '.page-status-dot + span', '.size-text, .count-badge')), 0.6);
  check('Baum, Kapitel', oneLine(await measure(page, '.tree-chapter-header', '.tree-chapter-name > span', '.size-text')), 0.6);

  // Bricht der Name um, stehen Umfang und Zähler mittig zu allen Zeilen.
  const wrapped = await page.evaluate(async () => {
    const nav = window.Alpine.store('nav');
    const chapter = nav.tree.find((x) => x.type === 'chapter' && !x.solo && x.pages.length > 1);
    const names = [chapter, chapter.pages[1]];
    const before = names.map((x) => x.name);
    names.forEach((x) => { x.name = 'Ein langer Titel, der im Seitenbaum sicher umbricht'; });
    await window.Alpine.nextTick();
    const mid = (r) => r.top + r.height / 2;
    const rows = [
      [`.tree-chapter-header[data-tree-key="c${chapter.id}"]`, '.tree-chapter-name', '.tree-chapter-meta'],
      [`.page-item[data-page-id="${chapter.pages[1].id}"]`, '.page-name', '.tok-stats'],
    ].map(([row, name, meta]) => {
      const el = document.querySelector(row);
      const n = el.querySelector(name);
      const nr = n.getBoundingClientRect();
      return { row, lines: nr.height / (1.3 * parseFloat(getComputedStyle(n).fontSize)),
        diff: mid(el.querySelector(meta).getBoundingClientRect()) - mid(nr) };
    });
    names.forEach((x, i) => { x.name = before[i]; });
    await window.Alpine.nextTick();
    return rows;
  });
  for (const r of wrapped) {
    expect(r.lines, `${r.row}: Name bricht um`).toBeGreaterThan(1.5);
    expect.soft(Math.abs(r.diff), `${r.row}: mittig zum umbrochenen Namen`).toBeLessThan(2);
  }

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
