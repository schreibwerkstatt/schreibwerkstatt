// Geteilte Imports + Modul-Konstanten der appViewMethods-Submodule.
import { htmlToText, fetchJson, fetchJsonRetry, escHtml, decorateMentions } from '../../utils.js';
import { computeTodayRing, computeWeekBars, computeWritingStreak } from '../../today-ring.js';
import { EXCLUSIVE_CARDS, hiddenForBuchtyp, matchesRequiredBuchtyp } from '../../cards/feature-registry.js';
import { contentRepo } from '../../repo/content.js';
import { readDraft, clearDraft } from '../../editor/draft-storage.js';
import { setLastPageId, getLastPageId } from '../../local-prefs.js';
import { dropJumpFiltersOf, resetFilterScopes, restoreFilterScopes } from '../../filter-persist.js';
import { getDeviceId } from '../../device-id.js';
import { EVT } from '../../events.js';
import { settleUnsaved, unsavedBlocks } from '../../unsaved.js';
import { settleShowLoads } from '../../cards/card-lifecycle.js';
import { startViewSwitch, endViewSwitch, isViewSwitchVisible } from '../view-switch.js';
import { claimNav } from '../nav-intent.js';
import { KONTINUITAET_FILTER_DEFAULTS, KONTINUITAET_VIEW_DEFAULTS } from '../../book/kontinuitaet-view.js';
import { SZENEN_VIEW_DEFAULTS } from '../../book/szenen-stats.js';
import { CHAPTER_VIEW_DEFAULTS } from '../../cards/chapter-group-view.js';

// Filterleisten der Katalog-Karten. Sie leben in `Alpine.store('catalogUi')` und
// werden pro Buch im localStorage gehalten — Mechanik, Spec-Form und die drei
// Vorgaenge (restore/reset/persist) stehen in [public/js/filter-persist.js].
// Hier ist die SSoT der Scopes: persist (`app-init.js`-Watcher), restore
// (`_restoreBookPrefs`) und reset (`resetView`) lesen alle daraus.
// Die Filterleisten der uebrigen Karten (Plot, Weltfakten, Recherche, Quellen,
// Titel-Werkstatt) liegen im Karten-State und laufen ueber `filterScopes` in
// `setupCardLifecycle` — gleiche Mechanik, anderer Host.
// `flag`: Karte, deren Ausblenden oder erneutes Anklicken einen Sprung-Filter
// zurücknimmt (filter-persist.js#dropJumpFiltersOf).
export const FILTER_SCOPES = [
  { scope: 'figurenFilters',      key: 'figurenFilters',      flag: 'showFiguresCard',      defaults: { kapitelId: '', seiteId: '', suche: '', typ: '', sort: '', vorschlaege: '', ohneRand: '' } },
  { scope: 'ereignisseFilters',   key: 'ereignisseFilters',   flag: 'showEreignisseCard',   defaults: { figurId: '', kapitelId: '', seiteId: '', typ: '', subtyp: '', suche: '', jahrVon: '', jahrBis: '' } },
  { scope: 'szenenFilters',       key: 'szenenFilters',       flag: 'showSzenenCard',       defaults: { wertung: '', figurId: '', kapitelId: '', seiteId: '', ortId: '', suche: '', sort: '' } },
  { scope: 'orteFilters',         key: 'orteFilters',         flag: 'showOrteCard',         defaults: { figurId: '', kapitelId: '', szeneId: '', suche: '', ohneSzene: '', ohneEltern: '', vonMir: '' } },
  { scope: 'songsFilters',        key: 'songsFilters',        flag: 'showSongsCard',        defaults: { figurId: '', kapitelId: '', genre: '', kontextTyp: '', art: '', suche: '' } },
  { scope: 'kontinuitaetFilters', key: 'kontinuitaetFilters', defaults: KONTINUITAET_FILTER_DEFAULTS },
  // Ansicht-Menüs (Gruppierung nach Kapitel; Kontinuität auch: welche Triage-Stände
  // die Liste führt) — eigene Scopes, damit «Filter zurücksetzen» und Sprünge die
  // Ansicht nicht anfassen.
  { scope: 'szenenView',          key: 'szenenView',          defaults: SZENEN_VIEW_DEFAULTS },
  { scope: 'figurenView',         key: 'figurenView',         defaults: CHAPTER_VIEW_DEFAULTS },
  { scope: 'orteView',            key: 'orteView',            defaults: CHAPTER_VIEW_DEFAULTS },
  { scope: 'songsView',           key: 'songsView',           defaults: CHAPTER_VIEW_DEFAULTS },
  { scope: 'kontinuitaetView',    key: 'kontinuitaetView',    defaults: KONTINUITAET_VIEW_DEFAULTS },
];

