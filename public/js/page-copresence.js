// Mitschreibende im Abschnitt — EIN Kern für «wer bearbeitet diesen Abschnitt
// gerade ausser mir»: andere User mit offener Edit-Session auf derselben Seite
// (page_presence, gelesen von app/app-collab.js#_collabFetchPresence in
// `$store.collab.livePresenceByPage`). Eigene Zweitgeräte zählen nicht — die
// meldet der Multi-Device-Banner des Notebooks.
//
// Zwei Konsumenten-Arten:
//   - Anzeige: `<span x-page-copresence="pageId"></span>`, Element leer — die
//     Direktive schreibt «Anna schreibt hier mit» samt Präsenz-Punkten.
//     Orte: Notebook-Kopf (editor-notebook.html), Bucheditor-Abschnittskopf
//     (book-editor.html). Optik nur components/page-copresence.css; die Punkte
//     selbst sind die `.presence-pip` der Abschnittsliste.
//   - Verhalten: `hasCoEditors(pageId)` — Co-Edit-Takt des Autosaves
//     (editor/notebook/edit/autosave.js).
// Regel + Gate: DESIGN.md «Mitschreibende im Abschnitt»,
// tests/unit/page-copresence-single-place.test.mjs.

// Andere User (nicht self) aus den Presence-Rows, je Konto einmal, Reihenfolge
// der Rows. Pure (Node-testbar).
export function coEditors(rows) {
  const seen = new Set();
  const out = [];
  for (const p of rows || []) {
    if (!p || p.is_self || !p.user_email) continue;
    const key = String(p.user_email).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ email: p.user_email, name: p.user_display_name || p.user_email });
  }
  return out;
}

function presenceRows(pageId) {
  if (pageId == null) return [];
  const store = globalThis.Alpine?.store?.('collab') ?? globalThis.window?.__app?.$store?.collab;
  return store?.livePresenceByPage?.[String(pageId)] || [];
}

export function hasCoEditors(pageId) {
  return coEditors(presenceRows(pageId)).length > 0;
}

// Satz zur Liste: ein Name, zwei Namen, sonst Anzahl (tn-Pluralform).
export function coEditorsText(app, list) {
  if (!list.length || !app) return '';
  if (list.length === 1) return app.t('presence.coedit.one', { name: list[0].name });
  if (list.length === 2) return app.t('presence.coedit.two', { a: list[0].name, b: list[1].name });
  return app.tn('presence.coedit.many', list.length);
}

function render(el, pageId) {
  el.classList.add('page-copresence');
  const app = globalThis.window?.__app;
  const list = coEditors(presenceRows(pageId));
  el.hidden = list.length === 0;
  if (!list.length) { el.replaceChildren(); return; }
  const pips = document.createElement('span');
  pips.className = 'page-copresence__pips';
  pips.setAttribute('aria-hidden', 'true');
  for (const u of list.slice(0, 3)) {
    const pip = document.createElement('span');
    pip.className = 'presence-pip'; // Optik der Präsenz-Punkte aus der Abschnittsliste (page-list.css)
    pip.style.setProperty('--avatar-hue', String(app?.userAvatarHue?.(u.email) ?? ''));
    pip.textContent = app?.userInitials?.(u.email) || '?';
    pips.appendChild(pip);
  }
  const text = document.createElement('span');
  text.className = 'page-copresence__text';
  text.textContent = coEditorsText(app, list);
  el.setAttribute('role', 'status');
  el.setAttribute('data-tip', list.map((u) => u.name).join(', '));
  el.replaceChildren(pips, text);
}

export function registerPageCopresence() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.directive('page-copresence', (el, { expression }, { evaluateLater, effect }) => {
    const get = evaluateLater(expression);
    // Liest die Presence-Map im Effekt → zieht bei jedem Presence-Tick nach.
    effect(() => { get((pageId) => render(el, pageId)); });
  });
}
