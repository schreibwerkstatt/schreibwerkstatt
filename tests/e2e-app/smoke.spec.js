// Full-SPA-Smoke gegen die echte App (siehe playwright.app.config.js).
//
// Zweck: Alpine-/Library-Laufzeitfehler abfangen, die Unit-/Integration-Tests
// nie sehen, weil sie kein Browser-DOM rendern, und die die Fixture-Harnesses
// nur fuer einzeln gemountete Karten abdecken. Hier laeuft der KOMPLETTE
// Template-Baum: jede Hauptkarte wird geoeffnet und alle drei Editoren
// (Notebook/Focus/Bucheditor) betreten. Tritt dabei irgendein unbehandelter
// Fehler auf (Alpine wirft Expression-Fehler asynchron via setTimeout →
// pageerror, plus console-Spur), schlaegt der Smoke fehl.
//
// Die Karten-Liste wird zur Laufzeit aus dem Root-Alpine-Proxy abgeleitet
// (alle `toggleXxxCard`-Methoden) — kein Drift gegen feature-registry.js:
// neue Karte ⇒ automatisch im Smoke.
//
// Dieselbe Karten-Schleife prüft in Chromium auch, dass jede Combobox-Liste am
// Trigger aufklappt (_helpers/combobox-anchoring.js) — ein Boot und ein
// Karten-Rundgang statt zwei. Ebenso den Mindestabstand zwischen Nachbarn
// (_helpers/element-spacing.js). Nicht im Bündel-Satz (BUNDLE_DIR): der prüft,
// dass das Bündel läuft, die Geometrie deckt der Einzeldatei-Satz.

// @eigener-start: jede Karte soll ihren ersten Aufbau zeigen, nicht einen gebrauchten Stand
const { test, expect } = require('@playwright/test');
const { attachConsoleGuard } = require('../e2e/_helpers/console-guard');
const { bootApp, selectSeededBook } = require('./_helpers/app');
const { checkComboboxAnchoring } = require('./_helpers/combobox-anchoring');
const { checkElementSpacing } = require('./_helpers/element-spacing');

test.describe.configure({ mode: 'serial' });

test('SPA bootet ohne Konsolenfehler', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  await selectSeededBook(page);
  await page.waitForTimeout(500);
  guard.assertClean('Boot + Buchauswahl');
});

