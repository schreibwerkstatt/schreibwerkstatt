// Titel-Kopf im BUCHEDITOR und die Freigabe-Übersicht der Struktur-Karte, gegen
// die ECHTE App.
//
// WARUM DIESE SCHICHT: beides ist buchtyp-gegatet. Der Smoke öffnet die Karten
// am Demo-Buch — einem Roman —, der Kopf bleibt dort verborgen, und keine seiner
// Alpine-Expressions wird je ausgewertet (Alpine schluckt Expression-Fehler in
// nicht gerenderten Zweigen vollständig).
//
// Geprüfte Zusagen:
//   1. Im Ressort steht ein gesetzter Titel über dem Beitrag — AUSSERHALB des
//      Bodys (er gelangt nicht in `block.html`).
//   2. Leere Felder erscheinen nur am aktiven Beitrag.
//   3. Speichern beim Verlassen über PUT /headline/page/:id, ohne den Block
//      dirty zu machen und ohne `pages.updated_at` zu bewegen.
//   4. Im Blog ist die Struktur-Karte da und zeigt «Vor der Freigabe offen»
//      für einen Beitrag mit verfehlter Form.

const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook, setBuchtyp, json } = require('./_helpers/app');
const { card } = require('./_helpers/book-editor');

const cardData = (page) => page.evaluate(() => {
  const d = window.Alpine.$data(document.querySelector('.card--bookeditor'));
  return { dirty: d.dirtyCount, active: d.activePageId };
});

