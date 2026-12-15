// Focus-Editor gegen die ECHTE App: Geometrie- und Darstellungs-Invarianten, die
// bisher nur im Harness (tests/e2e/focus-editor.spec.js gegen
// focus-harness.html mit Minimal-CSS) geprüft waren. Projektregel: was an der
// CSS-Höhenkette, der Overlay-Geometrie oder dem echten Template-Baum hängt,
// gehört in diese Schicht — das Harness kann grün bleiben, während der echte
// Editor abdriftet.
//
//   - Invariante 11 / 11b: `overflow-anchor: none` und greedy `text-wrap` am
//     Container, berechnet (nicht nur deklariert), inkl. Vererbung an die Blöcke
//   - Invariante 8: ein werfender `_focusUpdateActive`-Tick meldet über
//     `reportError` und legt den Editor nicht still
//   - Dimm-Logik: aktiver Block opacity 1, alle anderen gedimmt — auch in
//     Wrappern um die Absätze
//   - Invariante 11a: Klick in den Kopf-Puffer bewegt den Caret nicht; Mausrad
//     über der Seitenfläche scrollt (der Klick-Test „Seitenfläche → Zeilenrand"
//     steht in focus-editor-app.spec.js, die auch im Firefox-Projekt läuft)
//   - Invariante 11c: Alt-Bestand mit rohen Umbrüchen ohne Phantom-Zeilen,
//     Gedicht (`.poem`) behält seine Verse
//   - Checkbox-Kasten auf der Mitte der ersten Textzeile
//   - Viewport-Höhenwechsel holt den abgedrifteten Caret auf die Schreiblinie
//   - Akzeptanz #13: Wiedereintritt nach Tippen + Escape — Caret an derselben
//     Stelle, Absatz auf der Schreiblinie, kein angehängter Leerabsatz
//
// Inhalt mit eigener Struktur wird als EIGENER Abschnitt im letzten Kapitel
// angelegt (und im afterEach gelöscht): er läuft so durch denselben Mount-Pfad
// wie echter Seiteninhalt (Notebook-Mount → mirrorToFocus → collapseSoftNewlines),
// und der geteilte Seed-Stand (workers: 1) bleibt unberührt.
//
// Nur Chromium (das Firefox-Projekt in playwright.app.config.js listet seine
// Dateien einzeln).

const { test, expect } = require('@playwright/test');
const { attachConsoleGuard } = require('../e2e/_helpers/console-guard');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const FOCUS = '.focus-editor__content';

// --- Helper -----------------------------------------------------------------

let createdId = null;

test.afterEach(async ({ page }) => {
  if (createdId == null) return;
  const id = createdId;
  createdId = null;
  await page.evaluate((pid) => {
    for (const k of Object.keys(localStorage)) if (k.includes('draft')) localStorage.removeItem(k);
    return fetch('/content/pages/' + pid, { method: 'DELETE' });
  }, id).catch(() => {});
});

async function waitFocusState(page, state) {
  await page.waitForFunction((s) => {
    const el = document.querySelector('.focus-editor');
    return !!el && window.Alpine?.$data(el)?._focusState === s;
  }, state, { timeout: 15000 });
}

async function enterFromPageView(page) {
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('editor:focus:enter-from-pageview')));
  await waitFocusState(page, 'active');
  // Entry-Recenter (scrollEntryTargetToAnchor) settlen lassen.
  await page.waitForTimeout(250);
}

// Eigener Abschnitt im letzten Kapitel mit `html`, geöffnet, Fokusmodus aktiv.
async function enterFocusWithHtml(page, html) {
  await bootApp(page);
  await selectSeededBook(page);
  createdId = await page.evaluate(async (h) => {
    const nav = window.Alpine.store('nav');
    const chapters = nav.tree.filter(i => i.type === 'chapter' && !i.solo);
    const res = await fetch('/content/pages', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        book_id: Number(nav.selectedBookId), chapter_id: Number(chapters[chapters.length - 1].id),
        name: 'Fokus-Geometrie ' + Date.now(), html: h,
      }),
    });
    const created = await res.json();
    await window.__app.loadPages({ fresh: true });
    const p = window.Alpine.store('nav').pages.find(x => x.id === created.id);
    await window.__app.selectPage(p);
    return created.id;
  }, html);
  await page.waitForFunction(() => window.__app.showEditorCard === true && window.__app.originalHtml != null, null, { timeout: 15000 });
  await enterFromPageView(page);
}

