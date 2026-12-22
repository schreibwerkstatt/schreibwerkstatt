const { test, expect } = require('./_helpers/fixtures');

const HARNESS = '/tests/fixtures/lektorat-harness.html';

async function loadHarness(page, scenario) {
  const url = scenario ? `${HARNESS}?scenario=${scenario}` : HARNESS;
  await page.request.post('/__mock/reset');
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.harnessReady === true);
}

async function waitUntil(page, predSource, timeoutMs = 3000) {
  await page.evaluate(([src, t]) => window.harness.waitUntil(src, t), [predSource, timeoutMs]);
}

// Vorschau der angehakten Korrekturen in der sichtbaren Leseansicht
// (page-view.js#buildHighlightedHtml): Texte der <ins class="lektorat-ins">.
function insOf(html) {
  return [...String(html || '').matchAll(/<ins class="lektorat-ins">([^<]*)<\/ins>/g)].map(m => m[1]);
}

async function state(page, getter) {
  return page.evaluate((src) => {
    const fn = new Function('h', 'return (' + src + ')(h);');
    return fn(window.harness);
  }, getter);
}

test.describe('Lektorat-Flow', () => {
  test.describe.configure({ mode: 'serial' });

  test('runCheck: Findings erscheinen, Vorschau zeigt die angehakten Korrekturen', async ({ page }) => {
    await loadHarness(page, 'ok');
    await page.evaluate(() => window.harness.runCheck());

    await waitUntil(page, 'h => h.checkDone === true');

    // Drei Findings (2 hart + 1 weich), Default-Selektion: nur hart.
    const snap = await state(page, `h => ({
      findings: h.lektoratFindings.length,
      selected: h.selectedFindings.slice(),
      hasErrors: h.hasErrors,
      originalHtml: h.originalHtml,
      renderedPageHtml: h.renderedPageHtml,
    })`);

    expect(snap.findings).toBe(3);
    expect(snap.hasErrors).toBe(true);

    // Harte Findings (rechtschreibung, grammatik) sind vorausgewählt;
    // weiches Finding (wiederholung) nicht.
    const types = await state(page, 'h => h.lektoratFindings.map(f => f.typ)');
    for (let i = 0; i < types.length; i++) {
      const isHard = types[i] === 'rechtschreibung' || types[i] === 'grammatik';
      expect(snap.selected[i]).toBe(isHard);
    }

    // Vorschau zeigt beide harten Korrekturen, die weiche nicht.
    expect(insOf(snap.renderedPageHtml).sort()).toEqual(['Wald', 'scheint']);

    // renderedPageHtml enthält Mark-Tags für alle Findings.
    expect(snap.renderedPageHtml).toMatch(/<mark class="lektorat-mark/);
    const markCount = (snap.renderedPageHtml.match(/<mark class="lektorat-mark/g) || []).length;
    expect(markCount).toBe(3);
  });

  test('toggleFinding: weiches Finding aktivieren zeigt seine Korrektur in der Vorschau', async ({ page }) => {
    await loadHarness(page, 'ok');
    await page.evaluate(() => window.harness.runCheck());
    await waitUntil(page, 'h => h.checkDone === true');

    const weichIdx = await state(page, `h => h.lektoratFindings.findIndex(f => f.typ === 'wiederholung')`);
    expect(weichIdx).toBeGreaterThanOrEqual(0);

    const before = insOf(await state(page, 'h => h.renderedPageHtml'));
    expect(before).not.toContain('Eine');

    await page.evaluate((i) => window.harness.toggleFinding(i), weichIdx);

    const after = insOf(await state(page, 'h => h.renderedPageHtml'));
    expect(after).toContain('Eine');
  });

  test('selectAllFindings(false): Vorschau ohne Korrekturen, Markierungen bleiben', async ({ page }) => {
    await loadHarness(page, 'ok');
    await page.evaluate(() => window.harness.runCheck());
    await waitUntil(page, 'h => h.checkDone === true');

    await page.evaluate(() => window.harness.selectAllFindings(false));

    const snap = await state(page, 'h => ({ r: h.renderedPageHtml, sel: h.selectedFindings })');
    expect(snap.sel.every(v => v === false)).toBe(true);
    expect(insOf(snap.r)).toEqual([]);
    expect((snap.r.match(/<mark class="lektorat-mark/g) || []).length).toBe(3);
  });

  test('closeFindings: State wird komplett geleert', async ({ page }) => {
    await loadHarness(page, 'ok');
    await page.evaluate(() => window.harness.runCheck());
    await waitUntil(page, 'h => h.checkDone === true');

    await page.evaluate(() => window.harness.closeFindings());

    const snap = await state(page, `h => ({
      findings: h.lektoratFindings.length,
      selected: h.selectedFindings.length,
      rendered: h.renderedPageHtml,
      hasErrors: h.hasErrors,
      analysisOut: h.analysisOut,
      checkDone: h.checkDone,
    })`);
    expect(snap.findings).toBe(0);
    expect(snap.selected).toBe(0);
    expect(snap.rendered).not.toMatch(/lektorat-mark|lektorat-ins/);
    expect(snap.hasErrors).toBe(false);
    expect(snap.analysisOut).toBe('');
    expect(snap.checkDone).toBe(false);
  });

  test('empty-Szenario: analysisOut zeigt pageEmpty-Hinweis', async ({ page }) => {
    await loadHarness(page, 'empty');
    await page.evaluate(() => window.harness.runCheck());
    await waitUntil(page, 'h => h.checkLoading === false && h.analysisOut !== ""');

    const snap = await state(page, `h => ({
      analysisOut: h.analysisOut,
      findings: h.lektoratFindings.length,
      checkDone: h.checkDone,
    })`);
    expect(snap.analysisOut).toContain('job.pageEmpty');
    expect(snap.findings).toBe(0);
    expect(snap.checkDone).toBe(false);
  });

  test('error-Szenario: analysisOut zeigt Fehlermeldung, nicht Success-State', async ({ page }) => {
    await loadHarness(page, 'error');
    await page.evaluate(() => window.harness.runCheck());
    await waitUntil(page, 'h => h.checkLoading === false && h.analysisOut !== ""');

    const snap = await state(page, 'h => ({ out: h.analysisOut, done: h.checkDone })');
    expect(snap.out).toContain('error-msg');
    expect(snap.done).toBe(false);
  });

  // Szenario: im Mac-Client schreiben → Lektorat starten → im Mac-Client
  // weiterschreiben. Der Browser erfährt vom Fremd-Write NICHT verlässlich über
  // den Collab-Poll (40s-Device-Ping als Voraussetzung), darum verifiziert
  // onDone den Stempel selbst. Erwartung: nicht pauschal verwerfen, sondern die
  // Findings gegen den frischen Text refiltern.
  test('stale-Szenario: Fremd-Write während der Analyse → Findings refiltert, nicht verworfen', async ({ page }) => {
    await loadHarness(page, 'stale');
    await page.evaluate(() => window.harness.runCheck());
    await waitUntil(page, 'h => h.checkDone === true');

    const snap = await state(page, `h => ({
      findings: h.lektoratFindings.map(f => f.original),
      originalHtml: h.originalHtml,
      renderedPageHtml: h.renderedPageHtml,
      analysisOut: h.analysisOut,
      updatedAt: h.currentPage.updated_at,
    })`);

    // Basis ist der FRISCHE Text, nicht der Job-Snapshot.
    expect(snap.originalHtml).toContain('lief zum Fluss');
    expect(snap.originalHtml).not.toContain('in den Walld');
    expect(snap.updatedAt).toBe('2026-07-31T10:05:00.000Z');

    // Das Finding auf «Walld» ist hinfällig und fliegt raus; die beiden
    // Findings im unveränderten Satz überleben. Die Reihenfolge folgt der
    // Position im FRISCHEN Text («Die» vor «scheinet») — im Job-Snapshot lagen
    // sie in der Reihenfolge scheinet/Die. Beweis, dass die Positionen gegen
    // `base` neu berechnet wurden und nicht aus dem Snapshot stammen.
    expect(snap.findings).toEqual(['Die', 'scheinet']);

    // Der Hinweis nennt die Zahl der verworfenen Befunde (1 von 3).
    expect(snap.analysisOut).toContain('analysis-notice');
    expect(snap.analysisOut).toContain('lektorat.staleResultRefiltered');
    // Params escaped (`&quot;` statt `"`) — der Hinweis geht durch escHtml,
    // bevor er in `analysisOut` (x-html-Sink) landet.
    expect(snap.analysisOut).toContain('&quot;dropped&quot;:1');
    expect(snap.analysisOut).toContain('&quot;total&quot;:3');

    // Die überlebende harte Korrektur wird auf dem frischen Text angewandt —
    // der Fremd-Write-Satz bleibt dabei unangetastet.
    expect(insOf(snap.renderedPageHtml)).toEqual(['scheint']);
    expect(snap.renderedPageHtml).toContain('lief zum Fluss');

    // Übernehmen schreibt den frischen Text mit der Korrektur zurück; der im
    // Mac-Client geschriebene Satz darf nicht überschrieben werden.
    await page.evaluate(() => window.harness.saveCorrections());
    await waitUntil(page, 'h => h.saveApplying === null && h.appliedOriginals.length > 0', 5000);

    const mock = await page.request.get('/__mock/state').then(r => r.json());
    expect(mock.lastBsPut.html).toContain('lief zum Fluss');
    expect(mock.lastBsPut.html).toContain('scheint');
    expect(mock.lastBsPut.html).not.toContain('scheinet');
  });

  test('saveCorrections: sendet korrigiertes HTML an den Server, Befundliste bleibt mit „übernommen" stehen', async ({ page }) => {
    await loadHarness(page, 'ok');
    await page.evaluate(() => window.harness.runCheck());
    await waitUntil(page, 'h => h.checkDone === true');

    const usage = page.waitForRequest(r => new URL(r.url()).pathname === '/usage/event');
    await page.evaluate(() => window.harness.saveCorrections());
    await waitUntil(page, 'h => h.saveApplying === null && h.appliedOriginals.length > 0', 5000);
    // Nutzungs-Event: nur Zahlen, keine Befundtexte (docs/usage-events.md).
    const ev = JSON.parse((await usage).postData());
    expect(ev.event).toBe('lektorat.applied');
    expect(ev.meta).toMatchObject({ selected: 2, applied: 2, skipped: 0 });
    expect(ev.meta.shown).toBeGreaterThanOrEqual(2);

    const mock = await page.request.get('/__mock/state').then(r => r.json());
    expect(mock.lastBsPut).not.toBeNull();
    expect(mock.lastBsPut.html).toContain('Wald');
    expect(mock.lastBsPut.html).toContain('scheint');
    expect(mock.lastBsPut.html).not.toContain('Walld');
    expect(mock.lastHistoryPatch).not.toBeNull();
    expect(Array.isArray(mock.lastHistoryPatch.applied_errors_json)).toBe(true);
    expect(mock.lastHistoryPatch.applied_errors_json.length).toBe(2); // nur harte

    const snap = await state(page, `h => ({
      findings: h.lektoratFindings.length,
      applied: [...h.appliedOriginals],
      selected: h.selectedFindings.filter(Boolean).length,
      checkDone: h.checkDone,
      originalHtml: h.originalHtml,
    })`);
    expect(snap.checkDone).toBe(true);
    expect(snap.findings).toBeGreaterThanOrEqual(2);
    expect(snap.applied).toHaveLength(2);
    expect(snap.selected).toBe(0);
    expect(snap.originalHtml).toContain('Wald');
  });
});
