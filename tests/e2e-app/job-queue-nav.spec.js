// Klick auf eine Job-Pill im Footer (navigateToJob) gegen die ECHTE App: Ziele,
// deren Reiter bzw. Session die Karte selbst hält, laufen über
// cards/card-request.js — die Karte ist beim Sprung oft noch nicht gemountet.
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook } = require('./_helpers/app');

test('Exposé-Job öffnet die Bucheinstellungen auf dem Reiter Exposé', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  await page.evaluate((id) => window.__app.navigateToJob({ type: 'expose', bookId: id }), bookId);
  const card = page.locator('.card--settings');
  await expect(card).toBeVisible();
  await expect(card.locator('.tabs-btn--active')).toHaveText(/Exposé/);
});

test('Figur-Alter-Job öffnet die Figuren-Karte auf dem Reiter Alter', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  await page.evaluate((id) => window.__app.navigateToJob({ type: 'figur-alter', bookId: id }), bookId);
  const card = page.locator('.card--figuren');
  await expect(card).toBeVisible();
  // Das Seed-Buch hat keine Figuren — die Reiterleiste ist dann ausgeblendet,
  // geprüft wird der Reiter-State der Karte.
  await expect.poll(() => page.evaluate(() =>
    window.Alpine.$data(document.querySelector('.card--figuren')).figurenGraphModus)).toBe('alter');
});

test('Chat-Job öffnet den Abschnitt und darin genau diese Chat-Session', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const pageId = await page.evaluate(() => window.Alpine.store('nav').pages[0].id);
  // Zwei Sessions: die angesprungene ist die ältere, nicht die oberste der Liste.
  const [older, newer] = await page.evaluate(async ({ bookId, pageId }) => {
    const mk = async () => (await (await fetch('/chat/session', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book_id: bookId, page_id: pageId, book_name: 'x', page_name: 'y' }),
    })).json()).id;
    const a = await mk();
    const b = await mk();
    return [a, b];
  }, { bookId, pageId });
  expect(older).toBeTruthy();
  expect(newer).toBeTruthy();

  await page.evaluate(({ bookId, sid }) => window.__app.navigateToJob({ type: 'chat', bookId, dedupId: sid }),
    { bookId, sid: older });
  await expect(page.locator('#chat-card')).toBeVisible();
  await expect.poll(() => page.evaluate(() => String(window.__app.currentPage?.id))).toBe(String(pageId));
  await expect.poll(() => page.evaluate(() =>
    window.Alpine.$data(document.getElementById('chat-card')).chatSessionId)).toBe(older);

  // Karte schon offen: der Sprung auf die andere Session lädt sie direkt.
  await page.evaluate(({ bookId, sid }) => window.__app.navigateToJob({ type: 'chat', bookId, dedupId: sid }),
    { bookId, sid: newer });
  await expect.poll(() => page.evaluate(() =>
    window.Alpine.$data(document.getElementById('chat-card')).chatSessionId)).toBe(newer);
});

// Startseite und zurück über die Job-Leiste: der laufende Job steht wieder an der
// Kartenkante. `attach`: die Karte übernimmt ihn auch ohne eigenen Poller (Neuladen,
// zurück zum Buch). `target`: der Sprung führt auf eine andere Karte.
const RUNS = [
  { type: 'motif-scan', toggle: 'Motiv', card: 'motivCard', start: '_startScan', args: [{}], flag: 'scanning', attach: true },
  { type: 'motif-brainstorm', toggle: 'Motiv', card: 'motivCard', start: 'runBrainstorm', flag: 'brainstorming', attach: true },
  { type: 'plot-abgleich', toggle: 'Plot', card: 'plotCard', start: 'runAbgleich', flag: 'abgleichLoading', attach: true },
  { type: 'plot-brainstorm', toggle: 'Plot', card: 'plotCard', start: 'runBrainstorm', args: [{ id: 7 }], flag: 'brainstormLoading', attach: true, edge: false, dedupId: '1|brainstorm|7|none' },
  { type: 'kontinuitaet', toggle: 'Kontinuitaet', card: 'kontinuitaetCard', start: 'kontinuitaetRun', flag: 'kontinuitaetLoading', attach: true },
  { type: 'kontinuitaet-recheck', url: 'kontinuitaet/recheck', toggle: 'Kontinuitaet', card: 'kontinuitaetCard', start: '_kontinuitaetStartRecheck', args: [[1]], flag: 'kontinuitaetRecheckIds', edge: false },
  { type: 'faktencheck', toggle: 'WorldFacts', card: 'worldFactsCard', start: 'wfFactcheckRun', flag: 'wfFcRunning', attach: true, target: 'kontinuitaetCard' },
  { type: 'lexicon-scan', toggle: 'Wortschatz', card: 'wortschatzCard', start: 'runWortschatzScan', flag: 'wortschatzLoading', attach: true },
  { type: 'geocode-resolve', toggle: 'Orte', card: 'orteCard', start: 'geocodeOrt', args: [{ id: 'o1', name: 'Olten' }], flag: 'geocodingId', edge: false },
  { type: 'pdf-export', toggle: 'PdfExport', card: 'pdfExportCard', start: '_runExportJob', args: [{}], flag: 'exporting' },
  { type: 'epub-export', toggle: 'EpubExport', card: 'epubExportCard', start: '_runExportJob', args: [{}], flag: 'exporting' },
  { type: 'docx-export', toggle: 'DocxExport', card: 'docxExportCard', start: '_runExportJob', args: [{}], flag: 'exporting' },
];

