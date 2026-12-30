// Combobox-Dropdown hängt am Trigger — Prüfung je geöffneter Karte, aufgerufen
// aus der Karten-Schleife von smoke.spec.js (jede Karte aus EXCLUSIVE_CARDS).
//
// Warum gegen die ECHTE App und nicht als Fixture-Harness: die Invariante ist
// eine Aussage über den CONTAINING BLOCK, und den bestimmt das volle CSS der
// Shell. Das Dropdown ist `position: fixed` und wird von x-anchor (Floating UI)
// am Trigger verankert. Floating UI hält jeden Vorfahren mit
// `container-type != normal` für einen Containing Block und rechnet die
// Koordinaten relativ dazu — der Browser tut das NICHT. Sitzt der
// `container-type` also auf einem Vorfahren der Combobox, klappt die Liste um
// genau den Offset dieses Vorfahren daneben auf (links oben statt am Trigger),
// während jeder Zustand korrekt „offen" sagt. Ein Harness ohne die echte
// Karten-Geometrie sähe davon nichts.
//
// Warum über alle Karten statt einer Fall-Liste: eine Liste deckt nur ab, wer
// beim Bauen an sie denkt — die Kacheln von „Meine Statistik" (`.overview-tile`
// trägt `container-type`) standen nie drauf. Je Karte wird jede sichtbare
// Combobox aufgeklappt. Geprüft wird die LINKE Kante, nicht nur die Nähe:
// kompakte Comboboxen sind breiter als ihr Trigger, eine zentrierte Liste
// (falsche x-anchor-Platzierung) fällt nur dort auf.
//
// Grenze: Comboboxen in zugeklappten Panels oder inaktiven Reitern sind beim
// Öffnen der Karte nicht sichtbar und bleiben ungeprüft.
//
// Konsequenz für neuen Code: `container-type` gehört auf einen Wrapper, in dem
// kein Popover aufgeht — nicht auf die Karten-Wurzel oder eine Kachel mit
// Combobox (sonst dort `container-type: normal`, siehe my-stats.css).

const { expect } = require('@playwright/test');

// Prüft alle sichtbaren Comboboxen der gerade offenen Karte.
// Liefert { checked, bad: string[] }.
async function checkComboboxAnchoring(page) {
  // Bis die Karten-Einblendung (`cardFadeIn`, Transform) steht — während sie
  // läuft, IST die Karte ein Containing Block und die Messung wäre bedeutungslos.
  await expect.poll(() => page.evaluate(() =>
    [...document.querySelectorAll('.layout-main .card')]
      .every((el) => getComputedStyle(el).transform === 'none'))).toBe(true);

  return page.evaluate(async () => {
    const frames = (n) => new Promise((r) => {
      const step = (k) => (k <= 0 ? r() : requestAnimationFrame(() => step(k - 1)));
      step(n);
    });
    const describe = (wrap) => {
      const lbl = wrap.getAttribute('aria-labelledby');
      const text = (lbl && document.getElementById(lbl.split(' ')[0])?.textContent)
        || wrap.querySelector('.combobox-value')?.textContent || '';
      const host = wrap.closest('[class*="tile"], .card');
      return `«${text.trim()}» in .${String(host?.className || '').trim().split(/\s+/).join('.')}`;
    };
    const out = { checked: 0, bad: [] };
    const wraps = [...document.querySelectorAll('.layout-main .combobox-wrap')]
      .filter((w) => w.checkVisibility());
    const waitDropdown = async (scope) => {
      for (let i = 0; i < 20; i++) {
        const dd = scope.querySelector('.combobox-dropdown');
        if (dd) return dd;
        await frames(1);
      }
      return null;
    };
    for (const wrap of wraps) {
      if (!wrap.isConnected) continue;
      const shellTrigger = wrap.querySelector(':scope > .combobox-trigger');
      if (!shellTrigger) continue;
      const data = window.Alpine.$data(wrap);
      // Echte Combobox oder Lazy-Hülle (Organizer-Zeilen: statischer Trigger,
      // der Klick montiert die echte Combobox mit `autoOpen`). Ein Trigger mit
      // `aria-haspopup="dialog"` öffnet einen Picker, keine Liste.
      const real = typeof data?.toggle === 'function' && 'ddWidth' in data;
      if (real && (data._disabled || data.open)) continue;
      if (!real && shellTrigger.getAttribute('aria-haspopup') !== 'listbox') continue;
      // Erst scrollen, dann öffnen: ein Scroll-Event schliesst die Liste.
      shellTrigger.scrollIntoView({ block: 'center' });
      await frames(2);
      shellTrigger.click();
      const dd = await waitDropdown(real ? wrap : document.querySelector('.layout-main'));
      if (!dd) { out.bad.push(`${describe(wrap)}: Liste öffnet nicht`); continue; }
      const box = dd.closest('.combobox-wrap');
      const trigger = box.querySelector(':scope > .combobox-trigger');
      // Floating UI und das Nachladen des Profils rechnen asynchron. Nicht nach
      // einer festen Framezahl messen, sondern bis Trigger und Liste stillstehen.
      let t, d, previous = '', stable = 0;
      for (let i = 0; i < 20 && stable < 2; i++) {
        t = trigger.getBoundingClientRect();
        d = dd.getBoundingClientRect();
        const sig = [t.x, t.y, d.x, d.y].join('/');
        stable = sig === previous ? stable + 1 : 0;
        previous = sig;
        if (stable < 2) await frames(1);
      }
      // Linksbündig (bottom-start) oder — ragte sie rechts hinaus — von
      // Floating UIs flip rechtsbündig gekippt (bottom-end). Am Viewport-Rand
      // darf shift (padding 5) einrücken. Eine zentrierte oder um einen
      // Container-Offset verschobene Liste trifft keine der Kanten.
      const xOk = Math.abs(d.left - t.left) < 2 || Math.abs(d.right - t.right) < 2
        || d.left <= 6 || d.right >= window.innerWidth - 6;
      // Unten kein Platz → Flip nach oben.
      const yOk = Math.abs(d.top - t.bottom) < 2 || Math.abs(d.bottom - t.top) < 2;
      if (!xOk || !yOk) {
        out.bad.push(`${describe(box)}: Liste x=${Math.round(d.x)} y=${Math.round(d.y)} w=${Math.round(d.width)}, `
          + `Trigger x=${Math.round(t.x)} y=${Math.round(t.y)} w=${Math.round(t.width)} h=${Math.round(t.height)}`);
      }
      out.checked++;
      window.Alpine.$data(box).close();
      await frames(2);
    }
    return out;
  });
}

module.exports = { checkComboboxAnchoring };