// Erste Seed-Seite, Fokusmodus aktiv — für Tests, die nichts speichern.
async function enterFocusSeed(page) {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async () => { await window.__app.selectPage(window.Alpine.store('nav').pages[0]); });
  await page.waitForFunction(() => window.__app.showEditorCard === true, null, { timeout: 15000 });
  await enterFromPageView(page);
}

const longParas = (n) => Array.from({ length: n }, (_, i) =>
  `<p>Absatz ${i + 1}. ` + 'Gregor Samsa erwachte aus unruhigen Träumen und fand sich in seinem Bett verwandelt. '.repeat(2) + '</p>').join('');

// Absätze direkt an den Container (kein input-Event → editDirty bleibt false).
async function seedParagraphs(page, count) {
  await page.evaluate(({ sel, n }) => {
    const el = document.querySelector(sel);
    for (let i = 0; i < n; i++) {
      const p = document.createElement('p');
      p.textContent = `Testabsatz ${i + 1}. ` + 'Nur Fuellwort fuer die Zeilenhoehe. '.repeat(3);
      el.appendChild(p);
    }
  }, { sel: FOCUS, n: count });
  await page.waitForTimeout(150);
}

// Caret in Absatz `idx` (negativ = von hinten), im Textknoten (siehe
// focus-editor-app.spec.js#placeCaret: ein kollabierter Range auf dem <p> hat
// in Chromium keine Client-Rects).
async function placeCaret(page, idx) {
  const ok = await page.evaluate(({ sel, i }) => {
    const container = document.querySelector(sel);
    const ps = container.querySelectorAll('p');
    const p = i < 0 ? ps[ps.length + i] : ps[i];
    if (!p) return false;
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
    let tn = null;
    while (walker.nextNode()) {
      if (walker.currentNode.length > 1) { tn = walker.currentNode; break; }
    }
    if (!tn) return false;
    container.focus({ preventScroll: true });
    const r = document.createRange();
    r.setStart(tn, Math.min(3, tn.length - 1));
    r.setEnd(tn, Math.min(4, tn.length));
    const s = getSelection();
    s.removeAllRanges();
    s.addRange(r);
    s.collapseToEnd();
    return true;
  }, { sel: FOCUS, i: idx });
  if (!ok) throw new Error(`placeCaret(${idx}): kein Absatz mit Textknoten gefunden`);
}

async function recenter(page) {
  await page.evaluate(() => {
    window.Alpine.$data(document.querySelector('.focus-editor'))._focusUpdateActive(true);
  });
  await page.waitForTimeout(250);
}

// Abstand der Caret-Zeilenmitte zur Schreiblinie (visualViewport × --focus-anchor,
// dieselbe Definition wie typewriter.js#anchorY).
async function caretOffsetFromAnchor(page) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    const s = getSelection();
    if (!s || !s.rangeCount) return null;
    const r = s.getRangeAt(0);
    const rect = r.getClientRects()[0] || r.getBoundingClientRect();
    if (!(rect.height > 0)) return { invalid: true };
    const cs = getComputedStyle(el);
    const ratio = parseFloat(cs.getPropertyValue('--focus-anchor'));
    const vvTop = window.visualViewport?.offsetTop || 0;
    const vvH = window.visualViewport?.height || window.innerHeight;
    const anchor = vvTop + vvH * (Number.isFinite(ratio) ? ratio : 0.5);
    return {
      off: (rect.top + rect.height / 2) - anchor,
      lh: parseFloat(cs.lineHeight) || 24,
      anchorY: Math.round(anchor),
      caretY: Math.round(rect.top + rect.height / 2),
      scrollTop: Math.round(el.scrollTop),
      scrollMax: Math.round(el.scrollHeight - el.clientHeight),
    };
  }, FOCUS);
}

