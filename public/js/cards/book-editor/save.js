// Teil von bookEditorCard (Facade cards/book-editor-card.js): Save-Queue,
// Konflikt-Auflösung und die daraus abgeleitete Status-Anzeige. Methoden in
// den Card-Scope gespreadet (gemeinsames `this`).
//
// Erwartet aus der Card: `blocks`, `saveQueue`, `saveAll*`, `_blockById`,
// `_autosave` (createAutosaveTimers) und `_savedFlash` (createTimerBag) —
// beide werden in deren `init()` gebaut und in `destroy()` abgeräumt.
//
// Queue-Vertrag: Concurrency 1. Parallele Saves würden gegen den Stale-Schutz
// laufen — der zweite Save wüsste nicht, dass der erste `updated_at` bereits
// bewegt hat.

import { htmlToText } from '../../utils.js';
import { tErrorRaw } from '../../i18n.js';
import { contentRepo } from '../../repo/content.js';
import { readConflictBody, savePage } from '../../editor/shared/page-api.js';
import { checkPageConflict, remoteAuthorFrom } from '../../editor/shared/page-conflict.js';
import { conflictText } from '../../editor/shared/conflict-text.js';
import { stripLektoratMarks } from '../../editor/shared/html-clean.js';
import { isNoChange } from '../../editor/shared/save-pipeline.js';
import { isOfflineError } from './blocks.js';
import { replaceBlocksByBid } from './conflict.js';
import { isEmptyManuscript } from '../../editor/shared/empty-content.js';
import { classifySaveError, isRetryableSaveError } from '../../editor/notebook/save-errors.js';
import { trackUsageEvent } from '../../usage-event.js';

// Wie lange der „gespeichert"-Status am Block/Outline-Punkt stehen bleibt.
// Danach wird `savedAt` aktiv genullt — ein `Date.now()`-Vergleich im Template
// wäre nicht reaktiv und der Status bliebe bis zum nächsten Re-Render hängen.
const SAVED_FLASH_MS = 4000;

// Block-Zustände, die nach «Alle speichern» eine Meldung wert sind.
const SAVE_ALL_STUCK = new Set(['conflict', 'error', 'offline', 'deleted']);

// Merge-Runden je Save: Pre-Check + zwei 409-Races. Schreibt ein anderes Gerät
// schneller, als hier gemergt wird, übernimmt der nächste Autosave.
const MAX_MERGE_ROUNDS = 3;

// Leer-Block-Schutz (Invariante 7): editor/shared/empty-content.js, dieselbe
// Definition wie im Notebook-Editor.
export { isEmptyManuscript };

// Konflikt-Wortlaut (Gerät vs. User): shared/conflict-text.js. Die drei
// Auftritte hier (saveError-Hinweis, Statuszeile, Block-Banner) unterscheiden
// sich nur in der Variante.
const CONFLICT_VARIANT = { hint: 'bookHint', banner: 'bookBanner', status: 'bookStatus' };

// Übernimmt ein erfolgreiches Save-Ergebnis auf den Block. Pure (ausser
// Date.now) und darum unit-testbar.
//
// `snapshot` ist der `block.html`-Stand, mit dem der Save losgelaufen ist. Ist
// `block.html` inzwischen weitergewandert, hat der User während des laufenden
// PUT weitergetippt: das Dirty-Flag MUSS dann stehen bleiben — sonst lehnt
// `_enqueueSave` den nachlaufenden Autosave ab (`!block.dirty`), der Block-
// Wechsel speichert ebenfalls nicht, und die getippten Zeichen gehen still
// verloren. Liefert true, wenn der Block dirty bleibt.
export function applySaveOutcome(block, { snapshot, savedHtml, savedUpdatedAt = null }) {
  block.originalHtml = savedHtml;
  block.emptyBlocked = false;
  block._allowEmpty = false;
  if (savedUpdatedAt) block.originalUpdatedAt = savedUpdatedAt;
  block.conflict = null;
  block.saveError = '';
  block.savedAt = Date.now();
  block.offline = false;
  block.dirty = block.html !== snapshot;
  return block.dirty;
}

