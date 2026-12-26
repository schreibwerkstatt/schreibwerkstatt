// E2E für den Standalone-Bootstrap (focus/standalone.js): verifiziert, dass die
// Focus-Engine in einer fremden Schale OHNE window.__app/Alpine läuft — nur über
// setEditorHost + einen Bridge-Stub. Das ist der In-Repo-Beweis, bevor die
// WKWebView/Swift-Seite dazukommt.

const { test, expect } = require('./_helpers/fixtures');

const HARNESS = '/tests/fixtures/standalone-harness.html';

test.beforeEach(async ({ page }) => {
  await page.goto(HARNESS, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.standaloneReady === true);
});

test('mountet: aktiver Focus-Editor, Inhalt geladen, focusActive=true', async ({ page }) => {
  const state = await page.evaluate(() => ({
    hasActiveEditor: !!document.querySelector('.focus-editor.is-active'),
    paragraphs: document.querySelectorAll('.focus-editor__content p').length,
    focusActive: window.__standalone.host.focusActive,
    focusState: window.__standalone.controller._focusState,
    listenersInstalled: window.__standalone.controller._focusListeners !== null,
  }));
  expect(state.hasActiveEditor).toBe(true);
  // 60 geladene Absätze + 1 Auto-Trailing-<p> (jumpToTrailingParagraph beim Enter).
  expect(state.paragraphs).toBe(61);
  expect(state.focusActive).toBe(true);
  expect(state.focusState).toBe('active');
  expect(state.listenersInstalled).toBe(true);
});

test('Granularität-Klasse + aktiver Absatz werden gesetzt', async ({ page }) => {
  const cls = await page.evaluate(() => document.querySelector('.focus-editor').className);
  expect(cls).toContain('focus-mode--paragraph');
  // Nach enterFocusMode markiert die Engine den aktiven Block.
  await page.waitForFunction(() => document.querySelectorAll('.focus-paragraph-active').length === 1);
});

test('Tippen markiert dirty und löst Autosave über die Bridge aus', async ({ page }) => {
  await page.evaluate(() => {
    const p = document.querySelector('.focus-editor__content p');
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(p);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
    document.querySelector('.focus-editor__content').focus();
  });
  await page.keyboard.type(' NEUERTEXT');

  // editDirty wird synchron beim input gesetzt; Save kommt debounced (150ms).
  await page.waitForFunction(() => window.__saveLog.length >= 1, null, { timeout: 3000 });
  const log = await page.evaluate(() => window.__saveLog);
  expect(log[log.length - 1].html).toContain('NEUERTEXT');
  expect(log[log.length - 1].id).toBe(42);

  // Nach erfolgreichem Save ist editDirty wieder false.
  await page.waitForFunction(() => window.__standalone.host.editDirty === false);
});

test('Escape speichert, ohne den Editor abzureißen (kein Lese-Modus)', async ({ page }) => {
  await page.evaluate(() => {
    const c = document.querySelector('.focus-editor__content');
    c.focus();
    const p = c.querySelector('p');
    const sel = window.getSelection(); const r = document.createRange();
    r.selectNodeContents(p); r.collapse(false); sel.removeAllRanges(); sel.addRange(r);
  });
  await page.keyboard.type(' X');
  await page.evaluate(() => window.__saveLog.length = 0); // Autosave-Eintrag ignorieren
  await page.keyboard.press('Escape');

  await page.waitForFunction(() => window.__saveLog.length >= 1, null, { timeout: 3000 });
  const after = await page.evaluate(() => ({
    stillActive: !!document.querySelector('.focus-editor.is-active'),
    focusState: window.__standalone.controller._focusState,
    listeners: window.__standalone.controller._focusListeners !== null,
  }));
  expect(after.stillActive).toBe(true);
  expect(after.focusState).toBe('active');
  expect(after.listeners).toBe(true);
});

test('destroy() speichert geänderten Inhalt und räumt Engine-Listener ab', async ({ page }) => {
  await page.evaluate(() => {
    const c = document.querySelector('.focus-editor__content');
    c.focus();
    const p = c.querySelector('p');
    const sel = window.getSelection(); const r = document.createRange();
    r.selectNodeContents(p); r.collapse(false); sel.removeAllRanges(); sel.addRange(r);
  });
  await page.keyboard.type(' Y');
  await page.evaluate(() => window.__saveLog.length = 0); // Autosave-Eintrag ignorieren

  await page.evaluate(async () => { await window.__standalone.destroy(); });
  const state = await page.evaluate(() => ({
    saved: window.__saveLog.length >= 1,
    focusState: window.__standalone.controller._focusState,
    listeners: window.__standalone.controller._focusListeners,
  }));
  expect(state.saved).toBe(true);
  expect(state.focusState).toBe('idle');
  expect(state.listeners).toBe(null);
});