function geom(label, m) {
  return `${label} — off=${Math.round(m.off)} caretY=${m.caretY} anchorY=${m.anchorY} `
       + `scrollTop=${m.scrollTop}/${m.scrollMax} lh=${Math.round(m.lh)}`;
}

async function caretInfo(page) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    const s = getSelection();
    if (!s || s.rangeCount === 0) return null;
    const r = s.getRangeAt(0);
    const rect = r.getClientRects()[0] || r.getBoundingClientRect();
    return {
      inEditor: el.contains(r.startContainer),
      collapsed: r.collapsed,
      offset: r.startOffset,
      rect: { top: rect.top, bottom: rect.bottom, left: rect.left },
    };
  }, FOCUS);
}

const scrollTop = (page) => page.evaluate((sel) => document.querySelector(sel).scrollTop, FOCUS);

// --- Invariante 11 / 11b: berechnete Styles am Container --------------------

test('Invariante 11/11b: overflow-anchor none und greedy text-wrap, auch an den Blöcken', async ({ page }) => {
  // Gegen die echte Kaskade: eine unlayered Shell-Regel oder ein späteres
  // Stylesheet kann die Deklaration aus focus-mode.css still überstimmen — das
  // sieht nur der berechnete Wert. Scroll-Anchoring kämpft sonst mit dem
  // Typewriter-Scroll (Flattern), `pretty`/`balance` brechen gesetzte Zeilen
  // beim Tippen neu um.
  const guard = attachConsoleGuard(page);
  await enterFocusWithHtml(page,
    '<h2>Überschrift</h2><p>Ein Absatz.</p><blockquote><p>Zitat.</p></blockquote><ul><li>Punkt</li></ul>');

  const st = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    const read = (n) => {
      const cs = getComputedStyle(n);
      return { tag: n.tagName, mode: cs.textWrapMode, style: cs.textWrapStyle, wrap: cs.textWrap };
    };
    return {
      anchor: getComputedStyle(el).overflowAnchor,
      container: read(el),
      blocks: [...el.querySelectorAll('h2, p, blockquote, li')].map(read),
    };
  }, FOCUS);

  expect(st.anchor, 'Scroll-Anchoring an der Schreibfläche aktiv (Invariante 11)').toBe('none');
  for (const s of [st.container, ...st.blocks]) {
    // Chromium kennt die Langhand-Properties; ohne sie bleibt die Kurzform.
    if (s.style !== undefined) {
      expect(s.mode, `${s.tag}: text-wrap-mode`).toBe('wrap');
      expect(['pretty', 'balance', 'stable'], `${s.tag}: text-wrap-style ${s.style} (Invariante 11b)`).not.toContain(s.style);
    } else {
      expect(s.wrap, `${s.tag}: text-wrap`).toBe('wrap');
    }
  }
  expect(st.blocks.length).toBeGreaterThanOrEqual(4);
  guard.assertClean('Invariante 11/11b');
});

// --- Invariante 8: werfender RAF-Tick ---------------------------------------

