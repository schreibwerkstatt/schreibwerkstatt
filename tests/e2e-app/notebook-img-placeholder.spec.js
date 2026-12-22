// Bildplatzhalter im NOTEBOOK-Editor, gegen die ECHTE App.
//
// WARUM DIESE SCHICHT: das Slash-Menü ist buchtyp-gegatet (journalismus/blog),
// der Block ist atomar (`contenteditable="false"`, von Chromium ausgewertet), und
// die Persistenz-Zusage braucht den echten Save-Pfad mit Server-Cleaner.
//
// Geprüft:
//   1. Im Roman fehlt der Slash-Eintrag, im Blog ist er da.
//   2. Einfügen über die Rückfrage setzt einen atomaren, sichtbar gerahmten Block.
//   3. Gespeichert wird `<p class="img-placeholder">` ohne `contenteditable`.
//   4. Wieder öffnen erzeugt keine Scheinänderung; Klick → Rückfrage ändert den Text.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootSeededBook, serverHtml, setBuchtyp } = require('./_helpers/app');
const { EDIT_SEL, openPageInEdit } = require('./_helpers/notebook');

const PH_SEL = `${EDIT_SEL} p.img-placeholder`;
// Die Smoke-DB lebt über den ganzen Lauf (auch über Retries): eindeutiger Text
// je Lauf, Locator nur auf genau diesen Block.
const TEXT = `Grafik Wertstrom ${Date.now()}`;
const EDITED = `Foto Team ${Date.now()}`;

async function slashKeys(page) {
  return page.evaluate(() => {
    const card = window.Alpine.$data(document.querySelector('[x-data="editorToolbarCard"]'));
    card._slashLabels = null;
    card._slashFilterCache = null;
    card.slashQuery = '';
    return card.slashItems().map(it => it.key);
  });
}

test('Bildplatzhalter: nur im Blog, atomar, gespeichert ohne Editor-Attribut', async ({ page }) => {
  await bootSeededBook(page);
  const prev = await page.evaluate(() => window.__app.currentBuchtyp?.() || 'roman');
  // Abschnitt 3 teilen sich viele Specs desselben Shards: der atomare Platzhalter
  // am Ende darf nicht liegen bleiben (wer danach ans Textende tippt, träfe ihn).
  let original = null;
  try {
    await setBuchtyp(page, 'roman');
    await openPageInEdit(page, 3);
    original = await page.evaluate(async () => {
      const id = window.__app.currentPage.id;
      const cur = await (await fetch(`/content/pages/${id}?__fresh=1`)).json();
      return { id, html: cur.html };
    });
    expect(await slashKeys(page)).not.toContain('bildplatzhalter');

    await setBuchtyp(page, 'blog');
    expect(await slashKeys(page)).toContain('bildplatzhalter');

    // Einfügen auf einem leeren angehängten Absatz, Rückfrage beantwortet.
    await page.evaluate(async (t) => {
      const editEl = document.querySelector('#editor-card .page-content-view--editing');
      editEl.insertAdjacentHTML('beforeend', '<p><br></p>');
      const block = editEl.lastElementChild;
      window.__app.appPrompt = async () => t;
      const card = window.Alpine.$data(document.querySelector('[x-data="editorToolbarCard"]'));
      await card.insertImgPlaceholder(block);
    }, TEXT);
    const shape = await page.evaluate(({ sel, t }) => {
      const el = [...document.querySelectorAll(sel)].find(e => e.textContent === t);
      if (!el) return null;
      const cs = getComputedStyle(el);
      return { text: el.textContent, editable: el.getAttribute('contenteditable'), border: cs.borderTopStyle };
    }, { sel: PH_SEL, t: TEXT });
    expect(shape).toEqual({ text: TEXT, editable: 'false', border: 'dashed' });

    await page.evaluate(async () => { await window.__app.saveEdit(); });
    await page.waitForFunction(() => window.__app.editMode === false, null, { timeout: 15000 });
    const stored = await serverHtml(page);
    expect(stored).toMatch(new RegExp(`<p\\b[^>]*class="img-placeholder"[^>]*>${TEXT}</p>`));
    expect(stored).not.toContain('contenteditable');

    // Wieder öffnen: keine Scheinänderung; Klick öffnet die Rückfrage.
    await page.evaluate(() => window.__app.startEdit());
    const ph = page.locator(PH_SEL, { hasText: TEXT });
    await ph.waitFor({ timeout: 15000 });
    expect(await page.evaluate(() => window.__app.editDirty === true)).toBe(false);
    await page.evaluate((t) => { window.__app.appPrompt = async () => t; }, EDITED);
    await ph.click();
    await expect(page.locator(PH_SEL, { hasText: EDITED })).toHaveCount(1);
    expect(await page.evaluate(() => window.__app.editDirty === true)).toBe(true);
    await page.evaluate(async () => { await window.__app.saveEdit(); });
    await page.waitForFunction(() => window.__app.editMode === false, null, { timeout: 15000 });
    expect(await serverHtml(page)).toContain(EDITED);
  } finally {
    if (original) {
      await page.evaluate(async () => {
        if (window.__app.editMode) await window.__app.cancelEdit();
      }).catch(() => {});
      await page.evaluate(async ({ id, html }) => {
        const cur = await (await fetch(`/content/pages/${id}?__fresh=1`)).json();
        if (cur.html === html) return;
        await fetch(`/content/pages/${id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ html, expected_updated_at: cur.updated_at }),
        });
      }, original);
    }
    await setBuchtyp(page, prev);
  }
});
