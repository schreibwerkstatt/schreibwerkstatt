// Übergaben im Standalone-Focus-Editor (native Clients): Server-Stand einspielen
// (`replaceContent`), Abschnittswechsel (`setPage`), Abbau (`destroy`).
// Registriert von focus-standalone-handover.spec.js (Chromium, Engine des
// Android-Clients) und focus-standalone-handover.webkit.spec.js (macOS-Client).

const { test, expect } = require('./fixtures');

const HARNESS = '/tests/fixtures/standalone-harness.html';
const PAGE = '<p data-bid="a">Hallo</p><p data-bid="b">Mitte</p><p data-bid="c">Ende</p>';

async function open(page) {
  await page.goto(HARNESS, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.standaloneReady === true);
  await page.evaluate((html) => window.__standalone.setPage({ id: 42, name: 'S', html }), PAGE);
  await page.waitForFunction(() => window.__standalone.controller._focusState === 'active');
}

// Caret in den ersten Textknoten von Block `bid`; ohne `offset` ans Ende.
function caretAt(page, bid, offset = null) {
  return page.evaluate(({ bid, offset }) => {
    const c = document.querySelector('.focus-editor__content');
    c.focus({ preventScroll: true });
    const t = c.querySelector(`[data-bid="${bid}"]`).firstChild;
    getSelection().collapse(t, offset ?? t.length);
  }, { bid, offset });
}

const save = (page) => page.evaluate(() => window.__standalone.save());

// Antwort des Server-Merges einspielen. Der Cleaner trimmt Leerraum am Blockende
// (lib/html-clean.js#stripBlockEdgeNbsp), hier mit derselben Wirkung nachgestellt.
function merge(page, from = 'Ende', to = 'Ende fremd') {
  return page.evaluate(({ from, to }) => {
    const sent = window.__saveLog.at(-1).html.replace(/(?:\s|&nbsp;)+<\/p>/g, '</p>');
    return window.__standalone.replaceContent(sent.replace(from, to));
  }, { from, to });
}

const block = (page, bid) => page.evaluate((b) =>
  document.querySelector(`.focus-editor__content [data-bid="${b}"]`).innerHTML, bid);

// Text je Undo-Stand, bis nichts mehr geht.
const undoTexts = (page) => page.evaluate(() => {
  const text = () => {
    const c = document.querySelector('.focus-editor__content').cloneNode(true);
    return c.innerHTML.replace(/\s(class|data-bid)="[^"]*"/g, '').replace(/(<p><br><\/p>)+$/, '');
  };
  const out = [text()];
  while (window.__standalone.undo()) out.push(text());
  return out;
});

