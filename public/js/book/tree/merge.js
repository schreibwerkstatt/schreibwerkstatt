import { EVT } from '../../events.js';
import { contentRepo } from '../../repo/content.js';
import { tFetchError } from '../../i18n.js';
import { readDraft, moveDraftToBackup } from '../../editor/draft-storage.js';
import { isSelectedBook } from '../../cards/book-guard.js';

// Zwei benachbarte Abschnitte zusammenfuehren. Konsument: Seitenbaum-
// Kontextmenue (tree-context-menu.js#pagetreeCtxMergeNext, bestimmt den
// Nachbarn). `this` = die Alpine-Komponente.

export const treeMergeMethods = {
  // Folgeabschnitt in diesen aufgehen lassen (Modell: lib/content-store/backends/
  // localdb-merge-anchors.js).
  // Laeuft auf A oder B gerade eine Bearbeitung, erst beenden lassen — sonst
  // schriebe der naechste Autosave den alten Text von A zurueck bzw. liefe auf
  // einen geloeschten Abschnitt. Ebenso ein ungesendeter Entwurf von B (offline,
  // Konflikt): der Server kennt ihn nicht, er fehlte im Ergebnis. Den von A
  // gleicht das naechste Oeffnen mit dem Server-Stand ab.
  async mergePages(a, b) {
    if (!a || !b || !this.canEdit()) return;
    const open = this.currentPage && [a.id, b.id].includes(this.currentPage.id);
    const query = { ids: [a.id, b.id], held: false };
    window.dispatchEvent(new CustomEvent(EVT.PAGES_UNSAVED_QUERY, { detail: query }));
    if ((open && (this.editMode || this.editDirty || this.focusActive)) || query.held) {
      this.setStatus(this.t('pagetreeCtx.mergeEditing'), false, 6000);
      return;
    }
    if (readDraft(b.id)) {
      this.setStatus(this.t('pagetreeCtx.mergeDraft', { name: b.name }), false, 8000);
      return;
    }
    const bookId = this.$store.nav.selectedBookId;
    const ok = await this.appConfirm({
      message: this.t('pagetreeCtx.mergeConfirm', { a: a.name, b: b.name }),
      confirmLabel: this.t('pagetreeCtx.mergeConfirmLabel'),
      cancelLabel: this.t('common.cancel'),
    });
    if (!ok) return;
    let out;
    try {
      out = await contentRepo.mergePageWithNext(a.id, {
        next_page_id: b.id,
        expected_updated_at: a.updated_at || null,
        next_expected_updated_at: b.updated_at || null,
      }, { bookId });
    } catch (e) {
      const code = e?.code || e?.body?.error_code;
      const key = {
        PAGE_CONFLICT: 'pagetreeCtx.mergeConflict',
        MERGE_NOT_ADJACENT: 'pagetreeCtx.mergeNotAdjacent',
        MERGE_BLOG_LINKED: 'pagetreeCtx.mergeBlogLinked',
        PAGE_LOCKED: 'pagetreeCtx.mergeLocked',
      }[code];
      this.setStatus(key ? this.t(key) : this.t('pagetreeCtx.mergeFailed', { detail: tFetchError(e) }), false, 8000);
      return;
    }
    // Entwurf, der waehrend der Rueckfrage entstand (anderer Tab): sichern.
    try { moveDraftToBackup(b.id); } catch {}
    if (!isSelectedBook(bookId)) return;
    // page_stats schreibt nur das Frontend nach einem Save (tree/stats.js); B's
    // Zeile fiel per CASCADE, A traegt noch seinen alten Umfang. Vorher A auf
    // A + B setzen: das Zusammenfuehren ist fuer den Schreibsprint netto null.
    if (out?.page) {
      const prevA = this.tokEsts?.[a.id];
      const prevB = this.tokEsts?.[b.id];
      const next = { ...this.tokEsts };
      delete next[b.id];
      if (prevA && prevB) {
        next[a.id] = {
          tok: (prevA.tok || 0) + (prevB.tok || 0),
          words: (prevA.words || 0) + (prevB.words || 0),
          chars: (prevA.chars || 0) + (prevB.chars || 0),
        };
      } else {
        delete next[a.id];
      }
      this.tokEsts = next;
      this._syncPageStatsAfterSave?.(out.page, out.page.html || '');
    }
    if (this.currentPage?.id === b.id) this.resetPage();
    // Bucheditor: Block von B entfernen, A nachziehen (book-editor/structure.js).
    this._removePageFromTree(b.id);
    window.dispatchEvent(new CustomEvent(EVT.PAGE_REMOTE_CHANGED, { detail: { pageId: a.id, kind: 'update' } }));
    await this.loadPages?.({ fresh: true });
    const merged = this._findTreePage(a.id);
    if (open && merged) await this.selectPage(merged);
    // Leser-Kommentare des zweiten Abschnitts gehören jetzt hierher.
    window.dispatchEvent(new CustomEvent(EVT.SHARE_COMMENTS_CHANGED));
    window.dispatchEvent(new CustomEvent(EVT.XREFS_CHANGED, { detail: { bookId: bookId ?? null } }));
    this.setStatus(this.t('pagetreeCtx.mergeDone', { name: a.name }), false, 5000);
  },
};
