// Highlight-Marken im NOTEBOOK-Editor: registriert ist nur das sichtbare Band
// (editor/shared/visible-marks.js). Chromium prüft und malt bei jeder Taste
// alle Ranges in `CSS.highlights` neu — auf einem langen Abschnitt mit vielen
// Namen oder LanguageTool-Befunden war das der grösste Posten je Taste.
//
// Dazu der Caret-Schutz einer angeklickten Trennlinie (`hr-clicked`): Klasse am
// Editor statt `:has()`, damit Enter/Backspace nicht den Editor neu
// stilberechnen (Elementzahl gegated in notebook-typing-restyle.spec.js).

const { test, expect } = require('../e2e/_helpers/fixtures');
const { enterNotebookEdit, EDIT_SEL } = require('./_helpers/notebook');

const BLOCKS = 200;
const EDIT = EDIT_SEL || '#editor-card .page-content-view--editing';
let freshPageId = null;

test.afterEach(async ({ page }) => {
  if (freshPageId == null) return;
  const id = freshPageId;
  freshPageId = null;
  await page.evaluate(async (pid) => {
    window.__app.editDirty = false;
    if (window.__app.editMode) await window.__app.cancelEdit();
    await window.__app.deletePageById(pid, { confirm: false });
  }, id).catch(() => {});
});

const open = (page) => enterNotebookEdit(page, { freshPage: 'Band', onCreated: (id) => { freshPageId = id; } });

// `BLOCKS` Absätze, jeder mit `word` und seiner Nummer.
const fill = (page, word) => page.evaluate(({ s, n, w }) => {
  const el = document.querySelector(s);
  el.innerHTML = Array.from({ length: n }, (_, i) => `<p>Absatz ${i}: hier steht ${w} im Text.</p>`).join('');
  el.scrollTop = 0;
}, { s: EDIT, n: BLOCKS, w: word });

const fireInput = (page) => page.evaluate((s) => {
  document.querySelector(s).dispatchEvent(new Event('input', { bubbles: true }));
}, EDIT);

// Absatznummern der registrierten Marken, dazu ob jede sichtbare Zeile eine hat.
const state = (page, name) => page.evaluate(({ s, name }) => {
  const el = document.querySelector(s);
  const hl = [...(CSS.highlights.get(name) || [])];
  const marked = new Set(hl.map((r) => r.startContainer.parentElement.closest('p')));
  const box = el.getBoundingClientRect();
  const lo = Math.max(box.top, 0);
  const hi = Math.min(box.bottom, innerHeight);
  const visible = [...el.children].filter((p) => { const r = p.getBoundingClientRect(); return r.bottom > lo && r.top < hi; });
  return { size: hl.length, visible: visible.length, uncovered: visible.filter((p) => !marked.has(p)).length };
}, { s: EDIT, name });

async function expectBand(page, name) {
  const covered = async () => { const s = await state(page, name); return s.visible > 0 && s.uncovered === 0; };
  await expect.poll(covered, { timeout: 10000 }).toBe(true);
  expect((await state(page, name)).size).toBeLessThan(BLOCKS / 2);
  await page.evaluate((s) => { const el = document.querySelector(s); el.scrollTop = el.scrollHeight; }, EDIT);
  await expect.poll(covered).toBe(true);
  expect((await state(page, name)).size).toBeLessThan(BLOCKS / 2);
}

test('Figuren: nur das sichtbare Band ist registriert, Scrollen führt nach', async ({ page }) => {
  await open(page);
  await fill(page, 'Lea');
  await page.evaluate(() => {
    window.__app.$store.catalog.figuren = [{ id: 1, name: 'Lea' }];
    window.__app.entitiesEnabledForCurrentBook = true;
  });
  await fireInput(page);
  await expectBand(page, 'entity-figure');
  // Abschalten räumt auch die Marken im Band.
  await page.evaluate(() => { window.__app.entitiesEnabledForCurrentBook = false; });
  await expect.poll(async () => (await state(page, 'entity-figure')).size).toBe(0);
});

test('LanguageTool: nur das sichtbare Band ist registriert, die Plakette zählt alle Befunde', async ({ page }) => {
  await page.route('**/languagetool/check', async (route) => {
    const text = JSON.parse(route.request().postData() || '{}').text || '';
    const matches = [];
    for (let i = text.indexOf('Feler'); i >= 0; i = text.indexOf('Feler', i + 5)) {
      matches.push({
        message: 'Tippfehler', offset: i, length: 5, replacements: [{ value: 'Fehler' }],
        rule: { id: 'SWISS_GERMAN_SPELLER_RULE', category: { id: 'TYPOS' } },
        context: { text: 'Feler', offset: 0, length: 5 },
      });
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ matches }) });
  });
  await open(page);
  await fill(page, 'Feler');
  await page.evaluate(() => {
    const c = window.Alpine.store('config');
    c.languagetoolDebounceMs = 200;
    c.languagetoolEnabled = true;
  });
  await expectBand(page, 'lt-typo');
  await expect(page.locator('.page-editor-wrap .lt-badge')).toContainText(String(BLOCKS));
});

test('Angeklickte Trennlinie blendet den Caret aus, Tippen und Undo holen ihn zurück', async ({ page }) => {
  await open(page);
  await page.evaluate((s) => { document.querySelector(s).innerHTML = '<p>Oben.</p><hr><p>Unten.</p>'; }, EDIT);
  const hidden = () => page.evaluate((s) => getComputedStyle(document.querySelector(s)).caretColor === 'rgba(0, 0, 0, 0)', EDIT);
  const clickHr = () => page.evaluate((s) => document.querySelector(`${s} hr`).click(), EDIT);
  expect(await hidden()).toBe(false);
  await clickHr();
  expect(await hidden()).toBe(true);
  await clickHr();
  expect(await hidden()).toBe(false);

  await page.locator(`${EDIT} p`).first().click();
  await clickHr();
  await page.keyboard.type('x');
  expect(await hidden()).toBe(false);

  // Markierte Linie ausgetauscht (Undo, Übernahme): kein unsichtbarer Caret.
  await clickHr();
  expect(await hidden()).toBe(true);
  await page.evaluate((s) => { const h = document.querySelector(`${s} hr`); h.replaceWith(document.createElement('hr')); }, EDIT);
  await fireInput(page);
  expect(await hidden()).toBe(false);

  // Backspace auf der markierten Linie entfernt sie.
  await clickHr();
  await page.keyboard.press('Backspace');
  expect(await page.locator(`${EDIT} hr`).count()).toBe(0);
  expect(await hidden()).toBe(false);
});
