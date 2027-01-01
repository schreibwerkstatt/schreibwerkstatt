// Ideen-Board gegen die ECHTE App: Bahnen × Stufen, Filter, Verknuepfungen.
//
// Warum hier und nicht als Fixture-Harness: das Board haengt an drei Dingen, die
// nur die gebootete App hat — der BAHNEN-REIHENFOLGE aus `$store.nav.tree` (die
// SSoT der Buch-Ordnung, kein Karten-State), dem echten `PATCH /ideen/:id` (die
// Stufe ist ein CHECK-gegatetes Spaltenfeld) und dem Grid-CSS der Shell (dass
// eine Bahn ueber alle Spalten auf einer Linie liegt, ist eine Layout-Aussage).
// Nichts gestubbt.
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const COLUMNS = ['offen', 'in_arbeit', 'erledigt', 'verworfen'];

// Die App-Suite faehrt alle Specs gegen EINEN Server mit EINEM Seed-Stand
// (playwright.app.config.js: `workers: 1`), und spaetere Specs zaehlen teils
// exakte Zeilen — plot-dnd.spec.js etwa erwartet genau seine drei Beats auf dem
// Board. Was dieses Spec an PLOT-Daten anlegt, raeumt es darum wieder weg;
// Loeschen des Akts nimmt seine Beats mit (CASCADE), und mit dem Beat faellt
// auch die Ideen-Kante. Auch die Ideen raeumt es weg: ideen-stages.spec.js
// zaehlt Spalten, und eine Idee, die hier in „In Arbeit"/„Verworfen" liegen
// bliebe, hielte dort die abgeschaltete Stufe sichtbar. Weggeraeumt wird alles,
// was nach dem Start dieses Specs dazugekommen ist.
const createdActIds = [];
let preexistingIdeeIds = null;

async function withSeededPage(browser, fn) {
  const page = await browser.newPage();
  try {
    await page.goto('/');
    await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
    return await fn(page);
  } finally {
    await page.close();
  }
}

const boardIdeeIds = (page) => page.evaluate(async () => {
  const bookId = window.Alpine.store('nav').selectedBookId;
  const data = await fetch(`/ideen/board?book_id=${bookId}`).then(r => r.json());
  return data.ideen.map(i => i.id);
});

test.beforeAll(async ({ browser }) => {
  preexistingIdeeIds = await withSeededPage(browser, boardIdeeIds);
});

test.afterAll(async ({ browser }) => {
  await withSeededPage(browser, async (page) => {
    if (createdActIds.length) {
      await page.evaluate(
        (ids) => Promise.all(ids.map(id => fetch(`/plot/acts/${id}`, { method: 'DELETE' }))),
        createdActIds,
      );
    }
    if (!preexistingIdeeIds) return;
    const keep = new Set(preexistingIdeeIds);
    const stale = (await boardIdeeIds(page)).filter(id => !keep.has(id));
    await page.evaluate(
      (ids) => Promise.all(ids.map(id => fetch(`/ideen/${id}`, { method: 'DELETE' }))),
      stale,
    );
  });
});

test('ideen-board: Bahnen aus dem Baum, Stufen-Spalten, Filter blendet aus und sagt es', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);

  // Drei Pendenzen: zwei an einer Seite, eine direkt am Kapitel — damit beide
  // Bahn-Arten im Board vorkommen.
  const made = await page.evaluate(async (id) => {
    const tree = await fetch(`/content/books/${id}/tree`).then(r => r.json());
    const chapter = tree.chapters?.[0];
    const pageId = chapter?.pages?.[0]?.id;
    const post = (payload) => fetch('/ideen', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book_id: id, ...payload }),
    }).then(r => r.json());

    const a = await post({ page_id: pageId, content: 'Beleg für die Jahreszahl nachtragen' });
    const b = await post({ page_id: pageId, content: 'Szene kürzen' });
    const c = await post({ chapter_id: chapter.id, content: 'Kapitelbogen prüfen' });
    return { chapterId: chapter.id, pageId, a: a.id, b: b.id, c: c.id, status: a.status };
  }, bookId);

  expect(made.pageId, 'Seed-Buch braucht eine Seite in einem Kapitel').toBeTruthy();
  // Frisch angelegt heisst unbearbeitet — der Default kommt vom Server.
  expect(made.status).toBe('offen');

  await page.evaluate((id) => { location.hash = `#book/${id}/ideen`; }, bookId);
  const card = page.locator('#ideen-board-card');
  await expect(card).toBeVisible();

  // ── Spalten: alle vier Stufen, auch die leeren ──────────────────────────
  for (const st of COLUMNS) {
    await expect(card.locator(`.ideen-board-head-col.stage--${st}`)).toBeVisible();
  }

  // ── Bahnen: Kapitel-Bahn VOR der Bahn ihrer Seite (Baum-Reihenfolge) ────
  const laneKeys = await card.locator('.ideen-board-cell').evaluateAll(
    (cells) => [...new Set(cells.map(c => c.dataset.ideeLane))]);
  // Ohne Buch-Idee keine Buch-Bahn: leere Bahnen stehen nicht im Board.
  expect(laneKeys).toEqual([`chapter:${made.chapterId}`, `page:${made.pageId}`]);

  // ── Eine Karte sitzt in ihrer Bahn UND ihrer Spalte ─────────────────────
  const cardA = card.locator(`[data-idee-card-id="${made.a}"]`);
  await expect(cardA).toBeVisible();
  const cellOfA = card.locator(`[data-idee-lane="page:${made.pageId}"][data-idee-status-cell="offen"]`);
  await expect(cellOfA.locator(`[data-idee-card-id="${made.a}"]`)).toHaveCount(1);

  // ── Stufe setzen: derselbe Schreibpfad wie der Drag, über das Aktionsmenü ─
  const cardMenu = page.locator('.context-menu:visible');
  await cardA.hover();
  await cardA.getByRole('button', { name: 'Aktionen' }).click();
  await cardMenu.getByRole('menuitemradio', { name: /In Arbeit/ }).click();
  await expect(
    card.locator(`[data-idee-lane="page:${made.pageId}"][data-idee-status-cell="in_arbeit"] [data-idee-card-id="${made.a}"]`)
  ).toHaveCount(1);

  // …und sie steht wirklich in der DB, nicht nur im Karten-State.
  const persisted = await page.evaluate(async (id) => {
    const data = await fetch(`/ideen/board?book_id=${id}`).then(r => r.json());
    return Object.fromEntries(data.ideen.map(i => [i.id, i.status]));
  }, bookId);
  expect(persisted[made.a]).toBe('in_arbeit');

  // ── `verworfen` ist eine Stufe, kein Loeschen ───────────────────────────
  const cardB = card.locator(`[data-idee-card-id="${made.b}"]`);
  await cardB.hover();
  await cardB.getByRole('button', { name: 'Aktionen' }).click();
  await cardMenu.getByRole('menuitemradio', { name: /Verworfen/ }).click();
  // Per Default ausgeblendet — aber der Zaehler sagt, dass etwas fehlt.
  await expect(card.locator(`[data-idee-card-id="${made.b}"]`)).toHaveCount(0);
  await expect(card.locator('.filter-count')).toContainText('1');
  // Die Spalte zeigt trotzdem ihre Zahl: sie misst den GESAMTEN Bestand.
  await expect(card.locator('.ideen-board-head-col.stage--verworfen .board-col-count')).toHaveText('1');

  // Einblenden bringt sie zurueck — sie war nie weg.
  // Der Haken sitzt im Ansichts-Menue der Filterleiste.
  await card.locator('.view-menu-toggle').click();
  await card.locator('.view-menu-panel [role="menuitemcheckbox"]', { hasText: 'Verworfene einblenden' }).click();
  await page.keyboard.press('Escape');
  await expect(card.locator(`[data-idee-card-id="${made.b}"]`)).toHaveCount(1);

  // ── Kapitel-Filter erfasst auch die Ideen der SEITEN des Kapitels ───────
  // (Das ist der Grund fuer `lane_chapter_id`; nach `chapter_id` gefiltert
  // fiele die Seiten-Bahn heraus.)
  await card.locator('.filter-bar .combobox-trigger').first().click();
  await page.locator('.combobox-option', { hasText: 'Kapitel' }).first().click();
  await expect(card.locator(`[data-idee-lane="page:${made.pageId}"]`).first()).toBeVisible();
  await expect(card.locator(`[data-idee-card-id="${made.c}"]`)).toHaveCount(1);
});

