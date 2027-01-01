// Alpine.data('sectionPeekCard') — Leiste «Abschnitt daneben»: ein zweiter
// Abschnitt zum Lesen neben dem Notebook-Editor (asideSlot === 'peek',
// partials/section-peek.html, docs/notebook-editor.md). Nur lesend: zwei offene
// Notebook-Editoren teilten sich Save-Pipeline und Editor-Selektoren.
//
// Der Text trägt `.book-editor-page-body` (geteilte Manuskript-Typografie) und
// bewusst nicht `.page-content-view`: daran hängen Textstelle, Chat-Marken,
// Referenz-Auswahl und Kontext des Editors.

import { EVT } from '../events.js';
import { setupCardLifecycle } from './card-lifecycle.js';
import { takeCardRequest, CARD_REQUEST } from './card-request.js';
import { registerAsideMemory, settleScroll, takeAsideRestore } from '../app/page-view-memory.js';
import { contentRepo } from '../repo/content.js';
import { decorateMentions } from '../utils/markdown.js';
import { isTextEntry } from '../utils/scroll-when-ready.js';
import { isImeComposing } from '../utils/keys.js';
import { renderDiagramsIn } from '../diagram/mermaid-view.js';
import { sectionOptions } from '../editor/notebook/toolbar/to-section.js';
import { isSectionBackKey } from '../editor/section-nav.js';

export const sectionPeekState = () => ({
  peekPageId: '',      // gewählter Abschnitt (Combobox-Wert)
  peekHtml: '',
  peekLoading: false,
  peekError: false,
});

/** Was eine Taste in der Leiste tut: 'next' | 'prev' | 'choose' | 'swap' | null.
 *  `onText`: der Fokus steht auf dem Text selbst, nicht auf einem Knopf oder Link. */
export function peekActionForKey(event, onText) {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  // Auf DE/CH-Tastaturen ist «/» Shift+7.
  if (event.key === '/') return 'choose';
  if (event.shiftKey) return null;
  if (event.key === 'Enter') return onText ? 'swap' : null;
  return { j: 'next', k: 'prev' }[(event.key || '').toLowerCase()] || null;
}

export const sectionPeekMethods = {
  peekOptions() { return sectionOptions(window.Alpine.store('nav').tree, null); },

  _peekFind(id) {
    if (id == null || id === '') return null;
    return (window.Alpine.store('nav').pages || []).find(p => String(p.id) === String(id)) || null;
  },
  peekPage() { return this._peekFind(this.peekPageId); },
  peekNeighbor(delta) { return this.peekPage() ? window.__app.sectionNeighbor(delta, this.peekPage().id) : null; },
  peekCanSwap() {
    const page = this.peekPage();
    return !!page && page.id !== window.__app.currentPage?.id;
  },

  _peekBody() { return this._peekRoot?.querySelector('.section-peek__body') || null; },

  // Ohne Wunsch: der zuletzt gezeigte Abschnitt, sonst der vorher geöffnete. Den
  // Abschnitt im Editor schlägt die Leiste nicht von sich aus vor.
  _peekDefaultId() {
    const app = window.__app;
    const last = this.peekPage();
    if (last && last.id !== app.currentPage?.id) return String(last.id);
    const prev = app.previousSection();
    return prev ? String(prev.id) : '';
  },

  async showPeek(id, { scroll = 0 } = {}) {
    const next = this._peekFind(id) ? String(id) : '';
    // Vor dem Feld gesetzt: der Watch auf `peekPageId` lädt nur die Wahl in der Combobox.
    this._peekWanted = next;
    this.peekPageId = next;
    await this._loadPeek({ scroll });
  },

  // `fresh`: gespeicherter Stand am Service-Worker-Cache vorbei, Lesestelle bleibt.
  async _loadPeek({ scroll = 0, fresh = false } = {}) {
    const nr = this._peekSeq = (this._peekSeq || 0) + 1;
    const page = this.peekPage();
    this.peekError = false;
    if (!page) { this.peekHtml = ''; this.peekLoading = false; return; }
    if (!fresh) this.peekLoading = true;
    try {
      const pd = await contentRepo.loadPage(page.id, fresh ? { fresh: true } : undefined);
      if (nr !== this._peekSeq) return;
      const keep = fresh ? (this._peekBody()?.scrollTop || 0) : scroll;
      this.peekHtml = decorateMentions(pd.html || '');
      this.peekLoading = false;
      this.$nextTick(() => { if (nr === this._peekSeq) this._afterPeekRender(keep); });
    } catch (e) {
      if (nr !== this._peekSeq) return;
      console.error('[section-peek]', e);
      this.peekLoading = false;
      // Beim stillen Nachladen ist der gezeigte Text besser als keiner.
      if (!fresh) { this.peekHtml = ''; this.peekError = true; }
    }
  },

  _afterPeekRender(scroll) {
    const body = this._peekBody();
    if (!body) return;
    // Checklisten sind hier Anzeige: kein Haken, der nirgends gespeichert wird.
    for (const box of body.querySelectorAll('input')) box.tabIndex = -1;
    renderDiagramsIn(body, { errorLabel: window.__app.t('editor.diagram.invalid') }).catch(() => {});
    const id = this.peekPageId;
    // Festhalten: Bild ab, dann J — das weiche Scrollen liefe sonst im neuen Text aus.
    settleScroll({
      el: () => this._peekBody(),
      top: () => scroll,
      valid: () => window.__app.showSectionPeekCard && this.peekPageId === id,
      holdMs: 400,
    });
  },

  peekStep(delta) {
    const page = this.peekNeighbor(delta);
    if (page) return this.showPeek(page.id);
  },

  peekChoose() { this._peekRoot?.querySelector('.combobox-trigger')?.click(); },

  // Beide Seiten tauschen: der Abschnitt der Leiste geht in den Editor, der
  // bisherige in die Leiste. Ungespeichertes fragt `selectPage` ab; gewechselt
  // wird die Leiste erst, wenn der Editor es wirklich getan hat.
  async peekSwap() {
    if (!this.peekCanSwap()) return;
    const app = window.__app;
    const target = this.peekPage();
    const from = app.currentPage;
    const onOpened = (e) => { if (e.detail?.pageId === target.id && from) this.showPeek(from.id); };
    window.addEventListener(EVT.PAGE_OPENED, onOpened);
    try {
      await app.selectPage(target, { restoreView: true, skipCardScroll: true });
    } finally {
      window.removeEventListener(EVT.PAGE_OPENED, onOpened);
    }
  },

  onPeekKeydown(event) {
    if (event.defaultPrevented || isImeComposing(event)) return;
    if (event.key === 'Escape') { window.__app.returnFromAside(event); return; }
    // Die Abschnittswahl tippt selbst (auch bevor ihr Suchfeld den Fokus hat).
    if (isTextEntry(event.target) || event.target.closest?.('.combobox-wrap')) return;
    // «Zurück» (B) gilt dem Editor; Alt+Ende erreicht ihn auch von hier.
    if (!event.altKey && isSectionBackKey(event, false)) { event.stopPropagation(); return; }
    const action = peekActionForKey(event, event.target === this._peekBody());
    if (!action) return;
    // Nicht an die Kürzel der Hauptansicht weiterreichen: J/K blättern dort den Editor, «/» öffnet die Palette.
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (action === 'choose') this.peekChoose();
    else if (action === 'swap') { if (this.peekPage()) this.peekSwap(); else this.peekChoose(); }
    else this.peekStep(action === 'next' ? 1 : -1);
  },
};

