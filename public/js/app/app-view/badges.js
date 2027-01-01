// Teil von appViewMethods (siehe Facade app-view.js).
import { fetchJson } from './_shared.js';
import { openPageComments } from '../../cards/share-link-comments.js';
import { isOpenIdee, ideenPlace } from '../../book/ideen-shared.js';
import { openPassages } from '../../book/idee-passage.js';

export const badgesMethods = {
  /** Klick auf die Kommentar-Plakette im Baum. */
  openPageComments(pageId) { return openPageComments(this, pageId); },

  // Lädt Badge-Counts (offene Ideen, Chat-Sessions) für die geöffnete Seite.
  // Race-safe: prüft pageId gegen aktuelle Seite vor Set, falls User schnell wechselt.
  async _loadPageBadgeCounts(pageId) {
    this.$store.kontinuitaet?.ensure(); // einmal je Buch, für den Knopf «Kontinuität»
    try {
      // Fehler (Netz/5xx) → null statt []: sonst zeigte die Plakette „0 offene
      // Ideen" und der Tree-Indikator verlöre seinen Punkt. Bei null bleibt der
      // bisherige Stand stehen.
      // Einabschnitts-Kapitel: die Ideen-Karte zeigt Abschnitt + Kapitel als
      // einen Ort (ideenPlace) — die Knopf-Plakette zählt darum beide.
      const soleChapterId = ideenPlace(this.$store.nav.tree, { kind: 'page', id: pageId })?.chapterId ?? null;
      const [ideen, sessions, chapterIdeen] = await Promise.all([
        fetchJson(`/ideen?page_id=${pageId}`).catch(() => null),
        fetchJson(`/chat/sessions/${pageId}`).catch(() => null),
        soleChapterId ? fetchJson(`/ideen?chapter_id=${soleChapterId}`).catch(() => null) : [],
      ]);
      if (this.currentPage?.id !== pageId) return;
      // Recherche-Count aus der buchweit geladenen Map (kein Extra-Request);
      // wird bei Link-Änderungen in der Recherche-Karte frisch gehalten.
      const badges = this.$store.badges;
      this.currentPageRechercheCount = (badges.rechercheCounts || {})[pageId] || 0;
      // Plot-Beat-Count ebenfalls aus der buchweit geladenen Map (kein Extra-Request).
      this.currentPagePlotBeatCount = (badges.plotBeatCounts || {})[pageId] || 0;
      this.currentPageShareLinkCount = (badges.shareLinkCounts || {})[pageId] || 0;
      if (Array.isArray(sessions)) this.currentPageChatSessionCount = sessions.length;
      if (Array.isArray(ideen)) {
        // „Offen" = offen ODER in_arbeit (SSoT ideen-shared.js). Eine verworfene
        // Idee ist keine offene Pendenz und setzt darum keine Plakette.
        const openCount = ideen.filter(isOpenIdee).length;
        const chapterOpen = Array.isArray(chapterIdeen) ? chapterIdeen.filter(isOpenIdee).length : 0;
        this.currentPageIdeenOpenCount = openCount + chapterOpen;
        // Der Erledigt-Check prüft nur Abschnitts-Ideen — Kapitel-Ideen tragen keinen Hinweis.
        this.currentPageIdeenHintCount = ideen.filter(i => isOpenIdee(i) && i.check_hint).length;
        this.currentPageIdeePassages = openPassages(ideen, pageId);
        // Tree-Indikator mit frischer Wahrheit syncen (z.B. bei Cross-Tab-Edits).
        const next = { ...(badges.ideenCounts || {}) };
        if (openCount > 0) next[pageId] = openCount;
        else delete next[pageId];
        badges.ideenCounts = next;
      }
    } catch (e) {
      console.error('[loadPageBadgeCounts]', e);
    }
  },


  // Pro-Seite-Map offener Reviewer-Kommentare neu laden (neuer Kommentar, Resolve,
  // Delete): speist die Plakette im Baum und die Zeile in «Nächste Schritte».
  async refreshShareCommentCounts() {
    const bookId = this.$store.nav.selectedBookId;
    if (!bookId) return;
    try {
      const map = await fetchJson(`/share/api/page-comment-counts?book_id=${bookId}`).catch(() => null);
      if (!map || this.$store.nav.selectedBookId !== bookId) return;
      this.$store.badges.shareCommentCounts = map;
    } catch (e) {
      console.error('[refreshShareCommentCounts]', e);
    }
  },


  // Page- + Chapter-Map verknüpfter Plot-Beats neu laden (nach Kapitel-/Verwerfen-/
  // Lösch-Änderung in der Plot-Karte) und den Editor-Badge der offenen Seite
  // syncen. Beats hängen am Kapitel → Page-Count ist kapitelweit projiziert,
  // die Kapitelansicht liest chapterPlotBeatCounts direkt.
  async refreshPlotBeatCounts() {
    const bookId = this.$store.nav.selectedBookId;
    if (!bookId) return;
    try {
      const [pageMap, chapterMap] = await Promise.all([
        fetchJson(`/plot/page-beat-counts?book_id=${bookId}`).catch(() => null),
        fetchJson(`/plot/chapter-beat-counts?book_id=${bookId}`).catch(() => null),
      ]);
      if (this.$store.nav.selectedBookId !== bookId) return;
      if (pageMap) {
        this.$store.badges.plotBeatCounts = pageMap;
        if (this.currentPage?.id) this.currentPagePlotBeatCount = pageMap[this.currentPage.id] || 0;
      }
      if (chapterMap) this.$store.badges.chapterPlotBeatCounts = chapterMap;
    } catch (e) {
      console.error('[refreshPlotBeatCounts]', e);
    }
  },


  // Pro-Seite-Map aktiver Share-Links neu laden (nach Create/Revoke in der
  // Share-Karte) und den „Teilen"-Badge der offenen Seite syncen.
  async refreshShareLinkCounts() {
    const bookId = this.$store.nav.selectedBookId;
    if (!bookId) return;
    try {
      const map = await fetchJson(`/share/api/page-link-counts?book_id=${bookId}`).catch(() => null);
      if (!map || this.$store.nav.selectedBookId !== bookId) return;
      this.$store.badges.shareLinkCounts = map;
      if (this.currentPage?.id) this.currentPageShareLinkCount = map[this.currentPage.id] || 0;
    } catch (e) {
      console.error('[refreshShareLinkCounts]', e);
    }
  },

  // Buchweite Zähler-Maps gezielt neu laden (Live-Abgleich, app-collab-stream.js,
  // und die Karten nach eigenen Änderungen). `specs`: [{ url, key, page? }] —
  // `key` im badges-Store; `page` = Feld am Root, das den Wert der offenen
  // Seite spiegelt. Ein gescheiterter Read lässt die bisherige Map stehen:
  // auf wackligem Netz verschwänden die Plaketten sonst bis zum nächsten Laden.
  async _refreshBadgeMaps(specs) {
    const bookId = this.$store.nav.selectedBookId;
    if (!bookId) return;
    const maps = await Promise.all(specs.map((sp) => fetchJson(`${sp.url}${sp.url.includes('?') ? '&' : '?'}book_id=${bookId}`).catch(() => null)));
    if (this.$store.nav.selectedBookId !== bookId) return;
    specs.forEach((sp, i) => {
      const map = maps[i];
      if (!map || typeof map !== 'object') return;
      this.$store.badges[sp.key] = map;
      if (sp.page && this.currentPage?.id) this[sp.page] = map[this.currentPage.id] || 0;
    });
  },

  refreshIdeenCounts() {
    return this._refreshBadgeMaps([
      { url: '/ideen/counts', key: 'ideenCounts' },
      { url: '/ideen/counts?kind=chapter', key: 'chapterIdeenCounts' },
    ]);
  },

  // Anzahl am Ablage-Knopf im App-Kopf.
  refreshAblageCount() {
    return this._refreshBadgeMaps([{ url: `/stash/${this.$store.nav.selectedBookId}/count`, key: 'ablage' }]);
  },

  // `targetKind`: 'page' | 'chapter' | undefined (beide).
  refreshRechercheCounts(targetKind) {
    const specs = [];
    if (targetKind !== 'chapter') specs.push({ url: '/research/page-counts', key: 'rechercheCounts', page: 'currentPageRechercheCount' });
    if (targetKind !== 'page') specs.push({ url: '/research/chapter-counts', key: 'chapterRechercheCounts' });
    return this._refreshBadgeMaps(specs);
  },
};
