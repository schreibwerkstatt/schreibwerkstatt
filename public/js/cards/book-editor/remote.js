// Bucheditor: fremde Saves live übernehmen (anderer User, anderes Gerät,
// anderer Tab dieses Browsers). Meldung: EVT.PAGE_REMOTE_CHANGED aus der
// Collab-Schicht (app-collab.js#_applyCollabChanges, tree/catchup.js).
//
// Je Block-Zustand:
//  - unverändert: der Server-Stand zieht nach. Gleicher Text (Umbenennen,
//    Verschieben bewegen nur den Stempel) → nur Stempel und Name, DOM und
//    Undo-Verlauf bleiben. Anderer Text → `_applyBlockHtml` mit Verlaufs-
//    Hebung (wie der stille Merge): eigene Schritte bleiben rückgängig machbar,
//    ein Undo führt nie hinter den fremden Stand zurück.
//  - ungespeichert (dirty), weder speichernd noch im Konflikt: sofort mergen
//    (`planBlockMerge`), nicht erst beim nächsten Save. Kollisionsfrei → der
//    gemergte Stand steht im Block (Caret bleibt, Verlauf gehoben), Basis =
//    Server-Stand, Block bleibt dirty. Kollision → nur das Banner, kein Modal
//    mitten im Tippen; der nächste Autosave rechnet den Merge (conflict.js).
//  - speichernd, im Konflikt, oder die Karte lädt gerade: die Meldung wird je
//    Abschnitt vorgemerkt und nach Save, Konfliktauflösung bzw. Laden
//    nachgeholt (`_flushRemotePending`). Ebenso eine Meldung, die während des
//    Reads derselben Seite kommt — der laufende Read kennt den neuen Stand
//    vielleicht noch nicht.
//
// Entwürfe fasst das Nachladen nie an: ein sauberer Block hat keinen eigenen,
// und der Schlüssel gilt je Abschnitt — ein Notebook-Editor (oder anderer Tab)
// kann dort einen ungesendeten Entwurf liegen haben. Nur der Merge in einen
// ungespeicherten Block schreibt den EIGENEN Entwurf auf der neuen Basis nach
// (Invariante 18).
// Methoden werden in bookEditorCard gespreadet.

import { contentRepo } from '../../repo/content.js';
import { isNoChange } from '../../editor/shared/save-pipeline.js';
import { remoteAuthorFrom } from '../../editor/shared/page-conflict.js';
import { planBlockMerge } from './conflict.js';

// Laufende Nachlade-Reads und vorgemerkte Meldungen je Seite (Modul statt
// Karten-State: nichts davon ist Anzeige, und ein Set im Alpine-Proxy brauchte
// es nicht). Es gibt genau eine Bucheditor-Karte; `_load` räumt `pending`.
const inflight = new Set();
const pending = new Set();

// Nur ein NEUERER Server-Stand zieht nach. Eine verspätete Antwort (eigener
// Save kam während des Reads dazwischen) trägt einen älteren Stempel und darf
// die neuere Fassung im Block nicht ersetzen. Unlesbare Stempel: nur «anders».
function isNewer(remoteAt, localAt) {
  if (remoteAt === localAt) return false;
  const r = Date.parse(remoteAt);
  const l = Date.parse(localAt);
  if (Number.isFinite(r) && Number.isFinite(l)) return r > l;
  return true;
}

// Block hält gerade einen Ablauf, der selbst gegen den Server-Stand rechnet.
function held(block) {
  return block.saving || !!block.conflict;
}

export function clearRemotePending() {
  pending.clear();
}

export const bookEditorRemoteMethods = {
  async _pullRemoteBlock(pageId) {
    const id = Number(pageId);
    if (this.loading) { pending.add(id); return; }
    const block = this._blockById(id);
    if (!block || block.deleted) return;
    if (held(block)) { pending.add(id); return; }
    // Mehrfach-Meldungen (Stream + Drift-Probe) bündeln — aber merken: der
    // laufende Read kann vor dem gemeldeten Save gelesen haben.
    if (inflight.has(id)) { pending.add(id); return; }
    inflight.add(id);
    pending.delete(id);
    let remote = null;
    try { remote = await contentRepo.loadPage(id, { fresh: true }); }
    catch { /* nächste Meldung bzw. Save rechnet neu */ }
    finally { inflight.delete(id); }
    if (remote?.updated_at) this._applyRemotePage(id, remote);
    if (pending.has(id)) await this._flushRemotePending(id);
  },

  _applyRemotePage(id, remote) {
    const block = this._blockById(id);
    if (!block || block.deleted || this.loading) return;
    if (held(block)) { pending.add(id); return; }
    if (typeof remote.name === 'string' && remote.name && remote.name !== block.name) this._syncBlockName?.(block, remote.name);
    if (!isNewer(remote.updated_at, block.originalUpdatedAt)) return;
    const html = remote.html || '';
    if (block.dirty) { this._mergeRemoteIntoDirty(block, remote); return; }
    if (isNoChange(block.html, html)) {
      // Nur der Stempel ist gewandert (Umbenennen, Verschieben, gleicher Text):
      // DOM und Verlauf bleiben.
      block.originalHtml = html;
      block.originalUpdatedAt = remote.updated_at;
      window.__app?.noteEditStatusSaved?.(id, remote.updated_at, { textChanged: false });
      return;
    }
    this._applyBlockHtml(block, html, { base: block.originalHtml, remote: html });
    block.originalHtml = html;
    block.originalUpdatedAt = remote.updated_at;
    window.__app?.noteEditStatusSaved?.(id, remote.updated_at);
    this._scheduleCommentRecompute?.();
  },

  // Ungespeicherter Block, fremder Save kam an: jetzt mergen statt beim
  // nächsten Save. Kollision → Banner (Basis bleibt), der nächste Autosave
  // rechnet frisch und speichert die kollisionsfreien Absätze trotzdem.
  _mergeRemoteIntoDirty(block, remote) {
    this._syncBlockIds(block);
    const html = remote.html || '';
    const plan = planBlockMerge(block.originalHtml, block.html, html);
    if (plan.kind === 'clean') {
      this._applyBlockHtml(block, plan.html, { base: block.originalHtml, remote: html });
      block.originalHtml = html;
      block.originalUpdatedAt = remote.updated_at;
      block.dirty = true;
      this._writeBlockDraft(block);
      this._scheduleCommentRecompute?.();
      return;
    }
    if (plan.kind !== 'collision') return;   // ohne Block-IDs: der Save entscheidet
    block.conflict = {
      remoteHtml: html,
      remoteUpdatedAt: remote.updated_at,
      ...remoteAuthorFrom(remote),
      mergeable: true,
    };
    block.saveError = this._conflictText(block.conflict, 'hint');
  },

  // Vorgemerkte Meldungen nachholen: nach dem Laden (alle), nach Save bzw.
  // Konfliktauflösung eines Blocks (`pageId`). Hält der Block noch, bleibt die
  // Marke stehen.
  async _flushRemotePending(pageId = null) {
    const ids = pageId != null ? [Number(pageId)] : [...pending];
    for (const id of ids) {
      if (!pending.has(id)) continue;
      const block = this._blockById(id);
      if (!block || block.deleted) { pending.delete(id); continue; }
      if (this.loading || held(block) || inflight.has(id)) continue;
      await this._pullRemoteBlock(id);
    }
  },
};
