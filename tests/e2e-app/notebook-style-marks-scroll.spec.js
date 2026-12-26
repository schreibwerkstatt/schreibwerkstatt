// Stilmarkierungen und Lesbarkeits-Streifen WÄHREND des Scrollens (echte App).
//
// Geprüft wird jeder Frame eines durchgehenden Scrolls, nicht der Zustand nach
// dem Anhalten: Marken, die erst nach der Ruhe erscheinen, und Streifen, die
// neben ihrem Absatz stehen, wirken wie stockendes Scrollen.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { EDIT_SEL, enterNotebookEdit } = require('./_helpers/notebook');

const BAD = 'Die ausserordentlich komplizierten Verwaltungsvorschriften der kantonalen Behörden verursachten eigentlich erhebliche Verzögerungen bei sämtlichen Genehmigungsverfahren, obwohl zahlreiche Antragsteller wiederholt ausführliche Stellungnahmen eingereicht hatten und die zuständigen Sachbearbeiter grundsätzlich kooperationsbereit erschienen, weshalb niemand die tatsächlichen Hintergründe nachvollziehen konnte.';
const HTML = Array.from({ length: 60 }, () => `<p>${BAD}</p>`).join('');

test('Durchgehendes Scrollen: sichtbarer Text ist immer markiert, Streifen bleiben am Absatz', async ({ page }) => {
  await enterNotebookEdit(page);
  await page.evaluate(({ sel, html }) => {
    document.querySelector(sel).innerHTML = html;
    const shell = window.Alpine.store('shell');
    shell.styleMarks = {
      ...shell.styleMarks, enabled: true, readability: true,
      cats: { filler: true, weak: false, long: false, repeat: false },
    };
  }, { sel: EDIT_SEL, html: HTML });
  await expect.poll(() => page.evaluate(() => (CSS.highlights.get('style-filler')?.size ?? 0)
    && document.querySelectorAll('.readability-stripe').length)).toBeGreaterThan(0);

  const res = await page.evaluate(async (sel) => {
    const root = document.querySelector(sel);
    const out = { ownScroll: root.scrollHeight > root.clientHeight + 1, frames: 0, bare: 0, off: 0, travelled: 0, maxMarks: 0 };
    const start = root.scrollTop;
    const check = () => {
      const box = root.getBoundingClientRect();
      const lo = Math.max(box.top, 0), hi = Math.min(box.bottom, window.innerHeight);
      const marks = [...CSS.highlights.get('style-filler')];
      const marked = new Set(marks.map((r) => r.startContainer.parentElement));
      const tops = [...document.querySelectorAll('.readability-stripe')].map((s) => s.getBoundingClientRect().top);
      const seen = [...root.children].map((p) => ({ p, r: p.getBoundingClientRect() }))
        .filter(({ r }) => r.bottom > lo + 1 && r.top < hi - 1);
      out.frames++;
      out.maxMarks = Math.max(out.maxMarks, marks.length);
      if (seen.some(({ p }) => !marked.has(p))) out.bare++;
      if (seen.some(({ r }) => !tops.some((t) => Math.abs(t - r.top) <= 1))) out.off++;
    };
    // setTimeout nach rAF: der Frame ist fertig gerechnet; danach weiterscrollen.
    for (const dy of [50, -50]) {
      for (let i = 0; i < 60; i++) {
        root.scrollTop += dy;
        await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
        check();
      }
      if (dy > 0) out.travelled = root.scrollTop - start;
    }
    return out;
  }, EDIT_SEL);

  expect(res.ownScroll, 'der Editor scrollt selbst').toBe(true);
  expect(res.travelled, 'Weg deutlich über ein Fenster hinaus').toBeGreaterThan(2500);
  expect(res.bare, `Frames mit unmarkiertem sichtbarem Absatz (von ${res.frames})`).toBe(0);
  expect(res.off, `Frames mit Streifen neben dem Absatz (von ${res.frames})`).toBe(0);
  // Band statt Voll-Scan: registrierte Marken ausserhalb des Bildschirms kosten je Taste.
  expect(res.maxMarks, 'nicht der ganze Abschnitt').toBeLessThan(60);
});