test('Invariante 8: ein werfender _focusUpdateActive-Tick meldet über reportError und friert nicht ein', async ({ page }) => {
  // Ein DOM-Edge-Case im RAF-Body (obskurer Range-Fehler) darf weder als
  // ungefangener Fehler durchschlagen noch die Markierung festfrieren: Fehler →
  // `reportError('updateActive', …)`, der nächste Tick rechnet neu.
  // Ausgelöst über einen einmal werfenden Getter auf `ctx.container` — das liest
  // ausschliesslich der RAF-Body (card.js), kein anderer Listener.
  const guard = attachConsoleGuard(page);
  guard.ignore(/\[focus:updateActive\]/);
  const reported = [];
  page.on('console', (msg) => { if (msg.type() === 'error' && /\[focus:updateActive\]/.test(msg.text())) reported.push(msg.text()); });
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(String(err && err.message)));

  await enterFocusWithHtml(page, longParas(12));
  await placeCaret(page, 2);
  await recenter(page);
  const before = await page.evaluate((sel) => {
    const ps = [...document.querySelectorAll(sel + ' p')];
    return ps.indexOf(document.querySelector(sel + ' .focus-paragraph-active'));
  }, FOCUS);
  expect(before, 'Ausgangslage: Absatz 2 markiert').toBe(2);

  const thrown = await page.evaluate(() => new Promise((resolve) => {
    const d = window.Alpine.$data(document.querySelector('.focus-editor'));
    const ctx = window.Alpine.raw(d._focusListeners);
    const real = ctx.container;
    let armed = true;
    Object.defineProperty(ctx, 'container', {
      configurable: true,
      get() {
        if (armed) { armed = false; throw new Error('synthetischer Range-Fehler'); }
        return real;
      },
    });
    d._focusUpdateActive(true);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      // Getter wieder durch den echten Wert ersetzen.
      Object.defineProperty(ctx, 'container', { configurable: true, writable: true, enumerable: true, value: real });
      resolve(!armed);
    }));
  }));
  expect(thrown, 'der präparierte Tick lief nicht durch den RAF-Body').toBe(true);
  await page.waitForTimeout(100);
  expect(pageErrors, 'Fehler im RAF-Body schlug ungefangen durch').toEqual([]);
  expect(reported.length, 'reportError(\'updateActive\') wurde nicht gerufen').toBeGreaterThanOrEqual(1);

  // Nächster Tick: Editor reagiert weiter, die Markierung folgt dem Caret.
  await placeCaret(page, 7);
  await recenter(page);
  const after = await page.evaluate((sel) => {
    const ps = [...document.querySelectorAll(sel + ' p')];
    return {
      idx: ps.indexOf(document.querySelector(sel + ' .focus-paragraph-active')),
      count: document.querySelectorAll(sel + ' .focus-paragraph-active').length,
      raf: window.Alpine.$data(document.querySelector('.focus-editor'))._focusRaf,
    };
  }, FOCUS);
  expect(after.count).toBe(1);
  expect(after.idx, 'Markierung nach dem Fehler eingefroren').toBe(7);
  expect(after.raf, 'RAF-Slot blieb belegt').toBeNull();
  guard.assertClean('Invariante 8');
});

// --- Dimm-Logik --------------------------------------------------------------

test('Dimmung: aktiver Absatz opacity 1, alle anderen gedimmt — auch nach Enter', async ({ page }) => {
  // Berechnete opacity statt Klasse: die Klassen-Logik kann stimmen, während
  // die Dim-Regel (Selektor, Layer, Token) daneben liegt.
  const guard = attachConsoleGuard(page);
  await enterFocusWithHtml(page, '<p>Erster Absatz.</p><p>Zweiter Absatz.</p>');

  const read = () => page.evaluate((sel) => [...document.querySelectorAll(sel + ' p')].map(p => ({
    text: p.textContent,
    active: p.classList.contains('focus-paragraph-active'),
    opacity: parseFloat(getComputedStyle(p).opacity),
  })), FOCUS);

  await placeCaret(page, 1);
  await page.waitForTimeout(150);
  let st = await read();
  const p2 = st.find(s => s.text === 'Zweiter Absatz.');
  const p1 = st.find(s => s.text === 'Erster Absatz.');
  expect(st.filter(s => s.active)).toHaveLength(1);
  expect(p2.active).toBe(true);
  expect(p2.opacity).toBe(1);
  expect(p1.opacity, 'nicht-aktiver Absatz ist nicht gedimmt').toBeLessThan(1);

  // Ans Ende des zweiten Absatzes, Enter, tippen: der neue Absatz ist aktiv.
  await page.evaluate((sel) => {
    const p = [...document.querySelectorAll(sel + ' p')].find(x => x.textContent === 'Zweiter Absatz.');
    const r = document.createRange();
    r.selectNodeContents(p); r.collapse(false);
    getSelection().removeAllRanges(); getSelection().addRange(r);
  }, FOCUS);
  await page.keyboard.press('Enter');
  await page.keyboard.type('Dritter.');
  await page.waitForTimeout(150);
  st = await read();
  const active = st.filter(s => s.active);
  expect(active).toHaveLength(1);
  expect(active[0].text).toBe('Dritter.');
  expect(active[0].opacity).toBe(1);
  for (const s of st.filter(x => !x.active)) {
    expect(s.opacity, `„${s.text}" nicht gedimmt`).toBeLessThan(1);
  }
  guard.assertClean('Dimmung');
});