test('jede Hauptkarte oeffnet ohne Konsolenfehler', async ({ page, browserName }) => {
  test.setTimeout(180_000);
  const anchoring = browserName === 'chromium' && !process.env.BUNDLE_DIR;
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  await selectSeededBook(page);

  // Toggle-Namen aus der Feature-Registry (SSoT EXCLUSIVE_CARDS) ziehen — kein
  // Drift, neue Karte ⇒ automatisch dabei. Nur Toggles, die am Root als
  // Funktion existieren (bespoke/admin inkl.).
  // Buchtyp-gegatete Karten (Titel-Werkstatt, Struktur, Tagebuch-Rueckschau)
  // brauchen ihren Typ, sonst bricht `_toggleCardGeneric` ab und die Karte wird
  // nie gerendert — sie waere lautlos aus dem Smoke gefallen, statt gedeckt zu
  // sein. Der Typ kommt aus `$store.nav.books` (tree/permissions.js#currentBuchtyp),
  // wird pro Karte gesetzt und danach zurueckgedreht.
  const toggles = await page.evaluate(async () => {
    const reg = await import('/js/cards/feature-registry.js');
    return reg.EXCLUSIVE_CARDS
      .filter((c) => typeof window.__app[c.toggle] === 'function')
      .map((c) => ({
        toggle: c.toggle,
        buchtyp: Array.isArray(c.requiresBuchtyp) ? c.requiresBuchtyp[0] : (c.requiresBuchtyp || null),
      }))
      .sort((a, b) => a.toggle.localeCompare(b.toggle));
  });
  expect(toggles.length, 'mind. eine Toggle-Karte gefunden').toBeGreaterThan(5);
  expect(
    toggles.filter((t) => t.buchtyp).length,
    'buchtyp-gegatete Karten muessen im Smoke mitlaufen',
  ).toBeGreaterThan(0);

  const failures = [];
  const anchorFailures = [];
  let anchorChecked = 0;
  const spacingFailures = new Set();
  let spacingChecked = 0;
  for (const { toggle: name, buchtyp } of toggles) {
    // Vorherige Karte schliessen, damit Exklusivitaet sauber durchlaeuft.
    await page.evaluate(() => window.__app._closeOtherMainCards?.(null));
    await page.waitForTimeout(80);
    const before = guard.unmatched().length;
    try {
      await page.evaluate(({ n, bt }) => {
        const nav = window.Alpine.store('nav');
        const book = (nav.books || []).find((b) => String(b.id) === String(nav.selectedBookId));
        window.__smokePrevBuchtyp = book ? book.buchtyp : undefined;
        if (book && bt) book.buchtyp = bt;
        return Promise.resolve(window.__app[n]());
      }, { n: name, bt: buchtyp });
    } catch (e) {
      failures.push(`${name}: toggle warf ${e.message}`);
      continue;
    }
    // Render + Lazy-Partial-Inject + Sub-Mount abwarten.
    await page.waitForTimeout(450);
    if (name === 'toggleDocxExportCard') {
      // Die Comboboxen hängen an `_formMounted && activeProfile`: sie erst
      // abklappern, wenn das x-if den Profilinhalt stabil gemountet hat.
      await expect.poll(() => page.evaluate(() => {
        const card = document.querySelector('.card--docxexport');
        const data = card && window.Alpine.$data(card);
        return !!(data?._formMounted && data.activeProfile);
      })).toBe(true);
    }
    const fresh = guard.unmatched().slice(before);
    if (fresh.length) {
      failures.push(`${name}:\n    ${fresh.map((f) => `[${f.channel}] ${f.text}`).join('\n    ')}`);
    }
    if (anchoring) {
      const mark = guard.unmatched().length;
      const res = await checkComboboxAnchoring(page);
      anchorChecked += res.checked;
      for (const b of res.bad) anchorFailures.push(`${name}: ${b}`);
      const fromCombobox = guard.unmatched().slice(mark);
      if (fromCombobox.length) {
        failures.push(`${name} (Combobox aufklappen):\n    ${fromCombobox.map((f) => `[${f.channel}] ${f.text}`).join('\n    ')}`);
      }
      // Zuletzt, weil der Rundgang durch die Reiter den Kartenzustand aendert.
      const gaps = await checkElementSpacing(page);
      spacingChecked += gaps.checked;
      for (const b of gaps.bad) spacingFailures.add(`${name}: ${b}`);
    }
    await page.evaluate(() => {
      const nav = window.Alpine.store('nav');
      const book = (nav.books || []).find((b) => String(b.id) === String(nav.selectedBookId));
      if (book && window.__smokePrevBuchtyp !== undefined) book.buchtyp = window.__smokePrevBuchtyp;
    });
  }

  expect(failures, `Karten mit Fehlern:\n${failures.join('\n')}`).toEqual([]);
  if (anchoring) {
    // Schutz gegen einen Lauf, der still nichts misst (Selektor-Drift).
    expect(anchorChecked, 'geprüfte Comboboxen').toBeGreaterThan(10);
    expect(anchorFailures, `Comboboxen, deren Liste nicht am Trigger hängt:\n${anchorFailures.join('\n')}`).toEqual([]);
    expect(spacingChecked, 'geprüfte Nachbar-Paare').toBeGreaterThan(200);
    expect([...spacingFailures], `Elemente ohne sichtbaren Abstand:\n${[...spacingFailures].join('\n')}`).toEqual([]);
  }
});

test('alle drei Editoren oeffnen ohne Konsolenfehler', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  await selectSeededBook(page);

  const failures = [];

  // Notebook-Editor: erste Seite selektieren (selectPage → Editor-Modus).
  let before = guard.unmatched().length;
  await page.evaluate(async () => { await window.__app.selectPage(window.Alpine.store('nav').pages[0]); });
  await page.waitForTimeout(500);
  let fresh = guard.unmatched().slice(before);
  if (fresh.length) failures.push(`Notebook-Editor:\n    ${fresh.map((f) => `[${f.channel}] ${f.text}`).join('\n    ')}`);

  // Focus-Editor: Page-View-Direkteinstieg (realistischer Pfad aus der
  // gerade geoeffneten Seite; Trampoline-Event, editor-focus-card hoert darauf).
  before = guard.unmatched().length;
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('editor:focus:enter-from-pageview')));
  await page.waitForTimeout(600);
  fresh = guard.unmatched().slice(before);
  if (fresh.length) failures.push(`Focus-Editor:\n    ${fresh.map((f) => `[${f.channel}] ${f.text}`).join('\n    ')}`);

  // Focus wieder verlassen + Bucheditor (Manuskript-Stream).
  before = guard.unmatched().length;
  await page.evaluate(async () => {
    window.dispatchEvent(new CustomEvent('editor:focus:exit'));
    window.__app._closeOtherMainCards?.(null);
    await Promise.resolve(window.__app.toggleBookEditorCard());
  });
  await page.waitForTimeout(600);
  fresh = guard.unmatched().slice(before);
  if (fresh.length) failures.push(`Bucheditor:\n    ${fresh.map((f) => `[${f.channel}] ${f.text}`).join('\n    ')}`);

  expect(failures, `Editoren mit Fehlern:\n${failures.join('\n')}`).toEqual([]);
});

