// Computed-Getter der `lektorat`-Alpine-Root-Komponente.
//
// Export als Property-Descriptor-Map: Alpine-Proxy wrappt das Objekt nach
// `Alpine.data(...)`-Return; Getter-Aufrufe gehen durch den Proxy → Reaktivität
// + Dependency-Tracking funktionieren wie bei inline definierten Gettern.
// Object-Spread (`...getters`) würde Getter zur Spread-Zeit einmalig ausführen
// und als statische Werte kopieren — darum descriptor-basiertes
// `Object.defineProperties`.

import { aggregateLiveBookStats, charsToNormseiten } from '../utils.js';
import { ADMIN_CARDS } from '../cards/feature-registry.js';
import { layoutOf } from './window-layout.js';
import { ASIDE_MODULES, CHAPTER_IDEEN } from './aside-modules.js';
import { changeAsides } from './aside-change.js';

// `showXCard` einer Leistenkarte als Sicht auf `asideSlot`/`asideSecond` (app-state.js).
// Lesend wie ein gewoehnliches Flag (Templates, `setupCardLifecycle({ showFlag })`);
// schreibend belegt `true` die Leiste allein, `false` raeumt sie nur, wenn sie gerade
// diese Karte zeigt — ein verspaetetes `showChatCard = false` schliesst also nie die
// Referenz, die inzwischen dort steht. Die Ideen-Karte steht auch fuer die Kapitel-Ideen.
function asideFlag(slot) {
  const mine = (s) => s === slot || (slot === 'ideen' && s === CHAPTER_IDEEN.slot);
  return {
    enumerable: true,
    configurable: true,
    get() { return mine(this.asideSlot) || mine(this.asideSecond); },
    set(v) {
      if (v) { changeAsides(this, { type: 'place', halves: [slot] }); return; }
      const shown = [this.asideSlot, this.asideSecond].find(mine);
      if (shown) changeAsides(this, { type: 'close', slot: shown });
    },
  };
}

export const asideFlagDescriptors = Object.fromEntries(ASIDE_MODULES.map(m => [m.flag, asideFlag(m.slot)]));

const fromLayout = (pick) => ({
  enumerable: true,
  configurable: true,
  get() { return pick(layoutOf(this)); },
});