test('ideen-board: Verknuepfung ist beidseitig — Chip an der Idee, Plakette am Beat', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);

  // Ein Beat als Ziel + eine Pendenz, die darauf zeigt.
  const made = await page.evaluate(async (id) => {
    const post = (url, payload) => fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).then(r => r.json());

    const act = await post('/plot/acts', { book_id: id, name: 'Akt für die Pendenz' });
    const beat = await post('/plot/beats', { book_id: id, act_id: act.id, titel: 'Der Prozess beginnt' });

    const tree = await fetch(`/content/books/${id}/tree`).then(r => r.json());
    const pageId = tree.chapters?.[0]?.pages?.[0]?.id;
    const idee = await post('/ideen', { book_id: id, page_id: pageId, content: 'Beat hier tatsächlich einlösen' });

    const linked = await post(`/ideen/${idee.id}/links`, { target_kind: 'beat', target_id: beat.id });
    return { actId: act.id, beatId: beat.id, ideeId: idee.id, links: linked.links?.length ?? 0, label: linked.links?.[0]?.label };
  }, bookId);
  createdActIds.push(made.actId);

  expect(made.links).toBe(1);
  // Das Label kommt per JOIN zur Lesezeit, nicht als Snapshot.
  expect(made.label).toBe('Der Prozess beginnt');

  // ── Seite 1: die Beat-Referenz an der Idee, mit Sprung zum Beat ─────────
  await page.evaluate((id) => { location.hash = `#book/${id}/ideen`; }, bookId);
  const boardCard = page.locator('#ideen-board-card');
  await expect(boardCard).toBeVisible();
  const chip = boardCard.locator(`[data-idee-card-id="${made.ideeId}"] .idee-links .entity-ref--beat`);
  await expect(chip).toBeVisible();
  await expect(chip).toContainText('Der Prozess beginnt');

  // ── Seite 2: die Ideen-Referenz am Beat, read-only, mit Sprung zurueck ──
  await page.evaluate((id) => { location.hash = `#book/${id}/plot`; }, bookId);
  await expect(page.locator('.card--plot')).toBeVisible();
  // `.first()`: die Beat-Karte steht im DOM zweimal (flaches Board + Raster-Board
  // teilen sich das Fragment plot-beat-cell.html), sichtbar ist immer nur eine.
  const plaque = page.locator(`[data-beat-id="${made.beatId}"] .idee-backlinks .entity-ref--idee`).first();
  await expect(plaque).toBeVisible();
  await expect(plaque).toContainText('Beat hier tatsächlich einlösen');
});

