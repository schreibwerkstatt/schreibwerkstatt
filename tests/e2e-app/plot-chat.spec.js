// Plot-Chat gegen die ECHTE App: Vorschläge einzeln übernehmen.
//
// Der KI-Lauf selbst ist nicht Gegenstand (Werkzeug-Logik: tests/unit/plot-chat-
// tools.test.mjs, Job: tests/unit/plot-chat-job.test.js). Hier zählt, was nur die
// gebootete App zeigt: die Vorschlagskarte im Panel, das Übernehmen über die
// echten /plot-Routen (Beat/Akt erscheint im Board), das Undo der Board-Historie
// und die Blockade eines Beats, dessen neuer Akt noch nicht übernommen ist.
// Die Assistant-Nachricht wird in den Karten-State gelegt; nur der Status-PATCH
// (der eine echte chat_messages-Zeile bräuchte) ist geroutet.

const { test, expect } = require('./_helpers/warm-app');
const { attachConsoleGuard } = require('../e2e/_helpers/console-guard.js');
const { bootApp, selectSeededBook } = require('./_helpers/app.js');

const BOARD = '#partial-plot-board-flat';
const ACT_NAME = 'Chat-Test-Akt';

async function openPlot(page) {
  await page.evaluate(() => window.__app.togglePlotCard());
  await expect(page.locator('.card--plot')).toBeVisible();
  // Board geladen: Leer-Zustand-Button oder Akt-anlegen-Button sichtbar.
  await expect(page.locator(`.card--plot .card-empty .card-empty-cta, ${BOARD} .plot-add-act-btn`)
    .filter({ visible: true }).first()).toBeVisible();
}

async function addAct(page, name) {
  const input = page.locator(`${BOARD} .plot-new-act-input`);
  if (!(await input.isVisible())) {
    const emptyBtn = page.locator('.card--plot .card-empty .card-empty-cta');
    if (await emptyBtn.isVisible()) await emptyBtn.click();
    else await page.locator(`${BOARD} .plot-add-act-btn`).first().click();
  }
  await input.fill(name);
  await input.press('Enter');
  await expect(page.locator(`${BOARD} .plot-column-title`, { hasText: name })).toBeVisible();
}

const plotData = (page, fn, arg) => page.evaluate(([src, a]) => {
  const data = window.Alpine.$data(document.querySelector('.card--plot'));
  return new Function('d', 'a', src)(data, a);
}, [fn, arg]);