test('Dimmung greift auch bei Wrapper-Elementen um die Absätze', async ({ page }) => {
  // Absätze in einem Wrapper (`<div>`, importiertes HTML): eine `> *`-Regel
  // träfe nur den Wrapper, die <p> darin blieben hell. Der Wrapper hängt direkt
  // im Fokus-Container (nach dem Mount), damit kein Server-Cleaner ihn auflöst.
  const guard = attachConsoleGuard(page);
  await enterFocusSeed(page);
  await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    const wrap = document.createElement('div');
    wrap.className = 'wrap-test';
    for (const t of ['Erster im Wrapper.', 'Zweiter im Wrapper.']) {
      const p = document.createElement('p');
      p.textContent = t;
      wrap.appendChild(p);
    }
    el.appendChild(wrap);
  }, FOCUS);
  await page.waitForTimeout(150);
  await page.evaluate((sel) => {
    const p = document.querySelectorAll(sel + ' .wrap-test p')[1];
    document.querySelector(sel).focus({ preventScroll: true });
    const r = document.createRange();
    r.setStart(p.firstChild, 3); r.collapse(true);
    getSelection().removeAllRanges(); getSelection().addRange(r);
  }, FOCUS);
  await page.waitForTimeout(200);

  const st = await page.evaluate((sel) => {
    const ps = [...document.querySelectorAll(sel + ' .wrap-test p')];
    const outside = [...document.querySelectorAll(sel + ' p')].filter(p => !p.closest('.wrap-test'));
    const op = (n) => parseFloat(getComputedStyle(n).opacity);
    return {
      wrapper: op(document.querySelector(sel + ' .wrap-test')),
      first: { active: ps[0].classList.contains('focus-paragraph-active'), opacity: op(ps[0]) },
      second: { active: ps[1].classList.contains('focus-paragraph-active'), opacity: op(ps[1]) },
      outsideMax: Math.max(...outside.map(op)),
    };
  }, FOCUS);
  expect(st.second.active).toBe(true);
  // Wirksame Helligkeit des aktiven <p> = eigene × Wrapper-opacity.
  expect(st.second.opacity * st.wrapper, 'aktiver Absatz im Wrapper mitgedimmt').toBe(1);
  expect(st.first.active).toBe(false);
  expect(st.first.opacity * st.wrapper, 'Absatz im Wrapper nicht gedimmt').toBeLessThan(1);
  expect(st.outsideMax, 'Absätze ausserhalb des Wrappers nicht gedimmt').toBeLessThan(1);
  guard.assertClean('Dimmung Wrapper');
});

// --- Invariante 11a: Seitenfläche ------------------------------------------

test('Klick in den Kopf-Puffer bewegt den Caret nicht', async ({ page }) => {
  // Kopf-/Tail-Puffer sind Anker-hoch (Invariante 9); ein Caret-Sprung an den
  // Buchanfang ist dort nie gemeint.
  const guard = attachConsoleGuard(page);
  await enterFocusWithHtml(page, longParas(30));
  const start = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    el.scrollTop = 0;
    const box = el.getBoundingClientRect();
    const first = el.querySelector('p').getBoundingClientRect();
    return { x: box.left + 8, y: box.top + 20, firstTop: first.top, boxTop: box.top };
  }, FOCUS);
  // Der Klickpunkt muss wirklich im Puffer über dem ersten Absatz liegen.
  expect(start.firstTop, 'kein Kopf-Puffer über dem ersten Absatz').toBeGreaterThan(start.y + 20);
  await page.waitForTimeout(200);
  const before = await caretInfo(page);
  await page.evaluate(() => {
    window.__selChanges = 0;
    document.addEventListener('selectionchange', () => { window.__selChanges++; });
  });

  await page.mouse.click(start.x, start.y);
  await page.waitForTimeout(150);

  const after = await caretInfo(page);
  expect(await page.evaluate(() => window.__selChanges), 'Klick in den Puffer hat die Auswahl bewegt').toBe(0);
  expect(after.offset).toBe(before.offset);
  expect(after.rect.top).toBeCloseTo(before.rect.top, 0);
  expect(await scrollTop(page)).toBe(0);
  guard.assertClean('Kopf-Puffer Klick');
});