// Geometrie-Test, darum hier und nicht im Fixture-Harness: der Picker wird nach
// <body> teleportiert und am geklickten Knopf verankert (public/js/popover-
// anchor.js). Ob er dort landet, entscheiden echte Bounding-Boxen im echten
// Shell-CSS — ein Harness saehe ihn „offen" und merkte nicht, dass er ausserhalb
// des Sichtfelds steht. Genau das war der Bug: der Klick sah wirkungslos aus.
test('ideen-board: Verknuepfungs-Picker oeffnet AM Knopf und schreibt die Kante', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);

  const made = await page.evaluate(async (id) => {
    const post = (url, payload) => fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).then(r => r.json());

    const act = await post('/plot/acts', { book_id: id, name: 'Akt für den Picker' });
    const beat = await post('/plot/beats', { book_id: id, act_id: act.id, titel: 'Wendepunkt am Fluss' });

    const tree = await fetch(`/content/books/${id}/tree`).then(r => r.json());
    const pageId = tree.chapters?.[0]?.pages?.[0]?.id;
    const idee = await post('/ideen', { book_id: id, page_id: pageId, content: 'Diesen Wendepunkt vorbereiten' });
    return { actId: act.id, beatId: beat.id, ideeId: idee.id };
  }, bookId);
  createdActIds.push(made.actId);

  await page.evaluate((id) => { location.hash = `#book/${id}/ideen`; }, bookId);
  const boardCard = page.locator('#ideen-board-card');
  await expect(boardCard).toBeVisible();

  const card = boardCard.locator(`[data-idee-card-id="${made.ideeId}"]`);
  await expect(card).toBeVisible();
  // Verknüpfen sitzt im Aktionsmenü; das Popover verankert am ⋯-Knopf
  // (actionMenuAnchor), der Menü-Eintrag verschwindet mit dem Menü.
  const trigger = card.getByRole('button', { name: 'Aktionen' });
  await card.hover();
  await trigger.click();
  await page.locator('.context-menu:visible').getByRole('menuitem', { name: 'Verknüpfen' }).click();

  const popover = page.locator('.idee-link-popover');
  await expect(popover).toBeVisible();
  // Die Kopfzeile nennt die Idee — sonst waere am schwebenden Popover nicht zu
  // sehen, woran gerade verknuepft wird.
  await expect(popover).toContainText('Diesen Wendepunkt vorbereiten');

  // ── Die eigentliche Aussage: das Popover klebt am Knopf ─────────────────
  const tb = await trigger.boundingBox();
  const pb = await popover.boundingBox();
  // Vertikal dicht dran — unter dem Knopf oder (bei Platzmangel) darueber.
  const gap = Math.min(Math.abs(pb.y - (tb.y + tb.height)), Math.abs(tb.y - (pb.y + pb.height)));
  expect(gap, `Popover ${gap}px vom Trigger entfernt`).toBeLessThan(24);
  // Horizontal ueberlappend (rechtsbuendig zum Knopf, am Rand geclampt).
  expect(pb.x).toBeLessThanOrEqual(tb.x + tb.width);
  expect(pb.x + pb.width).toBeGreaterThanOrEqual(tb.x);
  // Und vollstaendig im Bild — ein Popover unterhalb des Viewports ist so gut
  // wie keins.
  const vh = page.viewportSize().height;
  expect(pb.y).toBeGreaterThanOrEqual(0);
  expect(pb.y + pb.height).toBeLessThanOrEqual(vh);

  // ── Runde durch die echte Oberflaeche: Art waehlen, Ziel waehlen, sichern ─
  const kindBox = popover.locator('.combobox-wrap').first();
  await kindBox.locator('.combobox-trigger').click();
  await kindBox.locator('.combobox-option', { hasText: 'Beat' }).first().click();

  const targetBox = popover.locator('.combobox-wrap').nth(1);
  await targetBox.locator('.combobox-trigger').click();
  await targetBox.locator('.combobox-option', { hasText: 'Wendepunkt am Fluss' }).first().click();

  await popover.getByRole('button', { name: 'Verknüpfen' }).click();

  await expect(popover).toBeHidden();
  const chip = card.locator('.idee-links .entity-ref--beat');
  await expect(chip).toContainText('Wendepunkt am Fluss');
});

// Drag-Geometrie, darum hier und nicht im Fixture-Harness: was der Zeiger
// waehrend des Zugs traegt, ist ein Klon im <body> (SortableJS forceFallback,
// Optionen in public/js/sortable-dnd.js) — ohne Spalten-Kontext und ohne
// Karten-Akzent. Ein Harness saehe die Statusaenderung und merkte nicht, dass
// der Klon der Maus hinterherlerpt oder konturlos bleibt.
test('ideen-board: Drag-Klon haengt am Zeiger und traegt die Karte in die Spalte', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);

  const made = await page.evaluate(async (id) => {
    const tree = await fetch(`/content/books/${id}/tree`).then(r => r.json());
    const pageId = tree.chapters?.[0]?.pages?.[0]?.id;
    const idee = await fetch('/ideen', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book_id: id, page_id: pageId, content: 'Diese Notiz wandert per Zug' }),
    }).then(r => r.json());
    return { pageId, ideeId: idee.id };
  }, bookId);

  await page.evaluate((id) => { location.hash = `#book/${id}/ideen`; }, bookId);
  const boardCard = page.locator('#ideen-board-card');
  await expect(boardCard).toBeVisible();
  const source = boardCard.locator(`[data-idee-card-id="${made.ideeId}"]`);
  await expect(source).toBeVisible();
  // SortableJS bindet die Zellen nach dem Board-Load asynchron an
  // (_ensureBoardSortables → nextTick); vor dem Zug kurz abwarten.
  await page.waitForTimeout(400);

  const grip = await source.locator('.idee-board-grip').boundingBox();
  const target = boardCard.locator(`[data-idee-lane="page:${made.pageId}"][data-idee-status-cell="in_arbeit"]`);
  const drop = await target.boundingBox();

  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  // Mehr als fallbackTolerance(5px), sonst startet SortableJS den Zug nicht.
  await page.mouse.move(grip.x + grip.width / 2 + 8, grip.y + grip.height / 2 + 14, { steps: 4 });

  const clone = page.locator('body > .idee-board-card.board-dnd-dragging');
  await expect(clone).toBeVisible();

  // ── Der Klon haengt am Zeiger ───────────────────────────────────────────
  // SortableJS setzt sein `transform` pro Mousemove per Inline-Style. Erbt der
  // Klon eine transform-Transition von der Karte, laeuft er der Maus hinterher
  // statt mitzugehen — die Karte sieht dann stehengeblieben aus.
  const dur = await clone.evaluate(el => getComputedStyle(el).transitionDuration);
  expect(dur.split(',').map(s => s.trim()).every(d => parseFloat(d) === 0),
    `Drag-Klon hat eine Transition (${dur}) und lerpt dem Zeiger hinterher`).toBe(true);

  // Und er bewegt sich wirklich: zwei Zeigerpositionen, zwei Kastenlagen.
  const boxA = await clone.boundingBox();
  await page.mouse.move(drop.x + drop.width / 2, drop.y + 24, { steps: 10 });
  await page.waitForTimeout(80);
  const boxB = await clone.boundingBox();
  expect(Math.abs(boxB.x - boxA.x) + Math.abs(boxB.y - boxA.y),
    'Drag-Klon bleibt beim Ziehen an derselben Stelle stehen').toBeGreaterThan(20);

  // ── Und er ist sichtbar ausgestaltet ────────────────────────────────────
  // Im <body> fehlen --stage-accent und --card-accent; ohne Rueckfall
  // faellt der Rahmen auf currentColor und der Grund auf transparent zurueck.
  const look = await clone.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { border: cs.borderTopColor, bg: cs.backgroundColor, shadow: cs.boxShadow, text: cs.color };
  });
  expect(look.border).not.toBe(look.text);
  expect(look.bg).not.toBe('rgba(0, 0, 0, 0)');
  expect(look.shadow).not.toBe('none');

  // Der zurueckgelassene Slot ist als Platzhalter erkennbar, nicht als zweite
  // Karte: Inhalt unsichtbar (der Klon ist die einzige sichtbare Karte).
  await expect(source).toHaveClass(/board-dnd-ghost/);
  const ghostChildVisible = await source.evaluate(
    el => getComputedStyle(el.firstElementChild).visibility);
  expect(ghostChildVisible).toBe('hidden');

  await page.mouse.move(drop.x + drop.width / 2, drop.y + 28, { steps: 3 });
  await page.waitForTimeout(60);
  await page.mouse.up();

  // ── Der Zug traegt genau eine Aussage: die neue Stufe, persistiert ──────
  await expect(
    target.locator(`[data-idee-card-id="${made.ideeId}"]`)
  ).toHaveCount(1, { timeout: 10000 });
  await page.waitForFunction(async (args) => {
    const data = await fetch(`/ideen/board?book_id=${args.bookId}`).then(r => r.json());
    return data.ideen.find(i => i.id === args.ideeId)?.status === 'in_arbeit';
  }, { bookId, ideeId: made.ideeId }, { timeout: 10000 });
  // Kein Drag-Rest: der Klon ist weg, die Drop-Zonen sind wieder normal.
  await expect(page.locator('body > .idee-board-card.board-dnd-dragging')).toHaveCount(0);
  await expect(page.locator('body.board-dnd-active')).toHaveCount(0);
});

