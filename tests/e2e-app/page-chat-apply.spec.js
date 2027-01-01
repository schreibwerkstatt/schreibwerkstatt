// Seiten-Chat gegen die ECHTE App: Senden → Vorschlag → Übernehmen /
// Rückgängig, Inline-Marken der Leseansicht, Titelvariante, und der
// Notebook-Edit-Modus (Übernahme landet im Live-Editor statt per Server-Write).
//
// Mock-AI auf Netzebene: POST /jobs/chat, das Job-Polling und das Nachladen der
// Session (GET /chat/session/:id) sind per `page.route` gestubbt — der Job-
// Worker bräuchte sonst einen echten Provider. Alles andere (Session anlegen,
// Seite laden/speichern, Rename) läuft gegen den echten Server. Die Vorschlags-
// PATCHes werden abgefangen und protokolliert (die Nachrichten-IDs der
// gemockten Antwort existieren serverseitig nicht).
//
// Eigene Wegwerf-Seite statt der Seed-Seiten: andere Specs zählen den Seed.

const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const PAGE_HTML = '<p>Der Hund bellt laut im Hof. Die Katze schläft am Ofen.</p>';
const VIEW_SEL = '#editor-card .page-content-view:not(.page-content-view--editing)';
const EDIT_SEL = '#editor-card .page-content-view--editing';

async function createPage(page) {
  return page.evaluate(async (html) => {
    const nav = window.Alpine.store('nav');
    const first = nav.pages[0];
    const r = await fetch('/content/pages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book_id: nav.selectedBookId, chapter_id: first.chapter_id || undefined, name: 'E2E Seiten-Chat', html }),
    });
    if (!r.ok) throw new Error('createPage ' + r.status);
    const created = await r.json();
    const p = { ...created, chapterName: first.chapterName };
    nav.pages = [...nav.pages, p];
    await window.__app.selectPage(p);
    return created.id;
  }, PAGE_HTML);
}

async function deletePage(page, id) {
  await page.evaluate(async (pid) => { await fetch('/content/pages/' + pid, { method: 'DELETE' }); }, id);
}

async function serverHtml(page, id) {
  return page.evaluate(async (pid) => {
    const r = await fetch('/content/pages/' + pid, { cache: 'no-store' });
    return (await r.json()).html || '';
  }, id);
}

// Netz-Mocks für genau EINEN Chat-Turn. Liefert das PATCH-Protokoll.
// `contextInfo` ersetzt das context_info der Antwort (Ideen-Vorschläge),
// `vorschlaege` die Änderungsvorschläge. `msgId` ist die ID der Assistenten-
// Nachricht: Ideen-Vorschläge tragen `msg:<id>:<index>` als Herkunfts-Schlüssel,
// und derselbe Schlüssel legt im selben Buch keine zweite Idee an — Tests, die
// Ideen erfassen, brauchen darum je eine eigene ID.
const DEFAULT_VORSCHLAEGE = [{ original: 'bellt laut', ersatz: 'bellt leise', begruendung: 'ruhiger' }];
async function mockChatTurn(page, pageId, contextInfo = { titel_varianten: ['Hofgeflüster', 'Stille im Hof'] }, vorschlaege = DEFAULT_VORSCHLAEGE, msgId = 900002) {
  const patches = [];
  let answered = false;
  await page.route('**/jobs/chat', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    answered = true;
    await route.fulfill({ json: { jobId: 'e2e-page-chat-job' } });
  });
  await page.route('**/jobs/e2e-page-chat-job', (route) => route.fulfill({
    json: { id: 'e2e-page-chat-job', type: 'chat', status: 'done', progress: 100, result: { assistant_message_id: msgId } },
  }));
  await page.route(/\/chat\/session\/\d+$/, async (route) => {
    if (route.request().method() !== 'GET' || !answered) return route.continue();
    const sid = Number(route.request().url().split('/').pop());
    await route.fulfill({
      json: {
        id: sid, kind: 'page', page_id: pageId, title: null,
        messages: [
          { id: msgId - 1, role: 'user', content: 'Mach es leiser', vorschlaege: [], context_info: null },
          {
            id: msgId, role: 'assistant', content: 'Hier ein Vorschlag.',
            vorschlaege,
            context_info: typeof contextInfo === 'function' ? contextInfo() : contextInfo,
          },
        ],
      },
    });
  });
  await page.route('**/ideen/chat-proposal', async (route) => {
    const body = route.request().postDataJSON();
    patches.push({ url: route.request().url(), body });
    await route.fulfill({ json: { proposal: body.action === 'applied' ? { applied_at: '2026-01-01T00:00:00.000Z', applied_id: body.applied_id } : body.action === 'discarded' ? { status: 'discarded' } : {} } });
  });
  await page.route('**/chat/message/*/vorschlag/*/*', async (route) => {
    patches.push({ url: route.request().url(), body: route.request().postDataJSON() });
    await route.fulfill({ json: { ok: true } });
  });
  return patches;
}