test('kein redundanter Save bei ungeänderter Seite (Gate via isNoChange)', async ({ page }) => {
  // Frisch geöffnete Seite: nur die Fokus-Engine hat das DOM normalisiert
  // (Aktiv-Markierung, Auto-Trailing-<p>) — inhaltlich nichts geändert.
  // Weder explizites save() noch destroy() dürfen einen PUT auslösen.
  const result = await page.evaluate(async () => {
    window.__saveLog.length = 0;
    await window.__standalone.save();
    const afterSave = window.__saveLog.length;
    await window.__standalone.destroy();
    return { afterSave, afterDestroy: window.__saveLog.length, dirty: window.__standalone.host.editDirty };
  });
  expect(result.afterSave).toBe(0);
  expect(result.afterDestroy).toBe(0);
  expect(result.dirty).toBe(false);
});

// Langsame Bridge: jeder savePage-Aufruf wartet, bis der Test ihn freigibt.
// Misst nebenbei die maximale Zahl gleichzeitig laufender Saves.
async function installSlowBridge(page) {
  await page.evaluate(() => {
    const st = { running: 0, maxRunning: 0, release: [] };
    window.__slow = st;
    window.__bridge.savePage = (p) => new Promise((resolve) => {
      st.running++;
      st.maxRunning = Math.max(st.maxRunning, st.running);
      window.__saveLog.push({ id: p.id, name: p.name, html: p.html });
      st.release.push(() => { st.running--; resolve({}); });
    });
  });
}

async function typeAtFirstParagraph(page, text) {
  await page.evaluate(() => {
    const c = document.querySelector('.focus-editor__content');
    c.focus();
    const p = c.querySelector('p');
    const sel = window.getSelection(); const r = document.createRange();
    r.selectNodeContents(p); r.collapse(false); sel.removeAllRanges(); sel.addRange(r);
  });
  await page.keyboard.type(text);
}

test('Saves laufen nacheinander: kein zweiter savePage, solange einer läuft', async ({ page }) => {
  await installSlowBridge(page);
  await typeAtFirstParagraph(page, ' EINS');
  await page.evaluate(() => { window.__saveLog.length = 0; window.__p1 = window.__standalone.save(); });
  await page.waitForFunction(() => window.__slow.running === 1);
  await typeAtFirstParagraph(page, ' ZWEI');
  // Zweiter Save (wie Escape/destroy während des ersten) — darf nicht parallel starten.
  await page.evaluate(() => { window.__p2 = window.__standalone.save(); });
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => window.__slow.running)).toBe(1);

  // Ersten freigeben → Folgelauf startet mit dem neuen Stand.
  await page.evaluate(() => window.__slow.release.shift()());
  await page.waitForFunction(() => window.__slow.release.length === 1);
  await page.evaluate(() => window.__slow.release.shift()());
  await page.evaluate(() => Promise.all([window.__p1, window.__p2]));

  const r = await page.evaluate(() => ({ max: window.__slow.maxRunning, log: window.__saveLog.map(e => e.html) }));
  expect(r.max).toBe(1);
  expect(r.log[r.log.length - 1]).toContain('ZWEI');
});

test('Seitenwechsel während eines Saves: originalHtml gehört danach der neuen Seite', async ({ page }) => {
  await installSlowBridge(page);
  await typeAtFirstParagraph(page, ' ALT');
  await page.evaluate(() => { window.__p = window.__standalone.save(); });
  await page.waitForFunction(() => window.__slow.running === 1);
  // setPage sichert die alte Seite hinter dem laufenden Save — nicht darauf
  // warten, sondern alle anstehenden Saves der langsamen Bridge freigeben.
  await page.evaluate(() => { window.__sp = window.__standalone.setPage({ id: 43, name: 'Neu', html: '<p>Neue Seite</p>' }); });
  await page.evaluate(async () => {
    let done = false;
    Promise.all([window.__p, window.__sp]).then(() => { done = true; });
    while (!done) {
      while (window.__slow.release.length) window.__slow.release.shift()();
      await new Promise(r => setTimeout(r, 10));
    }
  });
  const r = await page.evaluate(() => ({
    original: window.__standalone.host.originalHtml,
    pageId: window.__standalone.host.currentPage.id,
  }));
  expect(r.pageId).toBe(43);
  expect(r.original).toContain('Neue Seite');
  expect(r.original).not.toContain('ALT');
});