test('Mausrad über der Seitenfläche scrollt die Schreibfläche', async ({ page }) => {
  // Die Spalte wird über Padding zentriert, damit die ganze Overlay-Breite zur
  // Scroll-Box gehört. Mit `max-width` + `margin:0 auto` waren die Flächen
  // daneben toter Raum (Body ist overflow:hidden).
  const guard = attachConsoleGuard(page);
  await enterFocusWithHtml(page, longParas(30));
  const pos = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    el.scrollTop = 0;
    const box = el.getBoundingClientRect();
    // Bezug ist das Overlay (Bildschirmrand), nicht die Box — eine auf 60ch
    // geschrumpfte Box hätte ihre „Seitenfläche" sonst immer bei sich.
    const overlay = document.querySelector('.focus-editor').getBoundingClientRect();
    const r = document.createRange();
    r.selectNodeContents(el.querySelector('p'));
    const textLeft = r.getClientRects()[0].left;
    return { x: overlay.left + 8, y: box.top + box.height / 2, textLeft };
  }, FOCUS);
  expect(pos.textLeft - pos.x, 'keine Seitenfläche neben der Spalte').toBeGreaterThan(100);
  // Der Punkt liegt in der Schreibfläche, nicht auf einem anderen Element.
  const hit = await page.evaluate(({ x, y, sel }) => document.elementFromPoint(x, y) === document.querySelector(sel), { ...pos, sel: FOCUS });
  expect(hit, 'Seitenfläche gehört nicht zur Scroll-Box').toBe(true);
  await page.waitForTimeout(100);
  const before = await scrollTop(page);
  await page.mouse.move(pos.x, pos.y);
  await page.mouse.wheel(0, 240);
  await expect.poll(() => scrollTop(page), { timeout: 3000 }).toBeGreaterThan(before + 200);
  guard.assertClean('Mausrad Seitenfläche');
});

// --- Invariante 11c: Alt-Bestand / Gedicht ---------------------------------

test('Alt-Bestand: rohe Umbrüche im Blockinneren rendern nicht als Phantom-Zeilen', async ({ page }) => {
  // Unter `white-space: pre-wrap` wird sichtbar, was in jeder anderen Ansicht
  // kollabiert: `\n` im Blockinneren als Umbruch, führende Spaces als Einzug.
  // collapseSoftNewlines ebnet das im Mount-Pfad ein.
  const guard = attachConsoleGuard(page);
  await enterFocusWithHtml(page,
    '<p>Kurz.</p><p>\n  Erste Zeile\n  Fortsetzung im selben Absatz.\n</p><p>Noch ein Absatz.</p>');
  const m = await page.evaluate((sel) => {
    const ps = [...document.querySelectorAll(sel + ' > p')];
    const p = ps.find(x => x.textContent.includes('Erste Zeile'));
    const plain = ps.find(x => x.textContent === 'Kurz.');
    const r = document.createRange();
    r.selectNodeContents(p);
    return {
      newlines: (p.textContent.match(/\n/g) || []).length,
      text: p.textContent,
      height: Math.round(p.getBoundingClientRect().height),
      oneLine: Math.round(plain.getBoundingClientRect().height),
      textLeft: Math.round(r.getClientRects()[0].left),
      blockLeft: Math.round(p.getBoundingClientRect().left),
    };
  }, FOCUS);
  expect(m.newlines, 'rohe Umbrüche nicht eingeebnet').toBe(0);
  expect(m.text).toBe('Erste Zeile Fortsetzung im selben Absatz.');
  expect(m.height, `Phantom-Zeilen (${m.height}px gegen ${m.oneLine}px)`).toBeLessThanOrEqual(m.oneLine);
  expect(m.textLeft - m.blockLeft, 'Einzug in der ersten Zeile').toBeLessThanOrEqual(1);
  guard.assertClean('Alt-Bestand');
});

