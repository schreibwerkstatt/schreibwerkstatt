// `.collapsible-section` (geteilte Klappsektion, css/components/primitives.css):
// die Klapp-ANIMATION gegen die echte App.
//
// Warum hier und nicht als Fixture-Harness: die Aussage haengt an der echten
// CSS-Hoehenkette des Panels im Zusammenspiel mit `x-collapse`, das
// ausschliesslich `height` animiert. Vertikales Padding, Margin oder Border am
// Panel bleiben als Boden der Animation stehen und springen am Ende per
// `display: none` weg — Rucken beim Zuklappen (Kontinuitaets-Zusammenfassung,
// PDF-Export, Erzaehlprofil, …). Ein Harness mit Minimal-CSS wuesste davon nichts.
//
// Das Panel wird mit Text als direktem Inhalt in die gebootete App gehaengt —
// der haerteste Konsument (Kontinuitaets-Zusammenfassung via `x-text`): dort
// gibt es kein Kind, an das sich ein Innenabstand verlegen liesse.
//
// Mutationsprobe: `.collapsible-section` wieder `padding: var(--space-6) …
// var(--space-10); margin: var(--space-sm) 0` geben → `closeMin` bleibt bei der
// Padding-Hoehe stehen, und die letzte Hoehe vor dem Verschwinden ist > 6px.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp } = require('./_helpers/app');

// Zwei Formen: die geteilte `.collapsible-section` (Text direkt im Panel) und
// das nackte Panel mit gestyltem Kind (Grid + margin-top + Rahmen am Kind) —
// das Muster aller uebrigen Konsumenten, gestuetzt von `.collapse-panel`.
const LOREM = 'Lorem ipsum dolor sit amet. '.repeat(20);
const CASES = [
  { name: 'collapsible-section', panel: `<div x-bind="panel" class="collapsible-section kontinuitaet-summary">${LOREM}</div>` },
  { name: 'nacktes Panel + gestyltes Kind', panel: `<div x-bind="panel"><div class="device-tokens-body kapitel-subchapters-body"><p>${LOREM}</p></div></div>` },
];

for (const c of CASES) test(`${c.name}: klappt ohne Sprung bis auf Hoehe 0 zu und wieder auf`, async ({ page }) => {
  await bootApp(page);

  const rec = await page.evaluate(async (panelHtml) => {
    const host = document.createElement('div');
    host.className = 'collapsible-wrap';
    host.setAttribute('x-data', 'collapsible(true)');
    host.innerHTML = `
      <button type="button" class="collapsible-toggle" x-bind="trigger">
        <span class="history-chevron" x-bind="chevron" aria-hidden="true"></span>
        <span>Toggle</span>
      </button>
      ${panelHtml}
      <p class="after-probe">Danach</p>`;
    document.body.prepend(host);
    window.Alpine.initTree(host);
    await new Promise(r => setTimeout(r, 100));

    const toggle = host.querySelector('.collapsible-toggle');
    const panel = host.querySelector('.collapse-panel');
    const probe = host.querySelector('.after-probe');
    const heights = [];
    let running = true;
    const loop = () => {
      if (!running) return;
      heights.push(panel.getBoundingClientRect().height);
      requestAnimationFrame(loop);
    };
    const geo = () => ({
      panelH: +panel.getBoundingClientRect().height.toFixed(2),
      probeTop: +probe.getBoundingClientRect().top.toFixed(2),
    });

    const before = geo();
    requestAnimationFrame(loop);
    await new Promise(r => setTimeout(r, 50));
    toggle.click();                                   // zuklappen
    await new Promise(r => setTimeout(r, 700));
    const closeFrames = heights.slice();
    heights.length = 0;
    toggle.click();                                   // wieder aufklappen
    await new Promise(r => setTimeout(r, 700));
    running = false;
    const after = geo();
    host.remove();
    return { closeFrames, openFrames: heights, before, after };
  }, c.panel);

  const nonZero = (arr) => arr.filter(h => h > 0.5);

  // 1) Zuklappen laeuft bis (fast) 0 durch — kein Padding-Boden.
  const closeMin = Math.min(...nonZero(rec.closeFrames));
  expect(closeMin, `kleinste gemessene Hoehe beim Zuklappen: ${closeMin}px`).toBeLessThan(6);
  expect(rec.closeFrames[rec.closeFrames.length - 1]).toBeLessThan(0.5);

  // 2) Aufklappen startet bei (fast) 0.
  const openMin = Math.min(...nonZero(rec.openFrames));
  expect(openMin, `kleinste gemessene Hoehe beim Aufklappen: ${openMin}px`).toBeLessThan(6);

  // 3) Monoton: keine Richtungswechsel im Verlauf.
  const drift = (arr, sign) => arr.reduce((acc, h, i) => (
    i && (h - arr[i - 1]) * sign < -1 ? acc + 1 : acc
  ), 0);
  expect(drift(nonZero(rec.closeFrames), -1), 'Richtungswechsel beim Zuklappen').toBe(0);
  expect(drift(nonZero(rec.openFrames), 1), 'Richtungswechsel beim Aufklappen').toBe(0);

  // 4) Ruhelayout nach dem Zyklus unveraendert, und der Folgeinhalt sitzt nach
  //    dem Aufklappen dort, wo er vorher sass (kein Nachrutschen der Margins).
  expect(rec.after).toEqual(rec.before);
});

