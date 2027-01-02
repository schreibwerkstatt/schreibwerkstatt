import { contentRepo } from '../repo/content.js';
import { getLastBookId } from '../local-prefs.js';
import { sweepOrphanBookKeys } from '../storage-sweep.js';
import { compareText, tFetchError } from '../i18n.js';
import { readsFresh } from './tree/load.js';

// Buchliste laden, Startbuch waehlen, Optionen der Buchwahl-Combobox. Den Baum
// des gewaehlten Buchs laedt tree/load.js#loadPages. In den Root gespreadet
// (app.js); `this` = die Alpine-Komponente.

/**
 * Startbuch waehlen — reine Funktion, damit die Regel testbar ist und nicht in
 * der Ladepipeline versteckt liegt. Greift nur, wenn der Hash kein Buch vorgibt
 * (Aufruf der Stamm-URL) oder das gewaehlte Buch nicht mehr in der Liste steht.
 *
 * Reihenfolge, und jede Stufe hat einen Grund:
 *   1. `serverBookId` — die Antwort von `GET /me/books/last-opened`, also der
 *      groesste `book_shelf.last_opened_at`-Zeitstempel dieses Users. Der Server
 *      ist Schiedsrichter, nicht der letzte Schreiber: genau das kann ein
 *      lokaler Merker nicht leisten, denn `localStorage` ist browserweit und
 *      NICHT pro Tab — bei mehreren offenen Tabs (je ein Buch) gewinnt dort der
 *      zuletzt GELADENE, und nach einem Deploy-Reload aller Tabs entscheidet die
 *      Netz-Latenz.
 *   2. `storedId` — der lokale Rueckfall (`sw:lastBookId`). Fuer den ersten
 *      Besuch auf diesem Geraet und fuer offline. Rueckfall, nie Korrektur der
 *      Server-Antwort.
 *   3. Erstes Buch der Liste (Server-Reihenfolge: alphabetisch). Willkuerlich,
 *      aber nur noch fuer „noch nie ein Buch geoeffnet".
 *
 * Beide Kandidaten werden gegen die Liste geprueft: sie kann inzwischen anders
 * aussehen (Zugriff entzogen, Buch geloescht) — und archivierte Buecher kommen
 * nicht in Frage, weil sie aus der eigenen Liste geraeumt wurden und die
 * Buchwahl-Combobox sie ebenfalls nicht zeigt. Ist ALLES archiviert, wird
 * trotzdem eines gewaehlt: ein Start ohne Buch waere eine leere App.
 */
export function pickStartBook(books, { serverBookId = '', storedId = '' } = {}) {
  const list = Array.isArray(books) ? books : [];
  if (!list.length) return '';
  const candidate = (id) => (id
    ? list.find(b => !b.archived && String(b.id) === String(id))
    : null);
  const chosen = candidate(serverBookId) || candidate(storedId)
    || list.find(b => !b.archived) || list[0];
  return String(chosen.id);
}