test('Gedicht behält seine Umbrüche (kein Kollaps in .poem)', async ({ page }) => {
  // In `.poem` ist `\n` Struktur — ein Kollaps wäre Datenverlust, der beim
  // nächsten Save persistiert würde. Und die Verse stehen sichtbar untereinander.
  const guard = attachConsoleGuard(page);
  await enterFocusWithHtml(page,
    '<p>Kurz.</p><div class="poem"><p>Vers eins\nVers zwei\nVers drei</p></div>');
  const m = await page.evaluate((sel) => {
    const poem = document.querySelector(sel + ' .poem');
    const p = poem.querySelector('p');
    const plain = [...document.querySelectorAll(sel + ' > p')].find(x => x.textContent === 'Kurz.');
    return {
      newlines: (poem.textContent.match(/\n/g) || []).length,
      height: p.getBoundingClientRect().height,
      oneLine: plain.getBoundingClientRect().height,
    };
  }, FOCUS);
  expect(m.newlines, 'Verse wurden eingeebnet').toBe(2);
  expect(m.height, `Verse stehen nicht untereinander (${m.height} gegen ${m.oneLine})`).toBeGreaterThan(m.oneLine * 2.5);
  guard.assertClean('Gedicht');
});

// --- Checkbox-Zeile ----------------------------------------------------------

test('Checkbox-Zeile: Kasten sitzt auf der Mitte der ersten Textzeile', async ({ page }) => {
  // Der Fokusmodus lädt components/manuscript-content.css nicht; ohne die
  // eigene Regel in focus-content.css richtet sich die native Box an der
  // Grundlinie aus und steht sichtbar höher als der Text.
  const guard = attachConsoleGuard(page);
  await enterFocusWithHtml(page,
    '<p>Davor.</p><ul class="todo">'
    + '<li class="todo-item"><input type="checkbox"><span class="todo-text">Kurze Aufgabe</span></li>'
    + '<li class="todo-item"><input type="checkbox"><span class="todo-text">'
    + 'Eine deutlich laengere Aufgabe, die in der Schreibspalte des Fokus-Modus '
    + 'ueber mehrere Zeilen umbricht und den Kasten damit vom Blockmittelpunkt '
    + 'wegzieht, falls die Ausrichtung an der Blockhoehe haengt. Noch ein Satz dazu.'
    + '</span></li></ul><p>Danach.</p>');
  const rows = await page.evaluate((sel) => {
    const items = [...document.querySelectorAll(sel + ' ul.todo > li.todo-item')];
    return items.map((li) => {
      const box = li.querySelector('input[type="checkbox"]').getBoundingClientRect();
      const r = document.createRange();
      r.selectNodeContents(li.querySelector('.todo-text'));
      const first = r.getClientRects()[0];
      return {
        boxCenter: box.top + box.height / 2,
        lineCenter: first.top + first.height / 2,
        lines: new Set([...r.getClientRects()].map(x => Math.round(x.top))).size,
        boxHeight: box.height,
      };
    });
  }, FOCUS);
  expect(rows.length).toBe(2);
  expect(rows[1].lines, 'zweite Aufgabe bricht nicht um — Testfall trägt nicht').toBeGreaterThan(1);
  for (const [i, r] of rows.entries()) {
    expect(r.boxHeight, `Zeile ${i}: Kasten nicht schriftgebunden`).toBeGreaterThan(14);
    expect(Math.abs(r.boxCenter - r.lineCenter), `Zeile ${i}: Kasten nicht auf der ersten Textzeile`)
      .toBeLessThanOrEqual(2);
  }
  guard.assertClean('Checkbox-Zeile');
});

// --- Viewport-Höhenwechsel ----------------------------------------------------

