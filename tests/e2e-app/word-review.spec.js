// Word-Rücklauf gegen die ECHTE App (docs/word-review.md):
//   Word-Export-Karte: Bereich «Änderungen mit Word austauschen» aufklappen,
//     überarbeitete .docx wählen → Vorschau → Einlesen → Rücklauf in der Liste
//   Notebook-Leseansicht: beide Vorschläge in der Leiste, «Alle übernehmen»
//     schreibt den Abschnitt einmal und erledigt beide
// Die Datei entsteht im Testprozess über den echten Export (Block-IDs der
// angelegten Seite als Lesezeichen) und eine simulierte Word-Überarbeitung.
//
// Eigene Wegwerf-Seite statt der Seed-Seiten: andere Specs zählen den Seed.

const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook, serverHtml } = require('./_helpers/app');
const { makeReviewedDocx } = require('../fixtures/docx-review-fixture');

const PAGE_HTML = '<p>Der Hund bellt laut im Hof hinter dem Haus.</p><p>Die Katze schläft am warmen Ofen in der Küche.</p>';
const VIEW_SEL = '#editor-card .page-content-view:not(.page-content-view--editing)';

test('Word-Rücklauf: einlesen in der Export-Karte, im Notebook alle annehmen', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const { pageId, html, bookId } = await page.evaluate(async (body) => {
    const nav = window.Alpine.store('nav');
    const first = nav.pages[0];
    const r = await fetch('/content/pages', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book_id: nav.selectedBookId, chapter_id: first.chapter_id || undefined, name: 'E2E Word', html: body }),
    });
    const created = await r.json();
    nav.pages = [...nav.pages, { ...created, chapterName: first.chapterName }];
    const pd = await (await fetch('/content/pages/' + created.id, { cache: 'no-store' })).json();
    return { pageId: created.id, html: pd.html, bookId: nav.selectedBookId };
  }, PAGE_HTML);
  try {
    const bundle = {
      scope: 'page', book: { id: bookId, name: 'E2E' },
      groups: [{ chapterId: null, chapter: null, pages: [{ p: { id: pageId, name: 'E2E Word' }, pd: { html } }] }],
    };
    const docx = await makeReviewedDocx({
      bundle,
      edits: {
        replace: [
          { find: 'bellt laut', replace: 'kläfft leise' },
          { find: 'warmen Ofen', replace: 'kalten Herd', author: 'Mitautorin Mia' },
        ],
      },
    });

    // ── Word-Export-Karte: einlesen ───────────────────────────────────────────
    await page.evaluate(() => window.__app.toggleDocxExportCard());
    const card = page.locator('.docx-export-card');
    await card.locator('.docx-review .collapsible-toggle').click();
    await card.locator('.docx-review input[type=file]').setInputFiles({
      name: 'e2e-lektorat.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      buffer: docx,
    });
    await expect(card.locator('.docx-review-counts')).toContainText(/2 (Ersetzungen|replacements)/);
    await card.locator('.docx-review-preview .primary').click();
    const row = card.locator('.docx-review-row', { hasText: 'e2e-lektorat.docx' });
    await expect(row).toBeVisible({ timeout: 15000 });

    // ── Notebook-Leseansicht: alle annehmen ───────────────────────────────────
    await page.evaluate(async (pid) => {
      const p = window.Alpine.store('nav').pages.find(x => x.id === pid);
      await window.__app.selectPage(p);
    }, pageId);
    await expect(page.locator(VIEW_SEL)).toContainText('bellt laut');
    await page.evaluate(async () => {
      const el = document.querySelector('[x-data="editorCommentsCard"]');
      const c = window.Alpine.$data(el);
      await c.loadBookComments();
      if (!c.commentRailVisible) c.toggleRail();
    });
    const rail = page.locator('aside.comment-rail:not(.book-editor-comments)');
    await expect(rail.locator('.comment-suggestion')).toHaveCount(2);
    await expect(rail).toContainText(/Aus Word: e2e-lektorat\.docx|From Word: e2e-lektorat\.docx/);
    await rail.locator('.comment-rail__accept-all').click();
    await page.locator('#app-confirm-dialog .confirm-dialog-btn--primary').click();

    await expect.poll(() => serverHtml(page, pageId)).toContain('kläfft leise');
    const after = await serverHtml(page, pageId);
    expect(after).toContain('kalten Herd');
    expect(after).toContain('hinter dem Haus.');
    await expect(page.locator(VIEW_SEL)).toContainText('kläfft leise');
    await expect(rail.locator('.comment-suggestion__state--accepted')).toHaveCount(2);
    // Ein Save für beide: genau eine neue Review-Revision.
    const sources = await page.evaluate(async (pid) => {
      const j = await (await fetch(`/content/pages/${pid}/revisions`, { cache: 'no-store' })).json();
      const list = Array.isArray(j) ? j : (j.revisions || j.items || []);
      return list.map(r => r.source);
    }, pageId);
    expect(sources.filter(s => s === 'review')).toHaveLength(1);
  } finally {
    await page.evaluate(async (pid) => {
      const imps = await (await fetch(`/share/api/review-imports?book_id=${window.Alpine.store('nav').selectedBookId}`)).json();
      for (const i of imps) if (i.filename === 'e2e-lektorat.docx') await fetch(`/share/api/review-imports/${i.id}`, { method: 'DELETE' });
      await fetch('/content/pages/' + pid, { method: 'DELETE' });
    }, pageId);
  }
});

