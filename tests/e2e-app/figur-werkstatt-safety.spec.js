// Figuren-Werkstatt gegen die ECHTE App: kein Verlust ungespeicherter Arbeit
// beim Löschen einer anderen Figur und beim Buchwechsel, Rückgängig setzt einen
// übernommenen Vorschlag zurück, und der Verknüpfungs-Hinweis in der Liste.
//
// Warum diese Schicht: Canvas (jsMind), Undo-Stapel, Buchwechsel-Lebenszyklus
// (card-lifecycle.js) und Picker-Popover existieren nur in der gebooteten App.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook, deleteDraftFigure, ensureSecondBook } = require('./_helpers/app');

const CARD = '.card--werkstatt';
const RUN = String(Date.now()).slice(-6);

const card = (page, fn, arg) => page.evaluate(([src, a]) => {
  const c = window.Alpine.$data(document.querySelector('.card--werkstatt'));
  return new Function('c', 'a', src)(c, a);
}, [fn, arg]);

async function createDraft(page, bookId, name) {
  return page.evaluate(async ({ bookId, name }) => {
    const r = await fetch(`/draft-figures/${bookId}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }),
    });
    if (!r.ok) throw new Error(`POST /draft-figures: ${r.status}`);
    return r.json();
  }, { bookId, name });
}

async function openWerkstatt(page, draftId, name) {
  await page.evaluate(() => { if (!window.__app.showFigurWerkstattCard) window.__app.toggleFigurWerkstattCard(); });
  await expect(page.locator(CARD)).toBeVisible();
  await page.evaluate((id) => window.dispatchEvent(new CustomEvent('figur-werkstatt:select', { detail: { draftId: id } })), draftId);
  await expect(page.locator(`${CARD} jmnode.root`)).toHaveText(name);
}

const serverDraft = (page, id) => page.evaluate((did) => fetch(`/draft-figures/by-id/${did}`).then(r => r.json()), id);
const hasNodeTopic = (mm, topic) => JSON.stringify(mm).includes(JSON.stringify(topic));

test('Andere Figur löschen lässt die offene Mindmap samt ungespeicherter Änderung stehen', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const other = await createDraft(page, bookId, `Lösch-Andere ${RUN}`);
  const open = await createDraft(page, bookId, `Lösch-Offen ${RUN}`);
  try {
    await openWerkstatt(page, open.id, open.name);
    await card(page, `c._mutateMindmap(jm => jm.add_node('aussehen', 'probe_${RUN}', 'Neuer Knoten ${RUN}'));`);
    await card(page, 'return c._doDelete(a);', other.id);
    expect(await card(page, 'return c._jmDraftId;')).toBe(open.id);
    expect(await card(page, `return !!c._jm?.get_node('probe_${RUN}');`)).toBe(true);
    expect(await card(page, 'return c.saveDraft();')).toBe(true);
    expect(hasNodeTopic((await serverDraft(page, open.id)).mindmap, `Neuer Knoten ${RUN}`)).toBe(true);
  } finally {
    await deleteDraftFigure(page, other.id);
    await deleteDraftFigure(page, open.id);
  }
});

test('Buchwechsel speichert die ungespeicherte Figur vorher', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const draft = await createDraft(page, bookId, `Wechsel-Probe ${RUN}`);
  try {
    await openWerkstatt(page, draft.id, draft.name);
    await card(page, `c.editNotes = 'vor dem Wechsel ${RUN}';`);
    expect(await card(page, 'return c.isDirty();')).toBe(true);
    const second = await ensureSecondBook(page, `Werkstatt-Zweitbuch ${RUN}`);
    await page.evaluate((id) => { location.hash = '#book/' + id; }, second);
    await page.waitForFunction((id) => String(window.Alpine.store('nav').selectedBookId) === String(id), second);
    await expect.poll(async () => (await serverDraft(page, draft.id)).notes).toBe(`vor dem Wechsel ${RUN}`);
    await expect.poll(() => card(page, 'return c.drafts.some(d => d.id === a);', draft.id)).toBe(false);
  } finally {
    await deleteDraftFigure(page, draft.id);
  }
});

test('Rückgängig nach Übernehmen setzt die Vorschlagskarte zurück, Wiederholen markiert sie wieder', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const draft = await createDraft(page, bookId, `Undo-Vorschlag ${RUN}`);
  try {
    await openWerkstatt(page, draft.id, draft.name);
    // Brainstorm-Vorschlag
    await card(page, `c.selectedRunId = null; c.brainstormResult = { knotenId: 'aussehen', vorschlaege: [{ label: 'Idee ${RUN}', begruendung: '' }] };`);
    await card(page, 'c.applyBrainstormVorschlag(0);');
    expect(await card(page, `return c.vorschlagState('brainstorm', 0);`)).toBe('applied');
    await card(page, 'c.undoMindmap();');
    expect(await card(page, `return c.vorschlagState('brainstorm', 0);`)).toBe(null);
    await card(page, 'c.redoMindmap();');
    expect(await card(page, `return c.vorschlagState('brainstorm', 0);`)).toBe('applied');
    await card(page, 'c.undoMindmap();');
    // Erneut übernehmbar
    await card(page, 'c.applyBrainstormVorschlag(0);');
    expect(await card(page, `return c.vorschlagState('brainstorm', 0);`)).toBe('applied');

    // Konsistenz-Befund (Ergänzen an der Figur)
    await card(page, `c.consistencyResult = { konflikte: [{ feld: '__keiner__', aktion: 'ergaenzen', neu: 'Ergänzt ${RUN}', problem: 'p', schwere: 'mittel' }], fazit: '' };`);
    await card(page, 'c.applyKonflikt(0);');
    expect(await card(page, `return c.vorschlagState('consistency', 0);`)).toBe('applied');
    await card(page, 'c.undoMindmap();');
    expect(await card(page, `return c.vorschlagState('consistency', 0);`)).toBe(null);
    // Der Brainstorm-Schritt davor bleibt übernommen.
    expect(await card(page, `return c.vorschlagState('brainstorm', 0);`)).toBe('applied');
  } finally {
    await deleteDraftFigure(page, draft.id);
  }
});

test('Liste: gleichnamige freie Katalog-Figur → Hinweis öffnet den Verknüpfen-Picker mit Vorauswahl', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const name = `Hinweis-Figur ${RUN}`;
  // Katalog-Figuren entstehen aus der Komplettanalyse — hier vorgetäuscht.
  await page.route('**/draft-figures/*/link-candidates', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify([{ id: 987654, name, kurzname: null, typ: 'nebenfigur' }]),
  }));
  const other = await createDraft(page, bookId, `Ohne Zwilling ${RUN}`);
  const draft = await createDraft(page, bookId, name);
  try {
    await openWerkstatt(page, other.id, other.name);
    await card(page, 'return c.loadDrafts();');
    const entry = page.locator(`${CARD} .werkstatt-list-entry`, { hasText: name });
    const hint = entry.locator('.werkstatt-list-link-hint');
    await expect(hint).toBeVisible();
    await expect(page.locator(`${CARD} .werkstatt-list-entry`, { hasText: `Ohne Zwilling ${RUN}` }).locator('.werkstatt-list-link-hint')).toBeHidden();
    await hint.click();
    await expect(page.locator('.werkstatt-link-picker')).toBeVisible();
    expect(await card(page, 'return c.selectedDraftId;')).toBe(draft.id);
    expect(await card(page, 'return c.selectedLinkFigureId;')).toBe('987654');
    // Keine automatische Verknüpfung.
    expect((await serverDraft(page, draft.id)).source_figure_id).toBeFalsy();
  } finally {
    await deleteDraftFigure(page, other.id);
    await deleteDraftFigure(page, draft.id);
  }
});

test('Listenmenü: Bearbeiten setzt den Cursor ins Namensfeld, Verknüpfen öffnet den Picker', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const a = await createDraft(page, bookId, `Menü A ${RUN}`);
  const b = await createDraft(page, bookId, `Menü B ${RUN}`);
  try {
    await openWerkstatt(page, a.id, a.name);
    await card(page, 'return c.loadDrafts();');
    const entry = page.locator(`${CARD} .werkstatt-list-entry`, { hasText: b.name });
    const menu = page.locator('.werkstatt-context-menu:visible');
    await entry.click({ button: 'right' });
    await expect(menu.getByRole('menuitem').first()).toHaveText('Bearbeiten');
    await menu.getByRole('menuitem').first().click();
    await expect(page.locator(`#werkstatt-name-${b.id}`)).toBeFocused();
    await page.locator(`${CARD} .werkstatt-list-entry`, { hasText: a.name }).click({ button: 'right' });
    await menu.getByRole('menuitem', { name: 'Mit Katalogfigur verknüpfen' }).click();
    await expect(page.locator('.werkstatt-link-picker')).toBeVisible();
    expect(await card(page, 'return c.selectedDraftId;')).toBe(a.id);
    // Klick daneben schliesst, auch nachdem der Klick die Figur gewechselt hat.
    await page.mouse.click(4, 4);
    await expect(page.locator('.werkstatt-link-picker')).toBeHidden();
  } finally {
    await deleteDraftFigure(page, a.id);
    await deleteDraftFigure(page, b.id);
  }
});
