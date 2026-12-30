// Bucheditor: eigene, ungespeicherte Änderungen, deren Absätze anderswo in
// einen anderen Abschnitt gewandert sind. Methoden in den Card-Scope gespreadet.
//
// Zwei Fälle, beide über die Block-IDs (`data-bid`) — der Server behält sie
// beim Zusammenführen und Teilen (lib/content-store, ensureBlockIds ist
// idempotent):
//  - Zusammengeführt: der Abschnitt mit eigener Änderung ist weg (`deleted`,
//    structure.js#_onPageGone), seine Absätze stehen jetzt im Vorgänger.
//    «Übernehmen …» am Banner (`carryDeletedBlock`) sucht den Abschnitt, der
//    die Absätze trägt, mergt die eigene Änderung dorthin (Basis = der alte
//    Stand des gelöschten Abschnitts, Remote = der Ziel-Abschnitt) und räumt den
//    Block. Kein Ziel oder Kollision → Rückfrage, dann in die Ablage
//    (docs/ablage.md) statt verwerfen.
//  - Geteilt: im eigenen Abschnitt fehlt remote ein Absatz, den man selbst
//    geändert hat («remote gelöscht, lokal geändert» — sonst eine Kollision im
//    Modal, deren «Meine» ihn doppelt anlegte). `_relocateMovedBlocks` läuft vor
//    jedem Merge im Save-Pfad: steht der Absatz jetzt in einem anderen
//    Abschnitt und ist er dort unverändert, kommt die eigene Fassung dorthin;
//    hat ihn auch dort jemand geändert, geht die eigene Fassung in die Ablage.
//    In beiden Fällen fällt er aus Block und Basis — nie doppelt.
// Gesucht wird konservativ in den Nachbarn (Seitenbaum und Stream, je bis zu
// drei auf jeder Seite), jeweils frisch vom Server.

import { contentRepo } from '../../repo/content.js';
import { savePage } from '../../editor/shared/page-api.js';
import { clearDraftIfWriter } from '../../editor/draft-storage.js';
import { postStash } from '../../ablage/ablage-list.js';
import { planBlockMerge, replaceBlocksByBid, sameAfterCleaning } from './conflict.js';

const NEIGHBORS = 3;
const MAX_CANDIDATES = 6;
const realBid = (bid) => !!bid && !/^__/.test(bid);

function blockMap(html) {
  const el = document.createElement('div');
  el.innerHTML = html || '';
  const map = new Map();
  for (const c of el.children) {
    const bid = c.getAttribute('data-bid');
    if (realBid(bid) && !map.has(bid)) map.set(bid, c.outerHTML);
  }
  return map;
}

// Ids um `id` herum, nach Abstand geordnet (−1, +1, −2, +2 …).
function around(list, id) {
  const i = list.indexOf(id);
  if (i < 0) return [];
  const out = [];
  for (let d = 1; d <= NEIGHBORS; d++) {
    if (list[i - d] != null) out.push(list[i - d]);
    if (list[i + d] != null) out.push(list[i + d]);
  }
  return out;
}