// Ein zweiter Rücklauf, der nur eine neue Word-Antwort auf einen schon
// eingelesenen Kommentar bringt: die Vorschau nennt sie, und «Importieren» geht,
// obwohl es weder Vorschläge noch neue Kommentare gibt.
// Eigener Start: haengt am Ausgangsstand der Karte, den die geteilte App nicht zuruecksetzt.
test.describe('eigener Start', () => {
  test.use({ freshApp: true });
  test('Word-Rücklauf: nur neue Antworten — Vorschau zählt sie, Einlesen ist möglich', async ({ page }) => {
    await bootApp(page);
    await selectSeededBook(page);
    const { pageId, html, bookId } = await page.evaluate(async (body) => {
      const nav = window.Alpine.store('nav');
      const first = nav.pages[0];
      const r = await fetch('/content/pages', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ book_id: nav.selectedBookId, chapter_id: first.chapter_id || undefined, name: 'E2E Word Antwort', html: body }),
      });
      const created = await r.json();
      const pd = await (await fetch('/content/pages/' + created.id, { cache: 'no-store' })).json();
      return { pageId: created.id, html: pd.html, bookId: nav.selectedBookId };
    }, PAGE_HTML);
    const names = ['e2e-antwort-1.docx', 'e2e-antwort-2.docx'];
    try {
      const bundle = {
        scope: 'page', book: { id: bookId, name: 'E2E' },
        groups: [{ chapterId: null, chapter: null, pages: [{ p: { id: pageId, name: 'E2E Word Antwort' }, pd: { html } }] }],
      };
      const comment = { on: 'Ofen', text: 'Welcher Ofen?', replies: [{ author: 'Mitautorin Mia', text: 'Der Kachelofen.' }] };
      const first = await makeReviewedDocx({ bundle, edits: { comments: [comment] } });
      const second = await makeReviewedDocx({
        bundle, edits: { comments: [{ ...comment, replies: [...comment.replies, { author: 'Lektorat Verlag', text: 'Dann so lassen.' }] }] },
      });
      const mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

      await page.evaluate(() => window.__app.toggleDocxExportCard());
      const card = page.locator('.docx-export-card');
      await card.locator('.docx-review .collapsible-toggle').click();
      const input = card.locator('.docx-review input[type=file]');
      const importBtn = card.locator('.docx-review-preview .primary');

      await input.setInputFiles({ name: names[0], mimeType: mime, buffer: first });
      await expect(card.locator('.docx-review-counts')).toContainText(/1 (Kommentar|comment)\b/);
      await importBtn.click();
      await expect(card.locator('.docx-review-row', { hasText: names[0] })).toBeVisible({ timeout: 15000 });

      await input.setInputFiles({ name: names[1], mimeType: mime, buffer: second });
      const counts = card.locator('.docx-review-counts');
      await expect(counts).toContainText(/1 (neue Antwort|new reply)/);
      await expect(importBtn).toBeEnabled();
      await importBtn.click();
      await expect(card.locator('.docx-review-row', { hasText: names[1] })).toBeVisible({ timeout: 15000 });

      const replies = await page.evaluate(async (bid) => {
        const rows = await (await fetch(`/share/api/book-comments/${bid}`, { cache: 'no-store' })).json();
        return rows.filter(r => r.parent_id).map(r => r.body);
      }, bookId);
      expect(replies).toEqual(expect.arrayContaining(['Der Kachelofen.', 'Dann so lassen.']));
    } finally {
      await page.evaluate(async ({ pid, names }) => {
        const imps = await (await fetch(`/share/api/review-imports?book_id=${window.Alpine.store('nav').selectedBookId}`)).json();
        for (const i of imps) if (names.includes(i.filename)) await fetch(`/share/api/review-imports/${i.id}`, { method: 'DELETE' });
        await fetch('/content/pages/' + pid, { method: 'DELETE' });
      }, { pid: pageId, names });
    }
  });
});

