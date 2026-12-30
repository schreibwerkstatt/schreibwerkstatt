// Alpine.data('figurWerkstattCard') — Sub-Komponente der Figuren-Werkstatt-Karte.
// CRUD + jsMind-Editor + KI-Brainstorm + Konsistenz-Check.
// Root behält showFigurWerkstattCard, selectedBookId, t, appConfirm.

import { figurWerkstattMethods } from '../figur-werkstatt.js';
import { setupCardLifecycle } from './card-lifecycle.js';
import { attachFullscreenSync } from '../fullscreen.js';
import { befundSeverityMethods } from '../utils/befund-severity.js';
import { isSaveShortcut } from '../utils/keys.js';
import { ideenBacklinkMethods } from '../book/ideen-backlinks.js';
import { pickerPopoverState, pickerPopoverMethods } from '../picker-popover.js';
import { actionMenuState, actionMenuMethods } from '../action-menu.js';
import { EVT } from '../events.js';

export function registerFigurWerkstattCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('figurWerkstattCard', () => ({
    drafts: [],
    _draftStamps: null, // Stempel beim Start des letzten Ladens (crud.js#loadDrafts)
    selectedDraftId: null,
    selectedKnotenId: null,
    creating: false,
    newName: '',
    editName: '',
    editArchetype: '',
    editNotes: '',
    loading: false,
    busy: false,
    errorMessage: '',
    brainstormLoading: false,
    brainstormProgress: 0,
    brainstormStatus: '',
    brainstormResult: null,
    consistencyLoading: false,
    consistencyProgress: 0,
    consistencyStatus: '',
    consistencyResult: null,
    // Vorschlagskarten (vorschlaege.js): Zustand je Lauf + Eintrag, Sitzung.
    vorschlagStates: {},
    mindmapFullscreen: false,
    // Knoten-Menü der Mindmap (action-menu.js), Ziel = Knoten-ID.
    ...actionMenuState(),
    importing: false,
    importables: [],
    importablesLoading: false,
    selectedImportFigureId: '',
    // Nachtraegliche Verknuepfung Draft → Katalog-Figur (source_figure_id):
    // der Weg fuer alle, die erst geplant und dann geschrieben haben.
    // Als Picker-Popover am Menue-Knopf (werkstatt-link-picker.html).
    ...pickerPopoverState(),
    linking: false,
    // Freie Katalog-Figuren fürs „Mit Katalog-Figur verknüpfen?" in der Liste
    // (import.js#loadLinkHints) — nur gelesen, verknüpft wird von Hand im Picker.
    linkHintCandidates: [],
    linkCandidates: [],
    linkCandidatesLoading: false,
    selectedLinkFigureId: '',
    runs: { brainstorm: [], consistency: [] },
    runsLoadedDraftId: null,
    runsLoading: false,
    // Cross-Feature: Plot-Beteiligung der ausgewählten Figur ({ beatCount,
    // activeBeatCount, threads }) fürs „in N Beats geplant"-Badge → Navigation Plot.
    plotUsage: null,
    // Cross-Feature: eigene Ideen je Werkstatt-Figur (idea_links target_kind 'draft'),
    // geladen in loadDrafts (non-fatal) — Map draft_id → Ideen-Anrisse.
    ideaBacklinks: {},
    // Cross-Feature: Motiv-Beteiligung der ausgewählten Figur ({ motifCount,
    // belegteCount, motifs }) fürs „trägt N Motive"-Badge → Motiv-Werkstatt.
    motifUsage: null,
    // Bogen im Buch: Ist-Index + Messung aller Werkstatt-Figuren des Buchs
    // ({ drafts, befunde, scanned, stale, kerne }) aus GET /draft-figures/:b/arc.
    // null = noch nicht geladen ODER Ladefehler; das Band zeigt dann seinen
    // Leerzustand statt einer Tabelle aus Nullen.
    arc: null,
    // Fundstellen-Detail einer Band-Zelle (kern:chapterId) + Fundstellen-Cache
    // pro Draft (eine Bandzeile hat so viele Zellen wie das Buch Kapitel).
    activeArcDetailKey: null,
    arcOccCache: {},
    arcDetailLoading: false,
    anchorLoading: false,
    anchorProgress: 0,
    anchorStatus: '',
    selectedRunId: null,
    _runsLoadDraftId: null,
    // Mindmap-Dirty als Generationszähler (crud.js#_markMindmapDirty).
    _mindmapGen: 0,
    _mindmapSavedGen: 0,
    // Laufender PUT (crud.js#saveDraft): ein Save zur Zeit.
    _savePromise: null,
    // Rückgängig/Wiederholen der Mindmap (history.js): Schritt-Stapel
    // ({ snap, tag }), zuletzt gemerkter Stand, Sperre während eines Restores,
    // Karten-Schlüssel des gerade übernommenen Vorschlags (vorschlaege.js).
    _mmUndo: [],
    _mmRedo: [],
    _mmLast: null,
    _mmRestoring: false,
    _mmStepTag: null,
    // Mount-Retry bis das Canvas sichtbar ist + Auto-Center-Sperre bei
    // programmatischer Auswahl (mindmap.js).
    _mountTries: 0,
    _suppressCenter: false,
    // Schlüssel der x-for-Hülle um das Canvas: hochzählen erzwingt einen
    // Remount bei gleicher Draft-ID (Refresh mit Verwerfen).
    _mindmapMountKey: 0,
    _jm: null,
    _jmDraftId: null,
    _mindmapEl: null,
    _topicMarkers: null,
    _themeObs: null,
    // Listener am Canvas (Kontextmenü, Touch-Pan), fällt in _destroyMindmap.
    _mmAbort: null,
    _brainstormJobId: null,
    _brainstormJobDraftId: null,
    _consistencyJobId: null,
    _consistencyJobDraftId: null,
    _brainstormPollTimer: null,
    _consistencyPollTimer: null,
    _anchorJobId: null,
    _anchorPollTimer: null,
    // Speicher des geteilten _memo-Helpers (cards/card-memo.js); pro Instanz.
    _memos: {},
    _ctxOutsideHandler: null,
    _ctxEscHandler: null,
    _pendingDraftId: null,
    _pendingKnotenId: null,
    _lifecycle: null,
    _werkstattRootEl: null,
    _ideaBacklinkBookId: null,

    init() {
      this._werkstattRootEl = this.$el;
      // Sub → Store spiegeln: Hash-Router liest werkstattDraftId aus
      // Alpine.store('nav'). selectedDraftId bleibt SSoT in der Sub; jede Mutation
      // (selectDraft, resetState bei book:changed/view:reset, _doDelete) wird via
      // Watcher in den Store durchgereicht.
      this.$watch('selectedDraftId', (id) => {
        if (window.Alpine) window.Alpine.store('nav').werkstattDraftId = id || null;
      });
      // Drafts-Liste in den Store spiegeln, damit die Command-Palette
      // (figuren-Provider) auch werkstatt-Drafts findet, ohne selbst zu fetchen,
      // sobald die Karte mindestens einmal geladen hat.
      // Namensfeld → Wurzel-Knoten der Mindmap (die Wurzel IST die Figur).
      this.$watch('editName', (name) => this._syncRootTopic(name));
      this.$watch('drafts', (list) => {
        if (window.Alpine) window.Alpine.store('nav').werkstattDrafts = Array.isArray(list) ? list : [];
      });

      // Hash-Router → Sub: Permalink `#book/:b/werkstatt/:draftId` dispatcht
      // `figur-werkstatt:select`. Drafts evtl. noch nicht geladen → ID parken,
      // loadDrafts() wendet sie nach dem Fetch an.
      const onSelectDraft = (e) => {
        const id = parseInt(e.detail?.draftId);
        if (!id) return;
        const knotenId = e.detail?.knotenId || null;
        if (!this.drafts.length) {
          this._pendingDraftId = id;
          this._pendingKnotenId = knotenId;
          return;
        }
        if (!this.drafts.some(d => d.id === id)) {
          this._mirrorDraftId();
          window.__app?._hashEntryGone?.('werkstatt', id);
          return;
        }
        if (this.selectedDraftId !== id) {
          this._pendingKnotenId = knotenId;
          // Scheitert das Speichern der bisherigen Figur, bleibt sie gewählt.
          this.selectDraft(id).then(() => this._mirrorDraftId());
        } else if (knotenId) {
          this._selectNodeQuiet(knotenId);
        }
      };

      this._lifecycle = setupCardLifecycle(this, {
        name: 'figurWerkstatt',
        // Tab-Rueckkehr: kein Reload — er fragte bei ungespeicherter Arbeit
        // „verwerfen?" bzw. baute die Mindmap samt Auswahl neu auf.
        wake: 'skip',
        showFlag: 'showFigurWerkstattCard',
        timerKeys: ['_brainstormPollTimer', '_consistencyPollTimer', '_anchorPollTimer'],
        // Kein resetState-Literal: der Reset dieser Karte muss die jsMind-
        // Instanz abraeumen, die Poll-Timer stoppen und ein offenes Vollbild
        // verlassen — das kann nur resetDrafts() (crud.js), und zwei Fassungen
        // desselben Resets driften. onBookChanged uebernimmt darum auch das
        // Nachladen, das der Default-Pfad sonst anhaengt.
        onBookChanged: async () => {
          // Ungespeicherte Figur des alten Buchs zuerst sichern (crud.js).
          await this._saveBeforeBookSwitch();
          this.resetDrafts();
          if (!window.__app?.showFigurWerkstattCard) return;
          if (!window.Alpine?.store('nav').selectedBookId) return;
          return this.loadDrafts();
        },
        onViewReset: () => this.resetDrafts(),
        load: () => this.loadDrafts(),
        // Wirklich verwerfen: Formular + Canvas aus dem frischen Server-Stand.
        onCardRefresh: () => this.discardDraftEdits({ reload: true }),
        extraListeners: [{
          // Cmd+S ausserhalb des Formulars: die Mindmap hat eigene Tasten
          // (Esc beendet dort die Knoten-Bearbeitung) und trägt darum kein
          // $editKeys; ohne diesen Griff speicherte Cmd+S nach einer
          // Mindmap-Änderung nicht. Im Formular stoppt $editKeys die
          // Propagation, der Griff feuert dort nicht ein zweites Mal.
          type: 'keydown',
          handler: (e) => {
            if (!isSaveShortcut(e)) return;
            if (!window.__app?.showFigurWerkstattCard) return;
            if (!this.selectedDraftId) return;
            e.preventDefault();
            if (!this.busy) this.saveDraft();
          },
        }, {
          type: EVT.FIGUR_WERKSTATT_SELECT,
          handler: onSelectDraft,
        }],
      });

      // Native Fullscreen-API: State spiegeln, jsMind resize bei Enter/Exit.
      attachFullscreenSync({
        resolveWrap: () => document.querySelector('.card--werkstatt .werkstatt-mindmap-section'),
        signal: this._lifecycle.signal,
        onChange: (active) => {
          this.mindmapFullscreen = active;
          if (this._jm) {
            try { this._jm.resize(); } catch {}
            this.fitMindmap();
          }
        },
      });
    },

    // Store-Spiegel auf die wirklich gewählte Figur: der Hash-Router legt sein
    // Ziel schon vor der Auswahl hinein (apply.js), und der Watcher oben feuert
    // nur, wenn sich die Auswahl ändert.
    _mirrorDraftId() {
      if (window.Alpine) window.Alpine.store('nav').werkstattDraftId = this.selectedDraftId || null;
    },

    destroy() {
      this._destroyMindmap();
      this._lifecycle?.destroy();
    },

    ...pickerPopoverMethods,
    ...actionMenuMethods,
    ...figurWerkstattMethods,
    // Schwere-Plakette der Konflikte + Bogen-Befunde (Befund-Skala, nicht Szenen-Stärke).
    ...befundSeverityMethods,
    ...ideenBacklinkMethods,
  }));
}