async function openChatAndSend(page, count = 1) {
  await page.evaluate(() => window.__app.toggleChatCard());
  await expect(page.locator('#chat-card')).toBeVisible();
  await page.waitForFunction(() => !!window.Alpine.$data(document.getElementById('chat-card')).chatSessionId);
  await page.locator('#chat-card .chat-input').fill('Mach es leiser');
  await page.locator('#chat-card .chat-send-btn').click();
  await expect(page.locator('#chat-card .chat-vorschlaege:not(.chat-idee-vorschlaege) .chat-vorschlag')).toHaveCount(count);
}

test('Seiten-Chat (Leseansicht): Übernehmen speichert, Marke verschwindet, Rückgängig nimmt zurück, Titel übernehmen', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const pageId = await createPage(page);
  try {
    await page.waitForFunction(() => window.__app.showEditorCard && (window.__app.originalHtml || '').includes('bellt laut'));
    const patches = await mockChatTurn(page, pageId);
    await openChatAndSend(page);

    // Wort-Diff statt zweier Blöcke.
    const card = page.locator('#chat-card .chat-vorschlag');
    await expect(card.locator('.diff-del')).toHaveText('laut');
    await expect(card.locator('.diff-add')).toHaveText('leise');
    // Inline-Marke in der Leseansicht (über Alpine.store('pageChat')).
    await expect(page.locator(`${VIEW_SEL} .chat-mark`)).toHaveCount(1);

    // Übernehmen → Server-Write, Marke weg, applied persistiert.
    await card.locator('.chat-vorschlag-actions button:visible').first().click();
    await expect.poll(() => serverHtml(page, pageId)).toContain('bellt leise');
    await expect(page.locator(`${VIEW_SEL} .chat-mark`)).toHaveCount(0);
    await expect(card).toHaveClass(/chat-vorschlag--applied/);
    expect(patches.some(p => /\/vorschlag\/0\/applied$/.test(p.url) && p.body?.applied === true)).toBe(true);

    // Rückgängig → Originaltext zurück, applied:false persistiert.
    await card.locator('.chat-vorschlag-actions button:visible').first().click();
    await expect.poll(() => serverHtml(page, pageId)).toContain('bellt laut');
    await expect(card).not.toHaveClass(/chat-vorschlag--applied/);
    expect(patches.some(p => /\/vorschlag\/0\/applied$/.test(p.url) && p.body?.applied === false)).toBe(true);

    // Titelvariante übernehmen → Seitentitel über die Rename-Route.
    const titel = page.locator('#chat-card .chat-titel-item').first();
    await expect(titel.locator('.chat-titel-text')).toHaveText('Hofgeflüster');
    await titel.locator('.chat-vorschlag-actions button').first().click();
    await page.waitForFunction(() => window.__app.currentPage?.name === 'Hofgeflüster');
  } finally {
    await deletePage(page, pageId);
  }
});

// Ersatz vor dem Übernehmen bearbeiten: der eigene Text landet im Abschnitt und
// im PATCH, Rückgängig findet ihn wieder.
test('Seiten-Chat: Ersatz bearbeiten, dann übernehmen und rückgängig machen', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const pageId = await createPage(page);
  try {
    await page.waitForFunction(() => window.__app.showEditorCard && (window.__app.originalHtml || '').includes('bellt laut'));
    const patches = await mockChatTurn(page, pageId);
    await openChatAndSend(page);
    const card = page.locator('#chat-card .chat-vorschlag');
    const actions = card.locator('.chat-vorschlag-actions button:visible');

    await actions.nth(1).click(); // Bearbeiten
    const field = card.locator('textarea.chat-vorschlag-edit');
    await expect(field).toHaveValue('bellt leise');
    await field.fill('knurrt leise');
    await actions.first().click(); // Übernehmen
    await expect.poll(() => serverHtml(page, pageId)).toContain('knurrt leise');
    await expect(card).toHaveClass(/chat-vorschlag--applied/);
    await expect(field).toHaveCount(0);
    expect(patches.some(p => /\/vorschlag\/0\/applied$/.test(p.url) && p.body?.ersatz === 'knurrt leise')).toBe(true);

    await actions.first().click(); // Rückgängig
    await expect.poll(() => serverHtml(page, pageId)).toContain('bellt laut');
  } finally {
    await deletePage(page, pageId);
  }
});

