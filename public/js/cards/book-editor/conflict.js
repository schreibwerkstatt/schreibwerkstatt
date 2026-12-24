// Teil von bookEditorCard (Facade cards/book-editor-card.js): Block-Level-Merge
// bei Stale-Write und das Auflösungs-Modal des Bucheditors. Methoden in den
// Card-Scope gespreadet (gemeinsames `this`).
//
// Gleiche Regel wie im Notebook-Editor (docs/notebook-editor.md → «Block-Level-
// Merge bei Stale-Write»), eigene Glue: `base = originalHtml` des Blocks,
// `local = block.html` (Live-Stand nach den Reads), `remote` = frischer Server-
// Stand. Kollisionsfrei → still gemergt und gegen den Server-Stempel
// gespeichert; echte Block-Kollision → Modal (partials/book-editor-conflict.html)
// mit Meine/Andere/Beide je Stelle. Ohne Block-IDs in der Basis (Seite seit
// Einführung nie gespeichert) gibt es nichts zu mergen — dann bleibt das
// Banner mit «Meine Version übernehmen» / «Server-Version übernehmen».
//
// Erwartet aus der Card: `activePageId`, `conflictResolution`, `_blockById`,
// `_blockEl`, `_autosave`, `_enqueueSave`, `_historyDrop`/`_historyFor`/
// `_historyRebaseAround`.

import { FEATURE_BLOCK_MERGE } from '../../app/app-state.js';
import { contentRepo } from '../../repo/content.js';
import { tErrorRaw } from '../../i18n.js';
import { buildResolvedHtml, mergeBlocks, mergedToHtml } from '../../editor/shared/block-merge.js';
import { syncLiveBlockIds } from '../../editor/shared/block-ids.js';
import { captureBlockCaret, restoreBlockCaret } from '../../editor/shared/block-caret.js';
import { conflictDiffView } from '../../editor/shared/conflict-diff.js';
import { conflictText } from '../../editor/shared/conflict-text.js';
import { remoteAuthorFrom } from '../../editor/shared/page-conflict.js';
import { normalizeForCompare, serverEquivalentForm } from '../../editor/shared/html-clean.js';

// Kollision mitten im Tippen (Max-Autosave während einer langen Tipp-Strecke):
// das Modal wartet, bis seit der letzten Eingabe so viel Ruhe ist. Bis dahin
// steht nur das Banner; danach rechnet `reopenBookConflict` frisch — mit allem,
// was inzwischen getippt wurde.
export const CONFLICT_TYPING_GRACE_MS = 2500;

// ── Vergleichsform je Block ──────────────────────────────────────────────
// Nach einem Save trägt die Basis die vom Server bereinigte Fassung (verlinkte
// URL, Rand-Leerraum weg), der Block die Client-Fassung. Der Block-Merge
// vergleicht nur ohne `data-bid` und Leerraum — ein bloss bereinigungs-gleicher
// Absatz gälte als «lokal geändert» und kollidierte mit jeder fremden Änderung
// daran. Darum wird vor dem Merge jeder Block, der seinem Gegenstück in der
// Referenz bereinigungs-gleich ist (gleiche Regel wie der Dirty-Vergleich,
// save-pipeline.js#isNoChange), durch dieses ersetzt.
// Vorab der Text ohne Leerraum: bereinigungs-gleiche Fassungen unterscheiden
// sich nur in Rand-Leerraum und Auto-Links, nie im Text. Ohne Parser (Node
// ohne DOMParser) gilt nur Gleiches als gleich.
function plainText(html) {
  const el = document.createElement('div');
  el.innerHTML = html;
  return (el.textContent || '').replace(/[\s\u00a0]+/g, '');
}

export function sameAfterCleaning(a, b) {
  if (a == null || b == null) return false;
  if (a === b) return true;
  if (typeof DOMParser === 'undefined' || plainText(a) !== plainText(b)) return false;
  try {
    const na = serverEquivalentForm(normalizeForCompare(a));
    return !!na && na === serverEquivalentForm(normalizeForCompare(b));
  } catch {
    return false;
  }
}

function topBlocks(html) {
  const el = document.createElement('div');
  el.innerHTML = html || '';
  return el;
}