export const bookEditorRelocateMethods = {
  _relocateCandidates(pageId) {
    const nav = window.Alpine?.store('nav');
    const navIds = (nav?.pages || []).map((p) => Number(p.id));
    const streamIds = this.blocks.filter((b) => b.kind === 'page').map((b) => b.pageId);
    const ids = [...around(navIds, pageId), ...around(streamIds, pageId)];
    // Nicht mehr im Baum (gelöscht): die Baum-Nachbarn des Stream-Vorgängers.
    const prev = around(streamIds, pageId)[0];
    if (prev != null) ids.push(prev, ...around(navIds, prev));
    const out = [];
    for (const id of ids) {
      if (id === pageId || out.includes(id) || this._blockById(id)?.deleted) continue;
      out.push(id);
      if (out.length >= MAX_CANDIDATES) break;
    }
    return out;
  },

  // bid → frisch geladene Seite, die ihn trägt.
  async _findBidOwners(pageId, bids) {
    const owners = new Map();
    const wanted = new Set(bids.filter(realBid));
    for (const id of this._relocateCandidates(pageId)) {
      if (owners.size >= wanted.size) break;
      let page;
      try { page = await contentRepo.loadPage(id, { fresh: true }); } catch { continue; }
      if (!page || typeof page.html !== 'string') continue;
      const map = blockMap(page.html);
      const p = { id, name: page.name || '', html: page.html, updated_at: page.updated_at || null, blocks: map };
      for (const bid of wanted) if (!owners.has(bid) && map.has(bid)) owners.set(bid, p);
    }
    return owners;
  },

  // Neuen Stand in einen Abschnitt schreiben. Im Stream und frei: als
  // Änderung in den Block (Save-Queue, Merge-Schutz wie getippt). Im Stream,
  // aber selbst ungespeichert/speichernd/im Konflikt: nicht anfassen. Nicht im
  // Stream (neuer Abschnitt nach dem Teilen): direkt gegen seinen Stempel.
  async _writeIntoPage(page, html) {
    const tb = this._blockById(page.id);
    if (tb) {
      if (tb.deleted || tb.dirty || tb.saving || tb.conflict) return false;
      this._applyBlockHtml(tb, html, { base: tb.originalHtml, remote: page.html });
      tb.originalHtml = page.html;
      tb.originalUpdatedAt = page.updated_at;
      tb.dirty = true;
      this._writeBlockDraft(tb);
      this._enqueueSave(tb.pageId);
      return true;
    }
    try {
      await savePage(page.id, { html, source: 'book', writer: 'book', expectedUpdatedAt: page.updated_at });
      return true;
    } catch {
      return false;
    }
  },

  _postStash(bookId, body) {
    return postStash(bookId, body);
  },

  _relocateToast(key, params) {
    const app = window.__app;
    app?.setStatus?.(app.t(key, params), false, 8000);
  },

  // Fall «geteilt» (siehe Kopf). Ändert Block und Basis nur für Absätze, die
  // anderswo gelandet sind; alles andere bleibt dem Merge.
  async _relocateMovedBlocks(block, remote) {
    const bookId = this._stashBookId();
    // Kandidaten jetzt: die Suche liest Nachbarn nacheinander, und währenddessen
    // tippt der User weiter — übertragen wird darum, was DANACH im Block steht.
    // Enter in der Zwischenzeit klont die Block-ID: ohne eigene IDs hiesse «Absatz
    // hier weg» beide Hälften, übertragen wäre nur eine.
    const candidates = () => {
      this._syncBlockIds(block);
      const plan = planBlockMerge(block.originalHtml, block.html, remote.remoteHtml);
      if (plan.kind !== 'collision') return [];
      return plan.conflicts.filter((c) => realBid(c.bid) && c.remote_html == null && c.local_html && c.base_html);
    };
    const wanted = candidates();
    if (!wanted.length) return;
    const owners = await this._findBidOwners(block.pageId, wanted.map((c) => c.bid));
    if (!owners.size) return;
    const moved = candidates();
    const drop = {};
    const byPage = new Map();
    for (const c of moved) {
      const p = owners.get(c.bid);
      if (!p) continue;
      if (!byPage.has(p.id)) byPage.set(p.id, { page: p, apply: {}, stash: [] });
      const g = byPage.get(p.id);
      if (sameAfterCleaning(p.blocks.get(c.bid), c.base_html)) g.apply[c.bid] = c.local_html;
      else g.stash.push(c.local_html);
    }
    for (const { page, apply, stash } of byPage.values()) {
      const bids = Object.keys(apply);
      if (bids.length && await this._writeIntoPage(page, replaceBlocksByBid(page.html, apply))) {
        for (const bid of bids) drop[bid] = '';
        this._relocateToast('bookEditor.moved.applied', { name: page.name });
      } else if (bids.length) {
        stash.push(...bids.map((bid) => apply[bid]));
      }
      if (stash.length && await this._stashHtml(stash.join(''), bookId)) {
        for (const c of moved) if (owners.get(c.bid)?.id === page.id && !(c.bid in drop)) drop[c.bid] = '';
        this._relocateToast('bookEditor.moved.stashed', { name: page.name });
      }
    }
    // Während des Schreibens am Absatz weitergetippt: die neuere Fassung steht
    // nur hier — im Block lassen, der Merge meldet sie als Kollision.
    const now = new Map(candidates().map((c) => [c.bid, c.local_html]));
    for (const c of moved) if (c.bid in drop && now.get(c.bid) !== c.local_html) delete drop[c.bid];
    if (!Object.keys(drop).length) return;
    const oldBase = block.originalHtml;
    const newBase = replaceBlocksByBid(oldBase, drop);
    this._applyBlockHtml(block, replaceBlocksByBid(block.html, drop), { base: oldBase, remote: newBase });
    block.originalHtml = newBase;
    this._writeBlockDraft(block);
  },

  // Ablage des GELADENEN Buchs: beim Buchwechsel sichert `_resetSession` erst,
  // wenn schon das neue Buch gewählt ist.
  _stashBookId() {
    return this._loadedBookId ?? window.Alpine?.store('nav')?.selectedBookId;
  },

  async _stashHtml(html, bookId = this._stashBookId()) {
    if (!bookId || !html) return false;
    try { await this._postStash(bookId, { html, pageId: null }); return true; } catch { return false; }
  },

  // Fall «zusammengeführt»: «Übernehmen …» am Banner des gelöschten Blocks.
  async carryDeletedBlock(block) {
    if (!block?.deleted || block._relocating) return;
    block._relocating = true;
    const bookId = this._stashBookId();
    try {
      const bids = [...blockMap(block.originalHtml).keys()];
      const owners = await this._findBidOwners(block.pageId, bids);
      const counts = new Map();
      for (const p of owners.values()) counts.set(p, (counts.get(p) || 0) + 1);
      const target = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
      if (target) {
        const plan = planBlockMerge(block.originalHtml, block.html, target.html);
        if (plan.kind === 'clean' && await this._writeIntoPage(target, plan.html)) {
          this._relocateToast('bookEditor.deleted.carried', { name: target.name });
          this._dropDeletedBlock(block);
          return;
        }
      }
      const app = window.__app;
      const ok = await app?.appConfirm?.({ message: app.t('bookEditor.deleted.stashConfirm', { name: block.name || '' }) });
      if (ok) await this.stashDeletedBlock(block, bookId);
    } finally {
      block._relocating = false;
    }
  },

  // «In Ablage» am Banner: Text des gelöschten Blocks ablegen, dann räumen.
  async stashDeletedBlock(block, bookId = this._stashBookId()) {
    if (!block?.deleted) return;
    if (!await this._stashHtml(block.html, bookId)) {
      const app = window.__app;
      app?.setStatus?.(app.t('ablage.error.save'), true, 8000);
      return;
    }
    this._relocateToast('bookEditor.deleted.stashed', { name: block.name || '' });
    this._dropDeletedBlock(block);
  },

  _dropDeletedBlock(block) {
    clearDraftIfWriter(block.pageId, 'book', { savedAt: block._draftAdoptedAt });
    this._removeBlock(block);
  },
};