// Quer zur Bahn: eine offene, verankerte Idee zieht per Drag in die Buch-Bahn
// (Anker loesen) und von dort in eine Kapitel-Bahn. Eine Buch-Idee haelt die
// Buch-Bahn als Ziel im Board — ob sie als Drop-Zone angebunden ist, sieht nur
// das echte Board.
test('ideen-board: verankerte Idee per Drag ins Buch und in ein anderes Kapitel', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);

  const made = await page.evaluate(async (id) => {
    const tree = await fetch(`/content/books/${id}/tree`).then(r => r.json());
    const chapters = tree.chapters.filter(c => c.pages?.length);
    const pageId = chapters[0].pages[0].id;
    // Das Kapitel des Ausgangsabschnitts: seine Bahn steht im Sichtfeld.
    const chapterId = chapters[0].id;
    const post = (body) => fetch('/ideen', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book_id: id, ...body }),
    }).then(r => r.json());
    const moving = await post({ page_id: pageId, content: 'Diese Pendenz zieht um' });
    // Haelt die Kapitel-Bahn als Ziel im Board.
    const anchor = await post({ chapter_id: chapterId, content: 'Ankerpunkt im Zielkapitel' });
    // Haelt die Buch-Bahn im Board — leer stuende sie nicht da.
    const loose = await post({ content: 'Ankerlos im Buch' });
    return { pageId, chapterId, ideeId: moving.id, anchorId: anchor.id, looseId: loose.id };
  }, bookId);
  // Spaetere Specs zaehlen Bahnen: beide Ideen gleich wieder weg, nicht erst im afterAll.
  const cleanup = () => page.evaluate((ids) => Promise.all(ids.map(i => fetch(`/ideen/${i}`, { method: 'DELETE' }))),
    [made.ideeId, made.anchorId, made.looseId]);
  try {

  await page.evaluate((id) => { location.hash = `#book/${id}/ideen`; }, bookId);
  const boardCard = page.locator('#ideen-board-card');
  const card = boardCard.locator(`[data-idee-card-id="${made.ideeId}"]`);
  await expect(card).toBeVisible();
  await page.waitForTimeout(400);

  const dragTo = async (lane) => {
    const target = boardCard.locator(`[data-idee-lane="${lane}"][data-idee-status-cell="offen"]`);
    await expect(target).toBeVisible();
    await dragGripTo(page, card.locator('.idee-board-grip'), target, 16);
    await expect(target.locator(`[data-idee-card-id="${made.ideeId}"]`)).toHaveCount(1, { timeout: 10000 });
    await page.waitForTimeout(400);
  };
  const persisted = () => page.evaluate(async (args) => {
    const data = await fetch(`/ideen/board?book_id=${args.bookId}`).then(r => r.json());
    const i = data.ideen.find(x => x.id === args.ideeId);
    return { page_id: i.page_id, chapter_id: i.chapter_id };
  }, { bookId, ideeId: made.ideeId });

  await dragTo('book:0');
  expect(await persisted()).toEqual({ page_id: null, chapter_id: null });

  await dragTo(`chapter:${made.chapterId}`);
  expect(await persisted()).toEqual({ page_id: null, chapter_id: made.chapterId });
  } finally {
    await cleanup();
  }
});

test('ideen-board: Kapitel und Bahnen klappen — und der Stand ueberlebt den Reload', async ({ page }) => {
  // Warum gegen die echte App: die Klappung haengt an drei Dingen ausserhalb der
  // reinen Rechnung — der Bahnen-Reihenfolge aus `$store.nav.tree`, dem
  // localStorage-Filter-Scope (pro Buch, ueber den Reload hinweg) und daran,
  // dass die Drop-Zonen nach dem Zuklappen neu angebunden werden.

  await bootApp(page);
  const bookId = await selectSeededBook(page);

  const made = await page.evaluate(async (id) => {
    const tree = await fetch(`/content/books/${id}/tree`).then(r => r.json());
    const chapter = tree.chapters?.[0];
    const pageId = chapter?.pages?.[0]?.id;
    const row = await fetch('/ideen', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book_id: id, page_id: pageId, content: 'Klapptest: Zeitangabe prüfen' }),
    }).then(r => r.json());
    return { chapterId: chapter.id, pageId, ideeId: row.id };
  }, bookId);

  const openBoard = async () => {
    await page.evaluate((id) => { location.hash = `#book/${id}/ideen`; }, bookId);
    const card = page.locator('#ideen-board-card');
    await expect(card).toBeVisible();
    await expect(card.locator(`[data-idee-lane="page:${made.pageId}"]`).first()).toBeAttached();
    return card;
  };

  let card = await openBoard();
  const chapterRow = card.locator(`.ideen-board-row:has([data-idee-lane="chapter:${made.chapterId}"])`);
  const pageCells = card.locator(`[data-idee-lane="page:${made.pageId}"]`);

  // ── Kapitel zuklappen: die Seiten-Bahn faellt in die Kapitelzeile ────────
  await chapterRow.locator('.ideen-board-pages').click();
  await expect(pageCells).toHaveCount(0);
  // Nichts verschwindet still: die Kapitelzeile nennt, was sie schluckt.
  await expect(chapterRow.locator('.ideen-board-folded').first()).toBeVisible();
  // Die Karte selbst ist damit aus dem DOM — sie ist gefaltet, nicht geloescht.
  await expect(card.locator(`[data-idee-card-id="${made.ideeId}"]`)).toHaveCount(0);

  // ── Reload: der Stand liegt pro Buch im localStorage ────────────────────
  await bootApp(page);
  await selectSeededBook(page);
  card = await page.locator('#ideen-board-card');
  await page.evaluate((id) => { location.hash = `#book/${id}/ideen`; }, bookId);
  await expect(card).toBeVisible();
  await expect(card.locator(`[data-idee-lane="page:${made.pageId}"]`)).toHaveCount(0);

  // ── Wieder aufklappen: die Bahn ist zurueck, samt ihrer Karte ────────────
  await card.locator(`.ideen-board-row:has([data-idee-lane="chapter:${made.chapterId}"]) .ideen-board-pages`).click();
  await expect(card.locator(`[data-idee-lane="page:${made.pageId}"]`).first()).toBeAttached();
  await expect(card.locator(`[data-idee-card-id="${made.ideeId}"]`)).toHaveCount(1);

  // ── Zweite Achse: die Karten EINER Bahn einklappen ──────────────────────
  const pageRow = card.locator(`.ideen-board-row:has([data-idee-lane="page:${made.pageId}"])`);
  await pageRow.locator('.board-lane-fold').click();
  await expect(card.locator(`[data-idee-card-id="${made.ideeId}"]`)).toHaveCount(0);
  // Die Bahn bleibt stehen und zaehlt, was sie verbirgt.
  await expect(pageRow.locator(`[data-idee-lane="page:${made.pageId}"]`).first()).toBeAttached();
  await expect(pageRow.locator('.ideen-board-folded').first()).toBeVisible();
});

