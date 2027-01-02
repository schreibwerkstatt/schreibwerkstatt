// Alpine.data('lektoratFindingsCard') — Sub-Komponente für das Findings-
// Panel (Prüf-Ergebnisse + Stilanalyse/Fazit).
//
// Bewusst wenig eigener State: lektoratFindings/selectedFindings/
// appliedOriginals/analysisOut/hasErrors/checkDone leben in
// lektoratState am Root, weil sie mit editor-edit (Filter nach Save), history
// (History-Eintrag laden), chat-card (Chat-Proposals-Overlay) und page-view
// (rendering) eng gekoppelt sind. Die Sub bündelt nur UI-Methoden
// (`handleFindingPointer`, `_findingKind`) und das Partial-Scope für
// DOM-Isolation.

import { findingKind, findingBadgeClass } from '../book/page-view.js';
import { lektoratEvidenceMethods, lektoratEvidenceState } from '../editor/lektorat-evidence.js';
import { scrollMotion } from '../utils/glide.js';

// Split-Modus Media Query — dieselbe Schwelle wie page-view.js.
const splitMQ = typeof window !== 'undefined' ? window.matchMedia('(min-width: 1100px)') : null;

function flashEl(el) {
  el.classList.remove('hover-sync-flash');
  void el.offsetWidth; // reflow → Animation neu starten
  el.classList.add('hover-sync-flash');
}

export function registerLektoratFindingsCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('lektoratFindingsCard', () => ({
    // Inline-Edit eines Korrekturvorschlags: -1 = keine Zeile im Edit.
    // editDraft puffert den Input-Text bis Commit/Cancel.
    editingIdx: -1,
    editDraft: '',

    // Belegvorschlag (nur `unbelegt`-Befunde) — Panel-Zustand + Trefferliste.
    // Slice liegt beim Fachmodul, damit Reset und Feld-Liste eine Quelle haben.
    ...lektoratEvidenceState(),

    init() {
      // Neuer Prüflauf ersetzt das Findings-Array (neue Referenz) → offenen
      // Inline-Editor schliessen, sonst zeigt eine alte Index-Position Edit-UI.
      // Alpine meldet auch Feldänderungen im selben Array (Vorschlag übernommen,
      // Beleg gesetzt): die lassen den Editor offen.
      let list = window.__app?.lektoratFindings;
      this.$watch(() => window.__app?.lektoratFindings, (next) => {
        if (next === list) return;
        list = next;
        this.editingIdx = -1;
        this.editDraft = '';
        // Gleiche Begruendung fuer den Belegvorschlag: `evidenceOpenIdx` ist eine
        // Index-Position in der ALTEN Liste und zeigte nach einem neuen Prueflauf
        // auf einen fremden Befund. `evidenceApplied` haengt dagegen am
        // Satz-Text und darf einen Prueflauf ueberleben.
        Object.assign(this, { ...lektoratEvidenceState(), evidenceApplied: this.evidenceApplied });
      });
    },

    _findingKind(typ) { return findingKind(typ); },
    _findingBadgeClass(typ) { return findingBadgeClass(typ); },
    // Erledigt (übernommen oder umgeschrieben): tritt zurück, ohne Zusatz-Tags.
    _findingDone(f) { return !!(f.umgeschrieben || window.__app?.appliedOriginals?.includes(f.original)); },
    // Typ-Delta im Fortschritts-Block: echtes Minuszeichen, Plus explizit.
    _progressDelta(d) { return d < 0 ? '−' + Math.abs(d) : '+' + d; },

    ...lektoratEvidenceMethods,

    startEditKorrektur(idx) {
      const f = window.__app?.lektoratFindings?.[idx];
      if (!f || this.editingIdx === idx) return;
      // Offener Vorschlag eines anderen Befunds: geänderten Text übernehmen
      // statt überschreiben; ein geleertes Feld wird verworfen.
      const open = this.editingIdx >= 0 ? window.__app.lektoratFindings[this.editingIdx] : null;
      const val = (this.editDraft || '').trim();
      if (open && val && val !== (open.korrektur || '').trim()) this.commitEditKorrektur(this.editingIdx);
      this.editDraft = f.korrektur || '';
      this.editingIdx = idx;
    },

    cancelEditKorrektur() {
      this.editingIdx = -1;
      this.editDraft = '';
    },

    // Übernimmt den Draft als f.korrektur. KI-Original wird beim ersten Edit in
    // f.korrekturKi gesnapshottet (für Reset). Anwendbarer Vorschlag → Befund
    // automatisch selektieren, damit er in Preview/Save landet. Apply-Pipeline
    // (_applyCorrections) liest f.korrektur unverändert weiter.
    commitEditKorrektur(idx) {
      const app = window.__app;
      const f = app?.lektoratFindings?.[idx];
      if (!f) return;
      // Inzwischen übernommen: die Korrektur steht schon im Text, eine andere auf
      // der Karte widerspräche ihm.
      if (this._findingDone(f)) { this.cancelEditKorrektur(); return; }
      const val = (this.editDraft || '').trim();
      if (f.korrekturKi === undefined) f.korrekturKi = f.korrektur || '';
      f.korrektur = val;
      f.userEdited = val !== (f.korrekturKi || '');
      if (val && val !== f.original) app.selectedFindings[idx] = true;
      this.editingIdx = -1;
      this.editDraft = '';
      app._refreshLektoratPreview();
    },

    resetKorrektur(idx) {
      const app = window.__app;
      const f = app?.lektoratFindings?.[idx];
      if (!f || f.korrekturKi === undefined) return;
      f.korrektur = f.korrekturKi;
      f.userEdited = false;
      app._refreshLektoratPreview();
    },

    // Hover auf Finding → Preview-Panel zur entsprechenden Markierung scrollen
    // (nur im Split-Modus, sonst zeigt page-view einen Tooltip). Im Edit-Modus
    // die Stelle im Live-Editor nur hervorheben, nicht scrollen — dorthin führt
    // der Klick auf den Befundtext (editor/lektorat-live.js#lektoratLiveReveal).
    handleFindingPointer(idx) {
      const app = window.__app;
      if (app?.editMode) { app.lektoratLiveFocus(idx); return; }
      if (!splitMQ?.matches || !app?.checkDone) return;
      const mark = document.querySelector(`.lektorat-split-preview .lektorat-mark[data-error-idx="${idx}"]`);
      if (mark) {
        mark.scrollIntoView({ behavior: scrollMotion(), block: 'nearest' });
        flashEl(mark);
      }
    },

    // Im Edit-Modus erlischt die Hervorhebung, wenn der Zeiger den Befund verlässt.
    handleFindingPointerLeave(idx) {
      const app = window.__app;
      if (app?.editMode) app.lektoratLiveBlur(idx);
    },
  }));
}
