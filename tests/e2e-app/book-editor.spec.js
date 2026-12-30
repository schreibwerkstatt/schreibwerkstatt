// Bucheditor gegen die ECHTE App (siehe playwright.app.config.js): Verhalten,
// nicht nur „Karte öffnet ohne Fehler" (das deckt smoke.spec.js ab).
//
// Warum diese Schicht: der Bucheditor hat keinen Fixture-Harness, und seine
// heiklen Pfade laufen über echtes contenteditable + echten Save gegen das
// Backend. Zwei Klassen von Fehlern fallen NUR hier auf:
//   - Alpine-Scope: `this.$el` zeigt in einer aus `@click` gerufenen Methode
//     auf das auslösende Element, nicht auf die Karten-Wurzel — ein Lookup mit
//     dem falschen Wurzel-Element findet nichts und der Block bekommt keinen
//     Fokus (Tippen läuft ins Leere, ohne dass irgendwo ein Fehler entsteht).
//   - Save-Kette: dirty → Queue → PUT → persistiert. Unit-Tests sehen davon
//     nur `applySaveOutcome`.

const { test, expect } = require('@playwright/test');
const { card, openBookEditor, settleActivation, typeInFirstBlock } = require('./_helpers/book-editor');
const { attachConsoleGuard } = require('../e2e/_helpers/console-guard');

test.describe.configure({ mode: 'serial' });

// Karten-State lesen (dirtyCount/savingCount sind abgeleitete Getter).
const state = (page) => page.evaluate(() => {
  const d = window.Alpine.$data(document.querySelector('.card--bookeditor'));
  return { dirty: d.dirtyCount, saving: d.savingCount, blocks: d.blocks.length, active: d.activePageId };
});

test('Klick aktiviert den Block, Tippen macht dirty, Save-All persistiert', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await openBookEditor(page);
  expect((await state(page)).dirty).toBe(0);

  const body = card(page).locator('.book-editor-page-body').first();
  await body.click();
  await expect(body).toHaveAttribute('contenteditable', 'true');
  // Fokus abwarten, dann den nextTick der Aktivierung (settleActivation):
  // erst dann stehen Caret und Undo-Historie. Abwarten statt blind tippen —
  // sonst landen die Tasten im Nichts, und genau das wäre der Bug, den dieser
  // Test fangen soll.
  await expect.poll(
    () => page.evaluate(() => document.activeElement?.classList?.contains('book-editor-page-body') === true),
    { timeout: 5000 },
  ).toBe(true);
  await settleActivation(page);
  await page.keyboard.type('PROBE ');

  expect((await state(page)).dirty, 'dirtyCount leitet sich aus den Blöcken ab').toBe(1);
  await expect(card(page).locator('.book-editor-page-status').first()).toHaveText(/.+/);

  await page.evaluate(() => window.Alpine.$data(document.querySelector('.card--bookeditor')).saveAllDirty());
  await expect.poll(async () => (await state(page)).dirty, { timeout: 15000 }).toBe(0);

  // Wirklich geschrieben? Neu laden und im Stream nachsehen.
  await openBookEditor(page);
  await expect(card(page).locator('.book-editor-page-body').first()).toContainText('PROBE');
  guard.assertClean('Bucheditor: Tippen + Save-All');
});

test('Nur caretPositionFromPoint (Firefox): Klick setzt den Caret an die Klickstelle', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  // Firefox kennt nur die Standard-API. Fragt der Bucheditor allein die
  // WebKit-Variante, landet jeder Klick im Rückfall am Blockanfang.
  await page.addInitScript(() => { delete Document.prototype.caretRangeFromPoint; });
  await openBookEditor(page);

  const body = card(page).locator('.book-editor-page-body').first();
  // Klickpunkt: Mitte des letzten Zeichens des ersten Textknotens (nicht der
  // Blockanfang, sonst wäre der Rückfall nicht zu unterscheiden).
  const pt = await page.evaluate(() => {
    const el = document.querySelector('.card--bookeditor .book-editor-page-body');
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.nodeValue.trim().length > 4 ? 1 : 3) });
    const t = w.nextNode();
    const r = document.createRange();
    r.setStart(t, t.nodeValue.length - 1);
    r.setEnd(t, t.nodeValue.length);
    const b = r.getBoundingClientRect();
    return { x: b.right - 1, y: b.top + b.height / 2 };
  });
  await page.mouse.click(pt.x, pt.y);
  await expect(body).toHaveAttribute('contenteditable', 'true');
  await expect.poll(
    () => page.evaluate(() => document.activeElement?.classList?.contains('book-editor-page-body') === true),
    { timeout: 5000 },
  ).toBe(true);
  await settleActivation(page);
  const caret = await page.evaluate(() => {
    const s = document.getSelection();
    const el = document.querySelector('.card--bookeditor .book-editor-page-body');
    const r = document.createRange();
    r.selectNodeContents(el);
    r.setEnd(s.anchorNode, s.anchorOffset);
    return r.toString().length;
  });
  expect(caret, 'Caret steht an der Klickstelle, nicht am Blockanfang').toBeGreaterThan(3);
  guard.assertClean('Bucheditor: Caret nur über caretPositionFromPoint');
});