// Buch-Ideen: der Einfall ohne Ort. Hier gegen die echte App, weil die Aussage
// an der Oberflaeche haengt — dass das Anlegen-Feld das Buch VORWAEHLT (kein
// Pflicht-Picker vor dem Festhalten) und dass „Zuordnen" die Karte aus der
// Buch-Bahn in die Bahn ihres neuen Ankers traegt.
test('ideen-board: Idee ohne Stelle festhalten und spaeter einem Kapitel zuordnen', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const chapter = await page.evaluate(async (id) => {
    const tree = await fetch(`/content/books/${id}/tree`).then(r => r.json());
    const ch = tree.chapters.find(c => c.pages?.length);
    return { id: ch.id, name: ch.name, pageId: ch.pages[0].id, pageName: ch.pages[0].name };
  }, bookId);

  await page.evaluate((id) => { location.hash = `#book/${id}/ideen`; }, bookId);
  const card = page.locator('#ideen-board-card');
  await expect(card).toBeVisible();

  await card.locator('.ideen-board-add-input').fill('Vielleicht ein Prolog aus Sicht der Schwester');
  await card.locator('.ideen-board-add-input').press('Enter');

  const bookCell = card.locator('[data-idee-lane="book:0"][data-idee-status-cell="offen"]');
  const ideeCard = bookCell.locator('.idee-board-card', { hasText: 'Prolog aus Sicht der Schwester' });
  await expect(ideeCard).toHaveCount(1);
  const ideeId = await ideeCard.getAttribute('data-idee-card-id');

  const ideeMenu = page.locator('.context-menu:visible');
  await ideeCard.hover();
  await ideeCard.getByRole('button', { name: 'Aktionen' }).click();
  await ideeMenu.getByRole('menuitem', { name: 'Kapitel oder Abschnitt zuordnen' }).click();
  // Zuordnen ist ein am Knopf verankertes Popover wie das Verknuepfen.
  const panel = page.locator('.idee-assign-popover');
  await expect(panel).toBeVisible();
  await expect(panel.locator('.picker-popover__subject')).toHaveText(/Prolog aus Sicht der Schwester/);
  await panel.locator('.combobox-trigger').click();
  await page.locator('.combobox-option:visible', { hasText: chapter.name }).first().click();
  await panel.getByRole('button', { name: 'Zuordnen', exact: true }).click();

  await expect(card.locator(`[data-idee-lane="chapter:${chapter.id}"] [data-idee-card-id="${ideeId}"]`)).toHaveCount(1);
  await expect(card.locator(`[data-idee-lane="book:0"] [data-idee-card-id="${ideeId}"]`)).toHaveCount(0);

  // Die nun verankerte Idee zieht ueber „Verschieben" (dasselbe Popover) weiter
  // in einen Abschnitt.
  const anchored = card.locator(`[data-idee-lane="chapter:${chapter.id}"] [data-idee-card-id="${ideeId}"]`);
  await anchored.hover();
  await anchored.getByRole('button', { name: 'Aktionen' }).click();
  await ideeMenu.getByRole('menuitem', { name: 'Verschieben', exact: true }).click();
  await expect(panel).toBeVisible();
  await panel.locator('.combobox-trigger').click();
  await page.locator('.combobox-option:visible', { hasText: chapter.pageName }).first().click();
  await panel.getByRole('button', { name: 'Verschieben', exact: true }).click();
  await expect(card.locator(`[data-idee-lane="page:${chapter.pageId}"] [data-idee-card-id="${ideeId}"]`)).toHaveCount(1);
  // Die Kapitelzeile bleibt als Gruppen-Ueberschrift stehen (ihr Abschnitt traegt
  // die Idee) — nur die Karte hat sie verlassen.
  await expect(card.locator(`[data-idee-lane="chapter:${chapter.id}"] [data-idee-card-id="${ideeId}"]`)).toHaveCount(0);

  await page.evaluate((id) => fetch(`/ideen/${id}`, { method: 'DELETE' }), ideeId);
});