// Das Textfeld gehört zum offenen Vorschlag: Übernehmen eines unveränderten
// Entwurfs schliesst es (nach Rückgängig geht es nicht ungefragt wieder auf),
// Verwerfen ebenso (der Bearbeiten-Knopf ist dann weg, es liesse sich nicht
// mehr schliessen).
test('Seiten-Chat: Textfeld schliesst nach Übernehmen und beim Verwerfen', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const pageId = await createPage(page);
  try {
    await page.waitForFunction(() => window.__app.showEditorCard && (window.__app.originalHtml || '').includes('bellt laut'));
    await mockChatTurn(page, pageId);
    await openChatAndSend(page);
    const card = page.locator('#chat-card .chat-vorschlag');
    const field = card.locator('textarea.chat-vorschlag-edit');
    const btn = (name) => card.locator('.chat-vorschlag-actions').getByRole('button', { name, exact: true });

    await btn(/^(Bearbeiten|Edit)$/).click();
    await expect(field).toBeVisible();
    await btn(/^(Übernehmen|Apply)$/).click(); // unverändert übernehmen
    await expect(card).toHaveClass(/chat-vorschlag--applied/);
    await btn(/^(Rückgängig|Undo)$/).click();
    await expect.poll(() => serverHtml(page, pageId)).toContain('bellt laut');
    await expect(card).not.toHaveClass(/chat-vorschlag--applied/);
    await expect(field).toHaveCount(0);

    await btn(/^(Bearbeiten|Edit)$/).click();
    await expect(field).toBeVisible();
    await btn(/^(Verwerfen|Discard)$/).click();
    await expect(field).toHaveCount(0);
    await expect(card.locator('.chat-vorschlag-diff')).toBeVisible();
  } finally {
    await deletePage(page, pageId);
  }
});

// Neuer Text trägt «Ergänzung» und bleibt beim Sammelknopf «Nur Korrekturen» offen.
test('Seiten-Chat: Ergänzung mit eigenem Badge, «Nur Korrekturen» lässt sie aus', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const pageId = await createPage(page);
  try {
    await page.waitForFunction(() => window.__app.showEditorCard && (window.__app.originalHtml || '').includes('bellt laut'));
    await mockChatTurn(page, pageId, null, [
      { original: 'bellt laut', ersatz: 'bellt leise', begruendung: 'Fehler', typ: 'korrektur' },
      { original: 'Die Katze', ersatz: 'Niemand hörte hin. Die Katze', begruendung: 'Neuer Satz', typ: 'ergaenzung' },
    ]);
    await openChatAndSend(page, 2);
    const cards = page.locator('#chat-card .chat-vorschlag');
    await expect(cards.nth(1).locator('.badge')).toHaveText(/^(Ergänzung|Addition)$/);

    await page.locator('#chat-card .chat-vorschlaege-actions button:visible').first().click();
    await expect.poll(() => serverHtml(page, pageId)).toContain('bellt leise');
    expect(await serverHtml(page, pageId)).not.toContain('Niemand hörte hin');
    await expect(cards.nth(0)).toHaveClass(/chat-vorschlag--applied/);
    await expect(cards.nth(1)).not.toHaveClass(/chat-vorschlag--applied/);

    // Ergänzung: «Anpassen» als Textknopf statt Stift, das Feld wächst mit dem Text.
    await expect(cards.nth(1).getByRole('button', { name: /^(Bearbeiten|Edit)$/ })).toHaveCount(0);
    await cards.nth(1).getByRole('button', { name: /^(Anpassen|Adapt)$/ }).click();
    const field = cards.nth(1).locator('textarea.chat-vorschlag-edit');
    await expect(field).toBeFocused();
    const h = (await field.boundingBox()).height;
    await field.fill('Niemand hörte hin, auch nicht der Nachbar am Zaun. '.repeat(8) + 'Die Katze');
    await expect.poll(async () => (await field.boundingBox()).height).toBeGreaterThan(h);
  } finally {
    await deletePage(page, pageId);
  }
});