test('Viewport-Höhenwechsel (Tastatur/Rotation) holt den abgedrifteten Caret auf die Schreiblinie', async ({ page }) => {
  // Sass der Caret auf dem Anker, kompensiert die Puffer-Formel einen
  // Höhenwechsel selbst. Ist er vorher weggescrollt (Lese-Scroll, lange
  // Composition), stünde er nach dem Öffnen der Tastatur irgendwo — darum
  // recentert der Höhenwechsel einmal (viewport.js#shouldRecenterOnViewport).
  const guard = attachConsoleGuard(page);
  await enterFocusSeed(page);
  await seedParagraphs(page, 40);
  await placeCaret(page, 20);
  await recenter(page);
  let m = await caretOffsetFromAnchor(page);
  expect(m?.invalid).toBeFalsy();
  expect(Math.abs(m.off), geom('Ausgangslage auf dem Anker', m)).toBeLessThanOrEqual(m.lh * 0.5 + 1);

  // Weg-Scrollen wie beim Lesen — der Caret bleibt in Absatz 20.
  await page.evaluate((sel) => { document.querySelector(sel).scrollTop -= 400; }, FOCUS);
  await page.waitForTimeout(200);
  m = await caretOffsetFromAnchor(page);
  expect(Math.abs(m.off), geom('nach dem Lese-Scroll abgedriftet', m)).toBeGreaterThan(200);

  const size = page.viewportSize();
  await page.setViewportSize({ width: size.width, height: Math.round(size.height / 2) });
  await page.waitForTimeout(400);   // VV_DEBOUNCE_MS + RAF
  m = await caretOffsetFromAnchor(page);
  expect(m?.invalid).toBeFalsy();
  expect(Math.abs(m.off), geom('nach dem Höhenwechsel zurück auf dem Anker', m)).toBeLessThanOrEqual(m.lh * 0.5 + 1);
  guard.assertClean('Viewport-Höhenwechsel');
});

// --- Akzeptanz #13 -----------------------------------------------------------

test('Akzeptanz #13: Tippen mitten im Text, Escape, Wiedereintritt — Caret dort, Absatz auf der Schreiblinie', async ({ page }) => {
  // Die Schreibstelle (caret-memory.js) setzt den Caret beim Wiedereintritt an
  // die gemerkte Stelle; der Absatz muss dabei auch auf der Schreiblinie liegen,
  // nicht irgendwo im Bild — und es darf kein Leerabsatz angehängt werden.
  const guard = attachConsoleGuard(page);
  await enterFocusWithHtml(page, longParas(30));
  await placeCaret(page, 14);
  await page.waitForTimeout(150);
  await page.keyboard.type(' Merkwort', { delay: 10 });
  await page.waitForTimeout(150);

  await page.keyboard.press('Escape');
  await waitFocusState(page, 'idle');
  await page.waitForFunction(() => window.__app.editMode === false, null, { timeout: 10000 });
  expect(await page.evaluate(() => window.__app.originalHtml.includes('Merkwort')), 'Escape hat nicht gespeichert').toBe(true);

  await enterFromPageView(page);
  const st = await page.evaluate((sel) => {
    const c = document.querySelector(sel);
    const s = getSelection();
    const blocks = [...c.children];
    const block = blocks.find(b => b.contains(s.anchorNode)) || null;
    const r = document.createRange();
    if (block) { r.setStart(block, 0); r.setEnd(s.anchorNode, s.anchorOffset); }
    return {
      blockIdx: block ? blocks.indexOf(block) : -1,
      count: blocks.length,
      textBefore: block ? r.toString() : null,
      autoSlot: window.Alpine.$data(document.querySelector('.focus-editor'))._focusAutoAddedP,
      lastEmpty: !(blocks[blocks.length - 1]?.textContent || '').trim(),
    };
  }, FOCUS);
  expect(st.blockIdx, 'Caret nicht im bearbeiteten Absatz').toBe(14);
  expect(st.textBefore, 'Caret nicht hinter dem getippten Wort').toMatch(/ Merkwort$/);
  expect(st.autoSlot, 'Auto-Slot beim Wiedereintritt').toBeNull();
  // 30 gespeicherte Absätze; der Auto-Slot des ersten Eintritts (am Buchende)
  // ist beim Escape als leerer Endblock weggeräumt worden.
  expect(st.count, 'Blockzahl verändert (Leerabsatz angehängt?)').toBe(30);
  expect(st.lastEmpty, 'leerer Absatz am Ende angehängt').toBe(false);

  const m = await caretOffsetFromAnchor(page);
  expect(m?.invalid, 'Caret-Zeilenbox vorhanden').toBeFalsy();
  expect(Math.abs(m.off), geom('Wiedereintritt: Absatz auf der Schreiblinie', m)).toBeLessThanOrEqual(m.lh * 0.5 + 1);
  guard.assertClean('Akzeptanz #13');
});