// Manuelle Reihenfolge: nur solange die Spalte in ihrer urspruenglichen Position
// steht, zieht man INNERHALB der Spalte, und der Stand liegt danach auf dem
// Server (ideen.sort_order). Sortieren und Reset wirken nur auf diese Spalte.
test('ideen-board: manuell sortieren per Drag in der Spalte, gespeichert', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);

  const made = await page.evaluate(async (id) => {
    const tree = await fetch(`/content/books/${id}/tree`).then(r => r.json());
    const pageId = tree.chapters?.[0]?.pages?.[0]?.id;
    const ids = [];
    for (const content of ['Reihe eins', 'Reihe zwei', 'Reihe drei']) {
      const r = await fetch('/ideen', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ book_id: id, page_id: pageId, content }),
      }).then(x => x.json());
      ids.push(r.id);
    }
    return { pageId, ids };
  }, bookId);
  const [one, two, three] = made.ids;

  await page.evaluate((id) => { location.hash = `#book/${id}/ideen`; }, bookId);
  const boardCard = page.locator('#ideen-board-card');
  await expect(boardCard).toBeVisible();

  const cell = boardCard.locator(`[data-idee-lane="page:${made.pageId}"][data-idee-status-cell="offen"]`);
  const order = () => cell.locator('[data-idee-card-id]').evaluateAll(
    els => els.map(e => Number(e.dataset.ideeCardId)));
  // Nie einsortiert: die neueste oben.
  await expect.poll(async () => (await order()).filter(i => [one, two, three].includes(i)))
    .toEqual([three, two, one]);
  await page.waitForTimeout(400);

  // „eins" (unten) vor „drei" (oben) ziehen.
  const grip = await cell.locator(`[data-idee-card-id="${one}"] .idee-board-grip`).boundingBox();
  const top = await cell.locator(`[data-idee-card-id="${three}"]`).boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 + 4, grip.y + grip.height / 2 - 10, { steps: 4 });
  // Ziel im oberen Drittel von „drei", nicht an ihrer Kante: beim Drag-Start
  // rueckt das Raster ein Stueck, und knapp ueber der Zelle liegt die Bahn
  // darueber — in die eine offene Idee seit dem Quer-Drag wirklich zieht.
  await page.mouse.move(top.x + top.width / 2, top.y + top.height / 3, { steps: 12 });
  await page.waitForTimeout(150);
  await page.mouse.up();

  await expect.poll(async () => (await order()).filter(i => [one, two, three].includes(i)))
    .toEqual([one, three, two]);
  const saved = await page.evaluate(async (id) => {
    const r = await fetch(`/ideen/board?book_id=${id}`).then(x => x.json());
    return Object.fromEntries(r.ideen.map(i => [i.id, i.sort_order]));
  }, bookId);
  expect(saved[one]).toBeLessThan(saved[three]);
  expect(saved[three]).toBeLessThan(saved[two]);

  // Spalte „offen" nach Titel sortieren, dann zuruecksetzen: die gezogene
  // Reihenfolge kommt wieder.
  const head = boardCard.locator('.ideen-board-head-col.stage--offen');
  await head.locator('.seg-toggle button').nth(1).click();
  await expect.poll(async () => (await order()).filter(i => [one, two, three].includes(i)))
    .toEqual([three, one, two]);
  await head.locator('.seg-toggle button').nth(1).click();
  await expect.poll(async () => (await order()).filter(i => [one, two, three].includes(i)))
    .toEqual([two, one, three]);
  await head.locator('.board-col-sort .icon-btn').click();
  await expect.poll(async () => (await order()).filter(i => [one, two, three].includes(i)))
    .toEqual([one, three, two]);
  await expect(head.locator('.board-col-sort .icon-btn')).toBeHidden();
});

// Zuordnen per Drag: eine offene Idee wechselt die Zeile. Zwei Ziele: die Bahn
// eines Kapitels/Abschnitts im Board (setzt Anker UND Stufe der Zielspalte) und
// ein Eintrag im Inhaltsverzeichnis des Seitenbaums (dort stehen auch Anker ohne
// eigene Bahn; die Stufe bleibt).
//
// Das Ziel wird erst NACH dem Drag-Start gemessen: dann blaehen sich die leeren
// Zellen zur Drop-Zone auf (body.board-dnd-active), und alles darunter rueckt —
// ein vorher gemessener Punkt laege in der Bahn darueber. Und noch einmal nach
// dem Anfahren: die gezogene Karte verlaesst ihre Zeile, alles darunter rueckt
// nach oben.
// `gripLoc` ist ein Locator: gemessen wird erst, nachdem das Raster oben im
// Fenster steht — ein Ziel nah an der Unterkante des Rasters loeste sonst das
// Auto-Scroll von SortableJS aus, und der Drop landete neben der Zelle.
async function dragGripTo(page, gripLoc, target, dy = 24) {
  await page.locator('#ideen-board-card .ideen-board').evaluate(el => el.scrollIntoView({ block: 'start' }));
  await page.waitForTimeout(100);
  const grip = await gripLoc.boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 + 8, grip.y + grip.height / 2 + 14, { steps: 4 });
  // Während des Zugs verlässt die Karte ihre Zeile, die Zeile schrumpft und
  // alles darunter rückt nach oben: anfahren, nachmessen, dann loslassen.
  let drop = await target.boundingBox();
  await page.mouse.move(drop.x + drop.width / 2, drop.y + dy, { steps: 12 });
  await page.waitForTimeout(120);
  drop = await target.boundingBox();
  await page.mouse.move(drop.x + drop.width / 2, drop.y + dy, { steps: 4 });
  await page.waitForTimeout(120);
  await page.mouse.up();
}

