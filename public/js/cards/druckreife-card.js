// Alpine.data('druckreifeCard') — «Druckreife»: was vor Export oder Einreichung
// noch offen ist, gruppiert nach Art, jeder Punkt springt an seine Fundstelle.
// Deterministisch, ohne KI. Server: routes/druckreife.js + lib/druckreife.js.
// Doku: docs/druckreife.md. Daten im Store (druckreife-store.js), weil der
// Streifen `druckreifeStrip` in vier Export-Karten dieselbe Antwort liest.
//
// Sprünge: Abschnitte über `x-entity-ref` (seite + snippet → Notebook-
// Leseansicht, dort zeigt die Margin-Rail auch die Leser-Kommentare), alles
// ohne Abschnitt über `druckreifeAction` (Buchorganizer, Publikation, …).

import { openOrClaim } from '../app/nav-intent.js';
import { setupCardLifecycle } from './card-lifecycle.js';
import { memoMethods } from './card-memo.js';
import { loadDruckreife } from './druckreife-store.js';
import { openBookSettingsTab } from '../book/book-settings/open-tab.js';
import { openCardWith, CARD_REQUEST } from './card-request.js';
import {
  druckreifeSections, druckreifeRowText, druckreifeAction, druckreifeStripText, druckreifeJumpSnippet,
  SECTION_PREVIEW, STRIP_MAX_AGE_MS, DRUCKREIFE_TARGETS, stripTargetFor,
} from '../book/druckreife.js';
import { clearLoadFailed, selectedBookId } from './book-guard.js';

function _store() { return window.Alpine.store('druckreife'); }

// Daten nur, wenn sie zum offenen Buch gehören (Buchwechsel mitten im Laden).
function _data() {
  const s = _store();
  return s && s.bookId === selectedBookId() ? s.data : null;
}

function _runAction(item) {
  const a = druckreifeAction(item);
  if (!a) return;
  if (a.settingsTab) { openBookSettingsTab(a.settingsTab); return; }
  if (a.userSettingsTab) {
    const app = window.__app;
    openCardWith(CARD_REQUEST.USER_SETTINGS_TAB, a.userSettingsTab, () => openOrClaim(app, 'showUserSettingsCard', () => app.toggleUserSettingsCard()));
    return;
  }
  window.__app?.[a.toggle]?.();
}

export function registerDruckreifeCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;

  window.Alpine.data('druckreifeCard', () => ({
    ...memoMethods,
    // Sektionen, die über SECTION_PREVIEW hinaus aufgeklappt sind (key → true).
    drExpanded: {},
    _memos: {},
    _lifecycle: null,

    init() {
      this._lifecycle = setupCardLifecycle(this, {
        name: 'druckreife',
        showFlag: 'showDruckreifeCard',
        load: () => this.loadDruckreifeCard(),
        wake: () => this.loadDruckreifeCard(),
        resetState: () => ({ drExpanded: {}, _memos: {} }),
      });
    },

    destroy() { this._lifecycle?.destroy(); },

    async loadDruckreifeCard() {
      const bookId = selectedBookId();
      if (!bookId) return;
      await loadDruckreife(bookId, { maxAgeMs: 0 });
      this._memos = {};
      // Der Store meldet den Fehlschlag als `error` (er gehört auch den Export-Streifen).
      if (bookId === selectedBookId() && this.drError()) return false;
    },

    // Prüfziel: Export (PDF/EPUB/Word) oder Einreichung (Agentur/Verlag).
    drTarget() { return _store()?.target || 'export'; },
    drTargetOptions() {
      return DRUCKREIFE_TARGETS.map(v => ({ value: v, label: window.__app.t('druckreife.target.' + v) }));
    },
    async drSetTarget(target) {
      const bookId = selectedBookId();
      if (!bookId || target === this.drTarget()) return;
      this.drExpanded = {};
      await loadDruckreife(bookId, { maxAgeMs: 0, target });
      this._memos = {};
      if (!this.drError()) clearLoadFailed(this);
    },

    drData() { return _data(); },
    drLoading() { return !!_store()?.loading; },
    drError() { return _store()?.error || ''; },

    drSections() {
      const data = _data();
      return this._memo('sections', [data], () => druckreifeSections(data?.items));
    },

    drRows(section) {
      return this.drExpanded[section.key] ? section.rows : section.rows.slice(0, SECTION_PREVIEW);
    },
    drMore(section) {
      return this.drExpanded[section.key] ? 0 : Math.max(0, section.rows.length - SECTION_PREVIEW);
    },
    drExpand(section) { this.drExpanded = { ...this.drExpanded, [section.key]: true }; },

    drRowText(item) { return druckreifeRowText(item, window.__app.t.bind(window.__app)); },
    drJumpSnippet(item) { return druckreifeJumpSnippet(item); },
    drHasAction(item) { return !!druckreifeAction(item); },
    drActionLabel(item) {
      const a = druckreifeAction(item);
      return a ? window.__app.t('druckreife.action.' + a.key) : '';
    },
    drRunAction(item) { _runAction(item); },
  }));

  // Streifen in PDF-, EPUB-, Word-Export und Einreichungen
  // (Fragment partials/druckreife-strip.html). Lädt, sobald eine der
  // Host-Karten offen ist; eine Antwort bis STRIP_MAX_AGE_MS gilt als frisch.
  window.Alpine.data('druckreifeStrip', () => ({
    stripEnsure() {
      const app = window.__app;
      const bookId = selectedBookId();
      if (!app || !bookId) return;
      const target = stripTargetFor(app);
      if (!target) return;
      loadDruckreife(bookId, { maxAgeMs: STRIP_MAX_AGE_MS, target });
    },
    // Nur die Antwort zum Ziel dieser Karte zählen (der Store hält eine).
    _stripData() {
      const d = _data();
      const target = window.__app ? stripTargetFor(window.__app) : null;
      return d && (d.target || 'export') === target ? d : null;
    },
    stripText() {
      return druckreifeStripText(this._stripData()?.counts, window.__app.tn.bind(window.__app));
    },
    stripBlocking() { return (this._stripData()?.counts?.block || 0) > 0; },
    stripOpen() { window.__app?.toggleDruckreifeCard?.(); },
  }));
}