// Plakette im Klapp-Kopf: Ziffer/Text auf der Grundlinie des Labels, Kasten mittig
// zur Zeile, Abstand nur aus dem Gap. Haengt an Zeilenhoehen und an
// `button > .count-badge` (buttons-badges.css), darum gegen das echte Shell-CSS.
for (const cls of ['count-badge', 'badge badge--sm badge-info']) {
  test(`Plakette im Klapp-Kopf sitzt auf der Zeile des Labels (${cls})`, async ({ page }) => {
    await bootApp(page);
    const m = await page.evaluate((c) => {
      const btn = document.createElement('button');
      btn.className = 'collapsible-toggle';
      btn.innerHTML = `<span class="history-chevron"></span><span class="lbl">Aus Chats</span><span class="${c} bdg">3</span>`;
      document.body.prepend(btn);
      const lbl = btn.querySelector('.lbl');
      const bdg = btn.querySelector('.bdg');
      const L = lbl.getBoundingClientRect();
      const B = bdg.getBoundingClientRect();
      // Hoehe der Textbox (Inline-Inhalt) statt des Kastens: ihre Mitte ist die der Ziffer.
      const textMid = (el) => {
        const r = document.createRange();
        r.selectNodeContents(el);
        const b = r.getBoundingClientRect();
        return (b.top + b.bottom) / 2;
      };
      const res = { text: textMid(bdg) - textMid(lbl), box: (B.top + B.bottom - L.top - L.bottom) / 2, height: B.height, gap: B.left - L.right, flexGap: parseFloat(getComputedStyle(btn).columnGap) };
      btn.remove();
      return res;
    }, cls);
    expect(Math.abs(m.text), 'Ziffer gegen Label').toBeLessThanOrEqual(0.1);
    expect(Math.abs(m.box), 'Kasten gegen Label').toBeLessThanOrEqual(0.1);
    // Gebrochene Hoehe ⇒ der Browser rundet die Grundlinie, die Ziffer rutscht 1px hoch.
    expect(m.height % 1, `Kastenhoehe ${m.height}`).toBeCloseTo(0, 2);
    expect(m.gap, 'Abstand nur aus dem Gap').toBeCloseTo(m.flexGap, 1);
  });
}

// Dieselbe Zaehler-Plakette in ihren uebrigen Traegern (DESIGN.md «Zähler-Plakette»):
// mittig zum Label, ganzzahlige Hoehe, 6px Abstand — auch wenn im Template
// Leerraum zwischen den Spans steht (der zaehlte im Inline-Knopf mit).
test('Zaehler-Plakette sitzt in jedem Traeger mittig neben dem Label', async ({ page }) => {
  await bootApp(page);
  const res = await page.evaluate(() => {
    const inner = '<span class="lbl">Alle</span>\n <span class="count-badge bdg">3</span>';
    const icon = '<svg class="icon" aria-hidden="true"><use href="/icons.svg#eye"/></svg>';
    const hosts = {
      reiter: `<div class="tabs"><button type="button" class="tabs-btn">${inner}</button></div>`,
      reiterIcon: `<div class="tabs"><button type="button" class="tabs-btn">${icon}${inner}</button></div>`,
      knopf: `<button type="button" class="btn-compact">${inner}</button>`,
      knopfIcon: `<button type="button" class="btn-compact">${icon}${inner}</button>`,
      knopfGross: `<button type="button">${inner}</button>`,
      chip: `<button type="button" class="filter-chip">${inner}</button>`,
      titel: `<h4 class="card-section-title">${inner}</h4>`,
      menue: `<div class="context-menu" style="position:static;animation:none"><button type="button" class="context-menu-item context-menu-item--icon">${icon}${inner}</button></div>`,
    };
    const out = {};
    for (const [name, html] of Object.entries(hosts)) {
      const el = document.createElement('div');
      el.innerHTML = html;
      document.body.prepend(el);
      const L = el.querySelector('.lbl').getBoundingClientRect();
      const B = el.querySelector('.bdg').getBoundingClientRect();
      out[name] = { mid: (B.top + B.bottom - L.top - L.bottom) / 2, height: B.height, gap: B.left - L.right };
      el.remove();
    }
    return out;
  });
  for (const [name, m] of Object.entries(res)) {
    expect(Math.abs(m.mid), `${name}: Kasten gegen Label`).toBeLessThanOrEqual(0.5);
    expect(m.height, `${name}: Hoehe`).toBeCloseTo(16, 1);
    if (name !== 'menue') expect(m.gap, `${name}: Abstand`).toBeCloseTo(6, 1);
  }
});