test('Ohne Caret-API setzt der Fallback den Caret (Tippen läuft nicht ins Leere)', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  // Deterministisch den Fallback-Pfad erzwingen: ohne beide APIs (bzw. bei
  // einem Klick, der kein Textnode trifft) muss der Caret trotzdem im Block
  // landen — sonst ist der Block zwar fokussiert, aber jede Eingabe verpufft.
  await page.addInitScript(() => {
    delete Document.prototype.caretRangeFromPoint;
    delete Document.prototype.caretPositionFromPoint;
  });
  await openBookEditor(page);

  const body = card(page).locator('.book-editor-page-body').first();
  await body.click();
  await expect(body).toHaveAttribute('contenteditable', 'true');
  // Auf den FOKUS warten, nicht auf „irgendeine Selektion im Block": der Browser
  // setzt beim Mousedown selbst eine Selektion in den (noch nicht editierbaren)
  // Block — die ist bereits da, bevor `activateBlock` im $nextTick fokussiert und
  // den Fallback-Caret setzt. Wer darauf gated, tippt ins Leere und misst nichts.
  // Der Fokus allein reicht nicht (tabindex fokussiert schon beim Klick), darum
  // danach `settleActivation`: erst dann steht der Fallback-Caret.
  await expect.poll(
    () => page.evaluate(() => {
      const el = document.querySelector('.book-editor-page-body');
      if (document.activeElement !== el) return false;
      const s = document.getSelection();
      return !!(s && s.anchorNode && el.contains(s.anchorNode));
    }),
    { timeout: 5000 },
  ).toBe(true);
  await settleActivation(page);

  await page.keyboard.type('X');
  expect((await state(page)).dirty).toBe(1);
  // Der Fallback setzt den Caret an den Blockanfang — das Zeichen muss dort
  // stehen, nicht an der Klickstelle. Sonst hätte auch die Browser-Selektion
  // gereicht und der Fallback-Pfad wäre ungeprüft.
  expect(await page.evaluate(
    () => document.querySelector('.book-editor-page-body').textContent.startsWith('X'),
  )).toBe(true);
  guard.assertClean('Bucheditor: Caret-Fallback');
});

test('Tastatur: Enter aktiviert den fokussierten Abschnitt, Pfeil runter in der letzten Zeile wechselt in den nächsten, Esc verlässt', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await openBookEditor(page);
  const bodies = card(page).locator('.book-editor-page-body');
  expect(await bodies.count(), 'Testbuch hat mindestens zwei Abschnitte').toBeGreaterThan(1);
  const first = bodies.nth(0);
  await first.focus();
  await page.keyboard.press('Enter');
  await expect(first).toHaveAttribute('contenteditable', 'true');
  await settleActivation(page);
  const activeId = () => page.evaluate(() => window.Alpine.$data(document.querySelector('.card--bookeditor')).activePageId);
  // activateBlock fokussiert erst im nextTick: vor der nächsten Taste warten,
  // bis der Fokus im aktiven Abschnitt steht.
  const focusOnActive = () => expect.poll(() => page.evaluate(() => {
    const id = window.Alpine.$data(document.querySelector('.card--bookeditor')).activePageId;
    return id != null && document.activeElement?.dataset?.bookEditorPage === String(id);
  })).toBe(true);
  const firstId = await activeId();
  // Caret ans Ende → Pfeil runter verlässt den Abschnitt nach unten.
  await page.keyboard.press('Control+End');
  await page.keyboard.press('ArrowDown');
  await expect.poll(activeId).not.toBe(firstId);
  const secondId = await activeId();
  await focusOnActive();
  expect(await page.evaluate(() => document.activeElement?.getAttribute('contenteditable'))).toBe('true');
  await settleActivation(page);
  // Pfeil hoch in der ersten Zeile → zurück, Caret am Ende des vorigen.
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('ArrowUp');
  await expect.poll(activeId).toBe(firstId);
  await focusOnActive();
  await settleActivation(page);
  // Esc: kein aktiver Abschnitt mehr, Fokus bleibt auf ihm.
  await page.keyboard.press('Escape');
  await expect.poll(activeId).toBe(null);
  await expect.poll(() => page.evaluate((id) => document.activeElement?.dataset?.bookEditorPage === String(id), firstId)).toBe(true);
  expect(secondId).not.toBe(firstId);
  guard.assertClean('Bucheditor: Tastatur');
});

