// Verweise vom Analyse-Ergebnis in den Text:
//   Alpine.data('mentionPages') — Abschnitte, in denen ein Eintrag vorkommt
//     (Fragment partials/mention-pages.html; Figuren, Schauplätze, Songs).
//   Alpine.data('entryPlaces')  — Stelle eines Eintrags in seiner Listenzeile
//     (Fragment partials/entry-places.html).
//   Alpine.data('quotePages')   — Abschnitt, in dem ein Zitat steht (POST /quote-pages).
import { fetchJson } from './utils.js';

const VISIBLE = 12;
// So viele Zitate nimmt POST /quote-pages je Aufruf an (MAX_QUOTES in routes/quote-pages.js).
export const QUOTE_BATCH = 400;

/** Erwähnungen in Leseordnung (`pages` = $store.nav.pages); Unbekanntes fällt weg. */
export function sortMentions(vorkommen, pages) {
  if (!vorkommen?.length) return [];
  const pos = new Map((pages || []).map((p, i) => [Number(p.id), i]));
  return vorkommen.filter(m => pos.has(Number(m.page_id)))
    .sort((a, b) => pos.get(Number(a.page_id)) - pos.get(Number(b.page_id)));
}

const UNKNOWN_IDX = 9999;

/** Stellen eines Listeneintrags in Leseordnung, je `{ key, ref }` (ref = x-entity-ref):
 *  seine Abschnitte; nur ohne bekannten Abschnitt seine Kapitel. Mit `all` stehen auch die
 *  Kapitel da, aus denen kein Abschnitt gezeigt wird.
 *  Vermutete Abschnitte zählen nicht, dann steht das Kapitel da.
 *  `pages`: `[{ page_id, count }]`, IDs oder — ohne ID — `{ name, kapitel }`.
 *  `chapters`: `[{ chapter_id, name }]`. `name`: Wortlaut, zu dem der Sprung scrollt, wo er
 *  wörtlich fällt. `grouped`: der Gruppen-Kopf nennt ein einzelnes Kapitel schon.
 *  `pageIdx`/`chapterIdx`: Buchposition einer ID, 9999 = unbekannt; `pageChapter`: Kapitel-ID eines Abschnitts. */
export function entryPlaces({ pages, chapters, name, grouped, all } = {}, { pageIdx, chapterIdx, pageChapter }) {
  const found = new Map();
  for (const p of pages || []) {
    if (p == null || p.vermutet) continue;
    const { page_id: id = null, count = 0, name: titel, kapitel } = typeof p === 'object' ? p : { page_id: p };
    const idx = id != null ? pageIdx(Number(id)) : UNKNOWN_IDX;
    if (id != null ? idx === UNKNOWN_IDX : !titel) continue;
    const key = id != null ? `s${id}` : `s:${kapitel || ''}|${titel}`;
    if (found.has(key)) continue;
    found.set(key, { key, idx, ref: id != null
      ? { type: 'seite', id, snippet: (count && name) || undefined }
      : { type: 'seite', name: titel, kapitel } });
  }
  if ((all || !found.size) && chapters?.length && !(grouped && chapters.length === 1)) {
    // Kapitel der gezeigten Abschnitte: IDs und Namen getrennt, ein Kapitel kann «10» heissen.
    const refs = [...found.values()].map(p => p.ref);
    const ids = new Set(refs.filter(r => r.id != null).map(r => String(pageChapter?.(r.id) ?? '')));
    const names = new Set(refs.filter(r => r.id == null).map(r => r.kapitel));
    for (const c of chapters) {
      const key = `k${c.chapter_id ?? ':' + c.name}`;
      if (c.chapter_id == null && !c.name) continue;
      if ((c.chapter_id != null && ids.has(String(c.chapter_id))) || (c.name && names.has(c.name))) continue;
      found.set(key, { key, idx: c.chapter_id != null ? chapterIdx(c.chapter_id) : UNKNOWN_IDX,
        ref: { type: 'kapitel', id: c.chapter_id, name: c.name } });
    }
  }
  return [...found.values()].sort((a, b) => a.idx - b.idx);
}