function blockMap(html) {
  const map = new Map();
  for (const c of topBlocks(html).children) {
    const bid = c.getAttribute('data-bid');
    if (bid && !map.has(bid)) map.set(bid, c.outerHTML);
  }
  return map;
}

export function canonicalizeBlocks(html, refHtml) {
  if (typeof document === 'undefined' || !html || !refHtml) return html;
  const ref = blockMap(refHtml);
  const el = topBlocks(html);
  let changed = false;
  for (const c of [...el.children]) {
    const r = ref.get(c.getAttribute('data-bid') || '');
    if (!r || r === c.outerHTML || !sameAfterCleaning(c.outerHTML, r)) continue;
    c.outerHTML = r;
    changed = true;
  }
  return changed ? el.innerHTML : html;
}

// Top-Level-Blöcke per `data-bid` austauschen (Teil-Save bei offener
// Kollision). Loser Inhalt bleibt, wie er ist.
export function replaceBlocksByBid(html, byBid) {
  const el = topBlocks(html);
  for (const c of [...el.children]) {
    const bid = c.getAttribute('data-bid');
    if (bid && Object.prototype.hasOwnProperty.call(byBid, bid)) c.outerHTML = byBid[bid];
  }
  return el.innerHTML;
}

// Merge-Plan aus drei Fassungen. Pure und darum unit-testbar.
//  - `{ kind: 'fallback' }`: kein Merge möglich (Flag aus, Basis ohne IDs,
//    Merge wirft).
//  - `{ kind: 'clean', html }`: kollisionsfrei, `html` ist der gemergte Stand.
//  - `{ kind: 'collision', merged, conflicts }`: mindestens eine Stelle haben
//    beide Seiten verschieden geändert.
export function planBlockMerge(baseHtml, localHtml, remoteHtml, { enabled = FEATURE_BLOCK_MERGE } = {}) {
  if (!enabled || !/\sdata-bid=/.test(baseHtml || '')) return { kind: 'fallback' };
  let m;
  try {
    const local = canonicalizeBlocks(canonicalizeBlocks(localHtml, baseHtml), remoteHtml);
    m = mergeBlocks(baseHtml, local, canonicalizeBlocks(remoteHtml || '', baseHtml));
  } catch (e) {
    // Wie der Notebook-Editor (#_computeBlockMerge): ein Merge, der wirft, ist
    // kein Netzfehler — klassischer Konflikt statt „offline".
    console.warn('[book-editor] Block-Merge gescheitert, klassischer Konflikt', e);
    return { kind: 'fallback' };
  }
  if (!m.conflicts.length) return { kind: 'clean', html: mergedToHtml(m.merged) };
  return { kind: 'collision', merged: m.merged, conflicts: m.conflicts };
}

// Teil-Save möglich: jede Kollision ist ein Absatz mit echter Block-ID, den
// beide Seiten geändert (nicht gelöscht, nicht neu angelegt) haben — dann lässt
// er sich per ID auf dem Server bei der fremden und in der Basis bei der alten
// Fassung halten.
function partialEligible(plan) {
  return plan.conflicts.every((c) => !/^__/.test(c.bid) && c.base_html && c.local_html && c.remote_html);
}