test('Karte wieder öffnen: gleiches Buch bleibt warm (kein Neuaufbau der Blockliste)', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await openBookEditor(page);
  const body = card(page).locator('.book-editor-page-body').first();
  await body.click();
  await expect(body).toHaveAttribute('contenteditable', 'true');
  const blocksBefore = await page.evaluate(() => window.Alpine.$data(document.querySelector('.card--bookeditor')).blocks);
  await page.evaluate(() => { window.__beMarker = window.Alpine.$data(document.querySelector('.card--bookeditor')).blocks; });
  await page.evaluate(() => window.__app.toggleBookEditorCard());   // zu
  await expect(card(page)).toBeHidden();
  await page.evaluate(() => window.__app.toggleBookEditorCard());   // wieder auf
  await expect(card(page)).toBeVisible();
  const same = await page.evaluate(() => window.Alpine.$data(document.querySelector('.card--bookeditor')).blocks === window.__beMarker);
  expect(same, 'kein Neuaufbau der Blockliste').toBe(true);
  // Unveränderte Gliederung: Stream und Seitenbaum gelten als gleich (kein
  // falscher Hinweis «Gliederung geändert»).
  expect(await page.evaluate(() => window.Alpine.$data(document.querySelector('.card--bookeditor')).structureStale)).toBe(false);
  expect(blocksBefore.length).toBeGreaterThan(0);
  guard.assertClean('Bucheditor: warm wieder öffnen');
});

test('Ctrl+F öffnet die eigene Suchleiste, auch ohne je einen Abschnitt geöffnet zu haben', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await openBookEditor(page);
  // Der Notebook-Finder lädt erst mit dem ersten offenen Abschnitt: der Griff
  // des Bucheditors darf nicht an ihm hängen.
  expect(await page.evaluate(() => !!document.querySelector('[x-data="editorFindCard"]'))).toBe(false);
  await page.evaluate(() => {
    window.addEventListener('keydown', (e) => { if (e.key === 'f') window.__findPrevented = e.defaultPrevented; });
  });
  await page.keyboard.press('Control+f');
  await expect(card(page).locator('.book-editor-find-input').first()).toBeFocused();
  expect(await page.evaluate(() => window.__findPrevented), 'Browser-Suche unterdrückt').toBe(true);
  guard.assertClean('Bucheditor: Ctrl+F');
});

test('Find/Replace läuft über den ganzen Stream', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await openBookEditor(page);

  await page.evaluate(() => window.Alpine.$data(document.querySelector('.card--bookeditor')).openFind());
  await card(page).locator('.book-editor-find-input').first().fill('der');
  await expect.poll(
    async () => page.evaluate(() => window.Alpine.$data(document.querySelector('.card--bookeditor')).findMatches.length),
    { timeout: 5000 },
  ).toBeGreaterThan(0);

  await card(page).locator('.book-editor-find-input--replace').fill('DEEER');
  // .book-editor-find .find-btn--text: [0] = Ersetzen, [1] = Alle ersetzen (locale-frei).
  await card(page).locator('.book-editor-find .find-btn--text').nth(1).click();
  // «Alle ersetzen» zeigt zuerst die Vorschau: jede Stelle, alle markiert.
  const items = card(page).locator('.book-editor-replace-item');
  const total = await page.evaluate(() => window.Alpine.$data(document.querySelector('.card--bookeditor')).findMatches.length);
  await expect(items).toHaveCount(Math.min(total, 150));
  expect((await state(page)).dirty, 'Vorschau schreibt nichts').toBe(0);
  await card(page).locator('.book-editor-replace .selection-bar__actions .btn-compact').click();
  await expect.poll(async () => (await state(page)).dirty, { timeout: 5000 }).toBeGreaterThan(0);
  await expect(card(page).locator('.book-editor-page-body').first()).toContainText('DEEER');
  await expect(card(page).locator('.book-editor-replace')).toBeHidden();
  guard.assertClean('Bucheditor: Find/Replace');
});

