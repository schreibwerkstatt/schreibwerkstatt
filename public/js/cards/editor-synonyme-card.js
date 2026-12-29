// Alpine.data('editorSynonymeCard') — Sub-Komponente für den Synonym-Picker
// (Cmd/Ctrl+Shift+S, «Syn»-Knopf, Stilmarkierung im Edit-Mode).
//
// Eigener State: synonymMenuX/Y/MaxH (Position am sichtbaren Band), showSynonymPicker,
//   synonymThesList/Groups/View/Expanded/Loading/Error/Disabled (Groups = Liste nach
//   Bedeutungsgruppe, synonymThesLemma = Treffer über die Grundform, View = gekürzte Ansicht { groups, hasMore },
//   Expanded = «Weitere anzeigen» geklickt),
//   synonymKiList/Loading/Error (_synonymKiRaw = KI-Antwort vor dem Dubletten-Filter),
//   _synonymRange, _synonymWord, _synonymCaret (Caret vor der Wort-Erweiterung,
//   Rückweg beim Schliessen ohne Übernahme), _synonymPollTimer, _synonymReflowDetach,
//   _synonymJobId, _synonymJobRelease (Freigabe des Jobs, synonym-text.js#
//   claimSynonymJob), _synonymReqSeq/_synonymFetchAbort (veraltete Antworten
//   verwerfen), _synonymSentenceStart (Schreibung beim Ersetzen),
//   _synonymActiveEl (per ↑/↓ gewählter Eintrag).
// Root behält: Hotkey/Toolbar-Trigger (dispatchen `editor:synonym:open
//   {range, word}`) und das Trampoline `closeSynonymPicker`.

import { synonymCardMethods } from '../editor/synonyme.js';
import { EVT } from '../events.js';

export function registerEditorSynonymeCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('editorSynonymeCard', () => ({
    synonymMenuX: 0,
    synonymMenuY: 0,
    synonymMaxH: 0,
    showSynonymPicker: false,
    synonymThesList: [],
    synonymThesGroups: [],
    synonymThesView: { groups: [], hasMore: false },
    synonymThesExpanded: false,
    synonymThesLoading: false,
    synonymThesError: '',
    synonymThesDisabled: false,
    synonymThesLemma: false,
    _synonymKiRaw: [],
    synonymKiList: [],
    _synonymKiModel: null,
    synonymKiLoading: false,
    synonymKiError: '',
    _synonymRange: null,
    _synonymWord: '',
    _synonymCaret: null,
    _synonymPollTimer: null,
    _synonymReflowDetach: null,
    _synonymJobId: null,
    _synonymJobRelease: null,
    _synonymReqSeq: 0,
    _synonymFetchAbort: null,
    _synonymSentenceStart: false,
    _synonymActiveEl: null,
    _synonymAbort: null,

    init() {
      const abort = new AbortController();
      this._synonymAbort = abort;
      const { signal } = abort;
      window.addEventListener(EVT.EDITOR_SYNONYM_OPEN,         (e) => this._openSynonymPicker(e.detail || {}), { signal });
      window.addEventListener(EVT.EDITOR_SYNONYM_CLOSE_PICKER, () => this.closeSynonymPicker(),               { signal });
    },

    destroy() {
      this._cancelSynonymRequest();
      this._detachSynonymScroll();
      this._synonymAbort?.abort();
    },

    ...synonymCardMethods,
  }));
}
