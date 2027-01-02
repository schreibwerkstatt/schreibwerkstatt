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

const { test, expect } = require('./_helpers/warm-app');
const { EDIT_SEL, enterNotebookEdit, discardEdit } = require('./_helpers/notebook');

// Geteilte App: Ungespeichertes verwerfen, sonst bekommt es der naechste Test.
test.afterEach(async ({ page }) => { await discardEdit(page); });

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
  // ausserhalb von Fenster ± eine Fensterhöhe, also nicht in den Blöcken des Sichtbands.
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

test('Lesbarkeit je Absatz: Tooltip steht bei der Maus, auch wenn der Absatz oben aus dem Fenster ragt', async ({ page }) => {
  await enterNotebookEdit(page);
  await page.evaluate(({ sel, html }) => {
    const root = document.querySelector(sel);
    root.innerHTML = html;
    root.dispatchEvent(new Event('input', { bubbles: true }));
    const shell = window.Alpine.store('shell');
    shell.styleMarks = { ...shell.styleMarks, enabled: false, readability: true };
    // Mitte des sehr hohen Absatzes ins Bild: Anfang und Ende liegen ausserhalb.
    root.querySelector('p').scrollIntoView({ block: 'center' });
  }, { sel: EDIT_SEL, html: `<p>${Array(30).fill(BAD).join(' ')}</p><p>${OK}</p>` });

  // Sichtbarer Teil des Streifens (die Schicht clippt ihn).
  const visible = () => page.evaluate((sel) => {
    const layer = document.querySelector(sel).parentElement.querySelector('.page-editor-readability-layer');
    const s = layer.querySelector('.readability-stripe')?.getBoundingClientRect();
    if (!s) return null;
    const l = layer.getBoundingClientRect();
    return { x: s.left + s.width / 2, stripeTop: s.top,
      top: Math.max(s.top, l.top, 0), bottom: Math.min(s.bottom, l.bottom, window.innerHeight) };
  }, EDIT_SEL);
  await expect.poll(async () => (await visible())?.stripeTop ?? 0, { timeout: 5000 }).toBeLessThan(0);
  const v = await visible();
  const tip = page.locator('.tip-layer.tip-visible');
  const gapTo = async (y) => {
    const b = await tip.boundingBox();
    return b ? y - (b.y + b.height) : null;
  };
  const near = async (y) => {
    await expect.poll(() => gapTo(y), { message: `Tooltip knapp über der Maus (y=${y})` }).toBeGreaterThanOrEqual(0);
    expect(await gapTo(y)).toBeLessThanOrEqual(20);
  };

  const y1 = Math.round(v.top + (v.bottom - v.top) * 0.4);
  const y2 = Math.round(v.top + (v.bottom - v.top) * 0.8);
  await page.mouse.move(v.x, y1);
  await expect(tip).toBeVisible();
  await near(y1);
  // Dem Zeiger entlang des Streifens folgen, nicht am Eintrittspunkt kleben.
  await page.mouse.move(v.x, y2);
  await near(y2);
});