test('setPage auf eine andere Seite sichert vorher Ungespeichertes der bisherigen', async ({ page }) => {
  await typeAtFirstParagraph(page, ' LETZTEWORTE');
  // Sofort wechseln — der 150-ms-Autosave ist noch nicht gelaufen.
  await page.evaluate(async () => {
    window.__saveLog.length = 0;
    await window.__standalone.setPage({ id: 43, name: 'Neu', html: '<p>Neue Seite</p>' });
  });
  const log = await page.evaluate(() => window.__saveLog);
  const prev = log.find(e => e.id === 42);
  expect(prev, 'alte Seite wurde nicht gesichert').toBeTruthy();
  expect(prev.html).toContain('LETZTEWORTE');
  // Der neue Stand landet NICHT unter der alten ID.
  expect(log.some(e => e.id === 42 && e.html.includes('Neue Seite'))).toBe(false);
});

test('setPage auf dieselbe Seite (Sync-Pull) speichert nicht', async ({ page }) => {
  await typeAtFirstParagraph(page, ' LOKAL');
  await page.evaluate(async () => {
    window.__saveLog.length = 0;
    await window.__standalone.setPage({ id: 42, name: 'Testseite', html: '<p>Server-Stand</p>' });
  });
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.__saveLog.length)).toBe(0);
});

test('Fehlgeschlagener Autosave wird ohne weiteren Tastendruck wiederholt', async ({ page, consoleGuard }) => {
  consoleGuard.ignore(/\[focus:standalone:save\]/);   // der Fehlschlag ist Testgegenstand
  await page.evaluate(() => {
    const orig = window.__bridge.savePage;
    let calls = 0;
    window.__bridge.savePage = async (p) => {
      calls++;
      if (calls === 1) throw new Error('Bridge kurz nicht erreichbar');
      return orig(p);
    };
    window.__saveLog.length = 0;
  });
  await typeAtFirstParagraph(page, ' NACHHOLEN');
  // Autosave (150 ms) scheitert, Neuversuch (retryMs 300 im Harness) gelingt.
  await page.waitForFunction(() => window.__saveLog.some(e => e.html.includes('NACHHOLEN')), null, { timeout: 3000 });
  await page.waitForFunction(() => window.__standalone.host.editDirty === false);
});

test('Nach destroy() wird ein fehlgeschlagener Save nicht wiederholt', async ({ page, consoleGuard }) => {
  consoleGuard.ignore(/\[focus:standalone:save\]/);
  await page.evaluate(() => {
    window.__bridge.savePage = async () => { throw new Error('dauerhaft kaputt'); };
  });
  await typeAtFirstParagraph(page, ' WEG');
  await page.evaluate(() => { window.__calls = 0; const f = window.__bridge.savePage; window.__bridge.savePage = async (p) => { window.__calls++; return f(p); }; });
  await page.evaluate(async () => { await window.__standalone.destroy(); });
  const afterDestroy = await page.evaluate(() => window.__calls);
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => window.__calls)).toBe(afterDestroy);
});

// ── replaceContent: Server-Stand desselben Abschnitts einspielen ────────────
// 40 Absätze mit data-bid (b0…b39), damit der Container scrollt und der Caret
// eine stabile Block-Adresse hat.
function bidHtml(prefix = '') {
  let h = prefix;
  for (let i = 0; i < 40; i++) {
    h += `<p data-bid="b${i}">Absatz ${i}: Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor.</p>`;
  }
  return h;
}

async function loadBidPage(page) {
  await page.evaluate(async (html) => {
    await window.__standalone.setPage({ id: 42, name: 'Testseite', html });
  }, bidHtml());
  await page.waitForFunction(() => window.__standalone.controller._focusState === 'active');
}

// Caret in Block `bid` an Text-Offset `offset` setzen.
async function caretAt(page, bid, offset) {
  await page.evaluate(({ bid, offset }) => {
    const c = document.querySelector('.focus-editor__content');
    const t = c.querySelector(`[data-bid="${bid}"]`).firstChild;
    c.focus({ preventScroll: true });
    const r = document.createRange();
    r.setStart(t, offset); r.collapse(true);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
  }, { bid, offset });
}