test('Vorschau: abgewählte Stelle bleibt stehen, Namensformen passen die Endung an', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await openBookEditor(page);
  const body = card(page).locator('.book-editor-page-body').first();
  await typeInFirstBlock(page, ' Zora kam. Zoras Hand. Zorabel blieb. Zora ging.');

  // Einstieg wie aus der Figurenkarte: Event mit vorbelegten Optionen.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('book-editor:find-replace', {
    detail: { term: 'Zora', replace: 'Hans', caseSensitive: true, wholeWord: false, nameForms: true, preview: true },
  })));
  const items = card(page).locator('.book-editor-replace-item');
  await expect(items).toHaveCount(3);
  await expect(items.nth(1).locator('del')).toHaveText('Zoras');
  await expect(items.nth(1).locator('ins')).toHaveText('Hans’');

  // Letzte Stelle abwählen, dann ersetzen.
  await items.nth(2).locator('.book-editor-replace-check').uncheck();
  await card(page).locator('.book-editor-replace .selection-bar__actions .btn-compact').click();
  await expect(body).toContainText('Hans kam. Hans’ Hand. Zorabel blieb. Zora ging.');
  guard.assertClean('Bucheditor: Vorschau + Namensformen');
});

test('Vorschau: geändertes Ersetzen-Feld zieht die Liste nach, geschrieben wird, was sie zeigt', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await openBookEditor(page);
  const body = card(page).locator('.book-editor-page-body').first();
  await typeInFirstBlock(page, ' Quirin rief. Quirins Ruf.');

  await page.evaluate(() => window.dispatchEvent(new CustomEvent('book-editor:find-replace', {
    detail: { term: 'Quirin', replace: 'Lena', caseSensitive: true, wholeWord: false, nameForms: true, preview: true },
  })));
  const items = card(page).locator('.book-editor-replace-item');
  await expect(items).toHaveCount(2);
  await expect(items.nth(1).locator('ins')).toHaveText('Lenas');

  // Tippfehler im Ersatz korrigieren, während die Vorschau offen ist.
  await card(page).locator('.book-editor-find-input--replace').fill('Lina');
  await expect(items.nth(0).locator('ins')).toHaveText('Lina');
  await expect(items.nth(1).locator('ins')).toHaveText('Linas');

  // Enter im Ersetzen-Feld übernimmt die Vorschau (kein Einzel-Ersetzen daneben).
  await card(page).locator('.book-editor-find-input--replace').press('Enter');
  await expect(body).toContainText('Lina rief. Linas Ruf.');
  await expect(card(page).locator('.book-editor-replace')).toBeHidden();
  guard.assertClean('Bucheditor: Vorschau folgt dem Ersetzen-Feld');
});

test('Find: Ersetzen und Neuladen springen nicht an den Buchanfang', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await openBookEditor(page);
  const data = () => page.evaluate(() => {
    const d = window.Alpine.$data(document.querySelector('.card--bookeditor'));
    return { n: d.findMatches.length, i: d.findIndex, pageId: d.findMatches[d.findIndex]?.pageId };
  });

  await page.evaluate(() => window.Alpine.$data(document.querySelector('.card--bookeditor')).openFind());
  await card(page).locator('.book-editor-find-input').first().fill('der');
  await expect.poll(async () => (await data()).n, { timeout: 5000 }).toBeGreaterThan(4);
  await page.evaluate(() => window.Alpine.$data(document.querySelector('.card--bookeditor'))._selectMatch(2));
  const before = await data();

  // Ein Ersetzen: der Treffer fällt weg, der nächste rückt auf Index 2 nach.
  await card(page).locator('.book-editor-find-input--replace').fill('DEEER');
  await card(page).locator('.book-editor-find .find-btn--text').nth(0).click();
  await expect.poll(async () => (await data()).n, { timeout: 5000 }).toBe(before.n - 1);
  expect((await data()).i).toBe(2);

  // Neuladen der Karte (erneutes Öffnen): gleicher Treffer, nicht Index 0.
  const kept = await data();
  await page.evaluate(() => {
    const d = window.Alpine.$data(document.querySelector('.card--bookeditor'));
    return d._load(window.Alpine.store('nav').selectedBookId);
  });
  await expect.poll(async () => (await data()).n, { timeout: 5000 }).toBe(kept.n);
  expect(await data()).toEqual(kept);
  guard.assertClean('Bucheditor: Find-Position');
});

