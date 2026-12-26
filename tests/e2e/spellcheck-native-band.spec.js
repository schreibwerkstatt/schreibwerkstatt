// Native Schalen bauen den Spellcheck-Controller selbst und übergeben keine
// `highlights` (Android: host.html, macOS: GlueSpellcheck). Das Bundle entscheidet
// dann nach der Engine: in Chromium (Android-WebView) stehen nur die Befunde des
// sichtbaren Bands in `CSS.highlights`, in WebKit (Mac-Client) alle.

const { test, expect } = require('./_helpers/fixtures');

const BLOCKS = 200;
const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 7 Build/UQ1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36';

async function openLong(page, kind = 'focus') {
  await page.route('**/languagetool/check', async (route) => {
    const text = JSON.parse(route.request().postData() || '{}').text || '';
    const matches = [...text.matchAll(/Feler/g)].map((m) => ({
      message: 'Tippfehler', offset: m.index, length: 5, replacements: [{ value: 'Fehler' }],
      rule: { id: 'SWISS_GERMAN_SPELLER_RULE', category: { id: 'TYPOS' } },
      context: { text: 'Feler', offset: 0, length: 5 },
    }));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ matches }) });
  });
  await page.goto(`/tests/fixtures/spellcheck-harness.html?kind=${kind}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__harnessReady === true);
  await page.evaluate((n) => {
    const el = document.getElementById('editor');
    el.style.cssText = 'height:500px; overflow-y:auto; box-sizing:border-box';
    el.innerHTML = Array.from({ length: n }, (_, i) => `<p>Absatz ${i}: hier steht Feler im Text.</p>`).join('');
  }, BLOCKS);
  await expect(page.locator('.lt-badge')).toContainText(String(BLOCKS), { timeout: 10000 });
}

const state = (page) => page.evaluate(() => {
  const el = document.getElementById('editor');
  const box = el.getBoundingClientRect();
  const hl = [...(CSS.highlights.get('lt-typo') || [])];
  const marked = new Set(hl.map((r) => r.startContainer.parentElement.closest('p')));
  const visible = [...el.children].filter((p) => {
    const r = p.getBoundingClientRect();
    return p.textContent.includes('Feler') && r.bottom > box.top && r.top < box.bottom;
  });
  return { size: hl.length, visible: visible.length, uncovered: visible.filter((p) => !marked.has(p)).length };
});

test.describe('Android-WebView', () => {
  test.use({ userAgent: ANDROID_UA });

  test('registriert nur das sichtbare Band, Scrollen führt lückenlos nach', async ({ page }) => {
    await openLong(page);
    const first = await state(page);
    expect(first.visible).toBeGreaterThan(3);
    expect(first.uncovered).toBe(0);
    expect(first.size).toBeLessThan(BLOCKS / 2);
    for (let i = 0; i < 30; i++) {
      await page.evaluate(() => { document.getElementById('editor').scrollTop += 130; });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const s = await state(page);
      expect(s.uncovered, `Schritt ${i}`).toBe(0);
      expect(s.size).toBeLessThan(BLOCKS / 2);
    }
  });

  test('Bucheditor behält alle Befunde', async ({ page }) => {
    await openLong(page, 'book');
    expect((await state(page)).size).toBe(BLOCKS);
  });
});

test.describe('macOS-WKWebView', () => {
  test.use({ userAgent: MAC_UA });

  test('registriert weiterhin alle Befunde', async ({ page }) => {
    await openLong(page);
    expect((await state(page)).size).toBe(BLOCKS);
  });
});