// Ersatz mit *kursiv* und Leerzeile: echtes <em> und zwei Absätze statt Sternchen
// und verklebter Sätze (utils/html-replace-rich.js); Rückgängig über die Karte gesperrt.
test('Seiten-Chat: Übernehmen mit Hervorhebung und Absatzteilung', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const pageId = await createPage(page);
  try {
    await page.waitForFunction(() => window.__app.showEditorCard && (window.__app.originalHtml || '').includes('bellt laut'));
    await mockChatTurn(page, pageId, null, [{
      original: 'Der Hund bellt laut im Hof. Die Katze',
      ersatz: 'Der Hund bellt *leise* im Hof.\n\nDie Katze',
      begruendung: 'Absatz', typ: 'stil',
    }]);
    await openChatAndSend(page);
    const card = page.locator('#chat-card .chat-vorschlag');
    await expect(card.locator('.badge')).toHaveText(/Stil|Style/);

    await card.locator('.chat-vorschlag-actions button:visible').first().click();
    await expect.poll(() => serverHtml(page, pageId)).toContain('<em>leise</em>');
    const html = await serverHtml(page, pageId);
    expect(html).not.toContain('*');
    expect((html.match(/<p\b/g) || []).length).toBe(2);
    expect(html).toMatch(/im Hof\.<\/p><p[^>]*>Die Katze/);
    await expect(card).toHaveClass(/chat-vorschlag--applied/);
    await expect(card.locator('.chat-vorschlag-actions button:visible').first()).toBeDisabled();
  } finally {
    await deletePage(page, pageId);
  }
});

test('Seiten-Chat (Notebook-Edit-Modus): Übernehmen ersetzt im Live-Editor, Autosave-Pfad speichert', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const pageId = await createPage(page);
  try {
    await page.waitForFunction(() => window.__app.showEditorCard && (window.__app.originalHtml || '').includes('bellt laut'));
    await page.evaluate(() => window.__app.startEdit());
    await page.waitForSelector(EDIT_SEL);
    await mockChatTurn(page, pageId);
    await openChatAndSend(page);

    await page.locator('#chat-card .chat-vorschlag .chat-vorschlag-actions button:visible').first().click();
    // Im Editor ersetzt, Session dirty — kein Server-Write daneben, der vom
    // nächsten Autosave überschrieben würde.
    await expect(page.locator(EDIT_SEL)).toContainText('bellt leise');
    expect(await page.evaluate(() => window.__app.editDirty)).toBe(true);
    expect(await serverHtml(page, pageId)).toContain('bellt laut');

    await page.evaluate(() => window.__app.quickSave());
    await expect.poll(() => serverHtml(page, pageId)).toContain('bellt leise');
    await page.evaluate(() => window.__app.cancelEdit());
  } finally {
    await deletePage(page, pageId);
  }
});

