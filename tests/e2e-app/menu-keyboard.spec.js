// Tastatur und Fokus der Aktionsmenues (public/js/menu-keys.js), fuer beide
// Mechaniken gleich: menu() am Knopf und das teleportierte actionMenu. Dazu die
// Lage am linken Fensterrand, leere Menues, Textfelder und Long-Press ohne Menue.
// Gegen die echte App: Fokus, Geometrie und Alpine-Baum spielen zusammen.
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const openPlot = async (page) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const actId = await page.evaluate(async (b) => {
    const post = async (url, body) => (await (await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })).json()).id;
    const act = await post('/plot/acts', { book_id: Number(b), name: 'Tastatur-Akt' });
    await post('/plot/beats', { book_id: Number(b), act_id: act, titel: 'Tastatur-Beat' });
    return act;
  }, bookId);
  await page.evaluate(() => window.__app.togglePlotCard());
  await expect(page.locator('.card--plot .view-menu-toggle')).toBeVisible();
  return actId;
};
const dropAct = (page, id) => page.evaluate((i) => fetch(`/plot/acts/${i}`, { method: 'DELETE' }), id);
const openNotebook = async (page, text) => {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async (t) => {
    const nav = window.Alpine.store('nav');
    const ch = nav.tree.find((i) => i.type === 'chapter' && !i.solo);
    const made = await (await fetch('/content/pages', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chapter_id: Number(ch.id), name: 'Menue-Tastatur', html: `<p>${t}</p>` }) })).json();
    await window.__app.loadPages({ fresh: true });
    await window.__app.selectPage(window.Alpine.store('nav').pages.find((p) => p.id === made.id));
    await window.__app.startEdit();
  }, text);
  const editor = page.locator('#editor-card .page-content-view--editing');
  await expect(editor).toBeVisible();
  return editor;
};

test('menu(): Pfeile wandern, Esc schliesst und gibt den Fokus zurueck', async ({ page }) => {
  const id = await openPlot(page);
  try {
    const btn = page.locator('.card--plot .view-menu-toggle');
    await btn.click();
    const panel = page.locator('.view-menu-panel:visible');
    const items = panel.locator('[role^=menuitem]');
    await expect(items.first()).toBeFocused();
    await page.keyboard.press('End');
    await expect(items.last()).toBeFocused();
    await page.keyboard.press('Home');
    await expect(items.first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(btn).toBeFocused();
  } finally { await dropAct(page, id); }
});

test('menu() am linken Rand bleibt ganz im Fenster', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  const id = await openPlot(page);
  try {
    const btn = page.locator('.card--plot .view-menu-toggle');
    // Bricht die Filterleiste um, steht der Knopf ganz links.
    await page.locator('.card--plot .view-menu').evaluate((el) => { el.style.position = 'fixed'; el.style.left = '12px'; el.style.top = '90px'; el.style.zIndex = '99'; });
    // Schon im Frame, in dem es erscheint, auch wenn Timeouts auf einem ausgelasteten
    // Geraet spaeter kommen: sonst steht es kurz neben dem Fenster und springt.
    const firstX = await btn.evaluate(async (el) => {
      const panel = el.parentElement.querySelector('.view-menu-panel');
      const real = window.setTimeout;
      window.setTimeout = (fn, ms = 0, ...a) => real(fn, ms + 60, ...a);
      try {
        el.click();
        for (let i = 0; i < 60; i++) {
          await new Promise((r) => requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); }));
          if (panel.offsetWidth) return panel.getBoundingClientRect().x;
        }
        return null;
      } finally { window.setTimeout = real; }
    });
    expect(firstX, 'Menue erscheint').not.toBeNull();
    expect(firstX, 'erster sichtbarer Frame').toBeGreaterThanOrEqual(0);
    const box = await page.locator('.view-menu-panel:visible').boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(375);
  } finally { await dropAct(page, id); }
});