test('«Neu laden» lässt den Abschnitt oben im Bild an seinem Platz', async ({ page }) => {
  // Niedriges Fenster: auch ein kleines Testbuch scrollt.
  await page.setViewportSize({ width: 1280, height: 420 });
  const guard = attachConsoleGuard(page);
  await openBookEditor(page);
  const cards = card(page).locator('.book-editor-page-card');
  test.skip(await cards.count() < 2, 'Testbuch braucht zwei Abschnitte');

  // Letzten Abschnitt ganz nach oben holen: tief im Stream, damit der leere
  // Stream während des Ladens den Scroll wirklich klemmt.
  const target = cards.last();
  await target.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  const id = await target.getAttribute('data-outline-page-id');
  // Anker ist der oberste Abschnitt im Beobachtungsband (Inhaltsverzeichnis).
  await expect.poll(() => page.evaluate(() => window.Alpine.$data(document.querySelector('.card--bookeditor')).visiblePageId), { timeout: 5000 })
    .not.toBeNull();
  // Erst messen, wenn die Lage steht: nach dem Öffnen läuft noch das Einblenden
  // der Karte, und die geschätzten Abschnittshöhen (`content-visibility`) weichen
  // den echten — beides verschiebt den Abschnitt.
  const topBefore = await target.evaluate(async (el) => {
    await Promise.all(el.closest('.card').getAnimations().map((a) => a.finished));
    let top = el.getBoundingClientRect().top;
    for (let still = 0; still < 10;) {
      await new Promise(requestAnimationFrame);
      const now = el.getBoundingClientRect().top;
      still = now === top ? still + 1 : 0;
      top = now;
    }
    return top;
  });

  // Antwort zurückhalten, bis feststeht, ob der leere Stream geklemmt hat —
  // sonst prüfte der Test nichts (kurzes Buch, hohe Seitenleiste).
  let release;
  const held = new Promise((r) => { release = r; });
  await page.route(/\/book-editor\/\d+\/contents/, async (route) => { await held; await route.continue(); });
  const scrollY = () => page.evaluate(() => {
    const el = document.querySelector('.card--bookeditor .book-editor-page-card');
    let box = el?.parentElement;
    while (box && box !== document.body) {
      const oy = getComputedStyle(box).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && box.scrollHeight > box.clientHeight) return box.scrollTop;
      box = box.parentElement;
    }
    return window.scrollY;
  });
  const yBefore = await scrollY();
  const reload = page.evaluate(() => window.Alpine.$data(document.querySelector('.card--bookeditor')).reloadStructure());
  await expect.poll(() => page.evaluate(() => window.Alpine.$data(document.querySelector('.card--bookeditor')).loading)).toBe(true);
  const clamped = (await page.evaluate(() => window.scrollY)) < yBefore - 50;
  release();
  await reload;
  await page.unroute(/\/book-editor\/\d+\/contents/);
  test.skip(!clamped, 'Leerer Stream klemmt den Scroll in diesem Layout nicht — nichts zu prüfen');
  await expect.poll(() => page.evaluate(() => window.Alpine.$data(document.querySelector('.card--bookeditor')).loading)).toBe(false);
  const after = card(page).locator(`.book-editor-page-card[data-outline-page-id="${id}"]`);
  // Sub-Pixel-Lagen runden je nach Layout-Pass verschieden: 2 px Spiel.
  await expect.poll(() => after.evaluate((el, t0) => Math.abs(el.getBoundingClientRect().top - t0) <= 2, topBefore), { timeout: 5000 })
    .toBe(true);
  guard.assertClean('Bucheditor: Scrollposition über Neu laden');
});