function caretInfo(page) {
  return page.evaluate(() => {
    const c = document.querySelector('.focus-editor__content');
    const sel = window.getSelection();
    const n = sel.anchorNode;
    const el = n.nodeType === 1 ? n : n.parentElement;
    let block = el; while (block && block.parentElement !== c) block = block.parentElement;
    const r = document.createRange();
    r.selectNodeContents(block); r.setEnd(n, sel.anchorOffset);
    return { bid: block.dataset.bid || null, offset: r.toString().length, isLast: block === c.lastElementChild,
      text: block.textContent };
  });
}

test('replaceContent: Caret bleibt im Block, kein Save, kein Auto-Slot, Undo bleibt', async ({ page }) => {
  await loadBidPage(page);
  await caretAt(page, 'b20', 10);
  await page.keyboard.type('X');                       // Undo-Schritt vor dem Merge
  await page.evaluate(() => window.__standalone.save());
  await page.evaluate(() => { window.__saveLog.length = 0; });
  const before = await caretInfo(page);
  expect(before).toMatchObject({ bid: 'b20', offset: 11 });

  // Gemergter Server-Stand: fremder Block oben + eigene Eingabe (X) drin.
  const ok = await page.evaluate(() => {
    const c = document.querySelector('.focus-editor__content');
    const own = [...c.children].filter(el => el.dataset.bid).map(el => el.outerHTML.replace(/ class="[^"]*"/, '')).join('');
    return window.__standalone.replaceContent('<p data-bid="fremd">FREMDER BLOCK</p>' + own);
  });
  expect(ok).toBe(true);
  const after = await caretInfo(page);
  expect(after).toMatchObject({ bid: 'b20', offset: 11 });
  const state = await page.evaluate(() => {
    const c = document.querySelector('.focus-editor__content');
    return {
      first: c.firstElementChild.textContent,
      last: c.lastElementChild.dataset.bid,
      dirty: window.__standalone.host.editDirty,
      canUndo: window.__standalone.canUndo(),
      active: c.querySelector('.focus-paragraph-active')?.dataset.bid,
    };
  });
  expect(state.first).toBe('FREMDER BLOCK');
  expect(state.last).toBe('b39');                      // kein Auto-Slot angehängt
  expect(state.dirty).toBe(false);
  expect(state.canUndo).toBe(true);
  expect(state.active).toBe('b20');
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => window.__saveLog.length)).toBe(0);

  // Undo nimmt genau den Tausch zurück, das getippte X bleibt.
  await page.evaluate(() => window.__standalone.undo());
  const undone = await page.evaluate(() => document.querySelector('.focus-editor__content').innerHTML);
  expect(undone).not.toContain('FREMDER BLOCK');
  expect(undone).toContain('Absatz 20:X Lorem');
});

test('replaceContent: Caret im letzten Block springt nicht ans Ende', async ({ page }) => {
  await loadBidPage(page);
  await caretAt(page, 'b39', 5);
  const ok = await page.evaluate((html) => window.__standalone.replaceContent(html), bidHtml('<p data-bid="fremd">FREMD</p>'));
  expect(ok).toBe(true);
  expect(await caretInfo(page)).toMatchObject({ bid: 'b39', offset: 5, isLast: true });
});

test('replaceContent: Caret im leeren Schluss-Absatz bleibt dort', async ({ page }) => {
  await loadBidPage(page);
  // setPage hat den Auto-Slot angelegt und den Caret hineingesetzt.
  expect(await caretInfo(page)).toMatchObject({ bid: null, isLast: true, text: '' });
  const ok = await page.evaluate((html) => window.__standalone.replaceContent(html), bidHtml('<p data-bid="fremd">FREMD</p>'));
  expect(ok).toBe(true);
  expect(await caretInfo(page)).toMatchObject({ bid: null, isLast: true, text: '' });
  expect(await page.evaluate(() => document.querySelector('.focus-editor__content').lastElementChild.previousElementSibling.dataset.bid)).toBe('b39');
});