test('Plot-Chat: Vorschläge einzeln übernehmen, Undo, Akt-Bezug blockiert bis übernommen', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  await selectSeededBook(page);
  await openPlot(page);
  await addAct(page, ACT_NAME);
  const actId = await plotData(page, 'return d.acts.find(x => x.name === a).id;', ACT_NAME);

  // Status-PATCH: Echo mit applied_at/applied_id bzw. status (keine DB-Nachricht nötig).
  await page.route('**/plot/chat-proposal', async (route) => {
    const body = route.request().postDataJSON();
    const proposal = body.action === 'applied'
      ? { applied_at: new Date().toISOString(), applied_id: body.applied_id }
      : (body.action === 'discarded' ? { status: 'discarded' } : {});
    await route.fulfill({ json: { proposal } });
  });

  // Chat-Karte öffnen (Toggle am Ende der Kopf-Aktionen der Plot-Karte).
  await page.locator('.card--plot .card-actions button[aria-pressed]:has(use[href="/icons.svg#message-square"])').click();
  await expect(page.locator('#plot-chat-card')).toBeVisible();
  await expect(page.locator('#plot-chat-card .plot-chat-input')).toBeVisible();
  // Das Öffnen legt asynchron eine Session an und leert dabei den Verlauf — erst
  // danach die Nachricht einspielen, sonst überschreibt der Reset sie.
  await page.waitForFunction(() => window.Alpine.$data(document.querySelector('.card--plot')).plotChatSessionId != null);

  await plotData(page, `
    d.plotChatMessages = [{
      id: 987654, role: 'assistant', content: 'Drei Vorschläge.',
      context_info: { mode: 'plot', tool_calls: [
        { name: 'get_plot_board', ok: true, iter: 1, input: { act_id: a }, view: { subject: [{ t: 'ref', k: 'act', id: String(a), v: 'Akt Test' }], result: null } },
        { name: 'final_answer', ok: true, iter: 2 },
      ], proposals: [
        { type: 'beat_create', ref: 1, act_id: a, thread_id: null, fields: { titel: 'Chat-Beat Eins' }, labels: { act: 'x' }, begruendung: 'Auftakt' },
        { type: 'beat_create', ref: 2, act_ref: 3, thread_id: null, fields: { titel: 'Chat-Beat im neuen Akt' }, labels: { act: 'Neuer Akt' } },
        { type: 'act_create', ref: 3, name: 'Chat-Akt Neu', thread_id: null, labels: {} },
      ] },
    }];`, actId);

  const cards = page.locator('#plot-chat-card .chat-vorschlag');
  await expect(cards).toHaveCount(3);

  // Werkzeug-Verlauf: dasselbe Fragment wie im Buch-Chat (chat-tool-log).
  const log = page.locator('#plot-chat-card .chat-tool-log');
  await expect(log.locator('.collapsible-toggle')).toHaveText('Werkzeug-Verlauf (1)');
  await log.locator('.collapsible-toggle').click();
  await expect(log.locator('.chat-tool-log-row')).toHaveText(/Plot-Board gelesen\s*Akt Akt Test/);
  const applyBtn = (i) => cards.nth(i).locator('.chat-vorschlag-actions button').first();

  // ── Neuer Beat: übernehmen → im Board, Karte „Übernommen" ────────────────
  await applyBtn(0).click();
  await expect(page.locator(`${BOARD} .plot-beat`, { hasText: 'Chat-Beat Eins' })).toBeVisible();
  await expect(cards.nth(0).locator('.chat-vorschlag-label')).toHaveText('Übernommen');

  // ── Undo der Board-Historie nimmt die Übernahme zurück → wieder übernehmbar ─
  await page.locator('.card--plot .card-actions button').first().click();
  await expect(page.locator(`${BOARD} .plot-beat`, { hasText: 'Chat-Beat Eins' })).toHaveCount(0);
  await expect(applyBtn(0)).toHaveAttribute('aria-label', 'Erneut übernehmen');

  // ── Beat mit act_ref: blockiert, bis der neue Akt übernommen ist ──────────
  await expect(applyBtn(1)).toBeDisabled();
  await applyBtn(2).click();
  await expect(page.locator(`${BOARD} .plot-column-title`, { hasText: 'Chat-Akt Neu' })).toBeVisible();
  await expect(applyBtn(1)).toBeEnabled();
  // Ein Filter, der den neuen Beat verbirgt, bleibt beim Übernehmen stehen; die
  // Karte sagt es, und erst «Im Board zeigen» räumt ihn ab.
  await plotData(page, "d.plotFilters = { ...d.plotFilters, text: 'kein-treffer-xyz' };");
  await applyBtn(1).click();
  const newCol = page.locator(`${BOARD} .plot-column`, { has: page.locator('.plot-column-title', { hasText: 'Chat-Akt Neu' }) });
  await expect(cards.nth(1).locator('.chat-vorschlag-label')).toHaveText('Übernommen');
  await expect(cards.nth(1).locator('.chat-vorschlag-note')).toContainText('ausgeblendet');
  expect(await plotData(page, 'return d.plotFilters.text;')).toBe('kein-treffer-xyz');
  await cards.nth(1).getByRole('button', { name: 'Im Board zeigen' }).click();
  await expect(newCol.locator('.plot-beat', { hasText: 'Chat-Beat im neuen Akt' })).toBeVisible();
  expect(await plotData(page, 'return d.plotFilters.text;')).toBe('');
  await expect(cards.nth(1).locator('.chat-vorschlag-note')).toHaveCount(0);

  // Offener Entwurf: der echte Klick auf Übernehmen speichert ihn (zusammen mit
  // click.outside genau einmal) und übernimmt danach.
  const beatId = await plotData(page, "return d.beats.find(b => b.titel === 'Chat-Beat im neuen Akt').id;");
  await plotData(page, `d.plotChatMessages = [...d.plotChatMessages, { id: 987655, role: 'assistant', content: 'Noch einer.', context_info: { mode: 'plot', proposals: [
    { type: 'beat_create', ref: 1, act_id: a, thread_id: null, fields: { titel: 'Chat-Beat Zwei' }, labels: { act: 'x' } }] } }];`, actId);
  await plotData(page, 'return d.startEditBeat(d.beats.find(b => b.id === a));', beatId);
  await plotData(page, "d.beatDraft.beschreibung = 'Entwurf bleibt';");
  let patches = 0;
  page.on('request', (r) => { if (r.method() === 'PATCH' && r.url().endsWith(`/plot/beats/${beatId}`)) patches += 1; });
  await applyBtn(3).click();
  await expect(cards.nth(3).locator('.chat-vorschlag-label')).toHaveText('Übernommen');
  await expect(page.locator(`${BOARD} .plot-beat`, { hasText: 'Chat-Beat Zwei' })).toBeVisible();
  expect(await plotData(page, 'return d.beats.find(b => b.id === a).beschreibung;', beatId)).toBe('Entwurf bleibt');
  expect(patches).toBe(1);

  // Persistiert: nach Board-Reload stehen Akt + Beat weiter da.
  await plotData(page, 'return d.loadBoard();');
  await expect(newCol.locator('.plot-beat', { hasText: 'Chat-Beat im neuen Akt' })).toBeVisible();

  expect(guard.unmatched().map((f) => `[${f.channel}] ${f.text}`)).toEqual([]);
});