/** Steht das Zitat nirgends im heutigen Text? Erst nach der Antwort der Suche wahr. */
export function quoteIsMissing(pageIds, id) {
  return Object.prototype.hasOwnProperty.call(pageIds, id) && pageIds[id] == null;
}

export function registerPassageLinks() {
  if (typeof window === 'undefined' || !window.Alpine) return;

  window.Alpine.data('mentionPages', (vorkommen, name) => ({
    mentionAll: false,
    mentionList() { return sortMentions(vorkommen(), this.$store.nav.pages); },
    mentionShown() { return this.mentionAll ? this.mentionList() : this.mentionList().slice(0, VISIBLE); },
    // Nichts belegt, die Bedeutungssuche schlägt eine Stelle vor.
    mentionGuess() { return !!this.mentionList()[0]?.vermutet; },
    mentionRest() { return this.mentionList().length - this.mentionShown().length; },
    // Ohne wörtliche Nennung (count 0: Szene oder Ereignis) gibt es keine Stelle zum Hinscrollen.
    mentionRef(m) { return { type: 'seite', id: m.page_id, count: m.count, snippet: (m.count && name()) || undefined }; },
  }));

  // `all`: alle Stellen zeigen, wo die Zeile kein Detail zum Aufklappen hat.
  window.Alpine.data('entryPlaces', (spec) => ({
    _places() {
      const root = window.__app;
      const pages = this.$store.nav.pages || [];
      return entryPlaces(spec(), { pageIdx: id => root._pageIdIdx(id), chapterIdx: id => root._chapterIdIdx(id),
        pageChapter: id => pages[root._pageIdIdx(Number(id))]?.chapter_id });
    },
    placeShown() { const l = this._places(); return spec().all ? l : l.slice(0, 1); },
    placeMore() { return spec().all ? 0 : Math.max(0, this._places().length - 1); },
    placeMoreTip() {
      const n = this.placeMore();
      if (!n) return null;
      const app = window.__app;
      return this._places()[0].ref.type === 'seite' ? app.tn('mentions.morePages', n) : app.tn('mentions.moreChapters', n);
    },
  }));

  window.Alpine.data('quotePages', () => {
    // Bewusst nicht im State: quoteLoad läuft per x-effect. Läse er den Schlüssel
    // reaktiv, löste das Zurücksetzen nach einem Fehler sofort die nächste Anfrage aus.
    let quoteKey = '';
    return {
      quotePageIds: {},
      // Per x-effect aufgerufen: lädt nur, wenn sich die Zitate geändert haben.
      async quoteLoad(quotes) {
        const list = (quotes || []).filter(q => q?.zitat);
        const bookId = this.$store.nav.selectedBookId;
        const key = JSON.stringify([bookId, list]);
        if (!bookId || key === quoteKey) return;
        quoteKey = key;
        this.quotePageIds = {};
        if (!list.length) return;
        try {
          for (let from = 0; from < list.length; from += QUOTE_BATCH) {
            const batch = list.slice(from, from + QUOTE_BATCH);
            const { pages } = await fetchJson(`/quote-pages/${bookId}`, {
              method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ quotes: batch }),
            });
            if (key !== quoteKey) return;
            const found = Object.fromEntries(batch.map((q, i) => [this._quoteId(q.zitat, q.chapter_id), pages[i]]));
            this.quotePageIds = { ...this.quotePageIds, ...found };
          }
        } catch (e) {
          // Ohne Verweis bleibt das Zitat lesbar; der nächste Anlass versucht es wieder.
          if (key === quoteKey) quoteKey = '';
          console.warn('[quote-pages]', e?.message || e);
        }
      },
      _quoteId(zitat, chapterId) { return `${chapterId ?? ''}|${zitat}`; },
      quotePage(zitat, chapterId = null) { return this.quotePageIds[this._quoteId(zitat, chapterId)] ?? null; },
      quoteMissing(zitat, chapterId = null) { return quoteIsMissing(this.quotePageIds, this._quoteId(zitat, chapterId)); },
    };
  });
}