test('replaceContent: Caret-Zeile bleibt an ihrer Bildschirmposition', async ({ page }) => {
  await loadBidPage(page);
  await page.waitForTimeout(300);                     // Eintritts-Scroll abwarten
  // Caret per Klick in eine Zeile NEBEN der Schreiblinie: ein Klick recentert
  // nicht, die Zeile bleibt, wo sie ist — und muss es nach dem Tausch auch.
  await page.evaluate(() => {
    document.querySelector('[data-bid="b5"]').scrollIntoView({ block: 'start' });
    document.querySelector('.focus-editor__content')
      .dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }));
  });
  await caretAt(page, 'b5', 10);
  await page.waitForTimeout(300);
  const top = () => page.evaluate(() => window.getSelection().getRangeAt(0).getClientRects()[0].top);
  const before = await top();
  let foreign = '';
  for (let i = 0; i < 8; i++) foreign += `<p data-bid="f${i}">Fremder Absatz ${i} mit etwas Text, damit er Höhe hat.</p>`;
  await page.evaluate((html) => window.__standalone.replaceContent(html), bidHtml(foreign));
  expect(Math.abs((await top()) - before)).toBeLessThan(3);
  await page.waitForTimeout(300);                     // auch kein Recenter danach
  expect(Math.abs((await top()) - before)).toBeLessThan(3);
});

test('replaceContent lehnt ab, wenn seit dem gesendeten Stand weitergeschrieben wurde', async ({ page }) => {
  await loadBidPage(page);
  await caretAt(page, 'b5', 3);
  await page.keyboard.type('NEU');
  const ok = await page.evaluate((html) => window.__standalone.replaceContent(html), bidHtml('<p data-bid="fremd">FREMD</p>'));
  expect(ok).toBe(false);
  const html = await page.evaluate(() => document.querySelector('.focus-editor__content').innerHTML);
  expect(html).toContain('NEU');
  expect(html).not.toContain('FREMD');
});

test('replaceContent während savePage: der gesendete Stand überschreibt originalHtml nicht', async ({ page }) => {
  await loadBidPage(page);
  await caretAt(page, 'b5', 3);
  await page.keyboard.type('NEU');
  // Schale pusht in savePage und spielt die Merge-Antwort ein, bevor savePage auflöst.
  await page.evaluate(() => {
    window.__bridge.savePage = async (p) => {
      window.__replaced = window.__standalone.replaceContent('<p data-bid="fremd">FREMD</p>' + p.html);
    };
  });
  await page.evaluate(() => window.__standalone.save());
  const r = await page.evaluate(() => ({
    replaced: window.__replaced,
    original: window.__standalone.host.originalHtml,
    dirty: window.__standalone.host.editDirty,
  }));
  expect(r.replaced).toBe(true);
  expect(r.original).toContain('FREMD');
  expect(r.original).toContain('NEU');
  expect(r.dirty).toBe(false);
});

// ── Block-IDs vor savePage und in replaceContent (shared/block-ids.js) ──────

const topBids = (page, html) => page.evaluate((h) => {
  const t = document.createElement('template');
  t.innerHTML = h;
  return [...t.content.children].map((el) => [el.textContent, el.getAttribute('data-bid')]);
}, html);

// Zwei neue Absätze hinter b5 tippen — die Engine klont beim Enter `data-bid`.
async function typeTwoParagraphs(page) {
  const len = await page.evaluate(() => document.querySelector('[data-bid="b5"]').textContent.length);
  await caretAt(page, 'b5', len);
  await page.keyboard.press('Enter');
  await page.keyboard.type('Neu 1');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Neu 2');
}

function expectUniqueBids(blocks) {
  const ids = blocks.map(([, bid]) => bid);
  expect(ids.every(Boolean)).toBe(true);
  expect(new Set(ids).size).toBe(ids.length);
  expect(blocks.find(([t]) => t.startsWith('Absatz 5:'))[1]).toBe('b5');
  expect(blocks.map(([t]) => t)).toEqual(expect.arrayContaining(['Neu 1', 'Neu 2']));
}

test('Enter klont data-bid: savePage bekommt eindeutige, vollständige Block-IDs', async ({ page }) => {
  await loadBidPage(page);
  await typeTwoParagraphs(page);
  await page.evaluate(() => window.__standalone.save());
  const first = await topBids(page, await page.evaluate(() => window.__saveLog.at(-1).html));
  expectUniqueBids(first);
  // Weitertippen: die einmal vergebenen IDs bleiben.
  await page.keyboard.type(' weiter');
  await page.evaluate(() => window.__standalone.save());
  const second = await topBids(page, await page.evaluate(() => window.__saveLog.at(-1).html));
  expect(second.map(([, bid]) => bid)).toEqual(first.map(([, bid]) => bid));
});

