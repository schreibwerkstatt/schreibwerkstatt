// Vorlese-Dock der Notebook-Leseansicht gegen die ECHTE App (voller Template-
// Baum, volles CSS). Das Harness (tests/e2e/tts-proof.spec.js) prueft die
// Abspiel-Logik; nur hier faellt auf, wenn das Dock-Markup in
// editor-body-view.html einen Alpine-Ausdruck verschluckt, eine Taste nicht
// erscheint oder der Store-Spiegel nicht greift. Audio ist gemockt (kein
// echtes Decoding), /tts/speak im Browser abgefangen.
// @eigener-start: der Touch-Test braucht isMobile/hasTouch, warm-app uebernimmt nur den Viewport.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const DOCK = '#editor-card .tts-dock';

test.describe('Notebook: Vorlese-Dock', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      class MockAudio {
        constructor(src) { this.src = src; this.paused = true; this.playbackRate = 1; this._l = {}; (window.__audios ||= []).push(this); }
        addEventListener(ev, cb) { (this._l[ev] = this._l[ev] || []).push(cb); }
        play() { this.paused = false; return Promise.resolve(); }
        pause() { this.paused = true; }
      }
      window.Audio = MockAudio;
    });
    await page.route('**/telemetry/tts-log', (r) => r.fulfill({ status: 204, body: '' }));
    await page.route('**/tts/speak*', (r) =>
      r.fulfill({ status: 200, contentType: 'audio/mpeg', body: Buffer.from([0x49, 0x44, 0x33, 0x04]) }));
    await bootApp(page);
    await selectSeededBook(page);
    // Feature-Schalter wie aus /config (Admin aktiviert).
    await page.evaluate(() => { window.Alpine.store('tts').enabled = true; });
    // Erste Seite mit Text oeffnen.
    await page.evaluate(async () => {
      const p = window.Alpine.store('nav').pages[0];
      await window.__app.selectPage(p);
    });
    await page.waitForFunction(() => !window.__app.pageContentLoading && !!window.__app.renderedPageHtml, null, { timeout: 15000 });
  });

  test('Dock erscheint, liest vor, Tempo/Weiterlesen/Stop greifen', async ({ page }) => {
    const dock = page.locator(DOCK);
    await expect(dock).toBeVisible();
    const main = dock.locator('.dock-btn:not(.dock-btn--sub)');
    await main.click();

    await page.waitForFunction(() => window.Alpine.store('tts').playing === true);
    await page.waitForFunction(() => CSS.highlights.has('tts-sentence'));
    const status = dock.locator('.tts-status');
    await expect(status).toBeVisible();
    await expect(status).toContainText('/');

    const rate = dock.locator('.dock-btn--text');
    await expect(rate).toHaveText('1×');
    await rate.click();
    await expect(rate).toHaveText('1.25×');
    expect(await page.evaluate(() => window.__audios.at(-1).playbackRate)).toBe(1.25);

    const cont = dock.locator('.dock-btn--sub[aria-pressed]');
    await expect(cont).toHaveAttribute('aria-pressed', 'false');
    await cont.click();
    await expect(cont).toHaveAttribute('aria-pressed', 'true');
    await expect(cont).toHaveClass(/is-on/);

    await page.evaluate(() => window.__app.stopTtsProof());
    await page.waitForFunction(() => window.Alpine.store('tts').playing === false);
    await expect(rate).toBeHidden();
    expect(await page.evaluate(() => CSS.highlights.has('tts-sentence'))).toBe(false);
  });

  test('Wechsel in den Edit-Modus beendet das Vorlesen', async ({ page }) => {
    await page.locator(`${DOCK} .dock-btn:not(.dock-btn--sub)`).click();
    await page.waitForFunction(() => window.Alpine.store('tts').playing === true);
    await page.evaluate(() => { window.__app.editMode = true; });
    await page.waitForFunction(() => window.Alpine.store('tts').playing === false);
  });

  // Touch kennt kein Wegbewegen: `:hover` bleibt nach dem Tippen auf der Taste
  // stehen. Ohne Hover-Gate sieht jede angetippte Taste aus wie eingeschaltet.
  // Das emulierte tap() laesst kein `:hover` zurueck — hover() danach stellt den
  // Zustand des echten Geraets her, `(hover: none)` gilt dabei weiter.
  test.describe('Touch', () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

    test('weicht beim Runterscrollen aus, kommt beim Hochscrollen und am Ende zurück, bleibt beim Vorlesen', async ({ page }) => {
      const dock = page.locator(DOCK);
      const view = page.locator('#editor-card .page-content-view:not(.page-content-view--editing)');
      await page.evaluate(() => { window.__app.renderedPageHtml = '<p>Ein Satz zum Lesen und Hören.</p>'.repeat(120); });
      await expect.poll(() => view.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(800);
      const scrollTo = (y) => view.evaluate((el, top) => { el.scrollTop = top; }, y);
      // Scrollt die App das Fenster (beim Öffnen), ist das kein Lesen.
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      await page.evaluate(() => window.scrollTo({ top: 120, behavior: 'instant' }));
      // Erster Sprung = gemerkte Lesestelle: nur Ausgangspunkt.
      await scrollTo(200);
      await page.waitForTimeout(400);
      await expect(dock).not.toHaveClass(/dock--away/);
      await expect(dock).toHaveCSS('opacity', '1');
      await scrollTo(300);
      await expect(dock).toHaveCSS('opacity', '0');
      await scrollTo(250);
      await expect(dock).toHaveCSS('opacity', '1');
      await scrollTo(400);
      await expect(dock).toHaveCSS('opacity', '0');
      await scrollTo(1e6);
      await expect(dock).toHaveCSS('opacity', '1');

      await dock.locator('.dock-btn:not(.dock-btn--sub)').tap();
      await page.waitForFunction(() => window.Alpine.store('tts').playing === true);
      await scrollTo(200);
      await scrollTo(500);
      await expect(dock).toHaveClass(/dock--away/);
      await expect(dock).toHaveCSS('opacity', '1');
    });

    test('angetippte Taste bleibt nicht hervorgehoben, nur der Umschalter zeigt «ein»', async ({ page }) => {
      expect(await page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true);
      const dock = page.locator(DOCK);
      await dock.locator('.dock-btn:not(.dock-btn--sub)').tap();
      await page.waitForFunction(() => window.Alpine.store('tts').playing === true);
      const look = (loc) => loc.evaluate((el) => {
        for (const a of el.getAnimations()) a.finish();
        const cs = getComputedStyle(el);
        return { hover: el.matches(':hover'), color: cs.color, border: cs.borderTopColor, bg: cs.backgroundColor };
      });
      const stop = dock.locator('.dock-btn--sub').last();
      const rest = { ...(await look(stop)), hover: true };

      const skip = dock.locator('[data-hotkey="arrowNext"]');
      await skip.tap();
      await skip.hover();
      expect(await look(skip)).toEqual(rest);

      const cont = dock.locator('.dock-btn--sub[aria-pressed]');
      await cont.tap();
      await cont.hover();
      await expect(cont).toHaveAttribute('aria-pressed', 'true');
      expect((await look(cont)).color).not.toBe(rest.color);
      await cont.tap();
      await cont.hover();
      await expect(cont).toHaveAttribute('aria-pressed', 'false');
      expect(await look(cont)).toEqual(rest);
    });
  });
});
