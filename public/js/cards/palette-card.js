// Alpine.data('paletteCard') — Command-Palette (Cmd/Ctrl+K bzw. /).
// Modal mit Such-Input + Sektionen aus Karten + globalen Aktionen + Such-Providern.
// Prefix-Modi: `>` Befehle, `#` Abschnitte, `!` Kapitel, `@` Figuren, `$` Orte,
// `%` Szenen, `&` Ereignisse, `?` Volltext. Ohne Prefix: alles fuzzy gemixt.
// Sektions-Aufbau (rein, testbar): palette-sections.js.
//
// Trigger:
//  - Hero-Bar Klick → CustomEvent('palette:open')
//  - Globaler Shortcut Cmd/Ctrl+K bzw. `/` (shortcuts.js) → CustomEvent('palette:open')
//
// Activate:
//  - Klick auf Item oder Enter mit aktiver Idx → activateItem(item)
//  - ⌘/Strg+Enter auf einem Abschnitt → daneben zeigen statt öffnen
//  - Schliesst Palette und ruft passende Aktion (Toggle/Action/Provider-Run).

import { EXCLUSIVE_CARDS, REQUIRED_CONFIG_FLAGS, featureCtx } from './feature-registry.js';
import { highlight } from './palette-fuzzy.js';
import { PROVIDERS, PALETTE_LEGEND, parseQuery, fulltextQuery } from './palette-providers.js';
import { buildPaletteSections } from './palette-sections.js';
import { memoMethods } from './card-memo.js';
import { logSearchChoice } from './search-choice-log.js';
import { markNextUsageSource, trackUsageEvent } from '../features-usage.js';
import { noteGesture } from '../usage-source.js';
import { isTextEntry } from '../utils/scroll-when-ready.js';
import { EVT } from '../events.js';
import { mountInTopLayer } from '../fullscreen.js';
import { visibleBand } from '../viewport-band.js';
import { isImeComposing } from '../utils/keys.js';
import { tLive } from '../i18n.js';

const NO_SECTIONS = Object.freeze([]);
const PALETTE_EMPTY_KEY = Object.freeze({
  searching: 'palette.searching',
  error: 'palette.searchError',
  short: 'palette.minChars',
  empty: 'palette.empty',
});
const FULLTEXT = PROVIDERS.find(p => p.key === 'fulltext');

// Meta des Nutzungs-Events `palette.close` (lib/usage-events.js): nur
// kategoriale Werte, nie der Suchtext. `choice` = { item, rank } bei Auswahl.
export function paletteCloseMeta(query, blocked, choice = null) {
  const parsed = parseQuery(query);
  const mode = parsed.mode === 'provider' ? parsed.provider.key : parsed.mode;
  const meta = { outcome: choice ? 'chose' : 'dismissed', mode, qlen: parsed.q.trim().length, blocked };
  if (!choice) return meta;
  const { item, rank } = choice;
  meta.rank = rank;
  meta.section = item.sectionKey;
  if (item.kind === 'toggle' || item.kind === 'action') {
    meta.target = item.kind === 'toggle' ? 'card' : 'action';
    meta.feature = item.feature?.key || item.key;
  } else if (item.sectionKey === 'recentPages') {
    meta.target = 'recentPage';
  } else {
    meta.target = item.key === 'fts:all' ? 'fulltextAll' : (item.providerKey || 'provider');
  }
  return meta;
}

// Chord, der in der offenen Palette nicht an die globalen Kürzel darunter
// (index.html @keydown.window: Notebook-Edit ⌘E, Baumfilter ⌘P, Leisten
// ⌘⇧…, Findings Alt+J/K …) durchgereicht wird. ⌘/Strg+K bleibt frei — er
// holt den Fokus zurück ins Suchfeld (openPalette bei offener Palette).
export function isBlockedPaletteChord(event) {
  if (!(event.ctrlKey || event.metaKey || event.altKey)) return false;
  const key = (event.key || '').toLowerCase();
  return !(key === 'k' && !event.altKey && !event.shiftKey);
}

