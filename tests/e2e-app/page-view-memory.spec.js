// Zurück/Vorwärts und Neuladen zeigen den Abschnitt so, wie er verlassen wurde:
// Leiste (Referenz mit Reiter, Umfang, Scroll; Chat mit Gespräch) und Textstelle
// (public/js/app/page-view-memory.js). Neu geöffnet startet er ohne Leiste.
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook, waitBooted } = require('./_helpers/app');

const FIGS = Array.from({ length: 40 }, (_, i) => ({
  id: `memo_f${i}`, name: `Merkfigur ${i}`, typ: 'nebenfigur', beschreibung: 'Text zur Figur.',
  kapitel: [], eigenschaften: [], beziehungen: [],
}));
const LONG = Array.from({ length: 80 }, (_, i) => `<p>Absatz ${i} mit etwas Text darin.</p>`).join('');
const VIEW = '#editor-card .page-view-wrap > .page-content-view';
const REF_BODY = '#reference-card .reference-body';

const app = (page, fn, arg) => page.evaluate(fn, arg);
const slot = (page) => app(page, () => (window.__app.showEditorCard ? window.__app.asideSlot : 'kein Editor'));
const scrollTop = (page, sel) => app(page, (s) => document.querySelector(s).scrollTop, sel);

async function open(page, id) {
  await app(page, (pid) => window.__app.selectPage(window.Alpine.store('nav').pages.find(p => p.id === pid)), id);
  await onPage(page, id);
}
async function onPage(page, id) {
  await expect.poll(() => app(page, () => (window.__app.showEditorCard && window.__app.originalHtml != null ? window.__app.currentPage?.id : null))).toBe(id);
  await expect.poll(() => app(page, () => location.hash)).toContain(`/page/${id}`);
}
async function openReference(page) {
  await app(page, () => window.__app.toggleReferenceCard());
  await expect(page.locator('#reference-card')).toBeVisible();
}

let bookId, a, b, figs, html;

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 700 });
  await bootApp(page);
  bookId = await selectSeededBook(page);
  [a, b] = await app(page, () => window.Alpine.store('nav').pages.map(p => p.id));
  ({ figs, html } = await app(page, async ({ bid, pid, add, long }) => {
    const old = (await (await fetch(`/figures/${bid}`)).json())?.figuren || [];
    await fetch(`/figures/${bid}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ figuren: [...old, ...add] }),
    });
    const repo = await window.__testContentRepo();
    const before = await repo.loadPage(pid, { fresh: true });
    await repo.savePage(pid, { html: long, name: before.name });
    await window.__app.loadFiguren(bid);
    return { figs: old, html: before.html };
  }, { bid: bookId, pid: a, add: FIGS, long: LONG }));
});

test.afterEach(async ({ page }) => {
  await app(page, async ({ bid, pid, old, text }) => {
    const r = await fetch(`/figures/${bid}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ figuren: old, allow_empty: true }),
    });
    if (!r.ok) throw new Error(`Testfiguren nicht entfernt: ${r.status}`);
    const repo = await window.__testContentRepo();
    const p = await repo.loadPage(pid, { fresh: true });
    await repo.savePage(pid, { html: text, name: p.name });
  }, { bid: bookId, pid: a, old: figs, text: html });
});

test('Figur aus der Referenz, Zurück: Reiter, Umfang, Scroll und Textstelle stehen wieder', async ({ page }) => {
  await open(page, a);
  await openReference(page);
  await page.locator('#reference-card .card-actions .icon-btn').first().click();
  await expect(page.locator('#reference-card .reference-row', { hasText: 'Merkfigur 39' })).toBeAttached();
  await app(page, ([r, v]) => { document.querySelector(r).scrollTop = 700; document.querySelector(v).scrollTop = 900; }, [REF_BODY, VIEW]);
  const text = await scrollTop(page, VIEW);
  expect(text).toBeGreaterThan(400);

  await app(page, () => document.querySelectorAll('#reference-card .reference-row-title')[20].click());
  await page.waitForFunction(() => window.__app.showFiguresCard);
  // Woanders verstellt: gemerkt ist der Stand des Abschnitts, nicht der letzte der Karte.
  await app(page, () => { const c = window.Alpine.$data(document.querySelector('#reference-card')); c.referenceTab = 'orte'; c.referenceScope = 'page'; });

  await page.goBack();
  await onPage(page, a);
  await expect(page.locator('#reference-card')).toBeVisible();
  expect(await app(page, () => { const c = window.Alpine.$data(document.querySelector('#reference-card')); return [c.referenceTab, c.referenceScope]; }))
    .toEqual(['figuren', 'book']);
  await expect.poll(() => scrollTop(page, REF_BODY)).toBe(700);
  await expect.poll(async () => Math.abs(await scrollTop(page, VIEW) - text)).toBeLessThan(4);
});