export const bookEditorConflictMethods = {
  // Block-IDs des Blocks eindeutig und vollständig halten (Chromium klont sie
  // beim Enter, neue Absätze haben keine) — vor jedem Save und Merge, sonst
  // verlöre der Merge einen der beiden Absätze mit derselben ID still. Aktiver
  // Block: im Live-DOM (reine Attribute, kein Caret-/Undo-Schritt), danach
  // `block.html` nachziehen. Inaktiver Block: über einen losgelösten Container
  // aus `block.html` — sein DOM trägt Anzeige-Artefakte (Diagramm-SVG, Badges).
  _syncBlockIds(block) {
    const active = this.activePageId === block.pageId ? this._blockEl(block.pageId) : null;
    const el = active || document.createElement('div');
    if (!active) el.innerHTML = block.html;
    if (syncLiveBlockIds(el, block.originalHtml)) block.html = el.innerHTML;
  },

  // Gemergten/aufgelösten Stand in den Block schreiben. Aktiver Block: DOM
  // direkt, Caret bleibt in seinem Block (shared/block-caret.js). Inaktiver
  // Block: `_rev++` → `_maybeRehydrate` schreibt ihn neu.
  //
  // Undo darf nie hinter den Merge zurück: es nähme die Remote-Blöcke wieder
  // heraus, und der nächste Save liefe gegen den neuen Stempel ohne 409 durch.
  // `rebaseFrom: { base, remote }` (stiller Merge) hebt den Verlauf auf den
  // Remote-Stand (history.js#_historyRebaseAround); ohne (Auflösung im Modal)
  // wird der Stand die neue Baseline des aktiven Blocks bzw. der Verlauf des
  // inaktiven verworfen.
  _applyBlockHtml(block, html, rebaseFrom = null) {
    const write = () => {
      block.html = html;
      const el = this.activePageId === block.pageId ? this._blockEl(block.pageId) : null;
      if (!el) { block._rev++; return null; }
      if (el.innerHTML !== html) {
        const caret = captureBlockCaret(el);
        el.innerHTML = html;
        restoreBlockCaret(el, caret);
        // Neue Knoten im aktiven Block: Suchtreffer nachziehen (inaktive
        // Blöcke erledigt das Re-Hydrate, activation.js#_maybeRehydrate).
        this._scheduleFindRefresh?.();
      }
      return el;
    };
    if (rebaseFrom && this._historyRebaseAround?.(block, write, rebaseFrom)) return;
    this._historyDrop?.(block.pageId);
    const el = write();
    if (el) this._historyFor?.(block.pageId, { create: true })?.reset(el.innerHTML);
  },

  // Veralteter Stand eines Blocks gegen den Server-Stand. Liefert:
  //  - 'merged': kollisionsfrei gemergt, Basis = Server-Stand, Block dirty —
  //    der Aufrufer speichert gegen `block.originalUpdatedAt`. Ein offenes
  //    Banner fällt damit von selbst.
  //  - 'partial' (nur mit `allowPartial`, aus dem Save-Pfad): Kollision, aber
  //    die übrigen Absätze werden trotzdem gespeichert — siehe unten.
  //  - 'conflict': Modal offen (bzw. Banner, wenn schon ein anderes offen ist).
  //  - 'fallback': kein Merge möglich, Banner mit Überschreiben/Übernehmen.
  // `remote`: { remoteHtml, remoteUpdatedAt, ...Autor-Feldsatz }.
  //
  // Teil-Save bei Kollision: der Block zeigt den gemergten Stand mit der
  // EIGENEN Fassung der kollidierenden Absätze. Gespeichert wird derselbe Stand
  // mit der FREMDEN Fassung dort (save.js, `conflict.partial.remoteBlocks`) —
  // der Server verliert nichts vom anderen. Die Basis wird der Server-Stand mit
  // der ALTEN Fassung der kollidierenden Absätze (`baseBlocks`): so bleibt die
  // Kollision beim nächsten Merge sichtbar, statt dass die eigene Fassung als
  // gewöhnliche Änderung still über die fremde liefe. Weil der Stempel dabei
  // auf dem Server-Stand steht, merkt `partial.serverHtml` den Stand, gegen den
  // jeder weitere Save erneut mergt; der Entwurf trägt den Stempel von vor der
  // Kollision (`draftStamp`), damit ein Neustart ebenfalls mergt.
  _mergeStaleBlock(block, remote, { allowPartial = false } = {}) {
    this._syncBlockIds(block);
    const prev = block.conflict;
    const draftStamp = prev?.draftStamp || block.originalUpdatedAt;
    const plan = planBlockMerge(block.originalHtml, block.html, remote.remoteHtml);
    const banner = {
      remoteUserName: remote.remoteUserName,
      remoteUpdatedAt: remote.remoteUpdatedAt,
      remoteIsSelf: remote.remoteIsSelf,
      remoteDevice: remote.remoteDevice,
      remoteHtml: remote.remoteHtml,
    };
    if (plan.kind === 'clean') {
      this._applyBlockHtml(block, plan.html, { base: block.originalHtml, remote: remote.remoteHtml });
      block.originalHtml = remote.remoteHtml;
      block.originalUpdatedAt = remote.remoteUpdatedAt;
      block.dirty = true;
      block.conflict = null;
      block.saveError = '';
      // Basis verschoben → Entwurf nachziehen (Invariante 18): sonst trüge er
      // die alte Basis, und ein Neustart mergte gegen den falschen Vorfahren.
      this._writeBlockDraft(block);
      if (this.conflictResolution?.pageId === block.pageId) this.conflictResolution = null;
      if (remote.remoteUpdatedAt !== prev?.partial?.serverStamp) {
        const app = window.__app;
        app?.setStatus?.(app.t('edit.conflict.merged.silent'), false, 4000);
      }
      return 'merged';
    }
    const dismissed = !!prev?.dismissed;
    if (plan.kind === 'collision' && allowPartial && partialEligible(plan)) {
      const oldBase = block.originalHtml;
      const baseBlocks = {};
      const remoteBlocks = {};
      for (const c of plan.conflicts) { baseBlocks[c.bid] = c.base_html; remoteBlocks[c.bid] = c.remote_html; }
      const newBase = replaceBlocksByBid(remote.remoteHtml, baseBlocks);
      this._applyBlockHtml(block, mergedToHtml(plan.merged), { base: oldBase, remote: newBase });
      block.originalHtml = newBase;
      block.originalUpdatedAt = remote.remoteUpdatedAt;
      block.dirty = true;
      block.conflict = {
        ...banner, mergeable: true, dismissed, draftStamp,
        partial: { bids: Object.keys(baseBlocks), baseBlocks, remoteBlocks, serverHtml: remote.remoteHtml, serverStamp: remote.remoteUpdatedAt },
      };
      block.saveError = this._conflictText(block.conflict, 'hint');
      this._writeBlockDraft(block);
      if (!dismissed && !this.conflictResolution) this._deferBookConflict(block);
      return 'partial';
    }
    this._autosave.clear(block.pageId);
    block.conflict = {
      ...banner, mergeable: plan.kind === 'collision', dismissed, draftStamp,
      // Basis hält noch die alte Fassung der kollidierenden Absätze: der
      // nächste Save muss weiter gegen den Server-Stand mergen.
      ...(prev?.partial ? { partial: prev.partial } : {}),
    };
    block.saveError = this._conflictText(block.conflict, 'hint');
    if (plan.kind === 'collision' && !dismissed) {
      if (this._typingIn(block)) this._deferBookConflict(block);
      else this._openBookConflict(block, plan, remote);
    }
    return plan.kind === 'collision' ? 'conflict' : 'fallback';
  },

  // Tippt der User gerade in diesem Block?
  _typingIn(block) {
    return this.activePageId === block.pageId
      && Date.now() - (this._lastInputAt || 0) < CONFLICT_TYPING_GRACE_MS;
  },

  // Modal erst nach der Tipp-Pause öffnen (siehe CONFLICT_TYPING_GRACE_MS).
  // Inzwischen gelöst (Banner-Knöpfe) oder ein anderes Modal offen → nichts tun,
  // das Banner bleibt der Weg.
  _deferBookConflict(block) {
    this._clearConflictDefer();
    const wait = CONFLICT_TYPING_GRACE_MS - (Date.now() - (this._lastInputAt || 0));
    this._conflictDeferTimer = setTimeout(() => {
      this._conflictDeferTimer = null;
      if (!block.conflict || block.conflict.dismissed || this.conflictResolution) return;
      if (this._typingIn(block)) { this._deferBookConflict(block); return; }
      // Teil-Save läuft noch: danach rechnen, sonst verwürfe dessen Ausgang
      // das gerade geöffnete Modal.
      if (block.saving) { this._conflictDeferTimer = setTimeout(() => this._deferBookConflict(block), 300); return; }
      this.reopenBookConflict(block);
    }, Math.max(0, wait));
  },

  _clearConflictDefer() {
    if (this._conflictDeferTimer) clearTimeout(this._conflictDeferTimer);
    this._conflictDeferTimer = null;
  },

  // Modal öffnen. Ist schon eines offen (Save-All über mehrere Abschnitte),
  // bleibt es beim Banner — dessen «Konflikt lösen …» rechnet später frisch.
  // Ersetzt ein Folge-Konflikt derselben Seite das Modal, bleiben die
  // Entscheidungen stehen.
  _openBookConflict(block, plan, remote) {
    const prev = this.conflictResolution;
    if (prev && prev.pageId !== block.pageId) return;
    const decisions = prev?.pageId === block.pageId ? { ...prev.decisions } : {};
    this.conflictResolution = {
      pageId: block.pageId,
      merged: plan.merged,
      conflicts: plan.conflicts.map((c) => ({ ...c, view: conflictDiffView(c) })),
      decisions,
      remoteHtml: remote.remoteHtml,
      remoteUpdatedAt: remote.remoteUpdatedAt,
      author: {
        remoteUserName: remote.remoteUserName,
        remoteIsSelf: remote.remoteIsSelf,
        remoteDevice: remote.remoteDevice,
      },
    };
  },

  // `conflictUi*`: Schnittstelle der geteilten Vorlage partials/conflict-blocks.html
  // (Pendant im Notebook-Root: editor/notebook/trampoline.js).
  conflictUiText(variant) {
    const app = window.__app;
    const cr = this.conflictResolution;
    if (!app || !cr) return '';
    const time = cr.remoteUpdatedAt ? app.formatDate(cr.remoteUpdatedAt) : '';
    return conflictText(app.t.bind(app), cr.author, variant, { time });
  },

  conflictUiChoice(bid) {
    return this.conflictResolution?.decisions[bid] || 'local';
  },

  conflictUiPick(bid, side) {
    if (this.conflictResolution) this.conflictResolution.decisions[bid] = side;
  },

  conflictUiPickAll(side) {
    const cr = this.conflictResolution;
    if (!cr) return;
    for (const c of cr.conflicts) cr.decisions[c.bid] = side;
  },

  // Auflösung übernehmen: aufgelöster Stand wird der Block-Inhalt, Basis der
  // Server-Stand, dann regulär speichern. Kommt dazwischen ein weiterer
  // Remote-Save, läuft der Save erneut in den Merge.
  conflictUiSubmit() {
    const cr = this.conflictResolution;
    if (!cr) return;
    const block = this._blockById(cr.pageId);
    this.conflictResolution = null;
    if (!block) return;
    this._applyBlockHtml(block, buildResolvedHtml(cr.merged, cr.decisions));
    block.originalHtml = cr.remoteHtml;
    block.originalUpdatedAt = cr.remoteUpdatedAt;
    block.conflict = null;
    block.saveError = '';
    block.dirty = true;
    this._writeBlockDraft(block);
    this._enqueueSave(block.pageId);
  },

  // Schliessen ohne Entscheidung: nichts wird verworfen, der Block behält
  // seine Fassung und das Banner. Weitergetippt wird weiter gespeichert (die
  // kollisionsfreien Absätze, save.js), das Modal kommt aber nicht von selbst
  // wieder — nur über «Konflikt lösen …» am Banner.
  conflictUiCancel() {
    const block = this.conflictResolution ? this._blockById(this.conflictResolution.pageId) : null;
    if (block?.conflict) block.conflict.dismissed = true;
    this.conflictResolution = null;
  },

  // Der Bucheditor speichert erst nach der Auflösung — «Übernehmen» sperrt nie.
  conflictUiBusy() {
    return false;
  },

  // «Konflikt lösen …» am Banner: frischen Server-Stand holen und neu mergen
  // (inzwischen kann ein weiterer Save dazugekommen sein, oder die Kollision
  // hat sich erledigt).
  async reopenBookConflict(block) {
    if (!block.conflict) return;
    let page;
    try {
      page = await contentRepo.loadPage(block.pageId, { fresh: true });
    } catch (e) {
      const app = window.__app;
      block.saveError = e?.body ? tErrorRaw(e.body) : (app?.t('bookEditor.saveFailed') || '');
      return;
    }
    // Während des Reads gelöst (Banner-Knöpfe, Save ohne Kollision) → nichts tun.
    if (!block.conflict) return;
    // Nur das Modal DIESES Abschnitts wird neu gerechnet; eines, das während
    // des Reads für einen anderen aufging, bleibt (der Block behält das Banner).
    if (this.conflictResolution?.pageId === block.pageId) this.conflictResolution = null;
    block.conflict.dismissed = false;
    const r = this._mergeStaleBlock(block, {
      remoteHtml: page?.html || '',
      remoteUpdatedAt: page?.updated_at || null,
      ...remoteAuthorFrom(page),
    });
    if (r === 'merged') {
      block.conflict = null;
      block.saveError = '';
      this._enqueueSave(block.pageId);
    }
  },
};