test('ideen-board: Buch-Idee per Drag einem Abschnitt bzw. Kapitel zuordnen', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const made = await page.evaluate(async (id) => {
    const tree = await fetch(`/content/books/${id}/tree`).then(r => r.json());
    const chapterId = tree.chapters[0].id;
    const pageId = tree.chapters[0].pages[0].id;
    const post = (body) => fetch('/ideen', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book_id: id, ...body }),
    }).then(r => r.json());
    const anchored = await post({ page_id: pageId, content: 'Verankert, gibt der Seite eine Bahn' });
    const toLane = await post({ content: 'Buch-Idee fuer die Abschnitts-Bahn' });
    const toTree = await post({ content: 'Buch-Idee fuers Inhaltsverzeichnis' });
    return { chapterId, pageId, anchored: anchored.id, toLane: toLane.id, toTree: toTree.id };
  }, bookId);
  const anchorOf = (ideeId) => page.evaluate(async (args) => {
    const data = await fetch(`/ideen/board?book_id=${args.bookId}`).then(r => r.json());
    const i = data.ideen.find(x => x.id === args.ideeId);
    return i && { page_id: i.page_id, chapter_id: i.chapter_id, status: i.status };
  }, { bookId, ideeId });

  await page.evaluate((id) => { location.hash = `#book/${id}/ideen`; }, bookId);
  const card = page.locator('#ideen-board-card');
  await expect(card.locator(`[data-idee-card-id="${made.toLane}"]`)).toBeVisible();
  await page.waitForTimeout(400);

  // ── Board: in die Abschnitts-Bahn, Spalte „in Arbeit" ──────────────────
  const target = card.locator(`[data-idee-lane="page:${made.pageId}"][data-idee-status-cell="in_arbeit"]`);
  await dragGripTo(page, card.locator(`[data-idee-card-id="${made.toLane}"] .idee-board-grip`), target);
  await expect(target.locator(`[data-idee-card-id="${made.toLane}"]`)).toHaveCount(1, { timeout: 10000 });
  expect(await anchorOf(made.toLane)).toEqual({ page_id: made.pageId, chapter_id: null, status: 'in_arbeit' });

  // ── Seitenbaum: auf den Kapitel-Eintrag im Inhaltsverzeichnis ─────────────
  await page.waitForTimeout(400);
  const treeItem = page.locator(`.page-tree [data-tree-key="c${made.chapterId}"]`);
  await expect(treeItem).toBeVisible();
  const grip = await card.locator(`[data-idee-card-id="${made.toTree}"] .idee-board-grip`).boundingBox();
  const drop = await treeItem.boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 + 8, grip.y + grip.height / 2 + 14, { steps: 4 });
  await page.mouse.move(drop.x + drop.width / 2, drop.y + drop.height / 2, { steps: 12 });
  // Das Ziel ist waehrend des Zugs markiert — sonst wuesste niemand, dass der
  // Seitenbaum annimmt.
  await expect(treeItem).toHaveClass(/tree-drop-target/);
  await page.mouse.up();
  await expect(card.locator(`[data-idee-lane="chapter:${made.chapterId}"] [data-idee-card-id="${made.toTree}"]`))
    .toHaveCount(1, { timeout: 10000 });
  expect(await anchorOf(made.toTree)).toEqual({ page_id: null, chapter_id: made.chapterId, status: 'offen' });
  await expect(page.locator('.tree-drop-target')).toHaveCount(0);
  // Der naechste Klick kommt an (sortable-dnd.js, Klick-Sperre von Sortable).
  await card.getByRole('tab', { name: 'Liste', exact: true }).click();
  await expect(card.locator('table.ideen-list')).toBeVisible({ timeout: 3000 });
  await card.getByRole('tab', { name: 'Raster', exact: true }).click();

  await page.evaluate((ids) => Promise.all(ids.map(id => fetch(`/ideen/${id}`, { method: 'DELETE' }))),
    [made.anchored, made.toLane, made.toTree]);
});

// Listenansicht: derselbe Bestand flach, mit Ort als Verweis und Sammelaktion.
// Die Sammelaktion laeuft ueber denselben PATCH wie der Stufen-Knopf — geprueft
// wird darum der Server-Stand, nicht nur die Anzeige. Die Ansicht wird am Ende
// zurueckgestellt (Filter-Scope im localStorage), sonst oeffneten spaetere
// Specs das Board als Liste.
test('ideen-board: Liste zeigt Ort und Alter, Sammelaktion setzt die Stufe', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const ids = await page.evaluate(async (id) => {
    const tree = await fetch(`/content/books/${id}/tree`).then(r => r.json());
    const pageId = (tree.chapters[0].pages || [])[0]?.id || tree.pages?.[0]?.id;
    const mk = (content) => fetch('/ideen', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book_id: id, page_id: pageId, content }),
    }).then(r => r.json()).then(r => r.id);
    return [await mk('Listen-Pendenz Eins'), await mk('Listen-Pendenz Zwei')];
  }, bookId);

  await page.evaluate((id) => { location.hash = `#book/${id}/ideen`; }, bookId);
  const card = page.locator('#ideen-board-card');
  await expect(card).toBeVisible();
  // Erst nach dem Laden umschalten: davor setzt die Karte noch ihren gemerkten Filterstand.
  await expect(card.locator('.ideen-board').getByText('Listen-Pendenz Zwei')).toBeVisible();
  await card.getByRole('tab', { name: 'Liste', exact: true }).click();

  const table = card.locator('table.ideen-list');
  await expect(table).toBeVisible();
  await expect(card.locator('.ideen-board')).toBeHidden();
  const rows = table.locator('tbody tr', { hasText: 'Listen-Pendenz' });
  await expect(rows).toHaveCount(2);
  await expect(rows.first().locator('.ideen-list-place .entity-ref')).toHaveCount(1);
  await expect(rows.first().locator('.ideen-list-age').first()).toHaveText(/notiert/);

  for (const r of await rows.all()) await r.locator('input[type=checkbox]').check();
  await expect(card.locator('.selection-bar__count')).toHaveText('2 ausgewählt');
  await card.locator('.selection-bar').getByRole('button', { name: 'Erledigt', exact: true }).click();

  await expect.poll(() => page.evaluate(async ({ id, ids }) => {
    const data = await fetch(`/ideen/board?book_id=${id}`).then(r => r.json());
    return data.ideen.filter(i => ids.includes(i.id)).map(i => i.status);
  }, { id: bookId, ids })).toEqual(['erledigt', 'erledigt']);
  // Erledigt ist per Default ausgeblendet — die Zeilen gehen, die Auswahl mit.
  await expect(rows).toHaveCount(0);
  await expect(card.locator('.selection-bar')).toBeHidden();

  await card.getByRole('tab', { name: 'Raster', exact: true }).click();
  await expect(table).toBeHidden();
  await page.evaluate((ids) => Promise.all(ids.map(i => fetch(`/ideen/${i}`, { method: 'DELETE' }))), ids);
});