test('aus dem Bearbeitungsmodus: Zurück in die Leseansicht an derselben Textstelle, Leiste offen', async ({ page }) => {
  await open(page, a);
  await openReference(page);
  await app(page, () => window.__app.startEdit());
  await page.waitForFunction(() => window.__app.editMode);
  const topBlock = (sel) => app(page, (s) => {
    const v = document.querySelector(s);
    const top = Math.max(v.getBoundingClientRect().top, 0);
    return [...v.children].find(b => b.getBoundingClientRect().bottom > top + 1)?.textContent;
  }, sel);
  const EDIT = '#editor-card .page-content-view--editing';
  // startEdit scrollt den Caret ans Textende, evtl. erst nach `editMode`: das abwarten,
  // sonst läuft es über die hier gesetzte Stelle hinweg.
  await expect.poll(() => scrollTop(page, EDIT)).toBeGreaterThan(1000);
  await app(page, (s) => { document.querySelector(s).scrollTop = 900; }, EDIT);
  const before = await topBlock(EDIT);
  expect(before).not.toContain('Absatz 0 ');
  await app(page, () => window.__app.toggleFiguresCard());
  await page.waitForFunction(() => window.__app.showFiguresCard);
  await page.goBack();
  await onPage(page, a);
  expect(await app(page, () => window.__app.editMode)).toBe(false);
  await expect.poll(() => slot(page)).toBe('reference');
  await expect.poll(() => topBlock(VIEW)).toBe(before);
});

test('jeder Abschnitt hat seinen Stand; im Baum geöffnet bleibt die Leiste zu', async ({ page }) => {
  await open(page, a);
  await openReference(page);
  await open(page, b);
  expect(await slot(page)).toBe(null);
  await page.goBack();
  await onPage(page, a);
  await expect.poll(() => slot(page)).toBe('reference');
  await page.goForward();
  await onPage(page, b);
  await expect.poll(() => slot(page)).toBe(null);
  await open(page, a);
  expect(await slot(page)).toBe(null);
});

test('ein Hash-Link auf den Abschnitt ist ein neuer Einstieg, Zurück danach nicht', async ({ page }) => {
  await open(page, a);
  await openReference(page);
  await open(page, b);
  await app(page, ({ bid, pid }) => { location.hash = `#book/${bid}/page/${pid}`; }, { bid: bookId, pid: a });
  await onPage(page, a);
  expect(await slot(page)).toBe(null);
  await openReference(page);
  await open(page, b);
  await page.goBack();
  await onPage(page, a);
  await expect.poll(() => slot(page)).toBe('reference');
});

test('Abschnitts-Chat: das offene Gespräch kommt wieder, der Fokus bleibt weg', async ({ page }) => {
  const mk = (pid) => app(page, async (id) => {
    const r = await fetch('/chat/session', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book_id: Number(window.Alpine.store('nav').selectedBookId), page_id: id, page_name: 'x', kind: 'page' }),
    });
    return (await r.json()).id;
  }, pid);
  const older = await mk(a);
  await mk(a);
  const chat = (fn, arg) => page.locator('#chat-card').evaluate(fn, arg);
  await open(page, a);
  await app(page, () => window.__app.toggleChatCard());
  await expect.poll(() => chat(el => window.Alpine.$data(el).chatSessionId)).toBeTruthy();
  await chat((el, id) => window.Alpine.$data(el).loadChatSession(id), older);
  await expect.poll(() => chat(el => window.Alpine.$data(el).chatSessionId)).toBe(older);
  await open(page, b);
  // Der Chat geht auf b mit (kein Umschalten: das schlösse ihn) und lässt das
  // Gespräch von a los: die Leiste steht vor und nach dem Wechsel auf demselben Platz.
  await expect.poll(() => slot(page)).toBe('chat');
  await expect.poll(() => chat(el => window.Alpine.$data(el).chatSessionId)).not.toBe(older);
  await app(page, () => document.activeElement.blur());
  await page.goBack();
  await onPage(page, a);
  await expect.poll(() => slot(page)).toBe('chat');
  await expect.poll(() => chat(el => window.Alpine.$data(el).chatSessionId)).toBe(older);
  await page.waitForTimeout(300);
  expect(await app(page, () => document.activeElement.matches('.chat-input'))).toBe(false);
});

test('Neuladen: Leiste mit Reiter steht wieder', async ({ page }) => {
  await open(page, a);
  await openReference(page);
  await app(page, () => { window.Alpine.$data(document.querySelector('#reference-card')).referenceTab = 'szenen'; });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitBooted(page);
  await onPage(page, a);
  await expect(page.locator('#reference-card')).toBeVisible();
  await expect.poll(() => app(page, () => window.Alpine.$data(document.querySelector('#reference-card')).referenceTab)).toBe('szenen');
});