export const bookEditorSaveMethods = {
  // Bilanz nach `_settleBlocks`: ungespeichert, aber als Entwurf gesichert →
  // Hinweis (die Outbox sendet nach); nicht einmal lokal gesichert → Warnung.
  _reportLost(lost) {
    if (!lost.length) return;
    const unsafe = lost.filter(b => b.draftFailed).length;
    const app = window.__app;
    app?.setStatus?.(unsafe ? app.t('bookEditor.unsavedOnSwitch', { n: unsafe }) : app.t('bookEditor.keptAsDraft', { n: lost.length }), !!unsafe, 8000);
  },

  // Ungespeicherte/laufende Blöcke zu Ende bringen, bevor `blocks` ersetzt
  // wird: ausstehende Entwürfe schreiben, laufenden Save abwarten, Dirty
  // speichern. Liefert die Blöcke, die dirty geblieben sind (als Entwurf
  // gesichert, die Outbox sendet nach). Gemeinsam für Buch-/Ansichtswechsel
  // und Neuladen (Re-Klick auf die offene Karte).
  //
  // Offline-Blöcke laufen hier NICHT noch einmal: ihr letzter Save scheiterte
  // am Netz, ihr Stand liegt als Entwurf, und Online-Retry bzw. Outbox senden
  // nach. Ein erneuter Versuch hielte den Wechsel bei hängendem Server je
  // Block bis zu den Timeouts von Pre-Check und PUT fest (30 s + 90 s), und
  // `_switching` sperrte so lange das Bearbeiten.
  async _settleBlocks() {
    this._autosave.clearAll();
    this._flushBlockDrafts();
    const pending = this.blocks.filter(b => b.kind === 'page' && (b.dirty || b.saving));
    if (!pending.length) return [];
    if (this._queueRun) { try { await this._queueRun; } catch { /* Fehler steht am Block */ } }
    for (const b of pending) {
      // Save ausserhalb der Queue (überlappender Wechsel); ein vorgemerkter
      // (`_saveAgain`) startet gleich nach ihm.
      while (b.saving && b._saveDone) await b._saveDone;
      if (b.dirty && !b.saving && !b.conflict && !b.offline && !b.deleted) await this._saveBlock(b);
    }
    return pending.filter(b => b.dirty);
  },

  _markBlockDirty(block) {
    if (!block.dirty) this._warnIfEditedElsewhere?.(block);
    // Eine Bestätigung «leer speichern» gilt nur für den bestätigten Stand.
    block._allowEmpty = false;
    block.dirty = true;
    this._autosave.schedule(block.pageId);
    this._scheduleBlockDraft(block);
  },

  // ── Queue ───────────────────────────────────────────────────────────────
  _enqueueSave(pageId) {
    const block = this._blockById(pageId);
    // Anderswo gelöscht (structure.js): der PUT liefe in 404.
    if (!block || !block.dirty || block.deleted) return;
    // Läuft gerade ein Save dieses Blocks (Verlassen, Karte zu, Save-All
    // während des PUT): vormerken — `_saveBlock` reiht ihn danach sofort neu
    // ein, statt den Rest dem Autosave-Fenster zu überlassen.
    if (block.saving) { block._saveAgain = true; return; }
    if (!this.saveQueue.includes(pageId)) this.saveQueue.push(pageId);
    this._processQueue();
  },

  // Liefert das Promise des laufenden Durchlaufs (oder startet einen). Damit
  // kann Save-All den Abschluss awaiten, statt die Queue zu pollen.
  _processQueue() {
    if (!this._queueRun) {
      this._queueRun = this._drainQueue().finally(() => { this._queueRun = null; });
    }
    return this._queueRun;
  },

  async _drainQueue() {
    while (this.saveQueue.length > 0) {
      const block = this._blockById(this.saveQueue.shift());
      if (!block || !block.dirty) continue;
      // Läuft schon ein Save dieses Blocks ausserhalb der Queue
      // (`_settleBlocks` beim Neuladen): nicht parallel ein zweites Mal — der
      // liefe gegen den alten Stempel in den 409. Wie in `_enqueueSave`
      // vormerken, `_saveBlock` reiht ihn danach neu ein.
      if (block.saving) { block._saveAgain = true; continue; }
      await this._saveBlock(block);
    }
  },

  // Rückgabe `true`: der Server hat den Stand des Blocks (ablage-card.js).
  async _saveBlock(block) {
    const app = window.__app;
    if (!app || block.deleted) return;
    this._autosave.clear(block.pageId);
    // Offener Konflikt ohne Merge (Banner «Überschreiben») oder mit offenem
    // Modal dieses Abschnitts: gespeichert wird erst nach der Auflösung — ein
    // Save daneben setzte die Entscheidungen im Modal zurück. Eine Kollision
    // bei geschlossenem Modal rechnet dagegen bei jedem Save neu: weg →
    // Banner fällt; noch da → die übrigen Absätze werden trotzdem gespeichert
    // (conflict.js#_mergeStaleBlock, Teil-Save).
    if (this._conflictHoldsSave(block)) return;

    // Block-IDs vor dem Vergleich eindeutig machen (book-editor/conflict.js).
    this._syncBlockIds(block);
    // stripLektoratMarks ist der geteilte Save-Cleaner (Lektorat-/Chat-Marks,
    // LanguageTool-UI, leere Trailing-Blöcke). Der Bucheditor rendert selbst
    // keine Marks — defensiv gegen HTML aus History-/Chat-Apply.
    if (isNoChange(stripLektoratMarks(block.html), block.originalHtml)) {
      // Zurück auf dem Server-Stand (z.B. per Undo): auch ein Hinweis aus einem
      // früheren Versuch (Leer-Schutz, offline) ist erledigt, der Entwurf ebenso.
      block.dirty = false;
      block.saveError = '';
      block.offline = false;
      block.emptyBlocked = false;
      if (block.conflict) this._dropObsoleteConflict(block);
      this._writeBlockDraft(block);
      return true;
    }
    // Leer-Block-Schutz: ein versehentlich geleerter Block darf die Seite beim
    // Verlassen nicht überschreiben. Dirty bleibt stehen; wer ihn wirklich
    // leeren will, bestätigt das am Block (saveBlockEmpty).
    if (!block._allowEmpty && isEmptyManuscript(stripLektoratMarks(block.html))) {
      block.saveError = app.t('bookEditor.emptyAbort');
      block.emptyBlocked = true;
      return;
    }
    block.emptyBlocked = false;
    // Stand vor diesem Versuch: das Nutzungs-Event zählt nur den ersten Fehler.
    const failedBefore = block.offline || !!block.saveError;
    block.saving = true;
    let saveDone;
    block._saveDone = new Promise((r) => { saveDone = r; });
    block.saveError = '';
    try {
      // Pre-Check, dann PUT. Veralteter Stand (Pre-Check oder 409-Race) →
      // Block-Merge gegen den Server-Stand: kollisionsfrei geht es mit dem
      // gemergten Stand und dem Server-Stempel in die nächste Runde, sonst
      // öffnet der Merge Modal bzw. Banner. Höchstens MAX_MERGE_ROUNDS, dann
      // bleibt der Block dirty für den nächsten Autosave.
      for (let round = 0; round < MAX_MERGE_ROUNDS; round++) {
        if (round === 0) {
          // Ohne Basis-Stempel (Offline-Kopie ohne `updated_at`) schriebe der
          // Server ohne Prüfung: erst den Server-Stand holen und dagegen mergen.
          let conflict = block.originalUpdatedAt
            ? await checkPageConflict(block.pageId, block.originalUpdatedAt, { writer: 'book', extraOwn: block._draftOwn || [] })
            : await this._remoteForUnstampedBlock(block);
          // Offene Kollision mit Teil-Save: der Stempel steht auf dem Server-
          // Stand, die Basis hält die alte Fassung — gegen den gemerkten
          // Server-Stand mergen, auch wenn sich dort nichts bewegt hat.
          const partial = block.conflict?.partial;
          if (!conflict && partial) conflict = { ...block.conflict, remoteHtml: partial.serverHtml, remoteUpdatedAt: block.originalUpdatedAt };
          if (conflict) {
            // Absätze, die anderswo in einen anderen Abschnitt gewandert sind
            // (Teilen), dorthin tragen statt sie als Kollision zu melden.
            await this._relocateMovedBlocks?.(block, conflict);
            if (!this._mergeOk(this._mergeStaleBlock(block, conflict, { allowPartial: true }))) return;
          }
        }
        // Stand, mit dem dieser PUT losläuft — Referenz für „hat der User
        // während des laufenden PUT weitergetippt?" (siehe applySaveOutcome).
        const snapshot = block.html;
        let newHtml = stripLektoratMarks(snapshot);
        const partial = block.conflict?.partial || null;
        if (partial) {
          // Kollidierende Absätze gehen in der fremden Fassung raus.
          newHtml = replaceBlocksByBid(newHtml, partial.remoteBlocks);
          if (isNoChange(newHtml, partial.serverHtml)) return;
        }
        try {
          const saved = await savePage(block.pageId, {
            html: newHtml,
            // Reiner Text-Save: der Bucheditor benennt nicht um. Ein Name vom
            // Laden schriebe eine Umbenennung von anderswo zurück.
            source: 'book',
            writer: 'book',
            extraOwnSaveIds: block._draftOwn || [],
            expectedUpdatedAt: block.originalUpdatedAt || null,
          });
          block._draftOwn = null;
          // Basis des nächsten Merges ist die Fassung, die der Server
          // gespeichert hat (samt dort vergebener Block-IDs) — die lädt ein
          // anderes Gerät jetzt.
          const prevConflict = block.conflict;
          const savedHtml = typeof saved?.html === 'string' ? saved.html : newHtml;
          const stillDirty = applySaveOutcome(block, {
            snapshot,
            savedHtml,
            savedUpdatedAt: saved?.updated_at,
          });
          if (typeof saved?.name === 'string' && saved.name) this._syncBlockName?.(block, saved.name);
          if (partial) this._keepPartialAfterSave(block, prevConflict, partial, savedHtml);
          else if (stillDirty) this._autosave.schedule(block.pageId);
          // Server antwortet wieder: der nächste Ausfall beginnt beim kürzesten
          // Abstand, nicht beim zuletzt verdoppelten (drafts.js#_scheduleOfflineRetry).
          this._offlineRetryMs = 0;
          // Gespeichert → Entwurf weg; weitergetippt → Entwurf auf neuer Basis.
          this._writeBlockDraft(block);
          this._savedFlash.set(block.pageId, () => { block.savedAt = null; }, SAVED_FLASH_MS);
          app._syncPageStatsAfterSave?.({ id: block.pageId, updated_at: block.originalUpdatedAt }, newHtml);
          return !partial; // Teil-Save: kollidierende Absätze stehen nur hier
        } catch (e) {
          if (!(e?.status === 409 && e?.code === 'PAGE_CONFLICT')) throw e;
          // 409 = Race nach dem Pre-Check: frischen Stand holen und mergen.
          const remote = await this._loadRemoteForMerge(block, e);
          if (!remote) return;
          await this._relocateMovedBlocks?.(block, remote);
          if (!this._mergeOk(this._mergeStaleBlock(block, remote, { allowPartial: true }))) return;
        }
      }
      this._autosave.schedule(block.pageId);
    } catch (e) {
      // Nutzungs-Event nur beim ersten Fehler des Blocks, nicht je Retry.
      if (!failedBefore) trackUsageEvent('save.failed', { editor: 'book', reason: isOfflineError(e) ? 'network' : classifySaveError(e) });
      if (isOfflineError(e) || (typeof e?.status === 'number' && isRetryableSaveError(classifySaveError(e)))) {
        // Kein Netz, Server vorübergehend weg (5xx/429) oder abgemeldet (401,
        // Session-Banner): der Stand liegt als Entwurf, der Online-Retry
        // (drafts.js#_retryOfflineBlocks) speichert ihn nach — bei `online`/Fokus
        // und, falls der Browser online bleibt, per Backoff. Gleiche Klassen wie
        // im Notebook-Editor (save-errors.js#isRetryableSaveError).
        block.offline = true;
        this._writeBlockDraft(block);
        this._scheduleOfflineRetry?.();
        return;
      }
      // Übersetzter Backend-Fehler statt der rohen `PUT … HTTP 4xx`-Message.
      block.saveError = e?.body ? tErrorRaw(e.body) : app.t('bookEditor.saveFailed');
    } finally {
      block.saving = false;
      saveDone();
      if (block._saveAgain) {
        block._saveAgain = false;
        if (block.dirty && !this._conflictHoldsSave(block) && !block.offline && !block.saveError) this._enqueueSave(block.pageId);
      }
      // Fremde Saves, die während dieses Saves gemeldet wurden (remote.js).
      this._flushRemotePending?.(block.pageId);
    }
  },

  // Eigene Änderung zurückgenommen: die Kollision ist gegenstandslos. Nach einem
  // Teil-Save steht der Server-Stand schon im Konflikt, sonst frisch holen.
  _dropObsoleteConflict(block) {
    const partial = block.conflict.partial;
    block.conflict = null;
    if (partial) {
      this._applyBlockHtml(block, partial.serverHtml, { base: block.originalHtml, remote: partial.serverHtml });
      block.originalHtml = partial.serverHtml;
    }
    this._pullRemoteBlock?.(block.pageId);
  },

  _mergeOk(result) {
    return result === 'merged' || result === 'partial';
  },

  _conflictHoldsSave(block) {
    const c = block.conflict;
    return !!c && (!c.mergeable || this.conflictResolution?.pageId === block.pageId);
  },

  // Nach einem Teil-Save (offene Kollision): der Server hat den Stand mit der
  // fremden Fassung der kollidierenden Absätze. Die Basis hält dort weiter die
  // alte Fassung, der Block die eigene — das Banner bleibt, der Block dirty.
  _keepPartialAfterSave(block, prevConflict, partial, savedHtml) {
    const fromServer = {};
    const el = document.createElement('div');
    el.innerHTML = savedHtml;
    for (const c of el.children) {
      const bid = c.getAttribute('data-bid');
      if (bid && partial.bids.includes(bid)) fromServer[bid] = c.outerHTML;
    }
    block.originalHtml = replaceBlocksByBid(savedHtml, partial.baseBlocks);
    block.conflict = {
      ...prevConflict,
      remoteHtml: savedHtml,
      partial: { ...partial, remoteBlocks: { ...partial.remoteBlocks, ...fromServer }, serverHtml: savedHtml, serverStamp: block.originalUpdatedAt },
    };
    block.saveError = this._conflictText(block.conflict, 'hint');
    block.dirty = true;
  },

  // Block ohne Basis-Stempel: Server-Stand holen. Gleich der Basis → Stempel
  // übernehmen und normal speichern (null); sonst wie ein veralteter Stand
  // mergen (Rückgabe im Format von checkPageConflict).
  async _remoteForUnstampedBlock(block) {
    const page = await contentRepo.loadPage(block.pageId, { fresh: true });
    if (!page?.updated_at) return null;
    if (isNoChange(page.html || '', block.originalHtml)) { block.originalUpdatedAt = page.updated_at; return null; }
    return { remoteUpdatedAt: page.updated_at, ...remoteAuthorFrom(page), remoteHtml: page.html || '' };
  },

  // Server-Stand nach einem 409. Scheitert der Read, bleibt es beim Banner aus
  // dem 409-Body (ohne Remote-HTML; «Server-Version übernehmen» liest frisch).
  async _loadRemoteForMerge(block, err) {
    const body = readConflictBody(err);
    try {
      const page = await contentRepo.loadPage(block.pageId, { fresh: true });
      return { ...body, ...remoteAuthorFrom(page), remoteHtml: page?.html || '', remoteUpdatedAt: page?.updated_at || body.remoteUpdatedAt };
    } catch {
      block.conflict = { ...body, remoteHtml: null, mergeable: true };
      block.saveError = this._conflictText(block.conflict, 'hint');
      return null;
    }
  },

  async saveAllDirty() {
    if (this.saveAllRunning) return;
    const dirty = this.blocks.filter(b => b.kind === 'page' && b.dirty);
    if (dirty.length === 0) return;
    this.saveAllRunning = true;
    this.saveAllIds = dirty.map(b => b.pageId);
    for (const b of dirty) {
      if (!this.saveQueue.includes(b.pageId)) this.saveQueue.push(b.pageId);
    }
    let stuck = [];
    try {
      await this._processQueue();
      // Bilanz: was nach dem Durchlauf noch hängt (weitergetippt zählt nicht —
      // das speichert der Autosave).
      stuck = this.saveAllIds.filter((id) => SAVE_ALL_STUCK.has(this.blockStatus(this._blockById(id))));
    } finally {
      this.saveAllRunning = false;
      const total = this.saveAllIds.length;
      this.saveAllIds = [];
      if (stuck.length) {
        const app = window.__app;
        app?.setStatus?.(app.t('bookEditor.saveAllIncomplete', { n: stuck.length, total }), true, 8000);
      }
    }
  },

  // «Leer speichern» am Block: der Leer-Schutz hält einen geleerten Abschnitt
  // fest, damit ein Versehen beim Verlassen nichts überschreibt. Ist es Absicht,
  // gilt die Bestätigung für genau diesen Stand (weitergetippt → erlischt, siehe
  // _markBlockDirty); Autosave und Verlassen speichern weiterhin nie still leer.
  async saveBlockEmpty(block) {
    const app = window.__app;
    if (!app || !block?.emptyBlocked || !this._canEdit?.()) return;
    const ok = await app.appConfirm({ message: app.t('bookEditor.emptyConfirm', { name: block.name || '' }), danger: true });
    if (!ok || !block.emptyBlocked) return;
    block._allowEmpty = true;
    block.saveError = '';
    this._writeBlockDraft?.(block);
    this._enqueueSave(block.pageId);
  },

  // ── Konflikt-Auflösung ──────────────────────────────────────────────────
  // Merge + Modal: book-editor/conflict.js. Hier die beiden Banner-Wege, die
  // ohne Merge auskommen: Überschreiben (nur ohne Block-IDs in der Basis
  // angeboten, `conflict.mergeable === false`) und Server-Stand übernehmen.
  resolveConflictOverwrite(block) {
    if (!block.conflict) return;
    block.originalUpdatedAt = block.conflict.remoteUpdatedAt;
    if (typeof block.conflict.remoteHtml === 'string') block.originalHtml = block.conflict.remoteHtml;
    block.conflict = null;
    block.saveError = '';
    block.dirty = true;
    // Basis verschoben → Entwurf nachziehen (Invariante 18, docs/book-editor.md).
    this._writeBlockDraft(block);
    this._enqueueSave(block.pageId);
  },

  // Der 409-Pfad (Race nach dem Pre-Check) kennt nur die Metadaten aus dem
  // Server-Body, nicht das Remote-HTML — dann frisch lesen. Ein `remoteHtml ||
  // ''` zeigte stattdessen eine leere Seite, und der nächste Tastendruck
  // überschriebe die Remote-Fassung mit dem Rest.
  async resolveConflictTakeRemote(block) {
    const conflict = block.conflict;
    if (!conflict) return;
    let remoteHtml = conflict.remoteHtml;
    let remoteUpdatedAt = conflict.remoteUpdatedAt;
    if (remoteHtml == null) {
      const app = window.__app;
      let remote;
      try {
        remote = await contentRepo.loadPage(block.pageId, { fresh: true });
      } catch (e) {
        block.saveError = e?.body ? tErrorRaw(e.body) : (app?.t('bookEditor.loadFailed') || '');
        return;
      }
      // Keine Seite zurück: nichts übernehmen — ein '' stünde als leerer
      // Abschnitt im Stream, die eigene Fassung wäre verworfen.
      if (!remote || typeof remote.html !== 'string') {
        block.saveError = app?.t('bookEditor.loadFailed') || '';
        return;
      }
      remoteHtml = remote.html;
      remoteUpdatedAt = remote.updated_at || remoteUpdatedAt;
      // Während des Reads anders entschieden (Überschreiben) → nichts tun.
      if (block.conflict !== conflict) return;
    }
    this._autosave.clear(block.pageId);
    if (this.conflictResolution?.pageId === block.pageId) this.conflictResolution = null;
    // Undo darf nicht in die gerade verworfene eigene Fassung zurückführen.
    this._historyDrop?.(block.pageId);
    block.html = remoteHtml;
    block.originalHtml = remoteHtml;
    block.originalUpdatedAt = remoteUpdatedAt;
    block.dirty = false;
    block.conflict = null;
    block.saveError = '';
    block.offline = false;
    this._writeBlockDraft(block);
    // Aktiver Block: `_maybeRehydrate` lässt dessen DOM in Ruhe (Invariante 3)
    // — der User sähe weiter die eigene Fassung, und der nächste Tastendruck
    // schriebe sie über die gerade übernommene. Darum erst deaktivieren.
    if (this.activePageId === block.pageId) this.activePageId = null;
    block._rev++;   // externe Mutation → _maybeRehydrate schreibt den Block neu
    this._scheduleCommentRecompute?.();
    this._flushRemotePending?.(block.pageId);
  },

  // ── Status ──────────────────────────────────────────────────────────────
  // EINE Zustandsmaschine für Block-Badge, Statuszeile und Outline-Punkt (die
  // Outline faltet conflict/error zusammen, siehe outlinePageStatus).
  blockStatus(block) {
    if (!block) return '';
    if (block.saving) return 'saving';
    if (block.deleted) return 'deleted';
    if (block.conflict) return 'conflict';
    if (block.saveError) return 'error';
    if (block.dirty && block.offline) return 'offline';
    if (block.dirty) return 'dirty';
    if (block.savedAt) return 'saved';
    return '';
  },

  _conflictText(conflict, variant) {
    const app = window.__app;
    if (!app) return '';
    return conflictText(app.t.bind(app), conflict, CONFLICT_VARIANT[variant]);
  },

  conflictBanner(conflict) {
    return this._conflictText(conflict, 'banner');
  },

  // Reiner Text (Template bindet x-text) — kein HTML, kein Escape nötig.
  blockStatusLine(block) {
    const app = window.__app;
    if (!app) return '';
    switch (this.blockStatus(block)) {
      case 'saving': return app.t('bookEditor.status.saving');
      case 'deleted': return app.t('bookEditor.status.deleted');
      case 'conflict': return this._conflictText(block.conflict, 'status');
      case 'error': return block.saveError;
      case 'offline': return app.t(block.draftFailed ? 'bookEditor.status.offlineUnsafe' : 'bookEditor.status.offline');
      case 'dirty': return app.t('bookEditor.status.dirty');
      case 'saved': return app.t('bookEditor.status.saved');
      default: return '';
    }
  },
};