// Tastatur im Inline-Edit wie im Plot-Beat-Edit (public/CLAUDE.md «Edit-Formulare»):
// Esc verwirft, Cmd/Ctrl+S speichert und schliesst, Klick daneben speichert. Der
// Browser-Dialog «Seite speichern» darf nicht kommen — preventDefault ist Pflicht.
test('ideen-board: Edit-Tastatur — Esc verwirft, Ctrl+S und Klick daneben speichern', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  await page.evaluate((id) => { location.hash = `#book/${id}/ideen`; }, bookId);
  const card = page.locator('#ideen-board-card');
  await expect(card).toBeVisible();

  await card.locator('.ideen-board-add-input').fill('Tastatur-Probe A');
  await card.locator('.ideen-board-add-input').press('Enter');
  const ideeCard = card.locator('.idee-board-card', { hasText: 'Tastatur-Probe A' });
  await expect(ideeCard).toHaveCount(1);
  const ideeId = await ideeCard.getAttribute('data-idee-card-id');
  const byId = card.locator(`[data-idee-card-id="${ideeId}"]`);
  const input = byId.locator('.idee-board-edit-input');
  const serverContent = () => page.evaluate(async ({ b, id }) => {
    const data = await fetch(`/ideen/board?book_id=${b}`).then(r => r.json());
    return data.ideen.find(i => i.id === Number(id))?.content;
  }, { b: bookId, id: ideeId });
  const openEdit = async () => {
    await byId.locator('.idee-board-text').click();
    await expect(input).toBeFocused();
  };

  await openEdit();
  await input.fill('verworfen');
  await page.keyboard.press('Escape');
  await expect(input).toHaveCount(0);
  await expect(byId.locator('.idee-board-text')).toHaveText('Tastatur-Probe A');

  await openEdit();
  await input.fill('Tastatur-Probe B');
  // Capture-Listener merkt sich das Event-Objekt (der Handler stoppt die
  // Propagation, ein Bubble-Listener saehe es nie); `defaultPrevented` wird
  // danach am fertig verarbeiteten Event gelesen.
  await page.evaluate(() => {
    window.__saveKeyEvent = null;
    window.addEventListener('keydown', (e) => {
      if (e.key === 's' || e.key === 'S') window.__saveKeyEvent = e;
    }, { capture: true });
  });
  await page.keyboard.press('Control+s');
  expect(await page.evaluate(() => window.__saveKeyEvent?.defaultPrevented)).toBe(true);
  await expect(input).toHaveCount(0);
  await expect(byId.locator('.idee-board-text')).toHaveText('Tastatur-Probe B');
  await expect.poll(serverContent).toBe('Tastatur-Probe B');

  await openEdit();
  await input.fill('Tastatur-Probe C');
  await card.locator('.ideen-board-add-input').click();
  await expect(input).toHaveCount(0);
  await expect.poll(serverContent).toBe('Tastatur-Probe C');

  await page.evaluate((id) => fetch(`/ideen/${id}`, { method: 'DELETE' }), ideeId);
});

// Text = Knopf zum Bearbeiten, Aktionsmenü an Karte und Listenzeile, und
// Rückgängig: Stufenwechsel per Strg+Z, Löschen per Knopf im Kartenkopf (die
// Idee kommt mit neuer ID zurück, ihre Stufe und ihr Anlegedatum bleiben).
test('ideen-board: Text öffnet Bearbeiten, Menü löscht, Rückgängig holt zurück', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  await page.evaluate((id) => { location.hash = `#book/${id}/ideen`; }, bookId);
  const card = page.locator('#ideen-board-card');
  await expect(card).toBeVisible();

  await card.locator('.ideen-board-add-input').fill('Undo-Probe');
  await card.locator('.ideen-board-add-input').press('Enter');
  await expect(card.locator('.idee-board-card', { hasText: 'Undo-Probe' })).toHaveCount(1);
  const undoId = await card.locator('.idee-board-card', { hasText: 'Undo-Probe' }).getAttribute('data-idee-card-id');
  // Ueber die ID: im Bearbeiten-Modus steht der Text im Feld, hasText faende die Karte nicht.
  const ideeCard = card.locator(`[data-idee-card-id="${undoId}"]`);

  // Klick auf den Text öffnet den Inline-Edit; Esc verwirft.
  await ideeCard.locator('.idee-board-text').click({ position: { x: 4, y: 4 } });
  await expect(ideeCard.locator('.idee-board-edit-input')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(ideeCard.locator('.idee-board-edit-input')).toHaveCount(0);

  // Stufe über das Aktionsmenü (Rechtsklick), dann Strg+Z.
  await ideeCard.locator('.idee-board-text').click({ button: 'right', position: { x: 4, y: 4 } });
  const menu = page.locator('.context-menu:visible');
  await expect(menu.getByRole('menuitem').first()).toHaveText('Bearbeiten');
  await menu.getByRole('menuitemradio', { name: /In Arbeit/ }).click();
  await expect(card.locator('.ideen-board-cell.stage--in_arbeit .idee-board-card', { hasText: 'Undo-Probe' })).toHaveCount(1);
  await card.locator('.card-title').click();
  await expect(card.locator('.card-header').getByRole('button', { name: 'Rückgängig', exact: true })).toBeEnabled();
  await page.keyboard.press('Control+z');
  await expect(card.locator('.ideen-board-cell.stage--offen .idee-board-card', { hasText: 'Undo-Probe' })).toHaveCount(1);
  // Undo verschiebt optimistisch, der Request läuft noch; währenddessen verwirft
  // der Kern (board-history.js) jeden weiteren Schritt. Erst wenn Redo wieder geht:
  await expect(card.locator('.card-header').getByRole('button', { name: 'Wiederholen', exact: true })).toBeEnabled();
  await page.keyboard.press('Control+Shift+z');
  await expect(card.locator('.ideen-board-cell.stage--in_arbeit .idee-board-card', { hasText: 'Undo-Probe' })).toHaveCount(1);

  // Löschen über das Menü (letzter Eintrag), Rückfrage bestätigen, dann Rückgängig-Knopf.
  const ideeStamp = (id) => page.evaluate((x) => {
    const c = window.Alpine.$data(document.querySelector('#ideen-board-card'));
    const i = (c.ideen || []).find((r) => String(r.id) === String(x));
    return i ? { created_at: i.created_at, status_at: i.status_at } : null;
  }, id);
  const before = await ideeStamp(undoId);
  expect(before?.created_at).toBeTruthy();
  const deletedAt = new Date().toISOString();
  const moved = card.locator('.idee-board-card', { hasText: 'Undo-Probe' });
  await moved.hover();
  await moved.getByRole('button', { name: 'Aktionen' }).click();
  await menu.getByRole('menuitem').last().click();
  await page.locator('dialog[open] button', { hasText: 'Löschen' }).click();
  await expect(card.locator('.idee-board-card', { hasText: 'Undo-Probe' })).toHaveCount(0);
  await card.locator('.card-header').getByRole('button', { name: 'Rückgängig' }).click();
  await expect(card.locator('.ideen-board-cell.stage--in_arbeit .idee-board-card', { hasText: 'Undo-Probe' })).toHaveCount(1);

  // Anlegedatum und Stufen-Zeitpunkt kommen aus dem Snapshot, nicht «jetzt».
  const id = await card.locator('.idee-board-card', { hasText: 'Undo-Probe' }).getAttribute('data-idee-card-id');
  expect(id).not.toBe(undoId);
  const after = await ideeStamp(id);
  expect(after.created_at).toBe(before.created_at);
  expect(after.status_at < deletedAt, 'Stufen-Zeitpunkt aus dem Snapshot, nicht «jetzt»').toBe(true);

  // Aufräumen (die Suite teilt eine DB).
  await page.evaluate((x) => fetch(`/ideen/${x}`, { method: 'DELETE' }), id);
});
