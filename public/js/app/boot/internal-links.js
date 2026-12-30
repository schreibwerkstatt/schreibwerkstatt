// `.internal-link`-Spans verhalten sich wie Buttons (z.B. Kapitel-Sprünge,
// Figuren-Öffnen). Per Delegation und MutationObserver machen wir sie
// tastatur-erreichbar (Tab/Enter/Space), ohne in jedem Partial role/tabindex
// setzen zu müssen. `:focus-visible`-Stil kommt aus style.css.
export function setupInternalLinkA11y() {
  // Was hier gesetzt wurde, geht mit der Klasse wieder; Eigenes aus dem Partial bleibt.
  const own = { role: new WeakSet(), tabindex: new WeakSet() };
  const set = (el, name, value) => {
    if (el.hasAttribute(name)) return;
    el.setAttribute(name, value);
    own[name].add(el);
  };
  const decorate = (el) => { set(el, 'role', 'button'); set(el, 'tabindex', '0'); };
  const undecorate = (el) => {
    for (const name of ['role', 'tabindex']) if (own[name].delete(el)) el.removeAttribute(name);
  };
  new MutationObserver(muts => {
    for (const m of muts) {
      if (m.type === 'attributes') {
        // `:class="…internal-link…"`-Toggles auf bereits gemounteten Elementen
        // tauchen nicht in addedNodes auf; ohne attributeFilter würde A11y dort
        // nie greifen (Tab/Enter würde den Klick nicht auslösen).
        const t = m.target;
        if (t?.nodeType !== 1) continue;
        if (t.classList?.contains('internal-link')) decorate(t); else undecorate(t);
        continue;
      }
      for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        if (n.classList?.contains('internal-link')) decorate(n);
        n.querySelectorAll?.('.internal-link').forEach(decorate);
      }
    }
  }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if (!t?.classList?.contains?.('internal-link')) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      t.click();
    }
  });
}
