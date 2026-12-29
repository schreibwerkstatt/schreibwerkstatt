// Beschriftung und Bedienelement einer Formularzeile stehen auf einer Grundlinie.
//
// Die Beschriftung bekommt ihren Versatz per CSS (`.card-form-label`,
// components/card-form/form-elements.css), das Bedienelement seinen aus eigenem
// Rahmen + Innenabstand. Passen die beiden nicht zusammen, sitzt die Schrift
// sichtbar versetzt. Hängt am echten CSS und Template-Baum, darum hier.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootSeededBook } = require('./_helpers/app');

// Zeilen, deren erstes Bedienelement Text trägt (Radio-Kachel, Kompakt-Knopf,
// Chip, Kompakt-Combobox, Farbwert, Hauptknopf): Versatz zur Beschriftung.
function messen(page, scope) {
  return page.evaluate((sel) => {
    const LABEL = '.card-form-label, .folder-import-label, .share-create__row--actions > .card-form-error';
    const CONTROL = '.form-radio-option, .btn-compact, .filter-chip, .mystats-jobs-controls .combobox-trigger, .pdfx-color-text, .share-create__row--actions > .primary';
    const sichtbar = (el) => el.getClientRects().length > 0;
    // Grundlinie = Unterkante einer leeren inline-block-Sonde vor dem ersten
    // Text. Sonde und Text in einer gemeinsamen Hülle, sonst wird die Sonde in
    // einem Flex-Element selbst zentriert.
    const grundlinie = (el) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = walker.nextNode())) if (n.data.trim() && sichtbar(n.parentElement)) break;
      if (!n) return null;
      const eltern = n.parentElement;
      const huelle = document.createElement('span');
      const sonde = document.createElement('span');
      sonde.style.display = 'inline-block';
      eltern.insertBefore(huelle, n);
      huelle.append(sonde, n);
      const y = sonde.getBoundingClientRect().bottom;
      eltern.insertBefore(n, huelle);
      huelle.remove();
      return { y, mitte: y - 0.364 * parseFloat(getComputedStyle(eltern).fontSize) };
    };
    const out = [];
    for (const label of document.querySelectorAll(LABEL)) {
      const zeile = label.parentElement;
      if (!label.closest(sel) || !sichtbar(label)) continue;
      const control = [...zeile.querySelectorAll(CONTROL)].find(sichtbar);
      if (!control) continue;
      // Nur, wenn das Element die erste Zeile der Wertspalte ist (nicht unter
      // einem Eingabefeld oder Erklärsatz).
      const wert = [...zeile.children].find((c) => c !== label && c.contains(control));
      if (!wert || control.getBoundingClientRect().top - wert.getBoundingClientRect().top > 6) continue;
      const a = grundlinie(label);
      const b = grundlinie(control);
      if (a == null || b == null) continue;
      // Bei verschiedenen Schriftgraden kann nur eines von beidem stimmen:
      // gleiche Grundlinie oder gleiche Mitte der Versalien.
      const delta = Math.min(Math.abs(b.y - a.y), Math.abs(b.mitte - a.mitte));
      out.push({ zeile: label.textContent.trim(), delta: Math.round(delta * 10) / 10 });
    }
    return out;
  }, scope);
}

async function pruefe(page, scope, namen) {
  for (const n of namen) {
    await expect.poll(async () => (await messen(page, scope)).map((z) => z.zeile), `Zeile «${n}» gemessen`).toContain(n);
  }
  const zeilen = await messen(page, scope);
  expect(zeilen.length, `gemessene Zeilen in ${scope}`).toBeGreaterThan(0);
  // Gut 1px ist Pixelrundung.
  expect(zeilen.filter((z) => z.delta > 1.2), `versetzte Zeilen in ${scope}`).toEqual([]);
}

const oeffne = (page, toggle) => page.evaluate((t) => { window.__app[t](); }, toggle);

