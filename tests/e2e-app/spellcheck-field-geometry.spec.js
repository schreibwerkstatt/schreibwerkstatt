// Die Rechtschreibpruefung wickelt ein Feld beim ersten Fokus in `.lt-field-wrap`
// (cards/editor-spellcheck/form-controller.js). Das darf man nicht sehen: weder
// Feld noch Nachbarn duerfen dabei Hoehe, Breite oder Lage aendern.
//
// Warum hier: die Geometrie haengt am vollen CSS der App (Flex-/Grid-Eltern je Karte).
const fs = require('fs');
const path = require('path');
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const DIR = path.join(__dirname, '..', '..', 'public', 'partials');
const INCLUDE = /<!--\s*@include\s+([\w/-]+)[^>]*-->/g;
const read = (name) => fs.readFileSync(path.join(DIR, `${name}.html`), 'utf8');
const expand = (name, depth = 0) => read(name).replace(INCLUDE, (m, child) =>
  (depth < 8 && fs.existsSync(path.join(DIR, `${child}.html`)) ? expand(child, depth + 1) : ''));

// Jede Karte samt ihren Fragmenten; Fragmente allein haetten nicht ihr echtes Eltern-Layout.
function cardsWithFields() {
  const names = fs.readdirSync(DIR).filter(f => f.endsWith('.html')).map(f => f.slice(0, -5));
  const included = new Set(names.flatMap(n => [...read(n).matchAll(INCLUDE)].map(m => m[1])));
  // Dazu die Dialoge der Shell (Eingabe-Dialog von appPrompt).
  const shell = fs.readFileSync(path.join(DIR, '..', 'index.html'), 'utf8').match(/<dialog[\s\S]*?<\/dialog>/g) || [];
  return [...names.filter(n => !included.has(n)).map(n => [n, expand(n)]), ['index.html', shell.join('')]]
    .filter(([, html]) => html.includes('data-spellcheck'));
}

test('ideen-board: Anlege-Zeile behaelt beim Fokus und Tippen Hoehe und Ausrichtung', async ({ page }) => {
  await page.route('**/languagetool/check', (r) => r.fulfill({ json: { matches: [], language: null } }));
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  await page.evaluate((id) => {
    window.Alpine.store('config').languagetoolEnabled = true;
    location.hash = `#book/${id}/ideen`;
  }, bookId);
  const row = page.locator('#ideen-board-card .ideen-board-add');
  const input = row.locator('.ideen-board-add-input');
  await expect(input).toBeVisible();
  // [Lage in der Zeile, Hoehe] von Feld und Knopf, in einem Zug gemessen:
  // das Board laedt darueber noch nach und verschiebt die ganze Zeile.
  const boxes = () => row.evaluate((el) => {
    const top = el.getBoundingClientRect().top;
    return ['.ideen-board-add-input', '.ideen-add-btn'].map((sel) => {
      const b = el.querySelector(sel).getBoundingClientRect();
      return [Math.round(b.top - top), Math.round(b.height)];
    });
  });
  const [before, button] = await boxes();
  expect(button).toEqual(before);

  await input.click();
  await expect(row.locator('.lt-field-wrap')).toHaveCount(1);
  await page.keyboard.type('Kurze Idee');
  expect(await boxes()).toEqual([before, before]);

  // Zweite Zeile: das Feld waechst, der Knopf waechst gleich weit mit.
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('zweite Zeile');
  const [grown, grownButton] = await boxes();
  expect(grown[1]).toBeGreaterThan(before[1]);
  expect(grownButton).toEqual(grown);
});

test('alle geprueften Felder: Einwickeln verschiebt nichts, Badge sitzt auf der Textzeile', async ({ page }) => {
  await bootApp(page);
  const cards = cardsWithFields();
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const { count, moved, badge } = await page.evaluate(async (list) => {
      const { createFormFieldSpellcheck } = await import('/js/cards/editor-spellcheck/form-controller.js');
      const rect = (el) => { const b = el.getBoundingClientRect(); return [b.left, b.top, b.width, b.height]; };
      // Alle <template>-Zweige sichtbar machen, Alpine bleibt draussen (x-ignore).
      const flatten = (root) => root.querySelectorAll('template').forEach((t) => {
        const content = t.content.cloneNode(true);
        flatten(content);
        t.replaceWith(content);
      });
      const res = { count: 0, moved: [], badge: [] };
      for (const [name, html] of list) {
        const host = document.createElement('div');
        host.setAttribute('x-ignore', '');
        host.style.cssText = `position:absolute;top:0;left:0;width:${Math.min(innerWidth, 1000)}px`;
        const frag = document.createRange().createContextualFragment(html);
        flatten(frag);
        frag.querySelectorAll('*').forEach((el) => {
          el.removeAttribute('x-cloak');
          if (el.matches('dialog, details')) el.setAttribute('open', '');
          if (el.matches('button') && !el.textContent.trim()) el.append('Knopf');
        });
        host.append(frag);
        document.body.append(host);
        for (const el of host.querySelectorAll('input[data-spellcheck], textarea[data-spellcheck]')) {
          if (!el.getClientRects().length) { res.moved.push(`${name}: .${el.className} nicht messbar`); continue; }
          res.count++;
          const watched = [el, el.parentElement, ...[...el.parentElement.children].filter(s => s !== el)];
          const before = watched.map(rect);
          const ctrl = createFormFieldSpellcheck({ el, getBookLocale: () => 'de-CH', getBookId: () => null });
          ctrl.attach();
          const wrapped = el.parentElement.classList.contains('lt-field-wrap');
          const diff = watched.map((w, i) => rect(w).map((v, j) => Math.round(v - before[i][j])));
          if (!wrapped || diff.flat().some(Boolean)) res.moved.push(`${name}: .${el.className} Feld ${diff[0]} Eltern ${diff[1]}`);
          // Badge: ueberall gleicher Abstand rechts, senkrecht auf der (letzten) Textzeile.
          el.focus({ preventScroll: true });
          const f = el.getBoundingClientRect();
          const b = el.parentElement.querySelector('.lt-badge--form').getBoundingClientRect();
          const cs = getComputedStyle(el);
          const px = (v) => parseFloat(v) || 0;
          const line = px(cs.lineHeight) || px(cs.fontSize) * 1.2;
          const inner = f.height - px(cs.paddingTop) - px(cs.paddingBottom) - px(cs.borderTopWidth) - px(cs.borderBottomWidth);
          const multi = el.tagName === 'TEXTAREA' && inner >= line * 1.9;
          const want = multi ? f.bottom - px(cs.borderBottomWidth) - px(cs.paddingBottom) - line / 2 : (f.top + f.bottom) / 2;
          const dy = (b.top + b.bottom) / 2 - want;
          const end = f.right - b.right;
          if (Math.abs(dy) > 1 || Math.abs(end - 6) > 1) {
            res.badge.push(`${name}: ${el.tagName} .${el.className} dy ${dy.toFixed(1)} rechts ${end.toFixed(1)} Hoehe ${f.height.toFixed(0)}`);
          }
          ctrl.detach();
        }
        host.remove();
      }
      return res;
    }, cards);
    expect(count, 'Felder gefunden').toBeGreaterThan(300);
    expect(moved, `Breite ${width}`).toEqual([]);
    expect(badge, `Badge-Lage, Breite ${width}`).toEqual([]);
  }
});
