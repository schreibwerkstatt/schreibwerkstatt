// Lesbarkeit je Absatz im Notebook-Editor (public/js/editor/notebook/
// readability-gutter.js) gegen die echte App mit vollem CSS: Geometrie des
// Ampel-Streifens und die Kopplung an das Recompute der Stilmarkierungen.
//
// Geprüft wird das Verhalten, nicht die Implementierung:
//   1) Jeder schwache Absatz im Sichtfenster trägt genau einen Streifen in
//      seiner Stufe (warn/bad), kein unauffälliger oder kurzer Absatz trägt einen.
//      Die Erwartung kommt aus derselben Funktion (shared/readability.js), nicht
//      aus hart codierten Zahlen.
//   2) Der Streifen deckt seinen Absatz vertikal (top/height) und sitzt im
//      linken Innenabstand des Editors, links vom Text.
//   3) Nach dem Scrollen sitzen die Streifen wieder an ihren Absätzen — ohne
//      manuellen Render-Aufruf (das Event der Stilmarkierungen muss kommen).
//   4) Klick auf einen Streifen setzt den Caret in den nächsten schwachen Absatz,
//      auch wenn der weit ausserhalb des Sichtbands liegt.
//   5) Nichts davon landet im Editor-DOM (gespeichertes HTML, Undo, LanguageTool).

const { test, expect } = require('../e2e/_helpers/fixtures');
const { EDIT_SEL, enterNotebookEdit } = require('./_helpers/notebook');

const BAD = 'Die ausserordentlich komplizierten Verwaltungsvorschriften der kantonalen Behörden verursachten erhebliche Verzögerungen bei sämtlichen Genehmigungsverfahren, obwohl zahlreiche Antragsteller wiederholt ausführliche Stellungnahmen eingereicht hatten und die zuständigen Sachbearbeiter grundsätzlich kooperationsbereit erschienen, weshalb niemand die tatsächlichen Hintergründe nachvollziehen konnte.';
const OK = 'Er ging nach Hause. Es war spät. Sie sah ihn an und sagte nichts. Der Hund lag im Gras. Dann kam der Regen und alle liefen ins Haus. Er trank Tee. Sie las ein Buch und war froh.';
const SHORT = 'Die Verwaltungsvorschriften überforderten jeden.';

// 45 Absätze: genug, dass der Abschnitt über das Fenster hinausreicht.
const PARAS = Array.from({ length: 45 }, (_, i) => [BAD, OK, SHORT][i % 3]);
const HTML = PARAS.map((t) => `<p>${t}</p>`).join('');

async function setup(page) {
  await page.evaluate(({ sel, html }) => {
    const root = document.querySelector(sel);
    root.innerHTML = html;
    root.dispatchEvent(new Event('input', { bubbles: true }));
    const shell = window.Alpine.store('shell');
    // Nur der Lesbarkeits-Key, Stilmarkierungen selbst aus: der Streifen muss
    // auch ohne Highlights Blöcke bekommen.
    shell.styleMarks = { ...shell.styleMarks, enabled: false, readability: true };
  }, { sel: EDIT_SEL, html: HTML });
  await expect.poll(async () => (await gutterState(page)).stripes.length, { timeout: 5000 }).toBeGreaterThan(0);
}

// Zustand: Streifen, sichtbare Absätze samt erwarteter Stufe, Editor-Fenster.
const gutterState = (page) => page.evaluate(async (sel) => {
  const { textReadability, readabilityLevel } = await import('/js/shared/readability.js');
  const root = document.querySelector(sel);
  const layer = root.parentElement.querySelector('.page-editor-readability-layer');
  const r0 = root.getBoundingClientRect();
  const ownScroll = root.scrollHeight > root.clientHeight + 1;
  const box = ownScroll ? r0 : { top: Math.max(r0.top, 0), bottom: Math.min(r0.bottom, window.innerHeight) };
  const lang = window.__app.citationLangForCurrentBook || 'de';
  const paras = [...root.querySelectorAll(':scope > p')].map((p, i) => {
    const r = p.getBoundingClientRect();
    const level = readabilityLevel(textReadability(p.textContent, lang), lang);
    const range = document.createRange();
    range.selectNodeContents(p);
    const textLeft = range.getClientRects()[0]?.left ?? r.left;
    return { i, top: r.top, bottom: r.bottom, height: r.height, textLeft, level,
      // ganz im Fenster: dort muss ein Streifen sein (am Rand darf er geclippt fehlen)
      inside: r.top >= box.top && r.bottom <= box.bottom };
  });
  const stripes = [...(layer?.querySelectorAll('.readability-stripe') || [])].map((s) => {
    const r = s.getBoundingClientRect();
    return { top: r.top, height: r.height, left: r.left, right: r.right,
      level: s.classList.contains('readability-stripe--bad') ? 'bad' : (s.classList.contains('readability-stripe--warn') ? 'warn' : '?') };
  });
  return { paras, stripes, editLeft: r0.left, editorHtml: root.innerHTML, layerInsideEditor: root.contains(layer) };
}, EDIT_SEL);

