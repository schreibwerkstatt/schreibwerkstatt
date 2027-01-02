// Eine gestartete App je Spec-Datei statt eines App-Starts je Test.
//
//   const { test, expect } = require('./_helpers/warm-app');
//
// Drop-in fuer `e2e/_helpers/fixtures` (Console-Guard inklusive). Der erste Test
// einer Datei startet die App; vor jedem weiteren wird sie zurueckgesetzt, und das
// erste `bootApp` des Tests navigiert dann nicht. Why: ein Start kostet 1 s (Bündel)
// bis 2,4 s (Einzeldateien), das war knapp die Haelfte der App-Spec-Zeit.
//
// Zurueckgesetzt wird: Routen, Viewport, Maus, localStorage, ueberschriebene
// Root-Methoden (`window.__app.appConfirm = …`), Einstellungen in den Stores
// `shell` und `config`, offene Karten und Edit-Modus; Buchliste und Baum kommen
// neu vom Server. NICHT zurueckgesetzt: was ein Test an window haengt
// (Listener, eigene Globals), Modul-State und Serverdaten. Haengt das Zuruecksetzen
// oder hat der Bucheditor Ungespeichertes, startet die App frisch. Ein offener
// Edit-Modus wird gleich nach dem Test verworfen, nicht gespeichert.
//
// Test, der einen echten Neustart braucht (addInitScript, eigenes `goto`, Kaltstart):
//   test.describe('…', () => { test.use({ freshApp: true }); … })
// (`hasTouch`/`isMobile` in `test.use` wirken ebenso.)
// Er bekommt einen eigenen Browser-Kontext, der danach verworfen wird.
//
// Nach einem roten Test startet Playwright den Worker neu — ein Retry laeuft also
// immer auf einer frischen App. Nicht fuer die Specs der stabilisierten Module
// (docs/stabilisiert.md) und nicht fuer Specs, deren Gegenstand der Start selbst ist.

'use strict';

const { test: base, expect } = require('../../e2e/_helpers/fixtures');
const { warmPages, bootHooks } = require('./app');
const { discardEdit } = require('./notebook');

let warm = null; // { file, context, page, storage }

// WARM_APP=0: jeder Test startet die App selbst — zum Eingrenzen, ob ein roter
// Test am geteilten Stand haengt.
const OFF = process.env.WARM_APP === '0';

async function drop() {
  const old = warm;
  warm = null;
  if (old) await old.context.close().catch(() => {});
}

// Ausgangsstand merken, nach jedem echten Start. localStorage gilt vom ersten
// Start der Seite: nach einem `reload()` im Test stuende dort schon dessen Stand.
async function snapshot(entry) {
  entry.storage ??= await entry.page.evaluate(() => Object.entries(localStorage));
  await entry.page.evaluate(() => {
    const plain = (name) => Object.entries(Alpine.raw(Alpine.store(name)))
      .filter(([, v]) => v === null || typeof v !== 'object' || Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype)
      .map(([k, v]) => [k, JSON.stringify(v)]).filter(([, v]) => v !== undefined);
    window.__warmBase = {
      methods: Object.entries(Object.getOwnPropertyDescriptors(Alpine.raw(window.__app)))
        .filter(([, d]) => typeof d.value === 'function').map(([k, d]) => [k, d.value]),
      stores: { shell: plain('shell'), config: plain('config') },
      bookId: Alpine.store('nav').selectedBookId,
    };
  });
}

/** Setzt die App zurueck; false, wenn sie dafuer nicht in Frage kommt. */
async function reset({ page, storage }, viewport) {
  if (!storage || page.isClosed()) return false;
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  if (viewport) await page.setViewportSize(viewport);
  await page.mouse.move(0, 0);
  // Haengt die App (z.B. in einer Rueckfrage zu ungespeicherten Aenderungen), hilft
  // ein frischer Start — `evaluate` selbst kennt kein Zeitlimit.
  const limit = new Promise((resolve) => { setTimeout(resolve, 5000, false); });
  return Promise.race([limit, page.evaluate(async (stored) => {
    const b = window.__warmBase;
    if (!b) return false; // der Test hat selbst neu geladen
    // Der Browser haelt hoechstens 50 Verlaufseintraege: voll zaehlte `history.length`
    // in Specs, die Schritte zaehlen, nicht mehr weiter.
    if (history.length > 35) return false;
    const root = window.__app;
    // Der Bucheditor speichert Ungespeichertes beim Schliessen: der Testtext stuende
    // danach im Seed-Buch, das sich alle Specs des Shards teilen.
    const bookEditor = document.querySelector('.card--bookeditor');
    if (bookEditor && Alpine.$data(bookEditor).dirtyCount > 0) return false;
    for (const [k, fn] of b.methods) if (Alpine.raw(root)[k] !== fn) root[k] = fn;
    document.getSelection()?.removeAllRanges();
    document.activeElement?.blur?.();
    root._dismissJobToast();
    await root.resetView({ force: true });
    localStorage.clear();
    for (const [k, v] of stored) localStorage.setItem(k, v);
    for (const [name, values] of Object.entries(b.stores)) {
      const store = Alpine.store(name);
      for (const [k, json] of values) {
        if (JSON.stringify(Alpine.raw(store)[k]) !== json) store[k] = JSON.parse(json);
      }
    }
    const nav = Alpine.store('nav');
    if (String(nav.selectedBookId) !== String(b.bookId)) await root._switchToBook(b.bookId);
    await root.loadBooks({ fresh: true, skipPages: true });
    await root.loadPages({ fresh: true });
    await Alpine.nextTick();
    // Der stille Buchwechsel oben zieht die Adresse nicht nach: stuende dort noch das
    // Seed-Buch, hielte `selectSeededBook` seinen Sprung fuer erledigt.
    root._syncUrlNow();
    return !root.editMode && String(nav.selectedBookId) === String(b.bookId) && nav.pages.length > 0;
  }, storage).catch(() => false)]);
}

const test = base.extend({
  freshApp: [false, { option: true }],

  page: async ({ browser, baseURL, viewport, actionTimeout, navigationTimeout, freshApp, hasTouch, isMobile }, use, testInfo) => {
    // Touch/Mobil gibt es nur beim Anlegen des Kontexts, also nie mit der geteilten App.
    const alone = freshApp || OFF || hasTouch || isMobile;
    if (warm && (alone || warm.file !== testInfo.file)) await drop();
    if (warm && !(await reset(warm, viewport))) await drop();
    if (warm) warmPages.add(warm.page);
    else {
      const context = await browser.newContext({
        baseURL, viewport, ...(hasTouch && { hasTouch }), ...(isMobile && { isMobile }),
      });
      context.setDefaultTimeout(actionTimeout || 0);
      context.setDefaultNavigationTimeout(navigationTimeout || 0);
      const entry = { file: testInfo.file, context, page: await context.newPage(), storage: null };
      bootHooks.set(entry.page, () => snapshot(entry));
      warm = entry;
    }
    const { page } = warm;
    await use(page);
    warmPages.delete(page);
    // Offenen Edit-Modus verwerfen: sonst speichert die App den Testtext spaeter in
    // den Seed-Abschnitt, den sich alle Specs des Shards teilen.
    if (!page.isClosed()) {
      await Promise.race([discardEdit(page).catch(() => {}), new Promise((r) => { setTimeout(r, 3000); })]);
    }
    if (alone) await drop();
  },

  context: async ({ page }, use) => { await use(page.context()); },
});

module.exports = { test, expect };