test('Seiten-Chat: Ideen-Vorschlag bearbeiten und als Idee am Abschnitt erfassen', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const pageId = await createPage(page);
  try {
    await page.waitForFunction(() => window.__app.showEditorCard && (window.__app.originalHtml || '').includes('bellt laut'));
    const patches = await mockChatTurn(page, pageId, () => ({
      proposals: [{
        type: 'idee_create', fields: { content: 'Hund: hier laut, in Kapitel 2 stumm — klären', page_id: pageId },
        begruendung: 'Widerspruch', labels: { anchor: 'E2E Seiten-Chat', anchor_kind: 'page' },
      }],
    }));
    await openChatAndSend(page);

    const idee = page.locator('#chat-card .chat-idee-vorschlaege .chat-vorschlag');
    await expect(idee).toHaveCount(1);
    await expect(idee.locator('.chat-idee-text')).toHaveText('Hund: hier laut, in Kapitel 2 stumm — klären');
    await expect(idee.locator('.chat-idee-anchor .entity-ref')).toContainText('E2E Seiten-Chat');

    // Bearbeiten → Text ändern → Erfassen legt die Idee mit dem geänderten Text an.
    await idee.getByRole('button', { name: /Bearbeiten|Edit/ }).click();
    await idee.locator('textarea.chat-vorschlag-edit').fill('Hund: laut oder stumm? Kapitel 2 prüfen');
    await idee.getByRole('button', { name: /Als Idee festhalten|Save as idea/ }).click();
    await expect(idee).toHaveClass(/chat-vorschlag--applied/);
    const ideen = await page.evaluate(async (pid) => (await (await fetch('/ideen?page_id=' + pid)).json()), pageId);
    expect(ideen.map(i => i.content)).toEqual(['Hund: laut oder stumm? Kapitel 2 prüfen']);
    // Vor dem Schreiben reserviert (claim), danach als übernommen bestätigt.
    const applied = patches.find(p => /\/ideen\/chat-proposal$/.test(p.url) && p.body?.action !== 'claim');
    expect(applied?.body).toMatchObject({ message_id: 900002, index: 0, action: 'applied', applied_id: ideen[0].id });
    expect(await page.evaluate((pid) => window.Alpine.store('badges').ideenCounts[pid], pageId)).toBe(1);
  } finally {
    // Die erfasste Idee wieder entfernen: ihr Herkunfts-Schlüssel sperrte sonst
    // jeden späteren Test mit derselben Nachrichten-ID als Dublette.
    const left = await page.evaluate(async (pid) => (await (await fetch('/ideen?page_id=' + pid)).json()), pageId);
    for (const i of left) await page.evaluate(async (id) => { await fetch('/ideen/' + id, { method: 'DELETE' }); }, i.id);
    await deletePage(page, pageId);
  }
});

test('Seiten-Chat: «erledigt» mit Beleg übernehmen setzt die Stufe der Idee', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const pageId = await createPage(page);
  try {
    await page.waitForFunction(() => window.__app.showEditorCard && (window.__app.originalHtml || '').includes('bellt laut'));
    const ideeId = await page.evaluate(async (pid) => {
      const r = await fetch('/ideen', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ book_id: window.Alpine.store('nav').selectedBookId, page_id: pid, content: 'Hund bellen lassen' }),
      });
      const row = await r.json();
      const b = window.Alpine.store('badges');
      b.ideenCounts = { ...(b.ideenCounts || {}), [pid]: 1 };
      return row.id;
    }, pageId);
    const patches = await mockChatTurn(page, pageId, () => ({
      proposals: [{
        type: 'idee_update', idee_id: ideeId,
        fields: { status: 'erledigt' }, before: { status: 'offen' },
        beleg: { text: 'Der Hund bellt laut im Hof.', page_id: pageId },
        begruendung: 'Steht jetzt im Text', scope: { kind: 'page', id: pageId },
        labels: { idee: 'Hund bellen lassen', beleg_page: 'E2E Seiten-Chat' },
      }],
    }));
    // Die gemockte Nachricht gibt es serverseitig nicht — Beleg-Prüfung abfangen.
    let belegChecked = false;
    await page.route('**/ideen/chat-proposal/beleg-check', (route) => {
      belegChecked = true;
      return route.fulfill({ json: { checked: true, found: true } });
    });
    await openChatAndSend(page);

    const card = page.locator('#chat-card .chat-idee-vorschlaege .chat-vorschlag');
    await expect(card).toHaveCount(1);
    await expect(card.locator('.chat-vorschlag-title')).toHaveText('Hund bellen lassen');
    await expect(card.locator('.chat-vorschlag-after')).toHaveText(/Erledigt|Done/);
    await expect(card.locator('.chat-vorschlag-quote')).toHaveText('Der Hund bellt laut im Hof.');
    // Kein «Bearbeiten» an einer Änderung — nur Übernehmen / Verwerfen.
    await expect(card.getByRole('button', { name: /Bearbeiten|Edit/ })).toHaveCount(0);

    await card.getByRole('button', { name: /Übernehmen|Apply/ }).click();
    await expect(card).toHaveClass(/chat-vorschlag--applied/);
    await expect(card.locator('.chat-vorschlag-label')).toHaveText(/Idee geändert|Idea updated/);
    expect(belegChecked).toBe(true);
    const ideen = await page.evaluate(async (pid) => (await (await fetch('/ideen?page_id=' + pid)).json()), pageId);
    expect(ideen.find(i => i.id === ideeId)?.status).toBe('erledigt');
    const applied = patches.find(p => /\/ideen\/chat-proposal$/.test(p.url) && p.body?.action === 'applied');
    expect(applied?.body).toMatchObject({ message_id: 900002, index: 0, applied_id: ideeId });
    // Offene Idee abgeschlossen → Plakette weg.
    expect(await page.evaluate((pid) => window.Alpine.store('badges').ideenCounts[pid], pageId)).toBeUndefined();
  } finally {
    await deletePage(page, pageId);
  }
});