test('Plot-Chat: Senden-Knopf wird im Lauf zum Stopp-Knopf und bricht den Job der Session ab', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  await selectSeededBook(page);
  await openPlot(page);
  await page.locator('.card--plot .card-actions button[aria-pressed]:has(use[href="/icons.svg#message-square"])').click();
  await page.waitForFunction(() => window.Alpine.$data(document.querySelector('.card--plot')).plotChatSessionId != null);

  const sendBtn = page.locator('#plot-chat-card .chat-send-btn');
  const stopIcon = sendBtn.locator('use[href$="#square"]');
  await expect(sendBtn.locator('use[href$="#arrow-up"]')).toBeVisible();
  await expect(stopIcon).toBeHidden();
  // Kein zweiter Abbrechen-Knopf im Kartenkopf.
  await expect(page.locator('#plot-chat-card .card-actions use[href$="#square"]')).toHaveCount(0);

  // Lauf simulieren: Karte „lädt" für die offene Session; /jobs/active liefert die Job-ID.
  const sid = await plotData(page, 'd.plotChatLoading = true; d.plotChatRunningSessionId = d.plotChatSessionId; return d.plotChatSessionId;');
  await page.route(`**/jobs/active?type=plot-chat&book_id=${sid}`, (r) => r.fulfill({ json: { jobId: 'job-plot-x' } }));
  const del = page.waitForRequest((r) => r.method() === 'DELETE' && r.url().endsWith('/jobs/job-plot-x'));
  await page.route('**/jobs/job-plot-x', (r) => r.fulfill({ json: { ok: true } }));

  await expect(stopIcon).toBeVisible();
  await expect(sendBtn).toBeEnabled();
  await sendBtn.click();
  await del;

  await plotData(page, 'd.plotChatLoading = false; d.plotChatRunningSessionId = null;');
  expect(guard.unmatched().map((f) => `[${f.channel}] ${f.text}`)).toEqual([]);
});