// Kartenwechsel als sanfter Cross-Fade (View Transitions API). Progressive
// Enhancement: ohne Browser-Support (oder ohne DOM, Unit-Tests) läuft der
// Callback direkt. Der Callback muss den DOM-Endzustand herstellen — Alpine
// flusht reaktive Änderungen erst im nextTick, darum gehört das Warten (und
// der Scroll, damit der neue Snapshot die Endposition zeigt) mit hinein.
// Reduced-Motion wird CSS-seitig gekappt (tokens/motion.css).
// Vor dem neuen Snapshot wartet der Callback kurz auf die Lade-Hooks der eben
// eingeblendeten Karten (card-lifecycle.js#settleShowLoads), damit die Karte
// geladen einblendet statt leer mit nachspringenden Kacheln. Solange zeigt der
// Browser den alten Stand eingefroren — deshalb der Deckel.
const SHOW_LOAD_WAIT_MS = 250;
// `switchToken` (app/view-switch.js): der Kartenwechsel-Indikator geht IM
// Callback aus, vor dem neuen Snapshot — sonst nähme der Cross-Fade die neue
// Karte gedimmt auf und hellte sie danach sichtbar auf.
//
// Steht der Indikator schon (langsamer Wechsel, meist ein kalter Mount), läuft
// KEIN Cross-Fade: während des Transition-Callbacks malt der Browser gar nicht,
// auch der Compositor nicht — Spinner und Balken frören ein, und genau in dieser
// Phase (Rendern der neuen Karte) sähe die App wieder tot aus (gemessen am
// Prod-Buch: ~1 s Standbild). Der User hat das Signal ja schon; die Karte
// blendet über ihr eigenes `cardFadeIn` ein.
//
// Aufgenommen wird nur die alte Ansicht im Hauptbereich (Name hier, Blende in
// layout/view-switch.css): sie blendet über der neuen aus, die neue steht schon echt
// darunter und blendet per `cardFadeIn` ein. Was die Transition aufnimmt, nimmt bis zu
// ihrem Ende keinen Klick an: weder das Fenster noch die neue Karte gehören darum hinein.
// Was fest über dem Hauptbereich liegt, braucht ein eigenes Bild über der alten Ansicht.
const OVER_MAIN_SEL = '.job-queue-bar, .job-toast, .ablage-popover, .session-banner';
let vtSeq = 0;
const nameView = (on) => {
  const main = document.getElementById('main-content');
  if (main) main.style.viewTransitionName = on ? 'view-old' : '';
};
const nameOver = (on) => document.querySelectorAll(OVER_MAIN_SEL).forEach((el, i) => {
  el.style.viewTransitionName = on ? `over-${i}` : '';
});

export async function _withCardTransition(ctx, apply, { switchToken = null } = {}) {
  if (typeof document === 'undefined' || typeof document.startViewTransition !== 'function'
      || isViewSwitchVisible()) {
    await apply();
    // Im selben Tick wie der Flag-Wechsel: die neue Karte rendert ungedimmt.
    endViewSwitch(switchToken);
    await ctx.$nextTick?.();
    return;
  }
  const run = async () => {
    try {
      await apply();
      await ctx.$nextTick?.();
      await settleShowLoads(SHOW_LOAD_WAIT_MS);
    } finally {
      endViewSwitch(switchToken);
    }
    await ctx.$nextTick?.();
    if (nr === vtSeq) nameView(false);
  };
  const nr = ++vtSeq;
  nameView(true);
  nameOver(true);
  const vt = document.startViewTransition(run);
  // `ready`/`finished` rejecten (unbehandelt), wenn der Browser die Transition
  // überspringt — etwa bei verstecktem Tab ("skipped because document
  // visibility state is hidden"). Schlucken, sonst löst das ein
  // unhandledrejection aus. Der DOM-Endzustand steht via updateCallbackDone.
  vt.ready?.catch(() => {});
  vt.finished?.catch(() => {}).then(() => { if (nr === vtSeq) { nameView(false); nameOver(false); } });
  await vt.updateCallbackDone.catch(() => {});
}