export function registerPaletteCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('paletteCard', () => ({
    paletteOpen: false,
    paletteQuery: '',
    paletteIdx: 0,
    paletteToast: '',
    _paletteAbort: null,
    _toastTimer: null,
    _memos: {},
    _returnFocusEl: null,
    _lastPointer: null,
    _blockedClicks: 0,
    ...memoMethods,

    init() {
      const abort = new AbortController();
      this._paletteAbort = abort;
      const signal = abort.signal;

      window.addEventListener(EVT.PALETTE_OPEN, () => this.openPalette(), { signal });
      // Async-Provider (Fulltext) signalisiert via 'palette:rerender', dass
      // sich sein Cache geaendert hat.
      window.addEventListener(EVT.PALETTE_RERENDER, () => this._onProviderResult(), { signal });
      // Bildschirmtastatur fährt aus/ein: das Panel endet über ihr.
      for (const type of ['resize', 'scroll']) {
        window.visualViewport?.addEventListener(type, () => { if (this.paletteOpen) this._fitToVisibleBand(); }, { signal });
      }
    },

    destroy() {
      this._paletteAbort?.abort();
      if (this._toastTimer) clearTimeout(this._toastTimer);
      document.body.classList.remove('palette-open');
    },

    openPalette() {
      // Schon offen (⌘K ein zweites Mal): nur zurück ins Suchfeld, Eingabe
      // markiert. Neu öffnen leerte die Eingabe und merkte sich das eigene
      // Suchfeld als Rückkehr-Ziel — der Fokus des Editors ginge verloren.
      if (this.paletteOpen) {
        const input = this.$refs.paletteInput;
        if (input) {
          try { input.focus({ preventScroll: true }); } catch { input.focus(); }
          input.select?.();
        }
        return;
      }
      const active = document.activeElement;
      this._returnFocusEl = (active && active !== document.body) ? active : null;
      // Ist gerade eine Karte im Native-Vollbild (Plot/Motiv/Recherche/Bucheditor),
      // muss das Overlay in deren Top-Layer — als <body>-Kind laege es hinter dem
      // ::backdrop und Cmd+K wuerde scheinbar nichts tun. Bewusst umhaengen statt
      // das Vollbild zu beenden: die Palette wird oft mit Esc wieder verworfen, und
      // wer dafuer aus dem Vollbild-Board faellt, verliert seinen Kontext fuer
      // nichts. Waehlt man wirklich ein Ziel, endet das Vollbild ohnehin von selbst
      // (_closeOtherMainCards setzt die Karte auf display:none).
      this._remountPaletteOverlay();
      this._fitToVisibleBand();
      this.paletteOpen = true;
      this.paletteQuery = '';
      this.paletteIdx = 0;
      this.paletteToast = '';
      this._lastPointer = null;
      this._blockedClicks = 0;
      document.body.classList.add('palette-open');
      // Leere Datenquellen (Orte/Szenen/Ereignisse/Werkstatt-Figuren) jetzt
      // nachladen — sonst fände der Mix-Modus sie erst, wenn die jeweilige Karte
      // einmal offen war. Einmal pro Buch, siehe palette-providers#_ensureLoaded.
      const root = window.__app;
      if (root) {
        for (const p of PROVIDERS) {
          try { p.prepare?.(root); } catch (e) { console.error('[palette prepare]', e); }
        }
      }
      this._focusPaletteInputNow();
      // Nachfassen, falls Alpine das Overlay beim Flush neu schreibt oder der
      // Fokus-Trap beim Aktivieren dazwischenfunkt.
      this.$nextTick(() => this._focusPaletteInput());
      requestAnimationFrame(() => this._focusPaletteInput());
    },

    // Fokus SYNCHRON im Klick-/Tasten-Handler setzen: iOS/iPadOS öffnet die
    // Bildschirmtastatur nur, wenn focus() noch im Aufruf-Stack der Geste
    // läuft — ein $nextTick liegt schon ausserhalb, das Feld wäre zwar
    // fokussiert, aber ohne Tastatur. Zu diesem Zeitpunkt hat x-show das
    // Overlay noch nicht eingeblendet (display:none nimmt keinen Fokus an),
    // deshalb wird die Sperre hier vorgezogen — x-show setzt beim Flush
    // denselben Zustand.
    _focusPaletteInputNow() {
      const overlay = this.$refs.paletteInput?.closest('.palette-overlay')
        || document.querySelector('.palette-overlay');
      if (overlay?.style.display === 'none') overlay.style.removeProperty('display');
      this._focusPaletteInput();
    },

    _focusPaletteInput() {
      if (!this.paletteOpen) return;
      const input = this.$refs.paletteInput;
      if (!input || document.activeElement === input) return;
      try { input.focus({ preventScroll: true }); } catch { input.focus(); }
    },

    // Overlay in den aktuell obersten Layer haengen (Fullscreen-Element, sonst
    // <body>). Ebenen-Wahl in fullscreen.js#topLayerHost; hier ohne `target`,
    // weil die Palette global ist und nicht an einem Trigger haengt.
    _remountPaletteOverlay() {
      mountInTopLayer(document.querySelector('.palette-overlay'));
    },

    // Sichtbares Band als CSS-Variablen ans Overlay: die Bildschirmtastatur
    // schrumpft und verschiebt nur den visualViewport, `vh` und `position:
    // fixed` merken nichts davon — die unteren Treffer lägen unerreichbar
    // hinter der Tastatur.
    _fitToVisibleBand() {
      const overlay = document.querySelector('.palette-overlay');
      if (!overlay) return;
      const band = visibleBand();
      overlay.style.setProperty('--palette-band-top', band.top + 'px');
      overlay.style.setProperty('--palette-band-height', band.height + 'px');
    },

    // `{ jump: true }`: die Palette schliesst, weil eine Auswahl ausgeführt wird
    // (Sprung zu Karte/Abschnitt/Zeile). Dann bekommt ein Textfeld den Fokus
    // nicht zurück — auf dem Handy öffnete das die Tastatur wieder, mitten in
    // den Scroll zum Ziel, und der Fokus gehört ohnehin nicht mehr dorthin.
    // `choice` ({ item, rank }) kommt aus activateItem und geht ins Nutzungs-
    // Event; ohne Auswahl zählt das Schliessen als verworfen.
    closePalette({ jump = false, choice = null } = {}) {
      if (this.paletteOpen) {
        // Auch mit Enter gewählt: die Taste im Suchfeld zählt sonst nicht als Geste.
        if (choice) noteGesture('palette');
        trackUsageEvent('palette.close', paletteCloseMeta(this.paletteQuery, this._blockedClicks, choice));
      }
      this.paletteOpen = false;
      this.paletteQuery = '';
      this.paletteIdx = 0;
      this.paletteToast = '';
      for (const p of PROVIDERS) p.cancel?.();
      document.body.classList.remove('palette-open');
      // Zurueck an <body>, solange kein Vollbild aktiv ist: sonst haengt das
      // Overlay in einer Karte, die spaeter geschlossen (display:none) wird und
      // es mit sich unsichtbar macht.
      this._remountPaletteOverlay();
      const el = this._returnFocusEl;
      this._returnFocusEl = null;
      // Eingabefeld der Palette sofort freigeben: solange es den Fokus hält,
      // bleibt die Bildschirmtastatur offen, bis das x-show es versteckt.
      const input = this.$refs.paletteInput;
      if (input && document.activeElement === input) input.blur();
      if (jump && isTextEntry(el)) return;
      // preventScroll: das alte Fokus-Element (Palette-Knopf im Kopf, Editor)
      // zöge sich sonst selbst ins Bild — gegen den Sprung, der gleich startet.
      if (el && typeof el.focus === 'function' && document.contains(el)) {
        try { el.focus({ preventScroll: true }); } catch {}
      }
    },

    onPaletteInput() {
      this.paletteIdx = 0;
    },

    onPaletteKeydown(event) {
      // Während einer IME-Komposition gehören Enter/Pfeile/Esc der Zeichenwahl.
      // Esc trotzdem nicht weiterreichen: der Overlay-Handler (@keydown.escape)
      // und window-Esc-Handler (Vollbild) prüfen keine Komposition und
      // schlössen sonst mit, während der User nur die Zeichenwahl verwirft.
      if (isImeComposing(event)) {
        if (event.key === 'Escape') event.stopPropagation();
        return;
      }
      const k = event.key;
      if (k === 'Escape') {
        // Nicht weiterreichen: window-Esc-Handler darunter (Vollbild des
        // Notebook-Editors, Figuren-Graph, Snapshot-Reader …) schlössen sonst
        // mit — die Palette zu verwerfen darf den Kontext nicht kosten.
        event.preventDefault();
        event.stopPropagation();
        this.closePalette();
        return;
      }
      const flat = this._flatItems();
      if (!flat.length) {
        if (k === 'Tab') event.preventDefault();
        return;
      }
      const idx = this._activeIdx(flat);
      if (k === 'ArrowDown' || (k === 'Tab' && !event.shiftKey)) {
        event.preventDefault();
        this.paletteIdx = (idx + 1) % flat.length;
        this._scrollActiveIntoView();
      } else if (k === 'ArrowUp' || (k === 'Tab' && event.shiftKey)) {
        event.preventDefault();
        this.paletteIdx = (idx - 1 + flat.length) % flat.length;
        this._scrollActiveIntoView();
      } else if (k === 'Enter') {
        event.preventDefault();
        const item = flat[idx];
        if (item) this.activateItem(item, item.sectionKey, { beside: event.metaKey || event.ctrlKey });
      }
    },

    // Memo leeren, damit paletteSections() neu rechnet. Ein mit Pfeiltasten oder
    // Maus gewählter Eintrag bleibt markiert, auch wenn er den Platz wechselt —
    // Enter öffnete sonst, was gerade an seine Stelle gerückt ist. Ist er weg,
    // geht die Markierung nach oben. Die vorige Liste steht nur noch im Memo.
    _onProviderResult() {
      const before = this._memos.flat?.value || [];
      const chosen = this.paletteIdx > 0 ? before[this._activeIdx(before)] : null;
      this._memos = {};
      if (!chosen) return;
      const idx = this._flatItems().findIndex(it => it.sectionKey === chosen.sectionKey && it.key === chosen.key);
      this.paletteIdx = Math.max(0, idx);
    },

    // paletteIdx auf die aktuelle Liste geklemmt: trifft die Volltextsuche nach
    // dem letzten Tastendruck ein, kann die Liste kuerzer geworden sein.
    _activeIdx(flat) {
      return flat.length ? Math.min(this.paletteIdx, flat.length - 1) : -1;
    },

    _scrollActiveIntoView() {
      this.$nextTick(() => {
        const el = this.$refs.paletteList?.querySelector('.palette-item--active');
        if (el) el.scrollIntoView({ block: 'nearest' });
      });
    },

    _ctx() {
      return featureCtx();
    },

    // ── Sektionen-Aufbau ──────────────────────────────────────────────────
    // Pro Render vielfach gelesen (jedes Item fragt paletteIsActive) → _memo.
    // Deps sind Referenzen: Catalog-Loader weisen ihre Listen neu zu; `pages`
    // und `tree` mutiert der Buchorganizer in-place, darum dort zusaetzlich die
    // Laenge. Geschlossen rechnet die Palette gar nicht — das x-for steht
    // hinter x-show und liefe sonst bei jeder Store-Aenderung mit.
    paletteSections() {
      if (!this.paletteOpen) return NO_SECTIONS;
      const root = window.__app || {};
      const ctx = this._ctx();
      const nav = Alpine.store('nav');
      const catalog = Alpine.store('catalog');
      const openPageId = root.showEditorCard ? (root.currentPage?.id ?? null) : null;
      const devMode = !!Alpine.store('session')?.devMode;
      const deps = [
        this.paletteQuery,
        ctx.selectedBookId, ctx.bookRole, ctx.buchtyp, ctx.cloudModelEffective,
        ...REQUIRED_CONFIG_FLAGS.map(k => ctx.config[k]),
        ctx.hasBooks, ctx.pageAside.chat, ctx.pageAside.ideen,
        nav.pages, (nav.pages || []).length,
        nav.tree, (nav.tree || []).length, root._chapterLabelMap,
        nav.werkstattDrafts,
        catalog.figuren, catalog.orte, catalog.szenen, catalog.globalZeitstrahl,
        root.recentFeatureKeys, root.recentPageIds, openPageId,
        Alpine.store('shell').uiLocale, devMode,
      ];
      return this._memo('sections', deps, () => buildPaletteSections({
        query: this.paletteQuery,
        ctx,
        devMode,
        recentFeatureKeys: root.recentFeatureKeys,
        recentPageIds: root.recentPageIds,
        openPageId,
        t: (k, p) => this._t(k, p),
        root,
        providers: PROVIDERS,
      }));
    },

    // ── Flach-Liste für Tastatur-Navigation ──────────────────────────────
    // Memo an der Sections-Referenz — spart O(N) Spread pro paletteIsActive.
    _flatItems() {
      const sections = this.paletteSections();
      return this._memo('flat', [sections], () => {
        const out = [];
        for (const sec of sections) {
          for (const it of sec.items) out.push({ ...it, sectionKey: sec.key });
        }
        return out;
      });
    },

    // ── Render-Helfer für Template ────────────────────────────────────────
    paletteItemId(sectionKey, itemKey) {
      return 'palette-opt-' + sectionKey + '-' + String(itemKey).replace(/[^\w-]/g, '_');
    },

    paletteSectionLabelId(sectionKey) {
      return 'palette-sec-' + sectionKey;
    },

    paletteIsActive(sectionKey, itemKey) {
      const flat = this._flatItems();
      const cur = flat[this._activeIdx(flat)];
      return !!cur && cur.sectionKey === sectionKey && cur.key === itemKey;
    },

    activeItemDomId() {
      const flat = this._flatItems();
      const cur = flat[this._activeIdx(flat)];
      if (!cur) return '';
      return this.paletteItemId(cur.sectionKey, cur.key);
    },

    // Aktueller Modus für Mode-Pill (nur wenn Prefix erkannt).
    // Memo pro paletteQuery — Template ruft die Funktion 3× pro Render.
    paletteCurrentMode() {
      return this._memo('mode', [this.paletteQuery], () => {
        const parsed = parseQuery(this.paletteQuery);
        if (parsed.mode === 'commands') return { key: 'commands', labelKey: 'palette.mode.commands', prefix: '>' };
        if (parsed.mode === 'provider') return { key: parsed.provider.key, labelKey: parsed.provider.sectionKey, prefix: parsed.provider.prefix };
        return null;
      });
    },

    // Legende der Prefix-Modi (für Empty-State), abgeleitet aus PROVIDERS.
    paletteLegendItems() {
      return PALETTE_LEGEND;
    },

    // Leerzustand der Liste: null (Treffer da bzw. leere Query), 'searching'
    // (Volltext-Anfrage zu DIESER Eingabe läuft noch), 'error' (sie ist
    // fehlgeschlagen), 'short' (`?` mit zu kurzer Eingabe: es wurde gar nicht
    // gesucht) oder 'empty'. Liest paletteSections() zuerst — deren
    // Aufbau stösst die Volltext-Anfrage erst an.
    paletteEmptyState() {
      if (!this.paletteQuery || this.paletteSections().length) return null;
      const q = fulltextQuery(this.paletteQuery);
      const bookId = Alpine.store('nav').selectedBookId || '';
      if (FULLTEXT?.isPending(q, bookId)) return 'searching';
      if (FULLTEXT?.hasError(q, bookId)) return 'error';
      if (!q && FULLTEXT && this.paletteCurrentMode()?.key === FULLTEXT.key) return 'short';
      return 'empty';
    },

    // Volltextsuche ausgefallen, obwohl die Liste andere Treffer zeigt: eigene
    // Zeile darunter, sonst hält man die Liste für vollständig.
    paletteFulltextFailed() {
      if (!this.paletteQuery || !this.paletteSections().length) return false;
      return !!FULLTEXT?.hasError(fulltextQuery(this.paletteQuery), Alpine.store('nav').selectedBookId || '');
    },

    paletteEmptyText() {
      const state = this.paletteEmptyState();
      return state ? this._t(PALETTE_EMPTY_KEY[state]) : '';
    },

    // Hover markiert nur bei ECHTER Zeigerbewegung. mouseenter feuert auch,
    // wenn die Pfeiltasten-Navigation die Liste unter dem ruhenden Zeiger
    // durchscrollt — die Markierung spraenge dann auf das Item unter der Maus.
    onItemPointerMove(event, sectionKey, itemKey) {
      const last = this._lastPointer;
      if (last && last.x === event.clientX && last.y === event.clientY) return;
      this._lastPointer = { x: event.clientX, y: event.clientY };
      const flat = this._flatItems();
      const idx = flat.findIndex(it => it.sectionKey === sectionKey && it.key === itemKey);
      if (idx >= 0 && idx !== this.paletteIdx) this.paletteIdx = idx;
    },

    _t(key, params) { return tLive(key, params); },

    renderLabelHtml(item) {
      if (item.labelKey) return highlight(this._t(item.labelKey), item.indices || []);
      return highlight(item.label || '', item.indices || []);
    },

    renderSubText(item) {
      if (item.kind === 'toggle' || item.kind === 'action') {
        return item.descKey ? this._t(item.descKey) : '';
      }
      return item.sub || '';
    },

    // ── Aktion ausführen ──────────────────────────────────────────────────
    // `sectionKey`: beim Klick aus dem Template (Enter reicht ein Item der
    // Flach-Liste, das ihn schon trägt). Nur fürs Nutzungs-Event.
    activateItem(item, sectionKey = item?.sectionKey, { beside = false } = {}) {
      if (!item) return;
      if (!item.available) {
        this._blockedClicks++;
        if (item.reasonKey) this._showToast(item.reasonKey);
        return;
      }
      const root = window.__app;
      if (!root) return;
      if (item.searchLog) logSearchChoice({ ...item.searchLog, mode: 'fts', via: 'palette' });
      const choice = this._choiceFor(item, sectionKey);

      // Karten-Toggle
      // Palette-Semantik = "zur Karte gehen", nie zumachen. Manche
      // toggleXxxCard-Methoden schliessen beim 2. Klick; bei bereits offener
      // Karte daher nicht togglen, sondern nur hinscrollen.
      if (item.kind === 'toggle') {
        const fn = root[item.feature.toggle];
        if (typeof fn !== 'function') return;
        const alreadyOpen = !!root[item.feature.flag];
        this.closePalette({ jump: true, choice });
        if (alreadyOpen) {
          const card = EXCLUSIVE_CARDS.find(c => c.flag === item.feature.flag);
          if (card) root._scrollToCardByKey?.(card.key);
          return;
        }
        // Gezaehlt wird die Oeffnung vom Show-Flag-Watch (features-usage.js);
        // die Palette gibt ihm nur die Quelle mit — ein eigener Track-Call
        // zaehlte jede Oeffnung doppelt.
        markNextUsageSource(item.feature.key, 'palette');
        fn.call(root);
        return;
      }
      // Globale Aktion bzw. Provider-Item. `run` darf async sein — dann faengt
      // erst das `.catch` am Promise den Fehler, nicht das try.
      const pageId = beside && item.available && root.canOpenPageAside?.('peek') ? /^page:(.+)$/.exec(item.key)?.[1] : null;
      const run = pageId ? () => root.openSectionPeek(pageId) : (item.kind === 'action' ? item.feature.run : item.run);
      if (typeof run !== 'function') return;
      this.closePalette({ jump: true, choice });
      const label = item.kind === 'action' ? '[palette action]' : '[palette provider]';
      try {
        Promise.resolve(run(root)).catch(e => console.error(label, e));
      } catch (e) { console.error(label, e); }
    },

    // Auswahl fürs Nutzungs-Event: Item mit Sektion und Platz (1-basiert) in
    // der Flach-Liste, wie die Tastatur-Navigation sie sieht.
    _choiceFor(item, sectionKey) {
      const flat = this._flatItems();
      const idx = flat.findIndex(it => it.sectionKey === sectionKey && it.key === item.key);
      return { item: { ...item, sectionKey }, rank: idx >= 0 ? idx + 1 : 0 };
    },

    // Am Overlay (Bubbling aus dem ganzen Panel): Chords nicht an die window-
    // Kürzel darunter weiterreichen. stopPropagation lässt Browser-Defaults
    // (Kopieren, Einfügen, Alles markieren) unberührt.
    onOverlayKeydown(event) {
      if (isBlockedPaletteChord(event)) event.stopPropagation();
    },

    // Mausklick im Panel nimmt dem Suchfeld den Fokus nicht weg: die ganze
    // Tastatur (Tippen, Pfeile, Esc) hängt am Feld bzw. am Overlay und wäre
    // nach einem Klick auf eine Überschrift oder einen deaktivierten Eintrag tot.
    onPanelMousedown(event) {
      if (event.target !== this.$refs.paletteInput) event.preventDefault();
    },

    onOverlayClick(event) {
      if (event.target === event.currentTarget) this.closePalette();
    },

    // ── Disabled-Toast ───────────────────────────────────────────────────
    _showToast(key) {
      this.paletteToast = this._t(key);
      if (this._toastTimer) clearTimeout(this._toastTimer);
      this._toastTimer = setTimeout(() => { this.paletteToast = ''; }, 2200);
    },
  }));
}
