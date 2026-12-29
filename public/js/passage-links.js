// Verweise vom Analyse-Ergebnis in den Text:
//   Alpine.data('mentionPages') — Abschnitte, in denen ein Eintrag vorkommt
//     (Fragment partials/mention-pages.html; Figuren, Schauplätze, Songs).
//   Alpine.data('quotePages')   — Abschnitt, in dem ein Zitat steht (POST /quote-pages).
import { fetchJson } from './utils.js';

const VISIBLE = 12;

/** Erwähnungen in Leseordnung (`pages` = $store.nav.pages); Unbekanntes fällt weg. */
export function sortMentions(vorkommen, pages) {
  if (!vorkommen?.length) return [];
  const pos = new Map((pages || []).map((p, i) => [Number(p.id), i]));
  return vorkommen.filter(m => pos.has(Number(m.page_id)))
    .sort((a, b) => pos.get(Number(a.page_id)) - pos.get(Number(b.page_id)));
}

export function registerPassageLinks() {
  if (typeof window === 'undefined' || !window.Alpine) return;

  window.Alpine.data('mentionPages', (vorkommen, name) => ({
    mentionAll: false,
    mentionList() { return sortMentions(vorkommen(), this.$store.nav.pages); },
    mentionShown() { return this.mentionAll ? this.mentionList() : this.mentionList().slice(0, VISIBLE); },
    mentionRest() { return this.mentionList().length - this.mentionShown().length; },
    // Ohne wörtliche Nennung (count 0: Szene oder Ereignis) gibt es keine Stelle zum Hinscrollen.
    mentionRef(m) { return { type: 'seite', id: m.page_id, count: m.count, snippet: (m.count && name()) || undefined }; },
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
          const { pages } = await fetchJson(`/quote-pages/${bookId}`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ quotes: list }),
          });
          if (key !== quoteKey) return;
          this.quotePageIds = Object.fromEntries(list.map((q, i) => [this._quoteId(q.zitat, q.chapter_id), pages[i]]));
        } catch (e) {
          // Ohne Verweis bleibt das Zitat lesbar; der nächste Anlass versucht es wieder.
          if (key === quoteKey) quoteKey = '';
          console.warn('[quote-pages]', e?.message || e);
        }
      },
      _quoteId(zitat, chapterId) { return `${chapterId ?? ''}|${zitat}`; },
      quotePage(zitat, chapterId = null) { return this.quotePageIds[this._quoteId(zitat, chapterId)] ?? null; },
    };
  });
}