// Generischer Karten-Toggle. Liest Behavior-Felder aus EXCLUSIVE_CARDS-Entry
// (onReclick, requiresBook, loadDeps, auditEvent) und
// kapselt die Open/Close/Refresh-Pfade. Bespoke-Toggles (kapitelReview, ideen,
// chat, tree) leben weiterhin als eigene Methoden.
// `opts.skipCardScroll` unterdrückt den Sprung an den Karten-Anfang. Gesetzt von
// den zusammengesetzten Navigationen (`openFigurById` & Co.), die gleich danach
// die getroffene ZEILE ins Bild scrollen: beide Scrolls laufen sonst als
// konkurrierende Smooth-Animationen, und landen sie im selben Frame, schluckt
// der Browser den zweiten — das Ziel bliebe ausserhalb des Bildes. Wer keine
// Zeile im Sinn hat, bekommt den Karten-Scroll unverändert.
// Rückgabe `false`: die Karte ging nicht auf (card-request.js#openCardWith).
export async function _toggleCardGeneric(entry, opts = {}) {
  if (this[entry.flag]) {
    if (entry.onReclick === 'refresh') {
      // Erneuter Klick heisst «zeig mir die Karte»: ein Sprung-Filter fällt
      // vor dem Neuladen zurück auf den Stand der Filterleiste (filter-persist.js).
      claimNav(this);
      dropJumpFiltersOf(entry.flag);
      window.dispatchEvent(new CustomEvent(EVT.CARD_REFRESH, { detail: { name: entry.refreshName || entry.key } }));
      if (!opts.skipCardScroll) this._scrollToCardByKey(entry.key);
    } else {
      // Schliessen = derselbe Weg wie das `x` im Karten-Header (`closeCard`).
      await this.closeCard(entry.key);
    }
    return;
  }
  if (entry.requiresBook && !this.$store.nav.selectedBookId) return false;
  // Admin-Karten (`admin`-Feld der Registry) nur für globale Admins — deckt
  // Deep-Links (#admin/…) und Palette; der Server prüft ohnehin (requireAdmin).
  if (entry.admin && !this.$store.session.currentUser?.isAdmin) return false;
  // Claude-only-Karten (Kontinuität/Erzählprofil) für Nicht-Claude gar nicht öffnen —
  // deckt Deep-Links (#kontinuitaet) + Palette-Klicks ab, falls sie durchrutschen.
  if (entry.requiresCloudModel && (this.$store.config?.effectiveProviderClass || 'cloud') !== 'cloud') return false;
  // Buchtyp-Ausschluss (z.B. Figuren/Plot/Buchsatz in einem journalistischen
  // Ressort) auch hier pruefen, nicht nur in der Palette — sonst oeffnet ein
  // Deep-Link (#plot) eine Karte, die es fuer dieses Buch nicht geben soll.
  if (hiddenForBuchtyp(entry, this.currentBuchtyp?.())) return false;
  // Und der positive Fall: eine Karte mit `requiresBuchtyp` (Titel-Werkstatt,
  // Struktur, Tagebuch-Rueckschau) darf ein Deep-Link nicht in einem Buch
  // oeffnen, fuer dessen Typ es sie nicht gibt — die Palette blendet sie dort
  // aus, `#titel` im Roman kam bisher trotzdem durch.
  if (!matchesRequiredBuchtyp(entry, this.currentBuchtyp?.())) return false;
  // Erst hier ein Wechsel: ein Klick, der nichts öffnen darf, überholt niemanden.
  const current = claimNav(this);
  // Offene Eingaben der Karte, die jetzt zuginge, zuerst klären (unsaved.js).
  if (unsavedBlocks() && !(await settleUnsaved())) return false;
  // Partial VOR der Transition laden — Netzwerk gehört nicht in den
  // View-Transition-Callback (der friert das Rendering ein). Der Indikator
  // (app/view-switch.js) läuft ab hier, bis der Cross-Fade die neue Karte hat.
  if (!current()) return false;
  const sw = await startViewSwitch([entry.partial]);
  let shown = false;
  try {
    // Partial nicht ladbar (Netz weg): nicht umschalten — sonst schlösse der
    // Wechsel die alte Ansicht und zeigte eine leere Karten-Hülle.
    if (entry.partial && !(await this._ensurePartial(entry.partial))) return false;
    await _withCardTransition(this, () => {
      if (!current()) return;
      this._closeOtherMainCards(entry.key);
      this[entry.flag] = true;
      shown = true;
    }, { switchToken: sw });
  } finally {
    endViewSwitch(sw);
  }
  if (!shown) return false;
  if (!opts.skipCardScroll) this._scrollToCardByKey(entry.key);
  if (entry.auditEvent) this.logAuditEvent?.(entry.auditEvent, { book: this.$store.nav.selectedBookId });
  if (entry.loadDeps?.length) {
    const tasks = [];
    for (const dep of entry.loadDeps) {
      const empty = !(this[dep.skipIfNonEmpty]?.length);
      if (empty && typeof this[dep.method] === 'function') {
        tasks.push(this[dep.method](this.$store.nav.selectedBookId));
      }
    }
    if (tasks.length) await Promise.all(tasks);
  }
}

// Auto-generierte Toggle-Methoden — eine pro EXCLUSIVE_CARDS-Eintrag (ausser
// `bespoke: true`). Werden in `appViewMethods` gespreaded, damit Alpine sie
// als reguläre Methoden auf der Root-Component sieht (Templates, Hash-Router,
// Palette rufen `toggleXxxCard()` direkt).
export const generatedToggles = {};
for (const entry of EXCLUSIVE_CARDS) {
  if (entry.bespoke || !entry.toggle) continue;
  generatedToggles[entry.toggle] = async function(opts) { return _toggleCardGeneric.call(this, entry, opts || {}); };
}

// View-Steuerung: Exklusivität zwischen Buch-/Seiten-Karten, Seitenauswahl,
// Reset-Logik beim Buch-/Seitenwechsel. Buchebenen-Features und Editor sind
// gegenseitig exklusiv (siehe CLAUDE.md-Regel "Feature-Toggle").

export { startViewSwitch, endViewSwitch };
export { settleUnsaved, unsavedBlocks };
export { EVT, EXCLUSIVE_CARDS, clearDraft, computeTodayRing, computeWeekBars, computeWritingStreak, contentRepo, decorateMentions, escHtml, fetchJson, fetchJsonRetry, getDeviceId, getLastPageId, htmlToText, readDraft, resetFilterScopes, restoreFilterScopes, setLastPageId };