export const rootGetterDescriptors = {
  // Admin-Startseite (admin-home.html): Kacheln aus der Karten-Registry
  // (`admin`-Feld in EXCLUSIVE_CARDS), ausgeblendet, sobald eine Admin-Karte
  // offen ist.
  adminHomeCards: {
    enumerable: true,
    configurable: true,
    get() { return ADMIN_CARDS; },
  },
  adminCardOpen: {
    enumerable: true,
    configurable: true,
    get() { return ADMIN_CARDS.some(c => this[c.flag]); },
  },

  ...asideFlagDescriptors,

  // Splits mit Leiste der Hauptebene (index.html, layout/aside-split.css), abgeleitet in
  // window-layout.js. Neben dem Editor steht eine Leiste:
  editorAsideOpen: fromLayout(l => l.notebookAside),
  // … oder eine Spalte, sei es nur die Ablage:
  editorColumnOpen: fromLayout(l => l.column),
  // Leiste, deren Hälfte gerade die Ablage einnimmt:
  asideBehindAblage: fromLayout(l => l.behind),
  // Was in der geteilten Spalte oben steht ('ablage' oder der Name der Leiste):
  asideTop: fromLayout(l => l.top),
  // Befundliste hinter die Leiste zurückgetreten (editor/lektorat-tuck.js):
  // Prüfmodus, Markierungen und Auswahl stehen weiter, nur die Liste fehlt.
  findingsTucked: {
    enumerable: true,
    configurable: true,
    get() { return !!(this.checkDone && this.findingsNarrow && this.editorColumnOpen); },
  },
  // Dasselbe für die Leser-Kommentare der Leseansicht.
  commentsTucked: {
    enumerable: true,
    configurable: true,
    get() { return !!(this.pageCommentRailOpen && !this.checkDone && this.commentsNarrow && this.editorColumnOpen); },
  },
  kapitelAsideOpen: fromLayout(l => l.kapitelAside),

  // Seitenbaum-Spalte: nur angemeldet, nicht fuer das Admin-Konto und nicht
  // ohne ein einziges Buch (der Baum haette nichts zu zeigen). Eine Bedingung
  // fuer Spalte (`.layout--no-sidebar`) und Inhalt (`x-show`), sonst bliebe
  // bei Abweichung eine leere Grid-Spalte stehen.
  hasSidebar: {
    enumerable: true,
    configurable: true,
    get() {
      return !!this.$store.session.currentUser && !this.isAdminOnly
        && !(this.booksLoaded && this.$store.nav.books.length === 0);
    },
  },

  // Seitenbaum-Σ: identisch zu Hero-Snapshot (overviewLatest) und Server-Total
  // (routes/sync.js#syncBook). Σ per-Seite-Stats — Titel zählen nicht.
  tokTotals: {
    enumerable: true,
    configurable: true,
    get() {
      const ts = this.tokEsts;
      // Cache-Schluessel ist Identitaet UND Eintragszahl. Die Identitaet allein
      // reicht nicht: Pfade, die eine frisch angelegte Seite eintragen, setzen
      // per Index-Assign (`tokEsts[id] = …`) und lassen die Identitaet stehen —
      // ein reiner Ref-Vergleich liefert dort dauerhaft den alten Wert zurueck,
      // im Erstfall inklusive `any: false`, sodass die Σ-Zeile des Seitenbaums gar
      // nicht erst erscheint. Die Zahl der Eintraege deckt Hinzufuegen und
      // Entfernen ab; geaenderte WERTE kommen ausschliesslich ueber eine
      // Reassignment (Save-Sync, Backfill, Buch-Sync) und damit ueber die
      // Identitaet. Der Zaehler kostet nichts Zusaetzliches — die Aggregation
      // darunter laeuft ohnehin ueber dieselben Keys.
      const size = ts ? Object.keys(ts).length : 0;
      const cache = this._tokTotalsCache;
      if (cache && cache.tokRef === ts && cache.size === size) return cache.value;
      const { chars, words, tok } = aggregateLiveBookStats(ts);
      const value = {
        chars, words, tok,
        normseiten: charsToNormseiten(chars),
        any: size > 0,
      };
      this._tokTotalsCache = { tokRef: ts, size, value };
      return value;
    },
  },

  // Der „Zuletzt bearbeitet auf <Gerät>"-Hint, gefiltert gegen den aktuellen
  // Seitenstand. `pageLastEditor` ist der Schnappschuss der letzten loadPage-
  // Antwort; jeder Save dieser Seite — egal welcher Pfad (Editor-Save, Autosave,
  // Konflikt-Auflösung, Lektorat-/Beleg-/Chat-Apply, Todo-Haken, Outbox-Flush) —
  // rückt `currentPage.updated_at` vor und macht den Schnappschuss damit zur
  // Vergangenheit: neuester Schreiber ist dann DIESES Gerät, und dafür sieht
  // `_resolvePageLastEditor` bewusst keinen Hinweis vor.
  //
  // Why abgeleitet statt als Reset in den Save-Pfaden: die Aussage des Banners
  // ist „der neueste Stand dieser Seite kam von Gerät X" — eine Funktion aus
  // (Schnappschuss, aktueller Stand). Als Regel fällt sie an EINER Stelle,
  // während acht Schreibpfade das Feld von Hand nullen müssten und der nächste
  // neue Schreibweg es vergisst. `pageLastEditor` bleibt dadurch die
  // unverfälschte Server-Antwort; nur die Anzeige urteilt über ihre Aktualität.
  pageLastEditorHint: {
    enumerable: true,
    configurable: true,
    get() {
      const le = this.pageLastEditor;
      if (!le) return null;
      const cur = this.currentPage?.updated_at;
      if (cur && le.updated_at && new Date(cur) > new Date(le.updated_at)) return null;
      return le;
    },
  },
};