test('actionMenu: nach einem Eintrag steht der Fokus wieder am Ausloeser', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const out = await page.evaluate(async () => {
    const { actionMenuState, actionMenuMethods } = await import('/js/action-menu.js');
    window.Alpine.data('menuProbe', () => ({ ...actionMenuState(), ...actionMenuMethods, leer: false, hits: 0 }));
    const host = document.createElement('div');
    host.id = 'menu-probe';
    host.style.cssText = 'position:fixed;top:200px;left:300px;z-index:9;background:#fff';
    host.innerHTML = `<div x-data="menuProbe">
      <div class="probe-row" style="width:220px;height:60px" @contextmenu="openActionMenu($event, 'p:1', { id: 1 })" x-long-press>
        <button type="button" class="probe-btn" @click="openActionMenu($event, 'p:1', { id: 1 })">x</button>
        <input type="text" class="probe-text" value="Text">
      </div>
      <button type="button" class="probe-leer" @click="leer = !leer">leer</button>
      <div class="context-menu probe-menu" x-ref="actionMenu" x-bind="actionMenuPanel()">
        <template x-if="actionMenuTarget && !leer"><div>
          <button type="button" role="menuitem" class="context-menu-item" @click="hits++">Eins</button>
        </div></template>
      </div></div>`;
    document.body.appendChild(host);
    await window.Alpine.nextTick();
    return true;
  });
  expect(out).toBe(true);
  try {
    const btn = page.locator('.probe-btn');
    const menu = page.locator('.probe-menu');
    await btn.click();
    await expect(menu).toBeVisible();
    await menu.getByRole('menuitem').click();
    await expect(menu).toBeHidden();
    await expect(btn).toBeFocused();

    // Rechtsklick ins Textfeld: das Menue des Browsers, nicht unseres.
    await page.locator('.probe-text').click({ button: 'right' });
    await page.waitForTimeout(100);
    await expect(menu).toBeHidden();
    const prevented = await page.locator('.probe-text').evaluate((el) =>
      !el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
    expect(prevented).toBe(false);

    // Menue ohne Eintrag geht von selbst wieder zu.
    await page.locator('.probe-leer').click();
    await btn.click();
    await expect(menu).toBeHidden();
    await expect.poll(() => page.evaluate(() =>
      window.Alpine.$data(document.querySelector('#menu-probe [x-data]')).actionMenuKey)).toBe(null);
  } finally {
    await page.evaluate(() => document.getElementById('menu-probe')?.remove());
  }
});

test('Long-Press ohne Menue schluckt den folgenden Tipp nicht', async ({ page }) => {
  await bootApp(page);
  const clicks = await page.evaluate(async () => {
    const el = document.createElement('div');
    el.style.cssText = 'position:fixed;top:200px;left:300px;width:80px;height:80px;z-index:9';
    el.setAttribute('x-data', '{}');
    el.setAttribute('x-long-press', '');
    document.body.appendChild(el);
    await window.Alpine.nextTick();
    let n = 0;
    el.addEventListener('click', () => { n++; });
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', isPrimary: true, clientX: 320, clientY: 220 }));
    await new Promise((r) => setTimeout(r, 650));
    el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch', isPrimary: true }));
    const touchend = new Event('touchend', { bubbles: true, cancelable: true });
    el.dispatchEvent(touchend);
    el.click();
    el.remove();
    return { n, prevented: touchend.defaultPrevented };
  });
  expect(clicks).toEqual({ n: 1, prevented: false });
});

test('Notebook-Toolbar «Ansicht»: nach Esc schreibt man an derselben Stelle weiter', async ({ page }) => {
  const editor = await openNotebook(page, 'Anfang Ende');
  await editor.click();
  await page.keyboard.press('Home');
  for (let i = 0; i < 7; i++) await page.keyboard.press('ArrowRight');
  await page.locator('.page-editor-toolbar__view button[aria-haspopup="menu"]').click();
  await expect(page.locator('.page-editor-toolbar__view .context-menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.page-editor-toolbar__view .context-menu')).toBeHidden();
  await page.keyboard.type('Mitte ');
  await expect(editor).toContainText('Anfang Mitte Ende');
});