export function registerSectionPeekCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('sectionPeekCard', () => ({
    ...sectionPeekState(),
    _peekSeq: 0,
    _peekWanted: '',
    _peekRoot: null,
    _lifecycle: null,

    init() {
      this._peekRoot = this.$root;
      const shown = () => !!window.__app?.showSectionPeekCard;
      const isPeeked = (e) => shown() && String(e.detail?.pageId) === this.peekPageId;
      this._lifecycle = setupCardLifecycle(this, {
        name: 'section-peek',
        showFlag: 'showSectionPeekCard',
        onShow: () => {
          const restored = takeAsideRestore('peek');
          const id = takeCardRequest(CARD_REQUEST.SECTION_PEEK) ?? restored?.pageId ?? this._peekDefaultId();
          return this.showPeek(id, { scroll: restored?.scroll || 0 });
        },
        resetState: () => { this._peekSeq++; this._peekWanted = ''; return sectionPeekState(); },
        extraListeners: [
          { type: EVT.CARD_REQUEST, handler: (e) => {
            if (e.detail?.key !== CARD_REQUEST.SECTION_PEEK || !shown()) return;
            const id = takeCardRequest(CARD_REQUEST.SECTION_PEEK);
            if (id != null) this.showPeek(id);
          } },
          // Hier, in einem anderen Tab oder von jemand anderem gespeichert.
          { type: EVT.PAGE_REVISIONS_CHANGED, handler: (e) => { if (isPeeked(e)) this._loadPeek({ fresh: true }); } },
          { type: EVT.PAGE_REMOTE_CHANGED, handler: (e) => {
            if (!isPeeked(e)) return;
            if (e.detail.kind === 'delete') this.showPeek(''); else this._loadPeek({ fresh: true });
          } },
          { type: EVT.PAGE_REMOVED, handler: (e) => { if (isPeeked(e)) this.showPeek(''); } },
        ],
      });
      this._lifecycle.signal.addEventListener('abort', registerAsideMemory('peek', {
        read: () => ({ pageId: this.peekPageId, scroll: Math.round(this._peekBody()?.scrollTop || 0) }),
        restore: (view) => this.showPeek(view.pageId, { scroll: view.scroll || 0 }),
      }));
      this.$watch('peekPageId', (id) => {
        if (String(id || '') === this._peekWanted) return;
        this._peekWanted = String(id || '');
        this._loadPeek();
        // Gewählt ist gewählt: die Tasten der Leiste gelten gleich weiter.
        this.$nextTick(() => this._peekBody()?.focus({ preventScroll: true }));
      });
    },
    destroy() { this._lifecycle?.destroy(); },

    ...sectionPeekMethods,
  }));
}