const putHead = (page, pageId, body) => page.evaluate(async ([id, b]) => {
  const res = await fetch(`/headline/page/${id}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b),
  });
  if (!res.ok) throw new Error('headline PUT ' + res.status);
}, [pageId, body]);

const getHead = (page, pageId) => page.evaluate(async (id) =>
  (await (await fetch(`/headline/page/${id}`)).json()).headline, pageId);

const pageStamp = (page, pageId) => page.evaluate(async (id) =>
  (await (await fetch(`/content/pages/${id}`)).json()).updated_at, pageId);

test.describe('Bucheditor: Titel-Kopf · Struktur-Karte: Freigabe-Übersicht', () => {
  let originalBuchtyp = null;

  test.beforeEach(async ({ page }) => {
    await bootApp(page);
    await selectSeededBook(page);
    originalBuchtyp = await page.evaluate(() => {
      const nav = window.Alpine.store('nav');
      return nav.books.find(b => String(b.id) === String(nav.selectedBookId))?.buchtyp || null;
    });
  });

  // Das Testbuch wird umgetypt; am Ende zurück auf den AUSGANGSTYP (nicht
  // pauschal Roman — welches Buch der Seed zuerst liefert, ändert sich), damit
  // die übrigen Specs derselben DB ihr Buch so sehen, wie sie es erwarten.
  test.afterEach(async ({ page }) => {
    await setBuchtyp(page, originalBuchtyp).catch(() => {});
  });

  test('Kopf über dem Beitrag, ausserhalb des Bodys; Speichern ohne dirty', async ({ page }) => {
    await setBuchtyp(page, 'journalismus');
    const ids = await page.evaluate(() => window.Alpine.store('nav').pages.slice(0, 2).map(p => p.id));
    await putHead(page, ids[0], { dachzeile: 'RESSORT-PROBE', titel: 'Schlagzeile Probe' });

    await page.evaluate(() => window.__app.toggleBookEditorCard());
    const first = card(page).locator(`[data-outline-page-id="${ids[0]}"]`);
    await expect(first.locator('.book-editor-head__field--titel')).toHaveValue('Schlagzeile Probe', { timeout: 15000 });
    await expect(first.locator('.book-editor-head__field--dachzeile')).toHaveValue('RESSORT-PROBE');
    // Ungefüllter Lead an einem NICHT aktiven Beitrag: kein Platz.
    await expect(first.locator('.book-editor-head__field--lead')).toBeHidden();
    // Der Kopf ist kein Text: nicht im Body, nicht in block.html.
    await expect(first.locator('.book-editor-page-body')).not.toContainText('Schlagzeile Probe');
    const inHtml = await page.evaluate((id) => {
      const d = window.Alpine.$data(document.querySelector('.card--bookeditor'));
      return d.blocks.find(b => b.pageId === id)?.html.includes('Schlagzeile Probe');
    }, ids[0]);
    expect(inHtml).toBe(false);

    // Zweiter Beitrag aktivieren → leere Felder erscheinen dort.
    const second = card(page).locator(`[data-outline-page-id="${ids[1]}"]`);
    await expect(second.locator('.book-editor-head')).toBeHidden();
    await second.locator('.book-editor-page-body').click();
    await expect.poll(async () => (await cardData(page)).active).toBe(ids[1]);
    const lead = second.locator('.book-editor-head__field--lead');
    await expect(lead).toBeVisible();

    const stampBefore = await pageStamp(page, ids[1]);
    await lead.click();
    await page.keyboard.type('Ein Lead aus dem Bucheditor.');
    await second.locator('.book-editor-head__field--titel').click();   // Lead verlassen → speichern
    await expect.poll(async () => (await getHead(page, ids[1]))?.lead, { timeout: 10000 })
      .toBe('Ein Lead aus dem Bucheditor.');
    expect((await cardData(page)).dirty, 'der Kopf macht den Block nicht dirty').toBe(0);
    expect(await pageStamp(page, ids[1]), 'der Kopf bewegt pages.updated_at nicht').toBe(stampBefore);

    // Aufräumen: die Köpfe leeren (Smoke-DB lebt über den Lauf).
    await putHead(page, ids[0], { dachzeile: null, titel: null });
    await putHead(page, ids[1], { lead: null });
  });

  // Tab von der Dachzeile in den Titel, dort weitertippen, DANN kommt die
  // Antwort zur Dachzeile: sie weist `heads` neu zu, und Alpine rechnet das
  // `:value` aller Kopf-Felder nach. Der Titel muss zeigen, was getippt wurde.
  test('Kopf: Antwort zum vorigen Feld überschreibt die Eingabe im nächsten nicht', async ({ page }) => {
    await setBuchtyp(page, 'journalismus');
    const id = await page.evaluate(() => window.Alpine.store('nav').pages[0].id);
    await page.evaluate(() => window.__app.toggleBookEditorCard());
    const blk = card(page).locator(`[data-outline-page-id="${id}"]`);
    await blk.locator('.book-editor-page-body').click();
    await expect.poll(async () => (await cardData(page)).active, { timeout: 15000 }).toBe(id);

    let release;
    const gate = new Promise((r) => { release = r; });
    let held = 0;
    await page.route(`**/headline/page/${id}`, async (route) => {
      if (route.request().method() === 'PUT' && held++ === 0) await gate;
      await route.continue();
    });
    try {
      const dach = blk.locator('.book-editor-head__field--dachzeile');
      const titel = blk.locator('.book-editor-head__field--titel');
      await dach.click();
      await page.keyboard.type('DACH-RENNEN');
      await page.keyboard.press('Tab');
      await expect(titel).toBeFocused();
      await page.keyboard.type('Titel getippt');
      release();
      await expect.poll(() => page.evaluate((pid) => {
        const d = window.Alpine.$data(document.querySelector('.card--bookeditor'));
        return d.headValue(pid, 'dachzeile');
      }, id), { timeout: 10000 }).toBe('DACH-RENNEN');
      await expect(titel).toHaveValue('Titel getippt');
      // Verlassen speichert den Titel regulär.
      await blk.locator('.book-editor-page-body').click();
      await expect.poll(async () => (await getHead(page, id))?.titel, { timeout: 10000 }).toBe('Titel getippt');
    } finally {
      release();
      await page.unroute(`**/headline/page/${id}`);
      await putHead(page, id, { dachzeile: null, titel: null });
    }
  });

  test('Blog: Struktur-Karte da, «Vor der Freigabe offen» listet verfehlte Form', async ({ page }) => {
    await setBuchtyp(page, 'blog');
    const pageId = await page.evaluate(() => window.Alpine.store('nav').pages[0].id);
    // Textsorte setzen: im Blog geht das jetzt (vorher war die Karte dort weg).
    // Einen echten Befund gibt es ohne KI-Lauf nicht — die Bedenken-Logik selbst
    // prüft tests/integration/bearbeitungsstand.test.js, hier zählt das Rendern.
    await page.evaluate(async (id) => {
      await fetch(`/textsorte/page/${id}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ textsorte: 'kommentar' }),
      });
    }, pageId);

    // Bedenken als Serverantwort, nicht in den Karten-State gelegt: dort überschriebe
    // sie die echte Antwort, die erst nach der Tabelle eintrifft. Geprüft wird das
    // Rendern der Übersicht (Expressions, Entity-Refs, Plaketten).
    const bedenken = '**/redaktion/*/bedenken';
    await page.route(bedenken, json({ enabled: true, pages: {
      [pageId]: { struktur: { urteil: 'verfehlt' }, otone: [{ source_id: 999999, title: 'Gespräch Probe', oton_auth: 'ausstehend', count: 1 }] },
    } }));
    await page.evaluate(() => window.__app.toggleStrukturCard());
    const sk = page.locator('.card--struktur');
    await expect(sk).toBeVisible({ timeout: 15000 });
    await expect(sk.locator('.struktur-table')).toBeVisible();
    const section = sk.locator('.struktur-bedenken');
    await expect(section).toBeVisible();
    await expect(section.locator('.struktur-bedenken-item')).toHaveCount(1);
    await expect(section.locator('.struktur-urteil--verfehlt')).toBeVisible();
    await expect(section.locator('.struktur-bedenken-oton .badge-warn')).toBeVisible();

    await page.unroute(bedenken);
    // Und der echte Endpunkt antwortet im Blog (enabled) — ohne Befund leer.
    const real = await page.evaluate(async () => {
      const bookId = window.Alpine.store('nav').selectedBookId;
      return (await fetch(`/redaktion/${bookId}/bedenken`)).json();
    });
    expect(real.enabled).toBe(true);

    await page.evaluate(async (id) => {
      await fetch(`/textsorte/page/${id}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ textsorte: null }),
      });
    }, pageId);
  });

  // Browser ohne `field-sizing: content` (Firefox, ältere iPhones) messen die
  // Höhe per JS; Chromium kann es, darum hier abgeschaltet.
  test('langer Lead bleibt ohne field-sizing ganz lesbar, wenn das Feld schmaler wird', async ({ page }) => {
    await page.evaluate(() => {
      const supports = CSS.supports.bind(CSS);
      window.__restoreSupports = () => { delete CSS.supports; };
      CSS.supports = (...args) => args[0] !== 'field-sizing' && supports(...args);
    });
    const style = await page.addStyleTag({ content: '.book-editor-head__field { field-sizing: fixed !important; }' });
    await setBuchtyp(page, 'journalismus');
    const id = await page.evaluate(() => window.Alpine.store('nav').pages[0].id);
    await putHead(page, id, { lead: 'Ein langer Lead über den ersten und letzten Besuch im alten Haus am Fluss. '.repeat(3).trim() });
    const before = page.viewportSize();
    try {
      await page.setViewportSize({ width: 1200, height: 800 });
      await page.evaluate(() => window.__app.toggleBookEditorCard());
      const lead = card(page).locator(`[data-outline-page-id="${id}"] .book-editor-head__field--lead`);
      await expect(lead).toHaveValue(/letzten Besuch/, { timeout: 15000 });
      const hidden = () => lead.evaluate(el => el.scrollHeight - el.clientHeight);
      await expect.poll(hidden).toBeLessThanOrEqual(0);
      await page.setViewportSize({ width: 390, height: 844 });
      await expect.poll(hidden, 'nach dem Schmalerwerden ist nichts abgeschnitten').toBeLessThanOrEqual(0);
    } finally {
      await page.setViewportSize(before);
      await style.evaluate(el => el.remove());
      await page.evaluate(() => window.__restoreSupports());
      await putHead(page, id, { lead: '' });
    }
  });
});
