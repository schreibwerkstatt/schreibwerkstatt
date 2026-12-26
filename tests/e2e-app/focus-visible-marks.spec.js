// LanguageTool im FOCUS-Editor: registriert sind nur die Befunde im sichtbaren
// Band (editor/shared/visible-marks.js). Chromium prüft und malt bei jeder Taste
// alle Ranges in `CSS.highlights` neu; auf einem langen Abschnitt war das der
// grösste Posten je Taste. Sichtbar ändert sich nichts: jede Zeile auf dem
// Bildschirm trägt ihre Markierung, auch nach dem Scrollen in kleinen Schritten.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { enterNotebookEdit } = require('./_helpers/notebook');

const FOCUS = '.focus-editor.is-active .focus-editor__content';
const BLOCKS = 200;
let freshPageId = null;

test.afterEach(async ({ page }) => {
  if (freshPageId == null) return;
  const id = freshPageId;
  freshPageId = null;
  await page.evaluate(async (pid) => {
    window.__app.editDirty = false;
    if (window.__app.focusActive) await window.__app.exitFocusMode?.();
    if (window.__app.editMode) await window.__app.cancelEdit();
    await window.__app.deletePageById(pid, { confirm: false });
  }, id).catch(() => {});
});

const state = (page) => page.evaluate((s) => {
  const el = document.querySelector(s);
  const hl = [...(CSS.highlights.get('lt-typo') || [])];
  const marked = new Set(hl.map((r) => r.startContainer.parentElement.closest('p')));
  const visible = [...el.children].filter((p) => {
    const r = p.getBoundingClientRect();
    return p.textContent.includes('Feler') && r.bottom > 0 && r.top < innerHeight;
  });
  return { size: hl.length, visible: visible.length, uncovered: visible.filter((p) => !marked.has(p)).length };
}, FOCUS);

test('Focus: nur sichtbare LanguageTool-Befunde registriert, Scrollen führt lückenlos nach', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Kosten der Highlight-API in Chromium');
  await page.route('**/languagetool/check', async (route) => {
    const text = JSON.parse(route.request().postData() || '{}').text || '';
    const matches = [...text.matchAll(/Feler/g)].map((m) => ({
      message: 'Tippfehler', offset: m.index, length: 5, replacements: [{ value: 'Fehler' }],
      rule: { id: 'SWISS_GERMAN_SPELLER_RULE', category: { id: 'TYPOS' } },
      context: { text: 'Feler', offset: 0, length: 5 },
    }));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ matches }) });
  });
  await enterNotebookEdit(page, { freshPage: 'Focus-Band', onCreated: (id) => { freshPageId = id; } });
  await page.evaluate(() => window.__app.enterFocusMode());
  await page.waitForSelector(FOCUS);
  await page.evaluate(({ s, n }) => {
    const el = document.querySelector(s);
    el.innerHTML = Array.from({ length: n }, (_, i) => `<p>Absatz ${i}: hier steht Feler im Text.</p>`).join('');
    const c = window.Alpine.store('config');
    c.languagetoolDebounceMs = 200;
    c.languagetoolEnabled = true;
  }, { s: FOCUS, n: BLOCKS });
  const covered = async () => { const s = await state(page); return s.visible > 0 && s.uncovered === 0; };
  await expect.poll(covered, { timeout: 10000 }).toBe(true);
  expect((await state(page)).size).toBeLessThan(BLOCKS / 2);
  await expect(page.locator('.lt-badge[data-editor="focus"]')).toContainText(String(BLOCKS));

  // Kleine Schritte: die Mess-Schwelle darf keine Zeile unmarkiert lassen.
  // Von beiden Enden, damit der Einstiegsort (Anfang oder Ende) egal ist.
  for (const dir of [-1, 1]) {
    for (let i = 0; i < 25; i++) {
      await page.evaluate(({ s, d }) => { document.querySelector(s).scrollTop += d * 130; }, { s: FOCUS, d: dir });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const st = await state(page);
      expect(st.uncovered, `Schritt ${dir * i}`).toBe(0);
      expect(st.size).toBeLessThan(BLOCKS / 2);
    }
  }
});