export const bookListMethods = {
  async loadBooks(opts = {}) {
    try {
      this.setStatus(this.t('tree.connecting'), true);
      // Steht noch kein Buch (Boot auf der Stamm-URL), wird gleich ein Startbuch
      // gewaehlt — dafuer braucht es den Serverstand. PARALLEL zur Buchliste
      // anstossen, nicht danach: in Serie legte sich der Roundtrip auf den
      // Boot-Pfad, und bis zur Wahl waere kein Buch gewaehlt (leere Buchwahl im
      // ersten Frame). Beides landet, bevor entschieden wird.
      const lastOpenedPromise = this.$store.nav.selectedBookId
        ? null
        : this._serverLastOpenedBookId?.();
      this.$store.nav.books = await contentRepo.listBooks({ fresh: readsFresh(opts) });
      // Einmal pro Sitzung: Ansichts-Prefs gelöschter/entzogener Bücher räumen.
      const sweepEmail = this.$store.session.currentUser?.email;
      if (!this._bookPrefsSwept && sweepEmail) {
        this._bookPrefsSwept = true;
        sweepOrphanBookKeys(sweepEmail, this.$store.nav.books);
      }
      // Wake-Refresh: Caller (_refreshAfterWake) triggert loadPages selbst mit source='wake'.
      // Hier weiterzureichen würde Tree erneut clearen (loadPages ohne source) → Flicker.
      // skipPages: für Metadaten-only-Refreshes (Kategorie/Tag/Rename) — Pagetree bleibt stehen.
      const skipLoadPages = opts.source === 'wake' || opts.skipPages === true;
      // Pool fuer Filter-Pills aus aktuellem Bestand ableiten.
      const catIds = new Set();
      for (const b of this.$store.nav.books) {
        if (b.category_id) catIds.add(b.category_id);
      }
      // Kategorie-Namen aus globalem Pool nachladen (kein Snapshot pro Buch).
      if (catIds.size > 0 && this.bookFilterCategoryPool.length === 0) {
        try {
          const r = await fetch('/local/categories');
          if (r.ok) this.bookFilterCategoryPool = (await r.json()).categories || [];
        } catch (_) {}
      }
      if (!this.$store.nav.selectedBookId || !this.$store.nav.books.some(b => String(b.id) === String(this.$store.nav.selectedBookId))) {
        // Serverstand awaiten: die Wahl muss deterministisch sein. Ein
        // Hintergrund-Fetch, der nach der Entscheidung landet, wuerde entweder
        // nichts bewirken oder das Buch unter dem User wegziehen.
        // Der Fall ohne vorab angestossenes Promise ist der seltene zweite:
        // ein Buch WAR gewaehlt, steht aber nicht mehr in der Liste (Zugriff
        // entzogen, geloescht) — dort ist der Roundtrip in Serie in Ordnung.
        const serverBookId = await (lastOpenedPromise || this._serverLastOpenedBookId?.());
        this.$store.nav.selectedBookId = pickStartBook(this.$store.nav.books, {
          serverBookId,
          storedId: getLastBookId(this.$store.session.currentUser?.email),
        });
      }
      this.showBookCard = true;
      this.booksLoaded = true;
      this.setStatus(this.t('tree.booksFound', { n: this.$store.nav.books.length }), false, 4000);
      if (this.$store.nav.selectedBookId) this._loadBookRole(this.$store.nav.selectedBookId);
      // Quelle weiterreichen: sonst laedt `loadBooks({ source })` die Buchliste
      // frisch und den Baum trotzdem aus dem Cache — die halbe Antwort auf die
      // gestellte Frage. (Der Wake-Pfad ist oben ausgenommen und ruft
      // `loadPages` selbst, um den Tree nicht zweimal zu bauen.)
      if (!skipLoadPages) {
        const pageOpts = opts.source ? { source: opts.source }
          : opts.fresh === true ? { fresh: true }
          : {};
        await this.loadPages(pageOpts);
      }
    } catch (e) {
      console.error('[loadBooks]', e);
      this.setStatus(this.t('common.errorColon') + tFetchError(e));
    }
  },

  // Optionen fuer die Buchwahl-Combobox. Existieren Kategorien, kriegt jedes Buch
  // ein `group`-Feld (= Kategoriename) → die Combobox rendert Gruppen-Header
  // (siehe combobox.js#groupedRows). Reihenfolge: kategorisierte Buecher zuerst
  // (alphabetisch nach Kategorie, dann Titel), unkategorisierte unter einer
  // eigenen "Ohne Kategorie"-Gruppe am Ende. Hat kein Buch eine Kategorie, bleibt
  // `group` leer → flache Liste (byte-gleich zum ungruppierten Verhalten).
  // Liest this.$store.nav.books + this.bookFilterCategoryPool im x-effect → reaktiv getrackt.
  bookComboOptions() {
    const names = new Map(this.bookFilterCategoryPool.map(c => [String(c.id), c.name]));
    const selected = String(this.$store.nav.selectedBookId || '');
    // Regal-Zustand aus der Karte „Meine Buecher" (book_shelf, pro User):
    // Archiviertes verschwindet aus der Buchwahl — genau dafuer archiviert man.
    // Ausnahme ist das aktuell gewaehlte Buch: es aus seiner eigenen Auswahl zu
    // entfernen liesse die Combobox leer aussehen, obwohl ein Buch offen ist.
    const source = this.$store.nav.books.filter(b => !b.archived || String(b.id) === selected);
    const hasCategories = source.some(b => b.category_id && names.has(String(b.category_id)));
    const uncategorized = hasCategories ? this.t('book.filter.uncategorized') : '';
    const opts = source.map(b => {
      const cat = b.category_id ? names.get(String(b.category_id)) : null;
      return { value: String(b.id), label: b.name, group: cat || uncategorized, pinned: !!b.pinned };
    });
    // Angeheftete zuerst — in beiden Varianten (mit und ohne Kategorien), sonst
    // haengt die Wirkung des Pins daran, ob Kategorien gepflegt sind. Ohne
    // Kategorien bleibt die Server-Reihenfolge darunter erhalten (stabil ueber
    // den Index): eine Alphabetisierung waere eine Verhaltensaenderung fuer
    // jeden, der nichts angeheftet hat.
    const byPin = (a, b) => (a.pinned === b.pinned ? 0 : a.pinned ? -1 : 1);
    if (!hasCategories) {
      const idx = new Map(opts.map((o, i) => [o, i]));
      return opts.sort((a, b) => byPin(a, b) || idx.get(a) - idx.get(b));
    }
    return opts.sort((a, b) => {
      const p = byPin(a, b);
      if (p) return p;
      const au = a.group === uncategorized, bu = b.group === uncategorized;
      if (au !== bu) return au ? 1 : -1; // Unkategorisierte ans Ende
      if (a.group !== b.group) return compareText(a.group, b.group);
      return compareText(a.label, b.label);
    });
  },
};