test('setPage auf eine andere Seite: auch der Abschieds-Save hat eindeutige Block-IDs', async ({ page }) => {
  await loadBidPage(page);
  await typeTwoParagraphs(page);
  await page.evaluate(() => window.__standalone.setPage({ id: 43, name: 'Andere', html: '<p data-bid="z1">Z</p>' }));
  const saved = await page.evaluate(() => window.__saveLog.filter((s) => s.id === 42).at(-1).html);
  expectUniqueBids(await topBids(page, saved));
});

test('Seite mit teils fehlenden Block-IDs: blosses Öffnen und save() speichert nicht', async ({ page }) => {
  await page.evaluate(() => window.__standalone.setPage({ id: 42, name: 'T', html: '<p data-bid="b0">Eins</p><p>Ohne ID</p>' }));
  await page.evaluate(() => { window.__saveLog.length = 0; return window.__standalone.save(); });
  await page.evaluate(() => window.__standalone.setPage({ id: 43, name: 'Andere', html: '<p data-bid="z1">Z</p>' }));
  expect(await page.evaluate(() => window.__saveLog.length)).toBe(0);
});

// Undo + Redo über einen Save hinweg bringt den Stand vor dem ID-Abgleich zurück
// (Klone im DOM). Reihenfolge der Clients: die Historie (500 ms) friert ihn ein,
// bevor der Autosave (dort 1500 ms, im Harness 150 ms) die IDs vergibt.
async function undoRedoAcrossSave(page) {
  await loadBidPage(page);
  await page.evaluate(() => {
    const { host } = window.__standalone;
    window.__quickSave = host.quickSave;
    host.quickSave = async () => {};
  });
  await typeTwoParagraphs(page);
  await page.waitForTimeout(700);
  await page.evaluate(async () => {
    const s = window.__standalone;
    s.host.quickSave = window.__quickSave;
    await s.save();
    window.__sent = window.__saveLog.at(-1).html;
    window.__saveLog.length = 0;
    s.undo();
    s.redo();
  });
  expect(await page.evaluate(() => document.querySelectorAll('[data-bid="b5"]').length)).toBe(3);
}

test('Undo + Redo über einen Save: gleicher Text ohne die Save-IDs speichert nicht erneut', async ({ page }) => {
  await undoRedoAcrossSave(page);
  await page.evaluate(() => window.__standalone.save());
  expect(await page.evaluate(() => window.__saveLog.length)).toBe(0);
});

test('Undo + Redo über einen Save: replaceContent gilt nicht als weitergeschrieben', async ({ page }) => {
  await undoRedoAcrossSave(page);
  expect(await page.evaluate(() => window.__standalone.replaceContent('<p data-bid="fremd">FREMD</p>' + window.__sent))).toBe(true);
});

// ── Dirty-Zustand nach dem Save, onSaved, revealCaret ───────────────────────

// Der nächste savePage hängt, bis der Test `window.__release()` ruft; spätere
// laufen durch.
async function holdNextSave(page) {
  await page.evaluate(() => {
    const orig = window.__bridge.savePage;
    window.__bridge.savePage = (p) => new Promise((res) => {
      window.__bridge.savePage = orig;
      window.__release = () => res(orig(p));
    });
  });
}

// Gibt den hängenden Save frei und liest direkt nach seinem Ende — bevor der
// Autosave der Eingabe während des Saves (150 ms) einen Folgelauf startet.
function releaseAndRead(page) {
  return page.evaluate(async () => {
    window.__release();
    await window.__saving;
    return { dirty: window.__standalone.host.editDirty, events: window.__events };
  });
}

test('Eingabe während savePage: editDirty bleibt true, bis auch sie gesichert ist', async ({ page }) => {
  await loadBidPage(page);
  await holdNextSave(page);
  await caretAt(page, 'b5', 3);
  await page.keyboard.type('A');
  await page.evaluate(() => { window.__saving = window.__standalone.save(); });
  await page.waitForFunction(() => typeof window.__release === 'function');
  await page.keyboard.type('B');                       // tippt in den laufenden Save
  expect((await releaseAndRead(page)).dirty).toBe(true);
});