// «Alle übernehmen» in der Karte: der Abschnitt trägt danach den neuen Stand,
// die Rückfrage nennt Aktion und Rückweg,
// und ein Vorschlag zu einem verschwundenen Absatz steht als Hinweis in der Karte.
test('Word-Rücklauf: «Alle übernehmen» in der Karte, Rest bleibt als Hinweis stehen', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const { pageId, html, bookId } = await page.evaluate(async (body) => {
    const nav = window.Alpine.store('nav');
    const first = nav.pages[0];
    const created = await (await fetch('/content/pages', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book_id: nav.selectedBookId, chapter_id: first.chapter_id || undefined, name: 'E2E Word Karte', html: body }),
    })).json();
    nav.pages = [...nav.pages, { ...created, chapterName: first.chapterName }];
    const pd = await (await fetch('/content/pages/' + created.id, { cache: 'no-store' })).json();
    return { pageId: created.id, html: pd.html, bookId: nav.selectedBookId };
  }, PAGE_HTML);
  const name = 'e2e-karte.docx';
  try {
    const docx = await makeReviewedDocx({
      bundle: { scope: 'page', book: { id: bookId, name: 'E2E' }, groups: [{ chapterId: null, chapter: null, pages: [{ p: { id: pageId, name: 'E2E Word Karte' }, pd: { html } }] }] },
      edits: { replace: [{ find: 'bellt laut', replace: 'kläfft leise' }, { find: 'warmen Ofen', replace: 'kalten Herd' }] },
    });
    await page.evaluate(() => window.__app.toggleDocxExportCard());
    const card = page.locator('.docx-export-card');
    await card.locator('.docx-review .collapsible-toggle').click();
    await card.locator('.docx-review input[type=file]').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: docx });
    await card.locator('.docx-review-preview .primary').click();
    const row = card.locator('.docx-review-row', { hasText: name });
    await expect(row).toBeVisible({ timeout: 15000 });
    // Zweiter Absatz inzwischen gelöscht.
    await page.evaluate(async (pid) => {
      const pd = await (await fetch('/content/pages/' + pid, { cache: 'no-store' })).json();
      await fetch('/content/pages/' + pid, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: pd.name, html: pd.html.replace(/<p[^>]*>Die Katze[\s\S]*?<\/p>/, ''), expected_updated_at: pd.updated_at }),
      });
    }, pageId);
    await row.locator('button:not(.icon-btn)').click();
    const dialog = page.locator('#app-confirm-dialog');
    await expect(dialog).toContainText(/Versionen|revisions/);
    await expect(dialog.locator('.confirm-dialog-btn--primary')).toHaveText(/Übernehmen|Apply/);
    await dialog.locator('.confirm-dialog-btn--primary').click();
    await expect.poll(() => serverHtml(page, pageId)).toContain('kläfft leise');
    const notes = card.locator('.docx-review-notes');
    await expect(notes).toContainText(/1 (Vorschlag gehört zu einem Absatz|suggestion belongs to a paragraph)/);
    expect(await card.locator('.docx-review-body > .card-hint').first().evaluate(el => getComputedStyle(el).textAlign)).not.toBe('right');
  } finally {
    await page.evaluate(async ({ pid, name }) => {
      const imps = await (await fetch(`/share/api/review-imports?book_id=${window.Alpine.store('nav').selectedBookId}`)).json();
      for (const i of imps) if (i.filename === name) await fetch(`/share/api/review-imports/${i.id}`, { method: 'DELETE' });
      await fetch('/content/pages/' + pid, { method: 'DELETE' });
    }, { pid: pageId, name });
  }
});

// Was Word nicht markieren kann (Listen, Tabellen, Gedichte, Codeblöcke,
// nicht mehr auffindbare Stellen), zählt der Export als `review.skipped`; die
// Karte nennt die Zahl nach dem Export, bis zum nächsten Export. Job-Antworten
// gestubbt: der Zähler selbst ist in tests/unit/docx-review.test.mjs geprüft.
test('Word-Export: übersprungene Kommentare/Vorschläge werden nach dem Export genannt', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  let result = { filename: 'e2e.docx', review: { suggestions: 2, comments: 1, skipped: 3 } };
  await page.route('**/jobs/docx-export', (r) => r.request().method() === 'POST'
    ? r.fulfill({ json: { jobId: 'e2e-rv-skip' } }) : r.continue());
  await page.route('**/jobs/e2e-rv-skip', (r) => r.fulfill({ json: { id: 'e2e-rv-skip', type: 'docx-export', status: 'done', progress: 100, result } }));
  await page.route('**/jobs/docx-export/e2e-rv-skip/file', (r) => r.fulfill({ body: '', contentType: 'application/octet-stream' }));
  await page.evaluate(() => window.__app.toggleDocxExportCard());
  const card = page.locator('.docx-export-card');
  const hint = card.locator('.docx-export-review-skipped');
  await card.locator('.card-header button.primary').click();
  await expect(hint).toBeVisible({ timeout: 10000 });
  await expect(hint).toContainText(/^3 /);
  // Nächster Export ohne Übersprungene: Hinweis weg.
  result = { filename: 'e2e.docx', review: { suggestions: 2, comments: 1, skipped: 0 } };
  await card.locator('.card-header button.primary').click();
  await expect(hint).toBeHidden();
});
