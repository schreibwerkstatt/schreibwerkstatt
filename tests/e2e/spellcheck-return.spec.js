// E2E: der Text kehrt auf den zuletzt geprüften Stand zurück (Tippen + Löschen,
// Undo). Der Check wird dann übersprungen — Plakette und Markierungen müssen
// trotzdem stimmen.

const { test, expect } = require('./_helpers/fixtures');

const HARNESS = '/tests/fixtures/spellcheck-harness.html?kind=notebook';
const FIRST = 'Hier steht ein Feler.';

// `window.__lt`: 'ok' | 'hang' | 'fail' für die nächsten Antworten.
async function open(page) {
  const st = { mode: 'ok', calls: 0 };
  await page.route('**/languagetool/check', async (route) => {
    st.calls++;
    const { mode } = st;
    if (mode === 'hang') { await new Promise((r) => { setTimeout(r, 4000); }); return route.abort().catch(() => {}); }
    if (mode === 'fail') return route.fulfill({ status: 503, body: '{}' });
    const { text } = JSON.parse(route.request().postData());
    const i = text.indexOf('Feler');
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ matches: i < 0 ? [] : [{
      message: 'Tippfehler', offset: i, length: 5, replacements: [{ value: 'Fehler' }],
      rule: { id: 'SPELLER_RULE', category: { id: 'TYPOS' } }, context: { text: 'Feler', offset: 0, length: 5 },
    }] }) });
  });
  await page.goto(HARNESS, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__harnessReady === true);
  await page.evaluate((t) => {
    document.getElementById('editor').innerHTML = `<p>${t}</p><p>Zweiter</p>`;
    window.__spellcheckCtl.refresh();
  }, FIRST);
  await expect.poll(() => marks(page)).toEqual(['Feler']);
  return st;
}

const marks = (page) => page.evaluate(() => [...(CSS.highlights.get('lt-typo') || [])].map((r) => r.toString()));
const state = (page) => page.locator('.lt-badge').getAttribute('data-state');

async function typeAtEnd(page) {
  await page.evaluate(() => {
    const t = document.getElementById('editor').children[1].firstChild;
    document.getElementById('editor').focus();
    getSelection().collapse(t, t.length);
  });
  await page.keyboard.type('x');
}

test('Zeichen getippt und gelöscht, während die Prüfung läuft: Plakette zeigt wieder den Befund', async ({ page }) => {
  const st = await open(page);
  st.mode = 'hang';
  await typeAtEnd(page);
  await expect.poll(() => state(page)).toBe('loading');
  await page.keyboard.press('Backspace');
  await expect.poll(() => state(page), { timeout: 4000 }).toBe('matches');
  expect(await marks(page)).toEqual(['Feler']);
});

test('Prüfung gescheitert, Zeichen wieder gelöscht: Plakette bleibt nicht auf Fehler', async ({ page, consoleGuard }) => {
  consoleGuard.ignore(/503/);
  const st = await open(page);
  st.mode = 'fail';
  await typeAtEnd(page);
  await expect.poll(() => state(page)).toBe('error');
  const before = st.calls;
  await page.keyboard.press('Backspace');
  await expect.poll(() => state(page), { timeout: 2500 }).toBe('matches');
  expect(st.calls).toBe(before);
});

test('Undo tauscht den Absatz aus: die Markierung kommt zurück, ohne neue Anfrage', async ({ page }) => {
  const st = await open(page);
  const before = st.calls;
  await page.evaluate(() => {
    const ed = document.getElementById('editor');
    ed.replaceChild(ed.firstElementChild.cloneNode(true), ed.firstElementChild);
    ed.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect.poll(() => marks(page), { timeout: 4000 }).toEqual(['Feler']);
  expect(await state(page)).toBe('matches');
  expect(st.calls).toBe(before);
});
