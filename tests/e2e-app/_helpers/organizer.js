// Geteilte Helper der Buchorganizer-Specs gegen die ECHTE App
// (book-organizer.spec.js, book-organizer-drag-keys.spec.js).

const { expect } = require('@playwright/test');

// Klappt alle Kapitel auf: Ein-Abschnitt-Kapitel starten zu (ihre Kopfzeile
// traegt den Abschnitt), die Specs hier pruefen aber die Abschnittszeilen.
async function openOrganizer(page, { expand = true } = {}) {
  await page.evaluate(() => window.__app.toggleBookOrganizerCard());
  await expect(page.locator('.card--organizer')).toBeVisible();
  if (!expand) return;
  // Erst aufklappen, wenn der Neuaufbau beim Öffnen durch ist: onShow wartet auf
  // das Nachladen von Sortable und baut danach den Baum samt Aufklapp-Zustand
  // neu (_snapshotFromNav → _recomputeInitialOpenState). Ein expandAll() davor
  // wird überschrieben — in CI (langsameres Nachladen) fehlten dann die Zeilen
  // zugeklappter Kapitel. Darum wiederholen, bis jedes Kapitel offen ist.
  await expect.poll(() => page.evaluate(() => {
    const ctx = window.Alpine.$data(document.querySelector('.card--organizer'));
    if (!ctx.workTree?.length) return false;
    ctx.expandAll();
    const walk = (list) => list.flatMap((c) => [c, ...walk(c.subchapters || [])]);
    return walk(ctx.workTree).every((c) => ctx.chapterOpen[c.id]);
  }), { message: 'Organizer aufgebaut und alle Kapitel offen' }).toBe(true);
  await page.waitForFunction(() =>
    document.querySelectorAll('.card--organizer .organizer-page').length > 0);
}

// ── Eigene Fixtures fuer die folgenden Tests ─────────────────────────────────
// Kapitel + Seiten frisch anlegen, damit die Tests nicht von der Seed-Struktur
// abhaengen (Kapitelzahl entscheidet z.B. ueber den Start-Zuklapp-Zustand).
//
// `open` haelt fest, was noch nicht abgeraeumt ist: bricht ein Test vor seinem
// cleanupChapter ab, raeumt `cleanupSeedsAfterEach` nach. Why: alle Specs eines
// Shards teilen eine DB — ein liegengebliebenes Kapitel machte spaetere Specs rot,
// die auf «letzter Abschnitt des Buchs» bauen, und zwar in jedem Retry.
const open = new Set();

function cleanupSeedsAfterEach(test) {
  test.afterEach(async ({ page }) => {
    for (const id of [...open]) await cleanupChapter(page, id);
  });
}

async function seedChapter(page, bookId, name, pageNames) {
  const seeded = await page.evaluate(async ({ bid, n, pn }) => {
    const { contentRepo } = await import('/js/repo/content.js');
    const ch = await contentRepo.createChapter({ book_id: parseInt(bid, 10), name: n });
    const pages = [];
    for (const p of pn) {
      pages.push((await contentRepo.createPage({ book_id: parseInt(bid, 10), chapter_id: ch.id, name: p, html: '<p>x</p>' })).id);
    }
    await window.__app.loadPages();
    return { chapterId: ch.id, pageIds: pages };
  }, { bid: bookId, n: name, pn: pageNames });
  open.add(seeded.chapterId);
  return seeded;
}

async function cleanupChapter(page, chapterId) {
  await page.evaluate(async (cid) => {
    const { contentRepo } = await import('/js/repo/content.js');
    const nav = window.Alpine.store('nav');
    for (const p of nav.pages.filter((x) => x.chapter_id === cid)) {
      try { await contentRepo.deletePage(p.id); } catch {}
    }
    try { await contentRepo.deleteChapter(cid); } catch {}
  }, chapterId);
  open.delete(chapterId);
}

const organizerData = (page, fn, arg) => page.evaluate(({ src, a }) => {
  const ctx = window.Alpine.$data(document.querySelector('.card--organizer'));
  // eslint-disable-next-line no-new-func
  return new Function('ctx', 'a', `return (async () => { ${src} })()`)(ctx, a);
}, { src: fn, a: arg });

module.exports = { openOrganizer, seedChapter, cleanupChapter, cleanupSeedsAfterEach, organizerData };