test('Seiten-Chat: Ideen-Vorschlag am Kapitel erfassen', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const pageId = await createPage(page);
  const chapterId = await page.evaluate(() => window.Alpine.store('nav').pages.find(p => p.chapter_id)?.chapter_id);
  expect(chapterId).toBeTruthy();
  let created = [];
  try {
    await page.waitForFunction(() => window.__app.showEditorCard && (window.__app.originalHtml || '').includes('bellt laut'));
    await mockChatTurn(page, pageId, () => ({
      proposals: [{
        type: 'idee_create', fields: { content: 'Zeitlinie des Kapitels prüfen', chapter_id: chapterId },
        labels: { anchor: 'Seed-Kapitel', anchor_kind: 'chapter' },
      }],
    }), DEFAULT_VORSCHLAEGE, 900012);
    await openChatAndSend(page);

    const idee = page.locator('#chat-card .chat-idee-vorschlaege .chat-vorschlag');
    await expect(idee.locator('.chat-idee-anchor .entity-ref')).toBeVisible();
    await expect(idee.locator('.chat-idee-anchor > span')).toHaveText(/Kapitel|chapter/);
    await idee.getByRole('button', { name: /Als Idee festhalten|Save as idea/ }).click();
    await expect(idee).toHaveClass(/chat-vorschlag--applied/);
    created = await page.evaluate(async (cid) => (await (await fetch('/ideen?chapter_id=' + cid)).json()), chapterId);
    expect(created.map(i => i.content)).toContain('Zeitlinie des Kapitels prüfen');
    expect(created.find(i => i.content === 'Zeitlinie des Kapitels prüfen').page_id ?? null).toBeNull();
    expect(await page.evaluate((cid) => window.Alpine.store('badges').chapterIdeenCounts[cid], chapterId)).toBeGreaterThan(0);
  } finally {
    // Seed-Kapitel: die angelegte Idee wieder entfernen, andere Specs zählen den Seed.
    for (const i of created.filter(x => x.content === 'Zeitlinie des Kapitels prüfen')) {
      await page.evaluate(async (id) => { await fetch('/ideen/' + id, { method: 'DELETE' }); }, i.id);
    }
    await deletePage(page, pageId);
  }
});

test('Seiten-Chat: Tooltip eines langen Vorschlags steht bei der Maus, nicht am Anfang des Vergleichs', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const pageId = await createPage(page);
  try {
    const ersatz = Array(120).fill('bellt leise und lange in den stillen Abend hinaus').join(', ');
    await mockChatTurn(page, pageId, {}, [{ original: 'bellt laut', ersatz, begruendung: 'ausführlicher' }]);
    await openChatAndSend(page);
    const diff = page.locator('#chat-card .chat-vorschlag-diff');
    await expect(diff).toBeVisible();
    await diff.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const box = await diff.boundingBox();
    const vh = page.viewportSize().height;
    expect(box.y, 'Anfang des Vergleichs liegt über dem Fenster').toBeLessThan(0);
    expect(box.y + box.height, 'Ende liegt unter dem Fenster').toBeGreaterThan(vh);
    const x = box.x + box.width / 2;
    const tip = page.locator('.tip-layer.tip-visible');
    const expectTipAt = async (y) => {
      await expect(tip).toHaveCount(1, { timeout: 5000 });
      const b = await tip.boundingBox();
      expect(y - (b.y + b.height)).toBeGreaterThanOrEqual(0);
      expect(y - (b.y + b.height)).toBeLessThanOrEqual(20);
    };
    // Scroll-Events von oben sind durch, bevor die Maus kommt (sie blenden aus).
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const y = Math.round(vh / 2);
    await page.mouse.move(x, y);
    await expectTipAt(y);
    // Scrollen blendet ihn aus; die nächste Bewegung auf demselben Ziel holt ihn zurück.
    await diff.evaluate((el) => { el.dispatchEvent(new Event('scroll')); });
    await expect(tip).toHaveCount(0);
    await page.mouse.move(x, y + 40);
    await expectTipAt(y + 40);
  } finally {
    await deletePage(page, pageId);
  }
});
