// Unterzeile im Kopf des NOTEBOOK-Editors, gegen die ECHTE App: Speicheranzeige
// («gespeichert …»), Plakette des Bearbeitungsstands und die Umfangsangaben
// (Z, NS, W, T) stehen auf EINER Schrift-Grundlinie.
//
// WARUM GRUNDLINIE STATT BOX-MITTE: `.card-subline` zentriert die Boxen
// (align-items: center), und die Mitten stimmen auch bei krummer Zeilenhöhe.
// Ergibt die Zeilenhöhe aber keine ganzen Pixel (1.4 × 11 px = 15,4 px), rundet
// der Browser den Abstand über der Schrift ab, und der Text sitzt sichtbar
// höher als in den Nachbarn. Nur die Grundlinie zeigt das.
//
// Gemessen mit einem leeren inline-block (vertical-align: baseline) am Ende
// jedes Textträgers: seine Oberkante IST die Grundlinie dieser Zeile.

const { test, expect } = require('@playwright/test');
const { enterNotebookEdit } = require('./_helpers/notebook');

const SUB = '#editor-card .card-subline';

test('Notebook-Kopf: Speicheranzeige, Stand-Plakette und Umfangsangaben auf einer Grundlinie', async ({ page }) => {
  await enterNotebookEdit(page);
  await page.waitForFunction(() => window.Alpine.store('badges').editStatusChain.length > 0);
  await expect(page.locator(`${SUB} .save-indicator__text`)).toBeVisible();
  await expect(page.locator(`${SUB} .editor-edit-status__trigger`)).toBeVisible();
  await expect(page.locator(`${SUB} .tok-stats .size-text`).first()).toBeVisible();

  const lines = await page.evaluate((sel) => {
    const sub = document.querySelector(sel);
    const baseline = (el) => {
      const m = document.createElement('span');
      m.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
      el.appendChild(m);
      const y = m.getBoundingClientRect().top;
      m.remove();
      return y;
    };
    return [
      ['save', sub.querySelector('.save-indicator__text')],
      ['status', sub.querySelector('.editor-edit-status__trigger')],
      ...[...sub.querySelectorAll('.tok-stats .size-text')].map((b, i) => ['badge' + i, b]),
    ].map(([name, el]) => ({ name, y: baseline(el) }));
  }, SUB);

  const ref = lines.find((l) => l.name === 'badge0').y;
  for (const l of lines) {
    expect(Math.abs(l.y - ref), `${l.name}: Grundlinie ${l.y.toFixed(2)} statt ${ref.toFixed(2)}`).toBeLessThan(0.1);
  }
});