test('Plot-Chat: Beat-Beziehung — blockiert bis der neue Beat übernommen ist, Kante im Board, Undo entfernt sie', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  await selectSeededBook(page);
  await openPlot(page);
  await addAct(page, 'Beziehungs-Akt');
  const actId = await plotData(page, 'return d.acts.find(x => x.name === a).id;', 'Beziehungs-Akt');
  const setupId = await plotData(page, `return fetch('/plot/beats', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ book_id: Alpine.store('nav').selectedBookId, act_id: a, titel: 'Das Gewehr an der Wand' }) })
    .then(r => r.json()).then(b => { d.beats = [...d.beats, b]; d._memos = {}; return b.id; });`, actId);

  await page.route('**/plot/chat-proposal', async (route) => {
    const body = route.request().postDataJSON();
    await route.fulfill({ json: { proposal: body.action === 'applied' ? { applied_at: new Date().toISOString(), applied_id: body.applied_id } : {} } });
  });
  await page.locator('.card--plot .card-actions button[aria-pressed]:has(use[href="/icons.svg#message-square"])').click();
  await page.waitForFunction(() => window.Alpine.$data(document.querySelector('.card--plot')).plotChatSessionId != null);
  await plotData(page, `
    d.plotChatMessages = [{ id: 987655, role: 'assistant', content: 'Setup braucht Payoff.', context_info: { mode: 'plot', proposals: [
      { type: 'beat_create', ref: 1, act_id: a.act, thread_id: null, fields: { titel: 'Der Schuss' }, labels: { act: 'Beziehungs-Akt' } },
      { type: 'relation_create', ref: 2, from_beat_id: a.setup, to_beat_ref: 1, typ: 'bereitet-vor', labels: { from: 'Das Gewehr an der Wand', to: 'Der Schuss' }, begruendung: 'Tschechow' },
    ] } }];`, { act: actId, setup: setupId });

  const cards = page.locator('#plot-chat-card .chat-vorschlag');
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(1).locator('.chat-vorschlag-title')).toHaveText('«Das Gewehr an der Wand» bereitet vor «Der Schuss»');
  const applyBtn = (i) => cards.nth(i).locator('.chat-vorschlag-actions button').first();
  await expect(applyBtn(1)).toBeDisabled();

  await applyBtn(0).click();
  await expect(page.locator(`${BOARD} .plot-beat`, { hasText: 'Der Schuss' })).toBeVisible();
  await expect(applyBtn(1)).toBeEnabled();
  await applyBtn(1).click();
  const setupCard = page.locator(`${BOARD} .plot-beat`, { hasText: 'Das Gewehr an der Wand' });
  await expect(setupCard.locator('.plot-beat-rel')).toContainText('Der Schuss');
  await expect(cards.nth(1).locator('.chat-vorschlag-label')).toHaveText('Übernommen');

  // Undo nimmt die Kante zurück (create-relation), der Vorschlag ist wieder übernehmbar.
  await page.locator('.card--plot .card-actions button').first().click();
  await expect(setupCard.locator('.plot-beat-rel')).toHaveCount(0);
  await expect(applyBtn(1)).toHaveAttribute('aria-label', 'Erneut übernehmen');
  expect(await plotData(page, 'return fetch(`/plot?book_id=${Alpine.store("nav").selectedBookId}`).then(r => r.json()).then(b => b.relations.length);')).toBe(0);

  expect(guard.unmatched().map((f) => `[${f.channel}] ${f.text}`)).toEqual([]);
});

test('Plot-Chat: Prüfpunkt als Idee — eigene Karte neben den Board-Vorschlägen, Erfassen über POST /ideen am Buch', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  await selectSeededBook(page);
  await openPlot(page);
  await addAct(page, 'Ideen-Akt');
  const actId = await plotData(page, 'return d.acts.find(x => x.name === a).id;', 'Ideen-Akt');

  const posted = [];
  await page.route('**/ideen', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    posted.push(route.request().postDataJSON());
    await route.fulfill({ json: { id: 4711, book_id: 1, page_id: null, chapter_id: null, content: 'x', status: 'offen' } });
  });
  const patched = [];
  await page.route('**/ideen/chat-proposal', async (route) => {
    const body = route.request().postDataJSON();
    patched.push(body);
    await route.fulfill({ json: { proposal: body.action === 'applied' ? { applied_at: new Date().toISOString(), applied_id: body.applied_id } : {} } });
  });
  await page.locator('.card--plot .card-actions button[aria-pressed]:has(use[href="/icons.svg#message-square"])').click();
  await page.waitForFunction(() => window.Alpine.$data(document.querySelector('.card--plot')).plotChatSessionId != null);
  await plotData(page, `
    d.plotChatMessages = [{ id: 987656, role: 'assistant', content: 'Tat 2006.', context_info: { mode: 'plot', proposals: [
      { type: 'beat_create', ref: 1, act_id: a, thread_id: null, fields: { titel: 'Die Frist ist um' }, labels: { act: 'Ideen-Akt' } },
      { type: 'idee_create', ref: 2, fields: { content: 'Scheidungsfrist 2004 prüfen' }, labels: {}, begruendung: 'Datum trägt den Plot' },
    ] } }];`, actId);

  const boardCards = page.locator('#plot-chat-card .plot-chat-proposals .chat-vorschlag');
  await expect(boardCards).toHaveCount(1);
  const idee = page.locator('#plot-chat-card .chat-idee-vorschlaege .chat-vorschlag');
  await expect(idee).toHaveCount(1);
  await expect(idee.locator('.chat-idee-text')).toHaveText('Scheidungsfrist 2004 prüfen');
  await expect(idee.locator('.chat-idee-anchor')).toHaveText('Idee am Buch (ohne Ort)');

  await idee.locator('.chat-vorschlag-actions button').first().click();
  await expect(idee.locator('.chat-vorschlag-label')).toHaveText('✓ Als Idee festgehalten');
  expect(posted).toHaveLength(1);
  expect(posted[0].content).toBe('Scheidungsfrist 2004 prüfen');
  expect(posted[0].page_id ?? null).toBeNull();
  expect(posted[0].chapter_id ?? null).toBeNull();
  // Status über die Ideen-Route mit dem Index in derselben proposals-Liste.
  expect(patched.filter(b => b.action === 'applied').map(b => b.index)).toEqual([1]);

  expect(guard.unmatched().map((f) => `[${f.channel}] ${f.text}`)).toEqual([]);
});