// Prüft 1) + 2) gegen einen gelesenen Zustand.
function assertGeometry(st) {
  const weakInside = st.paras.filter((p) => p.inside && (p.level === 'warn' || p.level === 'bad'));
  expect(weakInside.length).toBeGreaterThan(0);
  for (const p of weakInside) {
    const hits = st.stripes.filter((s) => Math.abs(s.top - p.top) <= 1);
    expect(hits, `Absatz ${p.i}: genau ein Streifen`).toHaveLength(1);
    const s = hits[0];
    expect(s.level).toBe(p.level);
    expect(Math.abs(s.height - p.height), `Absatz ${p.i}: Höhe`).toBeLessThanOrEqual(1);
    expect(s.left, 'Streifen im Editor').toBeGreaterThanOrEqual(st.editLeft);
    expect(s.right, 'Streifen links vom Text').toBeLessThanOrEqual(p.textLeft);
  }
  // Kein Streifen an einem unauffälligen oder zu kurzen Absatz.
  for (const p of st.paras.filter((x) => x.inside && x.level !== 'warn' && x.level !== 'bad')) {
    expect(st.stripes.filter((s) => s.top < p.bottom - 1 && s.top + s.height > p.top + 1), `Absatz ${p.i}: kein Streifen`).toHaveLength(0);
  }
}

test('Lesbarkeit je Absatz: Streifen an schwachen Absätzen, deckt den Absatz, folgt dem Scroll', async ({ page }) => {
  await enterNotebookEdit(page);
  await setup(page);

  const st = await gutterState(page);
  // Der Testtext deckt die Stufen ab: BAD schwach, OK und SHORT (zu kurz) ohne.
  expect(st.paras[0].level).toBe('bad');
  expect(st.paras[1].level).toBe('ok');
  expect(st.paras[2].level).toBe(null);
  assertGeometry(st);
  expect(st.layerInsideEditor).toBe(false);
  expect(st.editorHtml).not.toContain('readability');

  // 3) Scrollen ohne manuellen Render: der späte Absatz kommt ins Bild, die
  //    Streifen müssen an den neu sichtbaren Absätzen sitzen.
  await page.evaluate((sel) => {
    const ps = document.querySelectorAll(`${sel} > p`);
    ps[ps.length - 3].scrollIntoView({ block: 'center' });
  }, EDIT_SEL);
  await expect.poll(async () => {
    const s = await gutterState(page);
    const late = s.paras[s.paras.length - 3];
    return late.inside && s.stripes.some((x) => Math.abs(x.top - late.top) <= 1);
  }, { timeout: 5000 }).toBe(true);
  assertGeometry(await gutterState(page));
});

test('Lesbarkeit je Absatz: Klick auf einen Streifen setzt den Caret in den nächsten schwachen Absatz', async ({ page }) => {
  await enterNotebookEdit(page);
  await setup(page);
  const target = await page.evaluate((sel) => {
    const layer = document.querySelector(sel).parentElement.querySelector('.page-editor-readability-layer');
    const r = layer.querySelector('.readability-stripe').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 10) };
  }, EDIT_SEL);
  await page.mouse.click(target.x, target.y);
  // Erster Streifen = Absatz 0 (BAD); der nächste schwache ist Absatz 3.
  await expect.poll(() => page.evaluate((sel) => {
    const a = window.getSelection().anchorNode;
    const ps = [...document.querySelectorAll(`${sel} > p`)];
    return ps.findIndex((p) => p === a || p.contains(a));
  }, EDIT_SEL)).toBe(3);
  expect(await page.evaluate((sel) => document.querySelector(sel).innerHTML.includes('readability'), EDIT_SEL)).toBe(false);
});

test('Lesbarkeit je Absatz: Sprung findet den nächsten schwachen Absatz auch ausserhalb des Sichtbands', async ({ page }) => {
  await enterNotebookEdit(page);
  // Ein schwacher Absatz oben, der nächste erst nach 40 unauffälligen — weit
  // ausserhalb von Fenster ±200 px, also nicht in den Blöcken des Sichtbands.
  const paras = [BAD, ...Array.from({ length: 40 }, () => OK), BAD];
  await page.evaluate(({ sel, html }) => {
    const root = document.querySelector(sel);
    root.innerHTML = html;
    root.dispatchEvent(new Event('input', { bubbles: true }));
    const shell = window.Alpine.store('shell');
    shell.styleMarks = { ...shell.styleMarks, enabled: false, readability: true };
  }, { sel: EDIT_SEL, html: paras.map((t) => `<p>${t}</p>`).join('') });
  await expect.poll(async () => (await gutterState(page)).stripes.length, { timeout: 5000 }).toBeGreaterThan(0);
  const st = await gutterState(page);
  expect(st.paras[paras.length - 1].inside, 'Ziel liegt ausserhalb des Fensters').toBe(false);
  const target = await page.evaluate((sel) => {
    const layer = document.querySelector(sel).parentElement.querySelector('.page-editor-readability-layer');
    const r = layer.querySelector('.readability-stripe').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 10) };
  }, EDIT_SEL);
  await page.mouse.click(target.x, target.y);
  await expect.poll(() => page.evaluate((sel) => {
    const a = window.getSelection().anchorNode;
    const ps = [...document.querySelectorAll(`${sel} > p`)];
    return ps.findIndex((p) => p === a || p.contains(a));
  }, EDIT_SEL)).toBe(paras.length - 1);
});
