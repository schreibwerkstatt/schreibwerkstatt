// E2E: Einhaengung und Bedienung der LanguageTool-Oberflaeche (Harness).
//   - Popover im Top-Layer: Formularfeld in einem modalen <dialog>,
//     Bucheditor im Element-Vollbild — sonst liegt der Popover unsichtbar
//     hinter dem ::backdrop bzw. dem Vollbild-Element.
//   - Klick-daneben-Listener lebt nur so lange wie der Popover.
//   - Fehlerantworten: veraenderte Markierungen fallen weg, 413/404 werden
//     nicht bei jeder Tipp-Pause erneut gesendet.
//   - Formularfeld: Ersetzen prueft den Text unter dem Befund immer.
//   - Treffer-Test beim Klick misst nur Markierungen im angeklickten Block.
//   - Tastatur: Alt+Enter oeffnet den Befund am Cursor, Pfeile waehlen.
// LT-Mock (tests/server.js): Walld -> Tippfehler, scheinet -> Grammatik.

const { test, expect } = require('./_helpers/fixtures');

const HARNESS = '/tests/fixtures/spellcheck-harness.html';

async function open(page, query = 'kind=notebook') {
  await page.goto(`${HARNESS}?${query}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__harnessReady === true);
}

function typoCount(page) {
  return page.evaluate(() => CSS.highlights.get('lt-typo')?.size || 0);
}

async function clickTypo(page) {
  const pt = await page.evaluate(() => {
    const r = CSS.highlights.get('lt-typo').values().next().value.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.click(pt.x, pt.y);
  await page.waitForSelector('.lt-popover');
}

// Liegt der Popover an seiner eigenen Mitte zuoberst (sichtbar + klickbar)?
function popoverOnTop(page, sel = '.lt-popover') {
  return page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) return false;
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(20, r.height / 2));
    return !!hit && el.contains(hit);
  }, sel);
}

test('Formularfeld im modalen Dialog: Popover liegt obenauf und ersetzt', async ({ page }) => {
  await open(page, 'kind=notebook&form=1');
  await page.evaluate(() => document.getElementById('dlg').showModal());
  await page.locator('#field').focus();
  await page.evaluate(() => window.__formCtl.attach());
  await page.waitForSelector('#dlg .lt-badge--form[data-state="matches"]');
  await page.locator('#dlg .lt-badge--form').click();
  await page.waitForSelector('.lt-popover--form');
  expect(await popoverOnTop(page, '.lt-popover--form')).toBe(true);
  await page.locator('.lt-popover--form .lt-popover__replacement').first().click();
  await expect(page.locator('#field')).toHaveValue('Ein Wald hier');
});

test('Bucheditor im Vollbild: Popover liegt obenauf', async ({ page }) => {
  await open(page, 'kind=book');
  await expect.poll(() => typoCount(page)).toBe(1);
  const ok = await page.evaluate(async () => {
    try { await document.querySelector('.editor-wrap').requestFullscreen(); return true; } catch { return false; }
  });
  test.skip(!ok, 'Element-Vollbild im Browser nicht verfuegbar');
  await clickTypo(page);
  expect(await popoverOnTop(page)).toBe(true);
});

test('Klick-daneben-Listener endet mit dem Popover', async ({ page }) => {
  await page.addInitScript(() => {
    // Zaehlt aktive Capture-mousedown-Listener auf document. Abmelden ueber
    // removeEventListener oder ein abgebrochenes Signal zaehlt beides.
    window.__docMousedown = 0;
    const add = Document.prototype.addEventListener;
    const remove = Document.prototype.removeEventListener;
    const live = new Set();
    Document.prototype.addEventListener = function (type, fn, opts) {
      if (this === document && type === 'mousedown' && opts && (opts === true || opts.capture)) {
        const sig = typeof opts === 'object' ? opts.signal : null;
        if (!(sig && sig.aborted) && !live.has(fn)) {
          live.add(fn); window.__docMousedown = live.size;
          sig?.addEventListener('abort', () => { live.delete(fn); window.__docMousedown = live.size; });
        }
      }
      return add.call(this, type, fn, opts);
    };
    Document.prototype.removeEventListener = function (type, fn, opts) {
      if (this === document && type === 'mousedown' && live.delete(fn)) window.__docMousedown = live.size;
      return remove.call(this, type, fn, opts);
    };
  });
  await open(page);
  await expect.poll(() => typoCount(page)).toBe(1);
  await clickTypo(page);
  await expect.poll(() => page.evaluate(() => window.__docMousedown)).toBe(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('.lt-popover')).toHaveCount(0);
  expect(await page.evaluate(() => window.__docMousedown)).toBe(0);
});

test('Scroll-Host bekommt seine Position nach dem Schliessen zurueck', async ({ page }) => {
  await open(page);
  await expect.poll(() => typoCount(page)).toBe(1);
  expect(await page.evaluate(() => document.getElementById('editor').style.position)).toBe('');
  await clickTypo(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('.lt-popover')).toHaveCount(0);
  expect(await page.evaluate(() => document.getElementById('editor').style.position)).toBe('');
});

test('Fehlerantwort: Markierung auf veraendertem Wort faellt weg, unveraenderte bleibt', async ({ page, consoleGuard }) => {
  consoleGuard.ignore(/status of 502/);
  await open(page);
  await expect.poll(() => typoCount(page)).toBe(1);
  await expect.poll(() => page.evaluate(() => CSS.highlights.get('lt-grammar')?.size || 0)).toBe(1);
  await page.route('**/languagetool/check', (r) => r.fulfill({ status: 502, body: '{}' }));
  const failed = page.waitForResponse((r) => r.url().includes('/languagetool/check'));
  await page.evaluate(() => {
    const t = document.querySelector('#editor p').firstChild;
    t.insertData(t.data.indexOf('Walld') + 3, 'X');
  });
  await failed;
  await page.waitForSelector('.lt-badge[data-state="error"]');
  expect(await typoCount(page)).toBe(0);
  expect(await page.evaluate(() => CSS.highlights.get('lt-grammar')?.size || 0)).toBe(1);
});

test('Fehlerantwort: Check wird ohne Tippen wiederholt, sobald LT wieder antwortet', async ({ page, consoleGuard }) => {
  consoleGuard.ignore(/status of 502/);
  await open(page);
  await expect.poll(() => typoCount(page)).toBe(1);
  let fail = true;
  await page.route('**/languagetool/check', (r) => (fail ? r.fulfill({ status: 502, body: '{}' }) : r.fallback()));
  await page.evaluate(() => {
    const t = document.querySelector('#editor p').firstChild;
    t.insertData(0, 'Heute ');
  });
  await page.waitForSelector('.lt-badge[data-state="error"]');
  fail = false;
  await page.waitForSelector('.lt-badge[data-state="matches"]', { timeout: 8000 });
  expect(await typoCount(page)).toBe(1);
});

for (const [status, state] of [[413, 'too_large'], [404, 'disabled']]) {
  test(`Antwort ${status}: keine erneute Anfrage bei jeder Tipp-Pause`, async ({ page, consoleGuard }) => {
    consoleGuard.ignore(/status of 413/);
    let calls = 0;
    await page.route('**/languagetool/check', (r) => { calls++; return r.fulfill({ status, body: '{}' }); });
    await open(page);
    await page.waitForSelector(`.lt-badge[data-state="${state}"]`);
    const before = calls;
    await page.evaluate(() => {
      const t = document.querySelector('#editor p').firstChild;
      t.appendData(' Mehr.');
    });
    await page.waitForTimeout(2200);
    expect(calls).toBe(before);
  });
}

test('Formularfeld: langer Befund wird nach Tippen darin nicht blind ersetzt', async ({ page }) => {
  const LONG = 'X'.repeat(90);
  await page.route('**/languagetool/check', (route) => {
    const text = JSON.parse(route.request().postData() || '{}').text || '';
    const i = text.indexOf(LONG);
    const matches = i < 0 ? [] : [{
      message: 'Tippfehler', offset: i, length: LONG.length,
      rule: { id: 'GERMAN_SPELLER_RULE', category: { id: 'TYPOS' } },
      replacements: [{ value: 'kurz' }],
      context: { text: LONG, offset: 0, length: LONG.length },
    }];
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ matches }) });
  });
  await open(page, 'kind=notebook&form=1');
  await page.evaluate((v) => { document.getElementById('field').value = `Ein ${v} hier`; }, LONG);
  await page.evaluate(() => document.getElementById('dlg').show());
  await page.evaluate(() => window.__formCtl.attach());
  await page.waitForSelector('.lt-badge--form[data-state="matches"]');
  await page.locator('.lt-badge--form').click();
  await page.waitForSelector('.lt-popover--form');
  // Tippen ins Wort (input-Event, nicht der value-Setter).
  await page.evaluate(() => {
    const f = document.getElementById('field');
    f.setRangeText('Y', 10, 10, 'end');
    f.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.locator('.lt-popover--form .lt-popover__replacement').first().click();
  expect(await page.locator('#field').inputValue()).not.toContain('kurz');
});

test('Formularfeld: Treffer eines aelteren Texts ersetzen nach Fehlerantwort nichts', async ({ page, consoleGuard }) => {
  consoleGuard.ignore(/status of 502/);
  await open(page, 'kind=notebook&form=1');
  await page.evaluate(() => document.getElementById('dlg').show());
  await page.evaluate(() => window.__formCtl.attach());
  await page.waitForSelector('.lt-badge--form[data-state="matches"]');
  // Der naechste Check scheitert: die Treffer stammen weiter vom alten Text,
  // ihre Offsets passen nicht mehr zum getippten.
  await page.route('**/languagetool/check', (r) => r.fulfill({ status: 502, body: '{}' }));
  const failed = page.waitForResponse((r) => r.url().includes('/languagetool/check'));
  await page.evaluate(() => {
    const f = document.getElementById('field');
    f.setRangeText('Oh ', 0, 0, 'end');
    f.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await failed;
  await page.waitForSelector('.lt-badge--form[data-state="error"]');
  await page.locator('.lt-badge--form').click();
  await page.waitForSelector('.lt-popover--form');
  await page.locator('.lt-popover--form .lt-popover__replacement').first().click();
  await expect(page.locator('#field')).toHaveValue('Oh Ein Walld hier');
});

test('Klick-Treffer-Test misst nur Markierungen im angeklickten Block', async ({ page }) => {
  await open(page);
  // Kurze Absaetze, damit alle im Viewport liegen; geklickt wird der LETZTE
  // Treffer — der erste bricht die Suche ohnehin sofort ab.
  const paras = Array.from({ length: 40 }, (_, i) => `<p>${i} Walld</p>`).join('');
  await page.setViewportSize({ width: 1000, height: 2400 });
  await page.evaluate((h) => { document.getElementById('editor').innerHTML = h; window.__spellcheckCtl.refresh(); }, paras);
  await expect.poll(() => typoCount(page)).toBe(40);
  const pt = await page.evaluate(() => {
    const all = [...CSS.highlights.get('lt-typo')];
    const r = all[all.length - 1].getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.evaluate(() => {
    window.__rects = 0;
    const orig = Range.prototype.getClientRects;
    Range.prototype.getClientRects = function () { window.__rects++; return orig.call(this); };
  });
  await page.mouse.click(pt.x, pt.y);
  await page.waitForSelector('.lt-popover');
  expect(await page.evaluate(() => window.__rects)).toBeLessThan(10);
});

async function caretInto(page, word, delta = 2) {
  await page.evaluate(({ w, d }) => {
    const t = document.querySelector('#editor p').firstChild;
    const r = document.createRange();
    r.setStart(t, t.data.indexOf(w) + d);
    r.collapse(true);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    document.getElementById('editor').focus();
  }, { w: word, d: delta });
}

test('Alt+Enter im markierten Wort oeffnet den Befund, Pfeil + Enter uebernimmt', async ({ page }) => {
  await open(page);
  await expect.poll(() => typoCount(page)).toBe(1);
  await caretInto(page, 'Walld');
  await page.keyboard.press('Alt+Enter');
  await page.waitForSelector('.lt-popover');
  await expect(page.locator('.lt-popover__replacement.is-active')).toHaveText('Wald');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.lt-popover__replacement.is-active')).toHaveText('Wand');
  await page.keyboard.press('Enter');
  await expect(page.locator('.lt-popover')).toHaveCount(0);
  const text = await page.locator('#editor').textContent();
  expect(text).toContain('den Wand.');
  // Kein Zeilenumbruch durch das Enter.
  expect(await page.locator('#editor p').count()).toBe(1);
});

test('Alt+Enter: Esc schliesst und laesst den Caret im Wort', async ({ page }) => {
  await open(page);
  await expect.poll(() => typoCount(page)).toBe(1);
  await caretInto(page, 'Walld', 3);
  await page.keyboard.press('Alt+Enter');
  await page.waitForSelector('.lt-popover');
  await page.keyboard.press('Escape');
  await expect(page.locator('.lt-popover')).toHaveCount(0);
  const caret = await page.evaluate(() => {
    const s = getSelection();
    return { text: s.anchorNode?.data, off: s.anchorOffset, focus: document.activeElement?.id };
  });
  expect(caret.focus).toBe('editor');
  expect(caret.off).toBe(caret.text.indexOf('Walld') + 3);
  // Tippen danach geht ins Wort, nicht in den Popover.
  await page.keyboard.type('Q');
  expect(await page.locator('#editor').textContent()).toContain('WalQld');
});

test('Alt+Enter ausserhalb einer Markierung oeffnet nichts', async ({ page }) => {
  await open(page);
  await expect.poll(() => typoCount(page)).toBe(1);
  await caretInto(page, 'Sonne');
  await page.keyboard.press('Alt+Enter');
  await page.waitForTimeout(200);
  await expect(page.locator('.lt-popover')).toHaveCount(0);
});

test('Alt+Enter: Tippen eines Zeichens schliesst den Popover und geht in den Text', async ({ page }) => {
  await open(page);
  await expect.poll(() => typoCount(page)).toBe(1);
  await caretInto(page, 'Walld', 5);
  await page.keyboard.press('Alt+Enter');
  await page.waitForSelector('.lt-popover');
  await page.keyboard.type('Z');
  await expect(page.locator('.lt-popover')).toHaveCount(0);
  expect(await page.locator('#editor').textContent()).toContain('WalldZ');
});