test('Radio-Gruppen und Farbfelder in den Exporten und Bucheinstellungen', async ({ page }) => {
  await bootSeededBook(page);
  for (const [toggle, scope] of [
    ['toggleEpubExportCard', '.card--epubexport'],
    ['toggleDocxExportCard', '.card--docxexport'],
    ['togglePdfExportCard', '.card--pdfexport'],
    ['toggleBookSettingsCard', '.card--settings'],
  ]) {
    await oeffne(page, toggle);
    const karte = page.locator(scope);
    await expect(karte).toBeVisible();
    const reiter = karte.locator('[role="tab"]:visible');
    await expect(reiter.first()).toBeVisible();
    let gemessen = 0;
    for (let i = 0; i < await reiter.count(); i++) {
      await reiter.nth(i).click();
      await expect(reiter.nth(i)).toHaveAttribute('aria-selected', 'true');
      await page.waitForTimeout(300);
      const zeilen = await messen(page, scope);
      gemessen += zeilen.length;
      expect.soft(zeilen.filter((z) => z.delta > 1.2), `${toggle}, Reiter ${i + 1}`).toEqual([]);
    }
    expect(gemessen, `${toggle}: gemessene Zeilen`).toBeGreaterThan(3);
  }
});

test('Import: Import-Art und Kapitel-Gliederung', async ({ page }) => {
  await bootSeededBook(page);
  await oeffne(page, 'toggleFolderImportCard');
  await pruefe(page, '.card--folderimport', ['Import-Art', 'Kapitel-Gliederung']);
});

test('Meine Statistik: «Buch» neben der Auswahl', async ({ page }) => {
  await bootSeededBook(page);
  await oeffne(page, 'toggleMyStatsCard');
  await pruefe(page, '.mystats-jobs-controls', ['Buch']);
});

test('Recherche: Links und Anhang', async ({ page }) => {
  await bootSeededBook(page);
  await oeffne(page, 'toggleRechercheCard');
  await page.locator('#recherche-card').getByRole('button', { name: /^(Neues )?Fundstück/ }).first().click();
  await pruefe(page, '.recherche-create', ['Links', 'Anhang']);
});

test('Quellen: Urheber und Herausgeber, leer und mit einer Person', async ({ page }) => {
  await bootSeededBook(page);
  await oeffne(page, 'toggleSourcesCard');
  await page.locator('#sources-card .card-toolbar button.btn-compact').first().click();
  await pruefe(page, '.sources-form', ['Herausgeber']);
  // Mit einer Person beginnt die Wertspalte mit einem Eingabefeld: die
  // Beschriftung rückt auf dessen Mitte.
  const zeile = page.locator('.sources-form .card-form-row').filter({ hasText: 'Herausgeber' });
  await zeile.locator('.pub-repeater > .btn-compact').click();
  const input = zeile.locator('.pub-repeater-row input').first();
  await expect(input).toBeVisible();
  const mitte = await zeile.evaluate((z) => {
    const l = z.querySelector('.card-form-label');
    const r = document.createRange();
    r.selectNodeContents(l);
    const t = r.getBoundingClientRect();
    const i = z.querySelector('.pub-repeater-row input').getBoundingClientRect();
    return (t.top + t.height / 2) - (i.top + i.height / 2);
  });
  expect(Math.abs(mitte)).toBeLessThanOrEqual(2);
});

test('Einreichungen: Unterlagen', async ({ page }) => {
  await bootSeededBook(page);
  await oeffne(page, 'toggleSubmissionsCard');
  await expect(page.locator('#submissions-card')).toBeVisible();
  await page.evaluate(() => window.Alpine.$data(document.querySelector('#submissions-card')).startCreateSubmission());
  await pruefe(page, '#submissions-card', ['Unterlagen']);
});

test('Freigabelinks: Fehlermeldung neben «Link erstellen»', async ({ page }) => {
  await bootSeededBook(page);
  await oeffne(page, 'toggleShareLinksCard');
  await expect(page.locator('.card--share')).toBeVisible();
  await page.evaluate(() => { window.Alpine.$data(document.querySelector('.card--share')).createError = 'Testfehler'; });
  await pruefe(page, '.share-create', ['Testfehler']);
});

test('Mobil: Beschriftung steht über dem Feld, ohne Versatz nach unten', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await bootSeededBook(page);
  for (const [toggle, label] of [
    ['toggleEpubExportCard', '.card--epubexport .card-form-row:has(> .form-radio-group--card) > .card-form-label'],
    ['toggleFolderImportCard', '.card--folderimport .folder-import-row:has(> .form-radio-group--card) > .folder-import-label'],
  ]) {
    await oeffne(page, toggle);
    await expect(page.locator(label).first()).toBeVisible();
    await expect(page.locator(label).first()).toHaveCSS('padding-top', '0px');
  }
});