test('Plot-Chat: Idee mit neuem Beat verknüpfen und Frage an den Recherche-Chat übergeben', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  await openPlot(page);
  await addAct(page, 'Link-Akt');
  const actId = await plotData(page, 'return d.acts.find(x => x.name === a).id;', 'Link-Akt');
  const ideeId = await plotData(page, `return fetch('/ideen', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ book_id: Alpine.store('nav').selectedBookId, content: 'Brief taucht wieder auf' }) }).then(r => r.json()).then(i => i.id);`);
  expect(ideeId).toBeTruthy();

  await page.route('**/plot/chat-proposal', async (route) => {
    const body = route.request().postDataJSON();
    await route.fulfill({ json: { proposal: body.action === 'applied' ? { applied_at: new Date().toISOString(), applied_id: body.applied_id } : {} } });
  });
  await page.evaluate(() => {
    window.__askEvents = [];
    window.addEventListener('research-chat:ask', (e) => { window.__askEvents.push(e.detail); e.stopImmediatePropagation(); }, true);
    window.Alpine.store('config').researchChatEnabled = true;
  });
  await page.locator('.card--plot .card-actions button[aria-pressed]:has(use[href="/icons.svg#message-square"])').click();
  await page.waitForFunction(() => window.Alpine.$data(document.querySelector('.card--plot')).plotChatSessionId != null);
  await plotData(page, `
    d.plotChatMessages = [{ id: 987657, role: 'assistant', content: 'Der Brief trägt.', context_info: { mode: 'plot',
      recherche_hinweis: true, recherche_frage: 'Wie lange lief ein Brief 1995?', proposals: [
      { type: 'beat_create', ref: 1, act_id: a.act, thread_id: null, fields: { titel: 'Der Brief kommt an' }, labels: { act: 'Link-Akt' } },
      { type: 'link_create', ref: 2, idee_id: a.idee, target_kind: 'beat', target_ref: 1, labels: { idee: 'Brief taucht wieder auf', target: 'Der Brief kommt an' } },
    ] } }];`, { act: actId, idee: ideeId });

  const cards = page.locator('#plot-chat-card .plot-chat-proposals .chat-vorschlag');
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(1).locator('.chat-vorschlag-title')).toHaveText('Brief taucht wieder auf');
  await expect(cards.nth(1).locator('.chat-vorschlag-meta')).toContainText('Der Brief kommt an');
  const applyBtn = (i) => cards.nth(i).locator('.chat-vorschlag-actions button').first();
  await expect(applyBtn(1)).toBeDisabled();
  await applyBtn(0).click();
  await expect(applyBtn(1)).toBeEnabled();
  await applyBtn(1).click();
  await expect(cards.nth(1).locator('.chat-vorschlag-label')).toHaveText('Übernommen');
  const beatId = await plotData(page, "return d.beats.find(b => b.titel === 'Der Brief kommt an').id;");
  await expect.poll(() => plotData(page, 'return (d.ideaBacklinks?.[a] || []).length;', beatId)).toBe(1);

  await page.locator('#plot-chat-card .book-chat-research-hint button').click();
  expect(await page.evaluate(() => window.__askEvents)).toEqual([{ question: 'Wie lange lief ein Brief 1995?', bookId: Number(bookId) }]);

  await plotData(page, "return fetch('/ideen/' + a, { method: 'DELETE' }).then(r => r.ok);", ideeId);
  expect(guard.unmatched().map((f) => `[${f.channel}] ${f.text}`)).toEqual([]);
});