const soft = expect.configure({ soft: true });

test.describe('laufender Job über die Startseite', () => {
  test.use({ freshApp: true });
  test('jede Karte zeigt ihren Lauf nach Startseite → Job-Leiste wieder', async ({ page }) => {
    test.setTimeout(120000);
    const json = (b) => (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(b) });
    let job = null;
    // Ohne Event-Stream kommt die Warteschlange nur aus der gemockten Route.
    await page.route('**/events/stream**', (r) => r.fulfill({ status: 204, body: '' }));
    await bootApp(page);
    const bookId = await selectSeededBook(page);
    await page.route('**/jobs/queue', (r) => json(job ? [job] : [])(r));
    await page.route('**/jobs/run-*', (r) => json({ status: 'running', ...job })(r));
    const queue = () => page.evaluate(() => window.__app._pollJobQueue());
    const shows = (run, card = run.card) => page.evaluate(([c, flag, edge]) => {
      const el = document.querySelector(`[x-data^="${c}"]`);
      const v = window.Alpine.$data(el)[flag];
      return !!(Array.isArray(v) ? v.length : v) && (!edge || !!(el.closest('[data-job-running]') || el.querySelector('[data-job-running]')));
    }, [card, card === run.card ? run.flag : 'kontinuitaetLoading', run.edge !== false]);

    for (const run of RUNS) {
      const next = { id: `run-${run.type}`, type: run.type, bookId, dedupId: run.dedupId ?? null, status: 'running', progress: 30, label: 'job.label.check', statusText: 'job.phase.aiReply' };
      await page.route(`**/jobs/${run.url || run.type}`, (r) => {
        if (r.request().method() !== 'POST') return r.continue();
        job = next;
        return json({ jobId: next.id })(r);
      });
      await page.evaluate((t) => window.__app[`toggle${t}Card`](), run.toggle);
      const el = page.locator(`[x-data^="${run.card}"]`);
      await expect(el).toBeVisible();
      await expect.poll(() => page.evaluate((c) => window.Alpine.$data(document.querySelector(`[x-data^="${c}"]`)).cardLoading, run.card)).toBe(false);
      await page.evaluate(([c, m, a]) => { window.Alpine.$data(document.querySelector(`[x-data^="${c}"]`))[m](...a); }, [run.card, run.start, run.args || []]);
      await expect.poll(() => shows(run), { message: `${run.type}: gestartet` }).toBe(true);

      await expect.poll(() => job?.id).toBe(next.id);
      await queue();
      await page.evaluate(() => window.__app.resetView());
      await expect(el).toBeHidden();
      await page.evaluate((j) => window.__app.navigateToJob(j), next);
      await soft.poll(() => shows(run, run.target), { message: `${run.type}: zurück von der Startseite`, timeout: 4000 }).toBe(true);

      if (run.attach && !run.target) {
        await page.evaluate(() => window.dispatchEvent(new CustomEvent('book:changed')));
        await soft.poll(() => shows(run), { message: `${run.type}: ohne Poller wieder angehängt`, timeout: 4000 }).toBe(true);
      }
      job = null;
      await queue();
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('book:changed')));
      await page.evaluate(() => window.__app.resetView());
    }
  });
});
