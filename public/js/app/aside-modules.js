// Verzeichnis der Leisten neben dem Notebook-Editor: ein Eintrag je Leiste. Neue
// Leiste = Eintrag hier, Partial in index.html und
// `PANELS` in lib/usage-events.js. Gegated: aside-split-single-place.test.mjs.
//
//   slot      Name in `asideSlot`/`asideSecond`
//   partial   Partial der Karte
//   icon, label  Eintrag im Menü im Kopf (app-view/aside-areas.js), Reihenfolge = Menü
//   card      Karte im DOM
//   focus     wohin der Fokus beim Öffnen per Tastatur geht
//   inside    «Fokus schon in der Leiste», wo `focus` nicht die ganze Leiste umfasst
//   list      ohne Eingabefeld: kein Zitat aus der Markierung
//   code      physische Ziffer zu ⌘/Strg+Shift (editor/aside-hotkeys.js)
//   hotkey    ID in hotkeys.js#HOTKEYS: Hinweis nach dem Mausklick im Menü im Kopf
//   follows   geht beim Abschnittswechsel mit
//   anyPage   öffnet auch ohne offenen Abschnitt
//   yields    Rang, in dem sie der Ablage Platz macht (1 zuerst), ohne = nie
//   flag      `showXCard` der Karte, abgeleitet in app-root-getters.js
//   canOpen   darf sie hier auf? (Wurzel) → bool
export const ASIDE_MODULES = Object.freeze([
  { slot: 'ideen', flag: 'showIdeenCard', partial: 'ideen', icon: 'lightbulb', label: 'ideen.title',
    card: '#ideen-card', focus: '#ideen-card .ideen-input', code: 'Digit2', hotkey: 'pageIdeen', follows: true, yields: 1,
    canOpen: () => true },
  { slot: 'chat', flag: 'showChatCard', partial: 'chat', icon: 'message-square', label: 'chat.title',
    card: '#chat-card', focus: '#partial-chat .chat-input', code: 'Digit1', hotkey: 'chatOpen', follows: true,
    canOpen: (root) => !!root.canReview?.() && !root.currentPageEmpty },
  { slot: 'reference', flag: 'showReferenceCard', partial: 'reference', icon: 'book-open', label: 'reference.title',
    card: '#reference-card', focus: '#reference-card .tabs-btn[aria-selected="true"]', inside: '#reference-card',
    list: true, code: 'Digit9', hotkey: 'pageReference', anyPage: true, yields: 4,
    canOpen: () => true },
  { slot: 'kontinuitaet', flag: 'showKontinuitaetAsideCard', partial: 'kontinuitaet-aside', icon: 'git-compare', label: 'kontinuitaet.title',
    card: '#kontinuitaet-aside-card', focus: '#kontinuitaet-aside-card .kont-aside-scroll',
    list: true, follows: true, yields: 3,
    canOpen: (root) => root.$store.kontinuitaet.openCount(root.currentPage.id) > 0 },
  { slot: 'peek', flag: 'showSectionPeekCard', partial: 'section-peek', icon: 'columns', label: 'sectionPeek.title',
    card: '#section-peek-card', focus: '#section-peek-card .section-peek__body', inside: '#section-peek-card',
    list: true, code: 'Digit0', hotkey: 'pagePeek', follows: true, yields: 2,
    canOpen: (root) => (root.$store.nav.pages || []).length > 1 },
]);

// Kapitel-Ideen: dieselbe Karte und dasselbe Kürzel wie 'ideen', aber neben der
// Kapitelbewertung und dort allein. Darum nicht im Verzeichnis oben: sie steht in keinem Menü.
export const CHAPTER_IDEEN = Object.freeze({
  slot: 'ideen-chapter', view: 'kapitel', partial: 'ideen', label: 'ideen.titleChapter',
  card: '#ideen-card', focus: '#ideen-card .ideen-input', code: 'Digit2', hotkey: 'pageIdeen',
  canOpen: (root) => !!root.showKapitelReviewCard && !!root.kapitelReviewChapterId,
});

// Die Ablage ist keine Leiste, belegt aber eine Hälfte wie eine (ablage/ablage-panel.js).
export const ABLAGE_MODULE = Object.freeze({
  slot: 'ablage', partial: 'ablage-panel', icon: 'package', label: 'ablage.title',
  card: '#ablage-panel', focus: '#ablage-panel .ablage-scroll', list: true,
  hotkey: 'pageAblage',
});

const BY_SLOT = new Map([...ASIDE_MODULES, CHAPTER_IDEEN, ABLAGE_MODULE].map(m => [m.slot, m]));

export const ASIDE_SLOTS = Object.freeze(ASIDE_MODULES.map(m => m.slot));
/** Leisten in der Reihenfolge, in der sie der Ablage Platz machen; der Chat nie. */
export const ASIDE_YIELDS = Object.freeze(ASIDE_MODULES.filter(m => m.yields)
  .sort((a, b) => a.yields - b.yields).map(m => m.slot));

export const asideModule = (slot) => BY_SLOT.get(slot) || null;
export const asidePartial = (slot) => BY_SLOT.get(slot)?.partial || slot;