// Anlege-Pfade gegen den ECHTEN Root + Alpine.store('nav') + Backend. Regress-
// Guard fuer den nav-store-Migrations-Skew: createKapitelPage() las frueher
// `root.pages` (existiert seit der Migration nicht mehr → „root.pages is not
// iterable"). Die Methoden laufen hier am realen Card-/Root-Scope, schreiben in
// den echten Store und treffen das echte /content-Backend (Wegwerf-DB).
test('neue Seite + neues Kapitel anlegen ohne Konsolenfehler', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  await selectSeededBook(page);

  // Kapitel-Bewertung oeffnen — _openKapitelReview() waehlt das erste eligible
  // Kapitel (Seed-Buch qualifiziert: 2 Kapitel, eines mehrseitig).
  await page.evaluate(() => window.__app.toggleKapitelReviewCard());
  await page.waitForFunction(
    () => document.querySelector('.card--kapitel') && window.__app.kapitelReviewChapterId,
    null,
    { timeout: 10000 },
  );

  // Neue Seite im Kapitel anlegen (Card-Methode am echten Scope).
  const pageResult = await page.evaluate(async () => {
    const card = window.Alpine.$data(document.querySelector('.card--kapitel'));
    const store = window.Alpine.store('nav');
    const chapterId = window.__app.kapitelReviewChapterId;
    const chBefore = store.tree.find(
      (i) => i.type === 'chapter' && !i.solo && String(i.id) === String(chapterId),
    ).pages.length;
    const pagesBefore = store.pages.length;
    window.__app.newPageTitle = 'Smoke-Testseite';
    await card.createKapitelPage();
    const chItem = store.tree.find(
      (i) => i.type === 'chapter' && !i.solo && String(i.id) === String(chapterId),
    );
    return {
      pagesDelta: store.pages.length - pagesBefore,
      chapterPagesDelta: chItem.pages.length - chBefore,
      hasNew: store.pages.some((p) => p.name === 'Smoke-Testseite'),
      error: window.__app.newPageError,
    };
  });
  expect(pageResult.error, 'kein newPageError').toBeFalsy();
  expect(pageResult.pagesDelta, 'Seite in store.pages eingehaengt').toBe(1);
  expect(pageResult.chapterPagesDelta, 'Seite in Tree-Kapitel eingehaengt').toBe(1);
  expect(pageResult.hasNew, 'neue Seite per Name auffindbar').toBe(true);

  // Neues Geschwister-Kapitel anlegen (createSiblingChapter → root.createChapter).
  const chapterResult = await page.evaluate(async () => {
    const card = window.Alpine.$data(document.querySelector('.card--kapitel'));
    const store = window.Alpine.store('nav');
    const isChapter = (i) => i.type === 'chapter' && !i.solo;
    const before = store.tree.filter(isChapter).length;
    window.__app.newChapterTitle = 'Smoke-Testkapitel';
    await card.createSiblingChapter();
    return {
      chaptersDelta: store.tree.filter(isChapter).length - before,
      hasNew: store.tree.some((i) => isChapter(i) && i.name === 'Smoke-Testkapitel'),
      error: window.__app.newChapterError,
    };
  });
  expect(chapterResult.error, 'kein newChapterError').toBeFalsy();
  expect(chapterResult.chaptersDelta, 'Kapitel im Tree eingehaengt').toBe(1);
  expect(chapterResult.hasNew, 'neues Kapitel per Name auffindbar').toBe(true);

  await page.waitForTimeout(300);
  guard.assertClean('Seite + Kapitel anlegen');
});