function registerHandover() {
  test.beforeEach(async ({ page }) => { await open(page); });

  test('replaceContent: gesendetes Leerzeichen vor dem Caret bleibt, das nächste Wort klebt nicht', async ({ page }) => {
    await caretAt(page, 'a');
    await page.keyboard.type(' du ');
    await save(page);
    expect(await merge(page)).toBe(true);
    await page.keyboard.type('Welt');
    expect(await block(page, 'a')).toBe('Hallo du Welt');
    expect(await block(page, 'c')).toBe('Ende fremd');
  });

  test('replaceContent: nach dem Senden getipptes Leerzeichen bleibt', async ({ page }) => {
    await caretAt(page, 'a');
    await page.keyboard.type(' du');
    await save(page);
    await page.keyboard.type(' ');
    expect(await merge(page)).toBe(true);
    await page.keyboard.type('Welt');
    expect(await block(page, 'a')).toBe('Hallo du Welt');
  });

  test('replaceContent: das bewahrte Leerzeichen löst keinen Save aus', async ({ page }) => {
    await caretAt(page, 'a');
    await page.keyboard.type(' du ');
    await save(page);
    await merge(page);
    await page.evaluate(() => { window.__saveLog.length = 0; });
    await save(page);
    expect(await page.evaluate(() => window.__saveLog.length)).toBe(0);
  });

  test('replaceContent: Server-Text hinter dem Caret bekommt kein doppeltes Leerzeichen', async ({ page }) => {
    await caretAt(page, 'a');
    await page.keyboard.type(' du ');
    await save(page);
    expect(await merge(page, 'Hallo du', 'Hallo du da')).toBe(true);
    await page.keyboard.type('X');
    expect(await block(page, 'a')).toBe('Hallo du Xda');
  });

  test('replaceContent: angefangene Zeile nach Shift+Enter bleibt', async ({ page }) => {
    await caretAt(page, 'a');
    await page.keyboard.press('Shift+Enter');
    await save(page);
    expect(await merge(page)).toBe(true);
    await page.keyboard.type('Neu');
    expect(await block(page, 'a')).toMatch(/^Hallo<br>Neu(<br>)?$/);
  });

  test('replaceContent: Caret am Anfang einer weichen Zeile bleibt auf dieser Zeile', async ({ page }) => {
    await caretAt(page, 'a', 2);
    await page.keyboard.press('Shift+Enter');
    await save(page);
    expect(await merge(page)).toBe(true);
    await page.keyboard.type('X');
    expect(await block(page, 'a')).toBe('Ha<br>Xllo');
  });

  test('insertHr nach einem Absatzwechsel: jedes Undo ändert etwas', async ({ page }) => {
    await caretAt(page, 'a');
    await page.keyboard.type('X');
    await page.waitForTimeout(600);                     // Tipp-Strecke ist ein Schritt
    await caretAt(page, 'c');
    await page.waitForFunction(() => document.querySelector('[data-bid="c"].focus-paragraph-active'));
    await page.evaluate(() => window.__standalone.insertHr());
    expect(await undoTexts(page)).toEqual([
      '<p>HalloX</p><p>Mitte</p><p>Ende</p><hr>',
      '<p>HalloX</p><p>Mitte</p><p>Ende</p>',
      '<p>Hallo</p><p>Mitte</p><p>Ende</p>',
    ]);
  });

  test('replaceContent direkt nach dem Öffnen ist genau ein Undo-Schritt', async ({ page }) => {
    await page.evaluate(() => window.__standalone.replaceContent(
      '<p data-bid="a">Hallo</p><p data-bid="b">Mitte fremd</p><p data-bid="c">Ende</p>'));
    expect(await undoTexts(page)).toEqual([
      '<p>Hallo</p><p>Mitte fremd</p><p>Ende</p>',
      '<p>Hallo</p><p>Mitte</p><p>Ende</p>',
    ]);
  });

  test('setPage auf denselben Abschnitt während eines Saves: kein Save des frischen Stands', async ({ page }) => {
    await caretAt(page, 'a');
    await page.keyboard.type('X');
    const log = await page.evaluate(async () => {
      window.__saveLog.length = 0;
      const orig = window.__bridge.savePage;
      let release;
      window.__bridge.savePage = (p) => new Promise((res) => { release = () => res(orig(p)); });
      const running = window.__standalone.save();
      while (!release) await new Promise((r) => setTimeout(r, 5));
      window.__standalone.setPage({ id: 42, name: 'S', html: '<p data-bid="a">HalloX</p><p data-bid="b">Server</p>' });
      release();
      await running;
      window.__bridge.savePage = orig;
      await window.__standalone.save();
      return window.__saveLog.map((s) => s.html);
    });
    expect(log).toHaveLength(1);
    expect(log[0]).not.toContain('Server');
  });

  test('Nach destroy() und neuem Mount speichert der alte Editor nicht mehr', async ({ page }) => {
    const log = await page.evaluate(async () => {
      await window.__standalone.destroy();
      window.__saveLog.length = 0;
      const m = await import('/public/js/editor/focus/standalone.js');
      window.__standalone = await m.mountStandaloneFocus({
        mount: document.getElementById('mount'), autosaveMs: 60,
        bridge: { ...window.__bridge, loadPage: async () => ({ id: 8, name: 'Neu', html: '<p data-bid="n">Neue Seite</p>' }) },
      });
      const c = document.querySelector('.focus-editor__content');
      c.focus();
      document.execCommand('insertText', false, 'T');
      await new Promise((r) => setTimeout(r, 500));
      return window.__saveLog.map((s) => s.id);
    });
    expect(log).toEqual([8]);
  });

  test('destroy() sichert auch, was während des letzten Saves getippt wird', async ({ page }) => {
    await caretAt(page, 'a');
    await page.keyboard.type('X');
    const last = await page.evaluate(async () => {
      const orig = window.__bridge.savePage;
      let release;
      window.__bridge.savePage = (p) => new Promise((res) => { release = () => { window.__bridge.savePage = orig; res(orig(p)); }; });
      const done = window.__standalone.destroy();
      while (!release) await new Promise((r) => setTimeout(r, 5));
      document.execCommand('insertText', false, 'Y');
      release();
      await done;
      return window.__saveLog.at(-1).html;
    });
    expect(last).toContain('HalloXY');
  });

  test('onSaveFailed meldet den gescheiterten Abschieds-Save samt Text', async ({ page, consoleGuard }) => {
    consoleGuard.ignore(/setPage-save/);
    await caretAt(page, 'a');
    await page.keyboard.type(' offen');
    const res = await page.evaluate(async () => {
      const events = [];
      const off = window.__standalone.onSaveFailed((e) => events.push({ pageId: e.pageId, name: e.name, html: e.html, msg: e.error?.message }));
      window.__bridge.savePage = async () => { throw new Error('voll'); };
      await window.__standalone.setPage({ id: 43, name: 'B', html: '<p>B</p>' });
      off();
      return { events, open: window.__standalone.host.currentPage.id };
    });
    expect(res.open).toBe(43);
    expect(res.events).toHaveLength(1);
    expect(res.events[0]).toMatchObject({ pageId: 42, name: 'S', msg: 'voll' });
    expect(res.events[0].html).toContain('Hallo offen');
  });

  // `mode`: 'fail' = jeder Save lehnt ab; 'late' = erster geht durch, während er
  // läuft wird getippt, der nachgeholte lehnt ab.
  const destroyWith = (page, mode) => page.evaluate(async (mode) => {
    const events = [];
    const h = window.__standalone;
    h.onSaveFailed((e) => events.push({ pageId: e.pageId, name: e.name, html: e.html, msg: e.error?.message }));
    let n = 0;
    window.__bridge.savePage = async () => {
      n++;
      if (mode === 'ok') return;
      if (mode === 'late' && n === 1) { document.execCommand('insertText', false, ' spaet'); return; }
      throw new Error('voll');
    };
    await h.destroy();
    return { events, saves: n };
  }, mode);

  test('destroy: gescheiterter letzter Save meldet onSaveFailed samt Text', async ({ page, consoleGuard }) => {
    consoleGuard.ignore(/\[focus:standalone:save\]/);
    await caretAt(page, 'a');
    await page.keyboard.type(' offen');
    const { events } = await destroyWith(page, 'fail');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ pageId: 42, name: 'S', msg: 'voll' });
    expect(events[0].html).toContain('Hallo offen');
  });

  test('destroy: scheitert der nachgeholte Save, trägt die Meldung den jüngsten Text', async ({ page, consoleGuard }) => {
    consoleGuard.ignore(/\[focus:standalone:save\]/);
    await caretAt(page, 'a');
    await page.keyboard.type(' offen');
    const { events, saves } = await destroyWith(page, 'late');
    expect(saves).toBe(2);
    expect(events).toHaveLength(1);
    expect(events[0].html).toContain('Hallo offen spaet');
  });

  test('destroy: gelungener Save und unveränderter Abschnitt melden nichts', async ({ page }) => {
    await caretAt(page, 'a');
    await page.keyboard.type(' offen');
    expect(await destroyWith(page, 'ok')).toEqual({ events: [], saves: 1 });
    await open(page);
    expect(await destroyWith(page, 'fail')).toEqual({ events: [], saves: 0 });
  });

  test('Einfügen mit Windows-Zeilenenden hinterlässt kein \\r', async ({ page }) => {
    await caretAt(page, 'a');
    const res = await page.evaluate(() => {
      const c = document.querySelector('.focus-editor__content');
      const e = new Event('paste', { bubbles: true, cancelable: true });
      e.clipboardData = { getData: (t) => (t === 'text/plain' ? ' eins\r\nzwei\rdrei' : '') };
      c.dispatchEvent(e);
      return { cr: c.textContent.includes('\r'), text: c.innerText };
    });
    expect(res.cr).toBe(false);
    expect(res.text).toMatch(/Hallo eins\s+zwei\s+drei/);
  });
}

module.exports = { registerHandover, open, caretAt, save, merge, block };