test('onSaved meldet nach jedem Save-Durchlauf den Dirty-Zustand, auch beim übersprungenen Save', async ({ page }) => {
  await loadBidPage(page);
  await page.evaluate(() => {
    window.__events = [];
    window.__off = window.__standalone.onSaved((e) => window.__events.push(e));
  });
  await caretAt(page, 'b5', 3);
  await page.keyboard.type('X');
  await page.waitForFunction(() => window.__events.length === 1);
  expect(await page.evaluate(() => window.__events[0])).toEqual({ dirty: false, pageId: 42 });

  // Tippen und wieder löschen → isNoChange überspringt den Save, onSaved feuert trotzdem.
  await page.evaluate(() => { window.__saveLog.length = 0; });
  await page.keyboard.type('Y');
  await page.keyboard.press('Backspace');
  await page.waitForFunction(() => window.__events.length === 2);
  expect(await page.evaluate(() => window.__events[1])).toEqual({ dirty: false, pageId: 42 });
  expect(await page.evaluate(() => window.__saveLog.length)).toBe(0);

  // Abgemeldet → kein weiterer Aufruf.
  await page.evaluate(() => window.__off());
  await page.keyboard.type('Z');
  await page.waitForFunction(() => window.__saveLog.length === 1);
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => window.__events.length)).toBe(2);
});

test('onSaved meldet dirty: true, wenn während savePage weitergetippt wurde', async ({ page }) => {
  await loadBidPage(page);
  await page.evaluate(() => {
    window.__events = [];
    window.__standalone.onSaved((e) => window.__events.push(e));
  });
  await holdNextSave(page);
  await caretAt(page, 'b5', 3);
  await page.keyboard.type('A');
  await page.evaluate(() => { window.__saving = window.__standalone.save(); });
  await page.waitForFunction(() => typeof window.__release === 'function');
  await page.keyboard.type('B');
  expect((await releaseAndRead(page)).events).toEqual([{ dirty: true, pageId: 42 }]);
});

test('onSaved: ein werfender Callback bricht den Save nicht', async ({ page, consoleGuard }) => {
  consoleGuard.ignore(/\[focus:standalone:onSaved\]/);
  await loadBidPage(page);
  await page.evaluate(() => {
    window.__events = [];
    window.__standalone.onSaved(() => { throw new Error('kaputt'); });
    window.__standalone.onSaved((e) => window.__events.push(e));
  });
  await caretAt(page, 'b5', 3);
  await page.keyboard.type('X');
  await page.evaluate(() => window.__standalone.save());
  expect(await page.evaluate(() => window.__events.length)).toBe(1);
  expect(await page.evaluate(() => window.__standalone.host.editDirty)).toBe(false);
});

test('revealCaret zieht die Caret-Zeile auf den Typewriter-Anker, als eigener Scroll markiert', async ({ page }) => {
  await loadBidPage(page);
  await page.waitForTimeout(300);                     // Eintritts-Scroll abwarten
  // Caret per Klick in eine Zeile weit über der Schreiblinie (Klick recentert nicht).
  await page.evaluate(() => {
    document.querySelector('[data-bid="b5"]').scrollIntoView({ block: 'start' });
    document.querySelector('.focus-editor__content')
      .dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }));
  });
  await caretAt(page, 'b5', 10);
  await page.waitForTimeout(300);
  const lineCenter = () => page.evaluate(() => {
    const r = window.getSelection().getRangeAt(0).getClientRects()[0];
    return r.top + r.height / 2;
  });
  const anchor = await page.evaluate(() => window.innerHeight * 0.5);
  expect(Math.abs((await lineCenter()) - anchor)).toBeGreaterThan(50);
  const activeBlock = () => page.evaluate(() =>
    document.querySelector('.focus-paragraph-active')?.dataset.bid);
  const activeBefore = await activeBlock();

  // Im selben Tick lesen: die Marke verbraucht erst das (asynchrone) scroll-Event.
  const r = await page.evaluate(() => {
    const moved = window.__standalone.revealCaret();
    const mark = window.__standalone.controller._focusListeners.progScroll;
    return { moved, marked: !!mark && mark.top === mark.box.scrollTop };
  });
  expect(r.moved).not.toBe(0);
  // Als eigener Scroll markiert — sonst hielte onScroll ihn für Lese-Scrollen.
  expect(r.marked).toBe(true);
  expect(Math.abs((await lineCenter()) - anchor)).toBeLessThan(3);
  // Kein Lese-Scroll: die Markierung bleibt, wo sie vorher stand.
  await page.waitForTimeout(300);
  expect(await activeBlock()).toBe(activeBefore);
  // Steht die Zeile schon auf dem Anker, ist der zweite Aufruf ein No-op.
  expect(await page.evaluate(() => window.__standalone.revealCaret())).toBe(0);
});

