// «Logik prüfen»/«Folgen prüfen» im Abschnitts-Chat gegen die ECHTE App: der Knopf
// sendet den Modus mit, die Antwort zeigt jeden Widerspruch mit beiden Zitaten und
// dem Weg zur anderen Stelle, die Behebung trägt dieselbe Nummer. «Folgen prüfen»
// erscheint erst mit einem übernommenen Vorschlag. Job und Antwort sind auf
// Netzebene gemockt (der Job selbst: tests/unit/page-logik.test.js).

const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const HTML = '<p>Lena war im Mai 1990 schon achtzehn Jahre alt.</p>';

test('Logik prüfen: Modus geht mit, Widerspruch mit beiden Stellen, Folgen erst nach Übernahme', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const { id, other } = await page.evaluate(async (html) => {
    const nav = window.Alpine.store('nav');
    const first = nav.pages[0];
    const r = await fetch('/content/pages', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book_id: nav.selectedBookId, chapter_id: first.chapter_id || undefined, name: 'E2E Logik', html }),
    });
    const created = await r.json();
    const p = { ...created, chapterName: first.chapterName };
    nav.pages = [...nav.pages, p];
    await window.__app.selectPage(p);
    return { id: created.id, other: { id: first.id, name: first.name } };
  }, HTML);
  try {
    const sent = [];
    await page.route('**/jobs/chat', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      sent.push(route.request().postDataJSON());
      await route.fulfill({ json: { jobId: 'e2e-logik' } });
    });
    await page.route('**/jobs/e2e-logik', (route) => route.fulfill({
      json: { id: 'e2e-logik', type: 'chat', status: 'done', progress: 100, result: { assistant_message_id: 910002 } },
    }));
    await page.route('**/chat/message/*/vorschlag/*/*', (route) => route.fulfill({ json: { ok: true } }));
    await page.route(/\/chat\/session\/\d+$/, async (route) => {
      if (route.request().method() !== 'GET' || !sent.length) return route.continue();
      await route.fulfill({ json: {
        id: Number(route.request().url().split('/').pop()), kind: 'page', page_id: id, title: 'T',
        messages: [
          { id: 910001, role: 'user', content: 'Prüf die Logik', vorschlaege: [], context_info: { page_chat_mode: 'logik' } },
          { id: 910002, role: 'assistant', content: 'Ein Widerspruch beim Alter.',
            vorschlaege: [{ original: 'achtzehn', ersatz: 'vierzehn', typ: 'korrektur', befund: 1 }],
            context_info: { mode: 'agent', page_chat_mode: 'logik', stop_reason: 'final_answer',
              tool_calls: [{ name: 'search_passages', ok: true, iter: 1, input: { pattern: 'Lena' } }],
              logik_umfang: { gelesen: [{ page_id: other.id, page_name: other.name }], suchen: 1, uebrige: 3 },
              logik_befunde: [
                { n: 1, gewissheit: 'sicher', erklaerung: 'Geboren 1975, im Mai 1990 wäre sie vierzehn.', zitat: 'Lena war im Mai 1990 schon achtzehn',
                  page_id: other.id, page_name: other.name, zitat_dort: 'Im Herbst 1975 kam Lena zur Welt' },
                { n: 2, gewissheit: 'moeglich', erklaerung: 'Selbst <b>im Abschnitt</b> uneins.', zitat: 'im Mai 1990', page_id: id, page_name: 'E2E Logik', zitat_dort: 'Jahre alt' },
              ],
              proposals: [{ type: 'idee_create', fields: { content: 'Geburtsjahr prüfen', page_id: other.id }, labels: { anchor: other.name, anchor_kind: 'page' }, ref: 1, befund: 1 },
                { type: 'idee_create', fields: { content: 'Offener Widerspruch', page_id: id }, labels: { anchor: 'E2E Logik', anchor_kind: 'page' }, befund: 2, aus_befund: true }],
            } },
        ],
      } });
    });

    await page.evaluate(() => window.__app.toggleChatCard());
    const card = page.locator('#chat-card');
    await page.waitForFunction(() => !!window.Alpine.$data(document.getElementById('chat-card')).chatSessionId);
    const logik = card.locator('.chat-quick-actions button', { hasText: 'Logik prüfen' });
    const folgen = card.locator('.chat-quick-actions button', { hasText: 'Folgen prüfen' });
    await expect(folgen).toBeHidden();
    await logik.click();

    const befunde = card.locator('.chat-logik-befunde .chat-vorschlag');
    await expect(befunde).toHaveCount(2);
    expect(sent[0].mode).toBe('logik');
    await expect(befunde.nth(0).locator('q')).toHaveText(['Lena war im Mai 1990 schon achtzehn', 'Im Herbst 1975 kam Lena zur Welt']);
    await expect(befunde.nth(0).locator('.entity-ref')).toBeVisible();
    await expect(befunde.nth(1).locator('.entity-ref')).toBeHidden();
    await expect(befunde.nth(1)).toContainText('Selbst <b>im Abschnitt</b> uneins.');
    await expect(card.locator('.chat-tool-log')).toBeVisible();
    await expect(card.locator('.chat-msg-hint', { hasText: `Im Volltext verglichen mit «${other.name}». Die übrigen 3 Abschnitte sind nur durchsucht` })).toBeVisible();

    const fix = card.locator('.chat-vorschlaege:not(.chat-logik-befunde):not(.chat-idee-vorschlaege) .chat-vorschlag');
    await expect(fix).toContainText('Zu Widerspruch 1');
    await expect(card.locator('.chat-idee-vorschlaege .chat-vorschlag')).toContainText('Zu Widerspruch 1');
    // Widerspruch ohne Behebung: Knopf am Befund, keine zweite Karte in der Ideen-Liste.
    await expect(card.locator('.chat-idee-vorschlaege .chat-vorschlag')).toHaveCount(1);
    await expect(befunde.nth(0).getByRole('button', { name: 'Als Idee festhalten' })).toHaveCount(0);
    if (process.env.LOGIK_SHOT) await card.screenshot({ path: process.env.LOGIK_SHOT });

    const ideen = [];
    await page.route(/\/ideen$/, async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      ideen.push(route.request().postDataJSON());
      await route.fulfill({ json: { id: 77, page_id: id, content: 'Offener Widerspruch' } });
    });
    await page.route('**/ideen/chat-proposal', (route) => route.fulfill({ json: { proposal: { applied_at: '2026-01-01T00:00:00.000Z', applied_id: 77 } } }));
    await befunde.nth(1).getByRole('button', { name: 'Als Idee festhalten' }).click();
    await expect(befunde.nth(1)).toContainText('✓ Als Idee festgehalten');
    await expect(befunde.nth(1).locator('.icon-btn')).toBeHidden();
    expect(ideen).toHaveLength(1);
    expect(ideen[0]).toMatchObject({ page_id: id, content: 'Offener Widerspruch' });

    // Übernehmen → «Folgen prüfen» erscheint und sendet seinen Modus; danach normale Fragen ohne Modus.
    await fix.locator('.chat-vorschlag-actions button:visible').first().click();
    await expect(folgen).toBeVisible();
    await folgen.click();
    await expect.poll(() => sent.length).toBe(2);
    expect(sent[1].mode).toBe('folgen');
    await expect(card.locator('.chat-input')).toBeEnabled();
    await card.locator('.chat-input').fill('Und jetzt?');
    await card.locator('.chat-send-btn').click();
    await expect.poll(() => sent.length).toBe(3);
    expect(sent[2].mode).toBeUndefined();
  } finally {
    await page.evaluate(async (pid) => { await fetch('/content/pages/' + pid, { method: 'DELETE' }); }, id);
  }
});
