// Plot-Werkstatt: «Strang entwickeln» — was je Strang noch fehlt (gerechnet, kein
// KI-Call) und die Übergabe an den Plot-Chat als vorbereitete Frage. Gesendet wird
// nie von selbst: ein Chat-Lauf kostet, und der Autor ergänzt oft einen Gedanken.
// Anzeige: plot-strang.html im Reiter «Prüfen», dazu der Eintrag im Strang-Menü.

import { boardChatOpen } from '../../chat/board-chat.js';
import { childChapterMap, findChapterItem } from '../tree/chapter-items.js';

const hasText = (s) => !!String(s || '').trim();

/**
 * Lücken je Strang, in Strang-Reihenfolge.
 *   geplant   — nicht verworfene Beats, die noch nicht im Buch stehen
 *   ohneText  — davon ohne Beschreibung
 *   ohneZeit  — davon ohne Zeit; 0, wenn das Board gar keine Zeiten führt
 *   leereAkte — Akte der eigenen (sonst der geteilten) Struktur ohne Beat des
 *               Strangs; archivierte zählen nicht
 *   ideen     — offene Ideen im Kapitel des Strangs (`ideenByChapterTree`)
 */
export function threadGaps({ acts, threads, beats, ideenByChapter }) {
  const live = (beats || []).filter(b => !b.verworfen);
  const usesTime = live.some(b => hasText(b.zeit));
  const all = acts || [];
  return [...(threads || [])].sort((a, b) => a.position - b.position).map(thread => {
    const own = live.filter(b => b.thread_id === thread.id);
    const geplant = own.filter(b => b.status !== 'im_buch');
    const scope = all.some(a => a.thread_id === thread.id) ? thread.id : null;
    const used = new Set(own.map(b => b.act_id));
    return {
      thread,
      geplant: geplant.length,
      ohneText: geplant.filter(b => !hasText(b.beschreibung)).length,
      ohneZeit: usesTime ? geplant.filter(b => !hasText(b.zeit)).length : 0,
      leereAkte: all.filter(a => (a.thread_id ?? null) === scope && !a.archiviert && !used.has(a.id))
        .sort((a, b) => a.position - b.position),
      ideen: Number(ideenByChapter?.[thread.chapter_id]) || 0,
    };
  });
}

/** Offene Ideen je gefragtem Kapitel: am Kapitel selbst, an seinen Abschnitten und in
 *  allen Unterkapiteln. `tree` = nav.tree; Kapitel ohne Ideen fehlen im Ergebnis. */
export function ideenByChapterTree(tree, chapterIds, chapterCounts, pageCounts) {
  const kids = childChapterMap(tree || []);
  const sum = (id, item) => (Number(chapterCounts?.[id]) || 0)
    + (item?.pages || []).reduce((n, p) => n + (Number(pageCounts?.[p.id]) || 0), 0)
    + (kids.get(item?.id) || []).reduce((n, k) => n + sum(k.id, k), 0);
  const out = {};
  for (const id of chapterIds) {
    const n = id == null ? 0 : sum(id, findChapterItem(tree || [], id));
    if (n) out[id] = n;
  }
  return out;
}

export const strangMethods = {
  threadGapRows() {
    const { chapterIdeenCounts, ideenCounts } = Alpine.store('badges');
    const { tree } = Alpine.store('nav');
    return this._memo('threadGaps', [this.acts, this.threads, this.beats, chapterIdeenCounts, ideenCounts, tree, window.__app._treeRev],
      () => threadGaps({
        acts: this.acts, threads: this.threads, beats: this.beats,
        ideenByChapter: ideenByChapterTree(tree, this.threads.map(t => t.chapter_id), chapterIdeenCounts, ideenCounts),
      }));
  },

  /** Stränge mit offener Planung: ein Akt ohne Beat oder ein Beat ohne Beschreibung. */
  threadGapCount() {
    return this.threadGapRows().filter(r => r.leereAkte.length || r.ohneText).length;
  },

  /** Zeile unter dem Strangnamen: nur was fehlt, sonst «nichts offen». */
  threadGapText(row) {
    const app = window.__app;
    const parts = [];
    if (row.geplant) parts.push(app.tn('plot.strang.geplant', row.geplant));
    if (row.ohneText) parts.push(app.tn('plot.strang.ohneText', row.ohneText));
    if (row.ohneZeit) parts.push(app.tn('plot.strang.ohneZeit', row.ohneZeit));
    if (row.ideen) parts.push(app.tn('plot.strang.ideen', row.ideen));
    return parts.join(', ') || app.t('plot.strang.nichts');
  },

  _threadQuestion(thread) {
    const app = window.__app;
    const row = this.threadGapRows().find(r => r.thread.id === thread.id);
    return [
      app.t('plot.strang.frage.start', { name: thread.name }),
      row?.leereAkte.length ? app.t('plot.strang.frage.akte', { akte: row.leereAkte.map(a => `«${a.name}»`).join(', ') }) : '',
      row?.ohneText ? app.tn('plot.strang.frage.text', row.ohneText) : '',
      app.t('plot.strang.frage.auftrag'),
    ].filter(Boolean).join(' ');
  },

  // Neues Gespräch mit vorbereiteter Frage (chat/chat-draft.js). Ein eigener
  // Entwurf im Eingabefeld wandert hinter die Frage; eine noch unveränderte
  // frühere Vorlage wird ersetzt.
  async developThread(thread) {
    if (!thread) return;
    this.closeActionMenu();
    const typed = (this.plotChatInput || '').trim();
    const own = typed === this._strangFrage ? '' : typed;
    const text = [this._threadQuestion(thread), own].filter(Boolean).join('\n\n');
    this._strangFrage = own ? null : text;
    if (!boardChatOpen('plot')) await this.togglePlotChat();
    await this.preparePlotChatDraft(text);
    // Aus dem Kasten heraus zeigt `$root` auf dessen collapsible, nicht auf die Karte:
    // der Fokus der Draft-Methode fände das Eingabefeld nicht.
    this.$nextTick(() => {
      const ta = document.querySelector('#plot-chat-card .plot-chat-input');
      if (!ta) return;
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
    });
  },
};