test('revealCaret im leeren Schluss-Absatz nimmt das Block-Rect', async ({ page }) => {
  await loadBidPage(page);                            // Caret steht im leeren Auto-Slot
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    document.querySelector('.focus-editor__content').scrollTop = 0;
  });
  await page.waitForTimeout(100);
  const moved = await page.evaluate(() => window.__standalone.revealCaret());
  expect(moved).not.toBe(0);
  const center = await page.evaluate(() => {
    const r = document.querySelector('.focus-editor__content').lastElementChild.getBoundingClientRect();
    return r.top + r.height / 2;
  });
  const max = await page.evaluate(() => {
    const c = document.querySelector('.focus-editor__content');
    return c.scrollTop >= c.scrollHeight - c.clientHeight - 1;
  });
  // Auf dem Anker — oder, falls der Puffer nicht reicht, am Scroll-Ende.
  expect(Math.abs(center - await page.evaluate(() => window.innerHeight * 0.5)) < 3 || max).toBe(true);
});

// ── insertHr: Trennlinie über das Handle ────────────────────────────────────
test('insertHr: Linie hinter dem Caret-Block, Folge-Absatz mit Caret, dirty + Autosave', async ({ page }) => {
  await loadBidPage(page);
  await caretAt(page, 'b5', 3);
  await page.evaluate(() => { window.__inputs = 0;
    document.querySelector('.focus-editor__content').addEventListener('input', () => window.__inputs++); });
  await page.evaluate(() => window.__standalone.insertHr());
  const st = await page.evaluate(() => {
    const b5 = document.querySelector('[data-bid="b5"]');
    const hr = b5.nextElementSibling;
    const p = hr && hr.nextElementSibling;
    const n = window.getSelection().anchorNode;
    return { hr: hr && hr.tagName, pHtml: p && p.innerHTML, pTag: p && p.tagName,
      next: p && p.nextElementSibling && p.nextElementSibling.dataset.bid,
      caretInP: !!p && (n === p || p.contains(n)), inputs: window.__inputs,
      dirty: window.__standalone.host.editDirty };
  });
  expect(st).toEqual({ hr: 'HR', pTag: 'P', pHtml: '<br>', next: 'b6', caretInP: true, inputs: 1, dirty: true });
  await page.waitForFunction(() => window.__saveLog.some((s) => /<hr/.test(s.html)), null, { timeout: 3000 });
  // Linie über die volle Schreibbreite sichtbar.
  const line = await page.evaluate(() => {
    const hr = document.querySelector('.focus-editor__content hr');
    const cs = getComputedStyle(hr);
    return { w: parseFloat(cs.borderTopWidth), style: cs.borderTopStyle,
      width: hr.getBoundingClientRect().width,
      content: document.querySelector('.focus-editor__content p').getBoundingClientRect().width };
  });
  expect(line.w).toBeGreaterThan(0);
  expect(line.style).toBe('solid');
  expect(Math.abs(line.width - line.content)).toBeLessThan(2);
});

test('insertHr ist ein Undo-Schritt, auch direkt nach Tippen', async ({ page }) => {
  await loadBidPage(page);
  await caretAt(page, 'b2', 5);
  await page.keyboard.type('XY');
  await page.evaluate(() => window.__standalone.insertHr());
  expect(await page.evaluate(() => document.querySelectorAll('.focus-editor__content hr').length)).toBe(1);
  await page.evaluate(() => window.__standalone.undo());
  const after = await page.evaluate(() => {
    const c = document.querySelector('.focus-editor__content');
    return { hr: c.querySelectorAll('hr').length, typed: c.querySelector('[data-bid="b2"]').textContent.includes('XY') };
  });
  // Ein Undo nimmt nur die Linie samt Folge-Absatz, nicht das Getippte davor.
  expect(after).toEqual({ hr: 0, typed: true });
  await page.evaluate(() => window.__standalone.redo());
  expect(await page.evaluate(() => document.querySelectorAll('.focus-editor__content hr').length)).toBe(1);
});

test('insertHr ohne Caret im Editor hängt am Ende an', async ({ page }) => {
  await loadBidPage(page);
  await page.evaluate(() => { window.getSelection().removeAllRanges(); document.activeElement?.blur(); });
  await page.evaluate(() => window.__standalone.insertHr());
  const tail = await page.evaluate(() => {
    const c = document.querySelector('.focus-editor__content');
    return [...c.children].slice(-3).map((e) => e.tagName + (e.dataset.bid ? ':' + e.dataset.bid : ''));
  });
  expect(tail.includes('HR')).toBe(true);
  expect(tail[tail.length - 1]).toBe('P');
});