test('Outline-Chevron klappt ein Kapitel ein', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await openBookEditor(page);

  const chapter = card(page).locator('.book-editor-outline-chapter').first();
  await expect(chapter.locator('.history-chevron')).toHaveClass(/open/);
  const before = await card(page).locator('.book-editor-outline-page').count();
  await chapter.click();
  await expect(chapter.locator('.history-chevron')).not.toHaveClass(/open/);
  expect(await card(page).locator('.book-editor-outline-page').count()).toBeLessThan(before);
  guard.assertClean('Bucheditor: Outline');
});

// Nachrichtenverlauf: die Blasen-Regeln kommen aus der SSoT
// (components/manuscript-content.css). Die Stream-Absatzregeln des Bucheditors
// (book-editor.css, gleicher Layer, später geladen) dürfen sie nicht
// überschreiben — `p:first-child`/`p:last-child` waren gleich spezifisch und
// gaben der ersten und letzten Blase Rand. Nur Anzeige, kein Save.
test('Nachrichtenverlauf: Blasen ohne Stream-Absatzrand', async ({ page }) => {
  await openBookEditor(page);
  const m = await page.evaluate(() => {
    const body = document.querySelector('.card--bookeditor .book-editor-page-body');
    const thread = document.createElement('div');
    thread.className = 'msg-thread';
    thread.innerHTML = '<p class="msg-in">Hallo</p><p class="msg-out">Hi</p><p class="msg-in">Wo bist du?</p>';
    body.appendChild(thread);
    const rows = [...thread.children];
    const out = {
      margins: rows.map(p => [getComputedStyle(p).marginTop, getComputedStyle(p).marginBottom]),
      outRight: rows[1].getBoundingClientRect().right > rows[0].getBoundingClientRect().right,
    };
    thread.remove();
    return out;
  });
  for (const [top, bottom] of m.margins) {
    expect(top).toBe('0px');
    expect(bottom).toBe('0px');
  }
  expect(m.outRight).toBe(true);
});

// Verlassen speichert: geht der Fokus aus dem aktiven Block (hier: Klick auf den
// Kartentitel), läuft der Save sofort — nicht erst nach dem Autosave-Fenster
// (60 s). Der Block bleibt dabei aktiv.
test('Fokus verlässt den aktiven Block → gespeichert ohne Autosave-Wartezeit', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await openBookEditor(page);
  const body = card(page).locator('.book-editor-page-body').first();
  await body.click();
  await expect.poll(
    () => page.evaluate(() => document.activeElement?.classList?.contains('book-editor-page-body') === true),
    { timeout: 5000 },
  ).toBe(true);
  await page.keyboard.type('FOKUSRAUS ');
  expect((await state(page)).dirty).toBe(1);

  await card(page).locator('.card-title').click();
  await expect.poll(async () => (await state(page)).dirty, { timeout: 10000 }).toBe(0);
  await expect(body).toHaveAttribute('contenteditable', 'true');
  guard.assertClean('Bucheditor: Verlassen speichert');
});

// Die Suche beginnt an der Stelle, an der der User steht — nicht am Buchanfang.
test('Suche startet im aktiven Abschnitt, nicht beim ersten Treffer im Buch', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await openBookEditor(page);
  const bodies = card(page).locator('.book-editor-page-body');
  const term = 'und';
  const has = await page.evaluate((t) => [...document.querySelectorAll('.card--bookeditor .book-editor-page-body')]
    .slice(0, 2).map(el => el.textContent.toLowerCase().includes(t)), term);
  test.skip(has.length < 2 || !has[0] || !has[1], 'Testbuch braucht den Begriff in den ersten beiden Abschnitten');

  // Caret an den Anfang des zweiten Abschnitts.
  await bodies.nth(1).click({ position: { x: 4, y: 4 } });
  await expect(bodies.nth(1)).toHaveAttribute('contenteditable', 'true');
  const second = await page.evaluate(() => window.Alpine.$data(document.querySelector('.card--bookeditor')).activePageId);

  await page.evaluate(() => window.Alpine.$data(document.querySelector('.card--bookeditor')).openFind());
  await card(page).locator('.book-editor-find-input').first().fill(term);
  await expect.poll(
    () => page.evaluate(() => {
      const d = window.Alpine.$data(document.querySelector('.card--bookeditor'));
      return d.findIndex >= 0 ? d.findMatches[d.findIndex].pageId : null;
    }),
    { timeout: 5000 },
  ).toBe(second);
  guard.assertClean('Bucheditor: Suche ab Caret');
});

// Ein Filter ohne Treffer zeigt die Leiste weiter (Filterknöpfe, Leer-Hinweis).
// Sie braucht dann auch ihre Rasterspalte — sonst rutscht sie in eine neue
// Rasterzeile unter das ganze Manuskript.
test('Kommentar-Leiste mit leerem Filter bleibt neben dem Stream', async ({ page }) => {
  await openBookEditor(page);
  await page.evaluate(() => {
    const d = window.Alpine.$data(document.querySelector('.card--bookeditor'));
    d.commentRailVisible = true;
    d.commentThreads = [];
    d.commentFilterStatus = 'resolved';
  });
  const rail = card(page).locator('.book-editor-comments');
  await expect(rail).toBeVisible();
  await expect(card(page).locator('.book-editor-layout')).toHaveClass(/book-editor-layout--comments/);
  const pos = await page.evaluate(() => ({
    rail: document.querySelector('.card--bookeditor .book-editor-comments').getBoundingClientRect(),
    stream: document.querySelector('.card--bookeditor .book-editor-stream').getBoundingClientRect(),
  }));
  expect(pos.rail.left, 'Leiste rechts neben dem Stream').toBeGreaterThanOrEqual(pos.stream.right - 1);
  expect(pos.rail.top, 'nicht unter dem Manuskript').toBeLessThan(pos.stream.bottom);
});

// Enges Editor-Pane: drei Spalten (Outline | Stream | Leiste) liessen dem Text
// nur ~200px. Erst weicht die Outline, holt der User sie zurück, rückt die Leiste
// unter den Stream — der Text bleibt in jedem Modus lesbar breit und liegt nie
// unter der Leiste.
test('Kommentar-Leiste im engen Pane: Outline weicht, zurückgeholt rückt die Leiste unter den Text', async ({ page }) => {
  // Bei offenem Bucheditor ist die Seitenleiste eine Schublade, das Pane hat die
  // volle Breite: 1000 px ergeben ein Pane zwischen «Leiste + Stream» und
  // «Outline + Leiste + Stream» (paneMode, book-editor-comments.js).
  await page.setViewportSize({ width: 1000, height: 900 });
  await openBookEditor(page);
  const open = () => page.evaluate(() => {
    const d = window.Alpine.$data(document.querySelector('.card--bookeditor'));
    d.outlineOpen = true;
    d.commentTotalCount = 1;           // Leiste hat Threads (ungefiltert)
    d.commentRailVisible = false;
    d.toggleCommentRail();
  });
  const geo = () => page.evaluate(() => {
    const c = document.querySelector('.card--bookeditor');
    const r = (s) => { const e = c.querySelector(s); return e && e.offsetParent ? e.getBoundingClientRect() : null; };
    return { mode: window.Alpine.$data(c).commentPaneMode, stream: r('.book-editor-stream'), rail: r('.book-editor-comments'), outline: r('.book-editor-outline') };
  });
  await open();
  await expect.poll(async () => (await geo()).mode).toBe('no-outline');
  // x-show blendet sofort aus, aber erst im nächsten Timer ein: auf das
  // eingeblendete Element warten, sonst misst der Test dazwischen.
  await expect(card(page).locator('.book-editor-comments')).toBeVisible();
  let g = await geo();
  expect(g.outline, 'Outline weicht').toBeNull();
  expect(g.stream.width, 'Textspalte lesbar breit').toBeGreaterThanOrEqual(480);
  expect(g.rail.left, 'Leiste rechts neben dem Stream').toBeGreaterThanOrEqual(g.stream.right - 1);

  await card(page).locator('.card-actions button:has(use[href="/icons.svg#list"])').click();
  await expect.poll(async () => (await geo()).mode).toBe('flat');
  await expect(card(page).locator('.book-editor-outline')).toBeVisible();
  g = await geo();
  expect(g.outline, 'Outline wieder da').not.toBeNull();
  expect(g.rail.top, 'Leiste unter dem Stream').toBeGreaterThanOrEqual(g.stream.bottom - 1);
});
