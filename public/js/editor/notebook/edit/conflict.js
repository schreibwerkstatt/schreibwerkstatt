// Teil von notebookEditMethods (siehe Facade edit.js).
import { FEATURE_BLOCK_MERGE, checkPageConflict, conflictBannerFrom, conflictText, contentRepo, editorHost, isNewerStamp, isOwnSentSave, isOwnServerSave, mergeBlocks, mergedToHtml, NOTEBOOK_WRITER, isNoChange, remoteAuthorFrom, savePage, stripLektoratMarks, trackMerge, writeDraft } from './_shared.js';
import { conflictDiffView } from '../../shared/conflict-diff.js';
import { noteSaveOutage } from '../save-outage.js';
import { reportConflictShown } from '../conflict-report.js';
import { patchEditorHtml } from './patch-html.js';
import { captureBlockSelection, restoreBlockSelection } from '../../shared/block-caret.js';
import { afterImeComposition, isImeComposing } from '../../shared/ime-composing.js';

// Laufender Remote-Pull (`_pullRemoteIntoEditor`): höchstens einer je Host und
// Edit-Session. Ein Auslöser während des GET (Collab, Aufwachen, Baum-Drift,
// Abschnitts-Chat) holt nicht parallel, sondern vermerkt einen Nachzug.
let _pullRun = null;

export const conflictMethods = {

  // Text des Konflikt-Banners. Die Gerät-vs-User-Verzweigung liegt in
  // shared/conflict-text.js (geteilt mit dem Bucheditor); hier nur die Variante
  // und der Zeitstempel als zusätzlicher Platzhalter.
  editConflictBannerText() {
    const app = editorHost();
    const c = app?.editConflict;
    if (!c) return '';
    const time = c.remoteUpdatedAt ? app.formatDate(c.remoteUpdatedAt) : '';
    return conflictText(app.t.bind(app), c, 'banner', { time });
  },


  // Texte des Auflösungs-Modals, die den Urheber der anderen Version nennen
  // (Name bzw. eigenes Gerät) — `variant` aus CONFLICT_KEYS (`resolve*`).
  conflictResolutionText(variant) {
    const app = editorHost();
    const cr = app?.conflictResolution;
    if (!cr) return '';
    const time = cr.remoteUpdatedAt ? app.formatDate(cr.remoteUpdatedAt) : '';
    return conflictText(app.t.bind(app), cr.author, variant, { time });
  },


  // Banner-State (`editConflict`) aus einem Konflikt-Objekt — Feldsatz-SSoT in
  // shared/page-conflict.js, weil ihn beide Editoren gleich befüllen.
  _conflictBannerFrom(conflict) {
    return conflictBannerFrom(conflict);
  },


  // Statuszeile für den stillen Pfad (quickSave/Autosave).
  _conflictHintText(banner) {
    const app = editorHost();
    return conflictText(app.t.bind(app), banner, 'hint');
  },


  // Gemeinsamer Fallback aller Save-Pfade, wenn ein Konflikt nicht automatisch
  // aufzulösen ist: lokale Fassung als Draft sichern, Offline-/Konflikt-Banner
  // setzen, Status melden. Draft zuerst (Pflicht-Invariante #5) — die Arbeit
  // darf nicht am Banner hängen.
  //
  // Ist die Seite inzwischen gewechselt (Save lief über einen Seitenwechsel),
  // gehört nur der Draft noch zu `pageId`: Basis kommt dann aus `base`/
  // `baseUpdatedAt` des Aufrufers, und Banner/Status/Offline-Flag der jetzt
  // offenen Seite bleiben unberührt.
  //
  // `conflict: false` — der Save scheiterte nicht an einem Konflikt (Netz-/
  // Serverfehler, Abbruch über einen Seitenwechsel): dann weder Fehlerklasse
  // `conflict` noch Konflikt-Eintrag in der Ausfall-Meldung; die echte Klasse
  // setzt der Aufrufer über `_noteSaveFailure`.
  //
  // `outage: false` — Konflikt ja, aber kein gescheiterter Save (Remote-Pull):
  // kein Eintrag in der Ausfall-Meldung (save-outage.js).
  // `draftOnly` — nur den Draft schreiben (Session gehört nicht mehr zum Save,
  // z.B. A→B→A: dieselbe Seite, aber eine neue Session).
  _keepAsDraft({ pageId, html, banner = null, statusKey = 'edit.conflict.kept', statusMs = 8000, base, baseUpdatedAt, conflict = true, outage = conflict, draftOnly = false }) {
    const app = editorHost();
    const onPage = app.currentPage?.id === pageId;
    const draftOk = writeDraft(
      pageId, html,
      base !== undefined ? base : app.originalHtml,
      baseUpdatedAt !== undefined ? baseUpdatedAt : app.currentPage?.updated_at,
    );
    if (!onPage || draftOnly) return;
    app.draftPersistFailed = !draftOk;
    if (draftOk) app.lastDraftSavedAt = Date.now();
    app.saveOffline = true;
    // Fehlerklasse Konflikt: die Statuszeile sagt dann nicht «Offline». Ein
    // Netz-/Serverfehler setzt über _noteSaveFailure seine eigene.
    if (conflict) app.saveFailKind = 'conflict';
    if (conflict && outage) noteSaveOutage(pageId, { kind: 'conflict' });
    if (banner) app.editConflict = banner;
    if (statusKey) app.setStatus(app.t(statusKey), false, statusMs);
  },


  // Konflikt-Klärung VOR dem PUT. SSoT für saveEdit + quickSave — vorher lag
  // dieser Block in beiden Methoden als Kopie (inkl. der Banner-Objekt-
  // Konstruktion) und driftete bei jeder Änderung auseinander.
  //
  // `silent: true` (quickSave/Autosave) zeigt niemals ein Modal — Pflicht-
  // Invariante #9: ein Hintergrund-Save darf den User nicht unterbrechen.
  //
  // Rückgabe:
  //   { proceed: true, saveHtml, expectedAt, merged? } — Aufrufer speichert saveHtml
  //   { proceed: false } — abgebrochen (Banner/Auflösungs-Modal offen, Draft gesichert)
  //
  // `pageId`/`expectedAt` pinnt der Aufrufer beim Save-Start. Nach jedem `await`
  // prüft der Pfad, ob die Edit-Session noch auf dieser Seite steht — sonst
  // `{ proceed: false, stale: true }`, und nichts (Banner, Merge ins Live-DOM,
  // Modal) wirkt auf die inzwischen offene Seite.
  async _resolveConflictBeforeSave({ localHtml, source, silent, pageId, expectedAt, session = null }) {
    const app = editorHost();
    if (pageId == null) pageId = app.currentPage.id;
    if (expectedAt === undefined) expectedAt = app.currentPage.updated_at;
    const conflict = await this._checkPageConflict(pageId, expectedAt);
    if (!this._stillEditing(pageId, session)) return { proceed: false, stale: true };
    if (!conflict) return { proceed: true, saveHtml: localHtml, expectedAt };

    const merge = await this._attemptBlockMerge({
      localHtml, source, pageId, liveLocal: true,
      remoteHtml: conflict.remoteHtml, remoteUpdatedAt: conflict.remoteUpdatedAt,
      author: conflict, via: 'precheck', localBaseAt: expectedAt, silent, session,
    });
    if (merge?.stale) return { proceed: false, stale: true };
    if (merge?.conflict) return { proceed: false }; // Auflösungs-Modal offen bzw. (silent) Banner
    if (merge?.merged) {
      // Stiller Auto-Merge: nicht-kollidierende Block-Edits zusammengeführt.
      app.editConflict = null;
      // Eigener verspäteter Save: nichts zusammengeführt — kein «zusammengeführt»-Hinweis.
      return { proceed: true, saveHtml: merge.saveHtml, expectedAt: merge.expectedAt, merged: !merge.own };
    }

    // Kein Merge (Flag off / leere Base / Read-Fehler) → klassischer Pfad.
    const banner = this._conflictBannerFrom(conflict);
    if (silent) {
      // Gleicher Fallback wie jeder Konflikt ohne Auflösung: Live-Stand als
      // Draft, Fehlerklasse `conflict`, Eintrag in der Ausfall-Meldung, Banner.
      this._keepAsDraft({ pageId, html: this._liveHtmlFor({ pageId, session, html: localHtml }), banner, statusKey: null });
      app.setStatus(this._conflictHintText(banner), false, 8000);
      return { proceed: false };
    }
    app.editConflict = banner;
    const okOverwrite = await app.appConfirm({
      message: conflictText(app.t.bind(app), conflict, 'modal', {
        time: app.formatDate(conflict.remoteUpdatedAt),
      }),
      confirmLabel: app.t('edit.conflict.saveAnyway'),
      danger: true,
    });
    if (!this._stillEditing(pageId, session)) return { proceed: false, stale: true };
    if (!okOverwrite) {
      // Live-Stand sichern: während der Rückfrage Getipptes gehört dazu. Der
      // Autosave-Tick ist unter der Rückfrage verfallen (`editSaving`) — neu
      // planen wie nach dem «Nein» von cancelEdit.
      this._keepAsDraft({ pageId, html: this._liveHtmlFor({ pageId, session, html: localHtml }), statusKey: 'edit.conflict.kept', statusMs: 6000 });
      this._rescheduleAutosave();
      return { proceed: false };
    }
    if (FEATURE_BLOCK_MERGE) trackMerge('fallback_overwrite');
    // Bewusstes Überschreiben MUSS den frischen Remote-Stempel mitschicken:
    // der OCC-Guard im Backend prüft `WHERE updated_at = expected_updated_at`.
    // Mit dem stale Editor-Stempel würde der PUT erneut 409 liefern und die
    // Entscheidung des Users („trotzdem speichern") wäre wirkungslos.
    return { proceed: true, saveHtml: localHtml, expectedAt: conflict.remoteUpdatedAt };
  },


  // 409-Race NACH dem PUT: zwischen Pre-Check und Write hat jemand geschrieben.
  // Gegen den jetzt frischen Remote-Stand neu block-mergen und den gemergten
  // Stand nachspeichern. SSoT für saveEdit + quickSave + submitConflictResolution.
  //
  // Rückgabe:
  //   { saved, html } — erfolgreich nachgespeichert
  //   { conflict: true } — Auflösungs-Modal offen, Aufrufer bricht ab
  //   { stale: true } — Seite inzwischen gewechselt, Aufrufer sichert nur den Draft
  //   { error } — gemergt (DOM + Basis vorgerückt), aber der Re-Save scheiterte;
  //     der Aufrufer behandelt den Fehler nach seiner Klasse (409 → Konflikt,
  //     sonst Netz-/Serverfehler mit Retry)
  //   null — kein Merge möglich → Aufrufer macht den _keepAsDraft-Fallback
  //
  // `localBaseAt`: Stempel, auf dem `localHtml` zusätzlich zur Editor-Basis
  // aufbaut (Auflösung: der Remote-Stand, gegen den sie getroffen wurde).
  // `silent` (quickSave): bei Block-Kollision nur Banner + Draft, kein Modal.
  async _retryAfterConflict({ localHtml, source, pageId, pageName, tag, liveLocal = false, localBaseAt = null, silent = false, session = null }) {
    // `editSaving` bleibt bis zum Schluss gesetzt: während Merge-Read und
    // Re-Save darf weder der Autosave-Tick noch ein zweiter Klick einen
    // parallelen PUT absetzen. Öffnet der Merge das Auflösungs-Modal, kehren
    // alle Aufrufer sofort zurück und setzen das Flag im `finally` zurück —
    // ohne dazwischenliegendes `await`, das Modal ist bis dahin nicht klickbar.
    const merge = await this._attemptBlockMerge({ localHtml, source, pageId, liveLocal, via: tag, localBaseAt, silent, session });
    if (merge?.stale) return { stale: true };
    if (merge?.conflict) return { conflict: true };
    if (!merge?.merged) return null;
    // Während des Merge-Reads verworfen oder Seite gewechselt: nichts speichern.
    if (!this._stillEditing(pageId, session)) return { stale: true };
    try {
      const saved = await savePage(pageId, {
        html: merge.saveHtml, pageName, source, expectedUpdatedAt: merge.expectedAt,
        reason: merge.own ? 'own-echo' : 'remerge',
      });
      return { saved, html: merge.saveHtml };
    } catch (e) {
      console.warn(`[${tag}] merged re-save failed`, e);
      return { error: e };
    }
  },

  // Notebook-Einstieg in den geteilten Pre-Save-Conflict-Check
  // (shared/page-conflict.js). Die Prüfung selbst ist eine Eigenschaft der
  // Seite und liegt darum nicht mehr hier — der Bucheditor importiert dieselbe
  // Funktion direkt, statt über die Root-Trampoline in diese Karte zu greifen.
  _checkPageConflict(pageId, expectedUpdatedAt) {
    return checkPageConflict(pageId, expectedUpdatedAt, { writer: NOTEBOOK_WRITER });
  },


  // Block-Level-3-Way-Merge gegen den frischen Remote-Stand. base = originalHtml
  // (zuletzt geladene/gespeicherte Server-Fassung = common ancestor). Liefert
  // { merged, conflicts } oder null → Aufrufer fällt auf klassischen Banner zurück
  // (Flag off, leere Base = frische Page → 2-Way-Fallback, oder Merge wirft).
  _computeBlockMerge(localHtml, remoteHtml) {
    const app = editorHost();
    if (!FEATURE_BLOCK_MERGE) return null;
    const base = app.originalHtml || '';
    if (!base) return null;
    try {
      return mergeBlocks(base, localHtml, remoteHtml);
    } catch (e) {
      console.warn('[blockMerge] compute failed, fallback to classic', e);
      return null;
    }
  },


  // Gemergtes HTML in den Live-Editor spiegeln, damit Folge-Edits auf dem
  // gemergten Stand aufbauen (sonst würde der nächste Save remote-Blöcke
  // wieder „zurückeditieren"). Quelle ist server-sanitiertes Page-HTML (gleiche
  // Vertrauensstufe wie startEdit, das ebenfalls direkt setzt). Die Auswahl
  // (Anker + Fokus, nicht nur der Caret) bleibt in ihren Blöcken
  // (shared/block-caret.js) — der Merge läuft auch still mitten im Tippen
  // (Autosave, Collab-Pull), ein Sprung an den Seitenanfang risse den User aus
  // dem Satz.
  //
  // Blockweise (edit/patch-html.js): nur die geänderten Blöcke laufen durch
  // `mountEditorHtml` (dieselbe Pipeline wie startEdit + Undo-Restore — ein
  // gemergtes Block-Set kann auf einer `<hr>` enden oder einen kindlosen `<p>`
  // enthalten, ohne Caret-Slot stünde der User ohne Schreib-Anker da), die
  // übrigen bleiben dieselben Knoten: LanguageTool- und Lektorat-Markierungen
  // dort bleiben stehen, ein 34K-Abschnitt wird nicht komplett neu aufgebaut.
  // Passt der Live-Editor nicht zur Save-Form (offenes LT-Popover als eigene
  // Insel), hängt patch-html komplett ein.
  //
  // Undo darf nie hinter den Merge zurück: es nähme die Remote-Blöcke wieder
  // heraus, und der nächste Save liefe gegen das inzwischen übernommene
  // `updated_at` ohne 409 durch — die Änderung des anderen Geräts wäre still
  // überschrieben. Zwei Wege, das zu halten:
  //  - `rebaseFrom: { base, remote }` (stiller Merge gegen den Live-Stand,
  //    Pull ohne eigene Änderungen): der Verlauf wird auf den Remote-Stand
  //    gehoben (shared/history-rebase.js) — die eigenen Schritte bleiben
  //    rückgängig machbar, die fremden Blöcke stehen in jedem Stand.
  //  - ohne: der eingehängte Stand wird die neue Baseline (Auflösung,
  //    Teilung, «Server-Version übernehmen» — dort ist der Verlauf davor
  //    verworfen bzw. keine Vorgeschichte dieses Inhalts).
  // Auch bei unverändertem DOM wird gehoben: die Basis rückt trotzdem vor, und
  // ältere Stände kennen die Remote-Blöcke nicht.
  //
  // Verglichen wird die Save-Form des Live-DOM (`stripLektoratMarks`): der
  // Editor trägt Laufzeit-Attribute (`contenteditable` am Quellen-Chip), die im
  // gemergten Stand nicht stehen — roh verglichen hiesse jede Seite mit
  // Quellenangabe «geändert» und würde komplett neu eingehängt.
  _applyMergedToEditor(html, rebaseFrom = null) {
    const el = this._getEditEl();
    if (!el) return;
    const before = stripLektoratMarks(el.innerHTML);
    const changed = before !== html;
    if (!changed && !rebaseFrom) return;
    if (rebaseFrom) this._historyPushNow?.();
    if (changed) {
      const selection = captureBlockSelection(el);
      patchEditorHtml(el, before, html);
      restoreBlockSelection(el, selection);
    }
    if (rebaseFrom) this._historyRebase?.(rebaseFrom.base, rebaseFrom.remote);
    else this._historyReset?.(el.innerHTML);
  },


  // Editor-Basis auf einen Remote-Stand vorrücken: DOM (`editorHtml`),
  // `originalHtml` und `updated_at` gemeinsam (Pflicht: ein frischer Stempel
  // unter altem Inhalt liesse den nächsten Save die Remote-Änderung still
  // überschreiben; ein gemergtes DOM über alter Basis meldete beim nächsten
  // Save Schein-Konflikte und holte remote gelöschte Blöcke still zurück).
  // `rebaseFrom` wie bei `_applyMergedToEditor`. Aufrufer: stiller Merge in
  // `_attemptBlockMerge` (Save-Pfade, Pull, Konflikt-Auflösung), Pull ohne
  // eigene Änderungen, Abbrechen der Auflösung.
  _advanceEditorBase(editorHtml, remoteHtml, remoteUpdatedAt, rebaseFrom = null) {
    const app = editorHost();
    this._applyMergedToEditor(editorHtml, rebaseFrom);
    app.originalHtml = remoteHtml;
    if (remoteUpdatedAt && app.currentPage) app.currentPage.updated_at = remoteUpdatedAt;
  },


  // Auflösungs-Modal öffnen: kollidierende Blöcke + Auflösungs-State festhalten.
  //  - Das Partial lädt lazy (app-ui.js#_ensurePartial) — ohne den Aufruf
  //    stünde der State, aber kein Modal.
  //  - Autosave-Timer räumen: solange das Modal offen ist, speichert nichts im
  //    Hintergrund (`_canBackgroundSave`); ein armierter Max-Timer feuerte
  //    sonst direkt nach der Auflösung gegen einen veralteten Stand.
  //  - Ersetzt ein Folge-Konflikt (409 beim Übernehmen) ein offenes Modal
  //    derselben Seite, bleiben bereits getroffene Entscheidungen stehen.
  //  - `view` je Konflikt: Klartext + Wort-Diff für die Vorschau
  //    (shared/conflict-diff.js); übernommen wird das rohe Block-HTML.
  //  - `author` (Feldsatz von shared/page-conflict.js#remoteAuthorFrom): wer
  //    die andere Version geschrieben hat — das Modal nennt ihn beim Namen.
  //  - `remoteHtml`: der Remote-Stand, gegen den aufgelöst wird — Basis der
  //    Auflösung, falls «Übernehmen» am Netz scheitert. Ohne Angabe (Draft-
  //    Wiederaufnahme in startEdit) ist es die Editor-Basis, wenn der Stempel passt.
  _openConflictResolution({ merged, conflicts: rawConflicts, source, remoteUpdatedAt, remoteHtml = null, author = null }) {
    const conflicts = rawConflicts.map(c => ({ ...c, view: conflictDiffView(c) }));
    const app = editorHost();
    const pageId = app.currentPage?.id;
    const prev = app.conflictResolution?.pageId === pageId ? app.conflictResolution.decisions : null;
    const decisions = {};
    for (const c of conflicts) decisions[c.bid] = prev?.[c.bid] || 'local';
    this._clearAutosaveTimers();
    app._ensurePartial?.('conflict-resolution');
    app.conflictResolution = {
      pageId,
      // Edit-Session beim Öffnen (save-pin.js): ein Übernehmen, das über
      // A→B→A läuft, fasst die neue Session nicht an.
      session: app._editSession || 0,
      source,
      merged,
      conflicts,
      remoteUpdatedAt,
      remoteHtml: remoteHtml ?? (remoteUpdatedAt && remoteUpdatedAt === app.currentPage?.updated_at ? app.originalHtml : null),
      author: author || {},
      decisions,
    };
    trackMerge('conflict_shown');
  },


  // Konflikt-Orchestrierung: versucht Block-Merge gegen den Remote-Stand.
  // remoteHtml/remoteUpdatedAt können aus _checkPageConflict mitgegeben werden
  // (spart einen fresh-Load); fehlen sie (409-Race), wird frisch geladen.
  // Rückgabe:
  //   { merged:true, saveHtml, expectedAt } — kollisionsfrei, Aufrufer speichert saveHtml
  //     (`own:true`: Remote war ein eigener verspäteter Save, saveHtml = lokal).
  //   { conflict:true } — Auflösungs-Modal geöffnet (bzw. mit `silent` nur
  //     Konflikt-Banner + Draft), Aufrufer bricht ab.
  //   { stale:true } — Seite während des Remote-Reads gewechselt.
  //   null — kein Merge (Flag off / leere Base / Read-Fehler) → klassischer Pfad.
  //
  // `liveLocal`: die lokale Seite des Merge ist der Editor selbst (saveEdit,
  // quickSave, Pull). Dann zählt der Live-Stand NACH den Reads, nicht der beim
  // Save-Start gefangene `localHtml` — der Editor bleibt während Conflict-Check,
  // PUT und Remote-Read beschreibbar, und `_applyMergedToEditor` überschreibt
  // das DOM. Ein Merge mit dem alten Schnappschuss löschte, was in dieser Zeit
  // getippt wurde. Aus bei submitConflictResolution: dort ist die lokale Seite
  // die getroffene Auflösung, nicht das DOM.
  //
  // `localBaseAt`: weiterer Stempel, auf dem der lokale Stand aufbaut (neben
  // `currentPage.updated_at`, der Editor-Basis) — für die Eigen-Save-Erkennung.
  async _attemptBlockMerge({ localHtml, source, pageId, remoteHtml = null, remoteUpdatedAt = null, liveLocal = false, author = null, via = null, localBaseAt = null, silent = false, session = null }) {
    const app = editorHost();
    if (!FEATURE_BLOCK_MERGE || !app.currentPage) return null;
    if (pageId == null) pageId = app.currentPage.id;
    const staleNow = () => app.currentPage?.id !== pageId || (session != null && (app._editSession || 0) !== session);
    if (remoteHtml === null || remoteUpdatedAt === null) {
      try {
        const remote = await contentRepo.loadPage(pageId, { fresh: true });
        remoteHtml = remote?.html || '';
        remoteUpdatedAt = remote?.updated_at || null;
        author = remoteAuthorFrom(remote);
      } catch { return null; }
    }
    // Base (originalHtml), Live-DOM und Auflösungs-Banner gehören der offenen
    // Seite — nach einem Wechsel wäre der Merge gegen die falsche Base gerechnet.
    if (staleNow()) return { stale: true };
    if (!remoteUpdatedAt) return null;
    if (liveLocal) {
      const el = this._getEditEl();
      if (el) {
        this._ensureLiveBlockIds();
        localHtml = stripLektoratMarks(el.innerHTML);
      }
    }
    // Server-Stand ist ein eigener, verspätet angekommener Save dieses Tabs
    // (../sent-saves.js, repo/save-ids.js): der lokale Stand ist sein Nachfahre.
    // Nie über Konto + Geräte-ID: die gilt für den ganzen Browser, Bucheditor,
    // Outbox und andere Tabs — ein «eigener» Stand von dort würde überschrieben.
    // Fingerabdruck und Kennung zählen nur, wenn der Save gegen eine Basis ging,
    // auf der auch der lokale Stand aufbaut — sonst ist er kein Vorfahre.
    const localBases = [app.currentPage?.updated_at, localBaseAt];
    const ownFp = isOwnSentSave(pageId, remoteHtml, localBases) || isOwnServerSave(NOTEBOOK_WRITER, pageId, author?.remoteSaveId, localBases);
    if (ownFp) {
      return { merged: true, own: true, saveHtml: localHtml, expectedAt: remoteUpdatedAt };
    }
    const m = this._computeBlockMerge(localHtml, remoteHtml);
    if (!m) return null;
    if (m.conflicts.length === 0) {
      const saveHtml = mergedToHtml(m.merged);
      // Nur ein Merge gegen den Live-Stand ist die Fortsetzung des Verlaufs;
      // bei einer Auflösung ist die lokale Seite die getroffene Entscheidung.
      // DOM, Basis und Stempel rücken gemeinsam auf den Remote-Stand vor —
      // auch wenn der folgende Re-Save scheitert, baut der Editor auf ihm auf.
      this._advanceEditorBase(saveHtml, remoteHtml, remoteUpdatedAt, liveLocal ? { base: app.originalHtml, remote: remoteHtml } : null);
      trackMerge('silent_success');
      return { merged: true, saveHtml, expectedAt: remoteUpdatedAt };
    }
    // Hintergrund-Save (quickSave: Autosave, Strg+S, Retry, Fokus-Exit): kein
    // Modal (Pflicht-Invariante #9). Draft + Konflikt-Banner; der Banner-Knopf
    // bzw. ✓ (saveEdit) läuft erneut durch den Merge und öffnet dann das Modal.
    // Auch der Remote-Pull läuft still (er kommt mitten im Tippen, ohne dass
    // der User etwas ausgelöst hat) — ohne Eintrag in der Save-Ausfall-Meldung,
    // er ist kein gescheiterter Save. Derselbe Konflikt-Stand meldet sich in der
    // Statuszeile nur einmal: im Co-Edit-Takt (edit/autosave.js) liefe sonst
    // alle paar Sekunden derselbe Hinweis durch.
    if (silent) {
      const banner = this._conflictBannerFrom({ ...(author || {}), remoteUpdatedAt });
      const known = app.editConflict?.remoteUpdatedAt === remoteUpdatedAt;
      this._keepAsDraft({ pageId, html: localHtml, banner, statusKey: null, outage: via !== 'pull' });
      if (!known) app.setStatus(this._conflictHintText(banner), false, 8000);
      return { conflict: true, silent: true };
    }
    // Draft sichern, aber ohne Status-Zeile — das Auflösungs-Modal ist der
    // sichtbare Hinweis, ein zweiter Toast daneben wäre Rauschen.
    // Remote-Pull ist kein gescheiterter Save: kein Eintrag in der Ausfall-Meldung.
    this._keepAsDraft({ pageId, html: localHtml, statusKey: null, outage: via !== 'pull' });
    reportConflictShown({
      pageId, via, baseAt: app.currentPage?.updated_at, remoteAt: remoteUpdatedAt, author, ownFp,
      baseHtml: app.originalHtml, localHtml, remoteHtml, conflicts: m.conflicts,
    });
    this._openConflictResolution({ merged: m.merged, conflicts: m.conflicts, source, remoteUpdatedAt, remoteHtml, author });
    return { conflict: true };
  },


  // Remote-Stand der offenen Seite in die laufende Edit-Session holen, bevor
  // der nächste Save mit dem alten Stempel in 409 läuft. Auslöser: Collab-
  // Treffer auf der offenen Seite (app-collab.js#_onCurrentPageRemoteEdit) und
  // das Aufwachen eines versteckten Tabs (app-view/bookscope.js#
  // _checkEditedPageAfterWake).
  //  - clean → Remote-HTML in den Editor, Base + Stempel vorrücken.
  //  - dirty → 3-Way-Block-Merge über `_attemptBlockMerge`: kollisionsfrei wird
  //    der gemergte Stand gespiegelt und die Base auf Remote vorgerückt (die
  //    eigenen Edits bleiben als Diff dazu dirty, der Autosave speichert sie);
  //    bei Kollision still (Pflicht-Invariante #9): Konflikt-Banner + Draft,
  //    das Modal öffnet erst der Banner-Knopf bzw. ✓ — der Pull kommt mitten
  //    im Tippen, ohne dass der User etwas ausgelöst hat.
  //  - kein Merge möglich → Konflikt-Banner, der nächste Save klärt.
  // DOM, `originalHtml` und `updated_at` immer gemeinsam: ein frischer Stempel
  // ohne frischen Editor-Inhalt liesse den nächsten Save die Remote-Änderung
  // still überschreiben.
  // Übernommen wird nur ein Stand, der echt jünger ist als die Basis beim
  // GET-Start, und nur, wenn diese Basis nach dem GET noch gilt. Ein Pull läuft
  // je Session nur einmal gleichzeitig; Auslöser während des GET ziehen danach
  // einmal nach. Rückgabe: Promise, das nach Pull + Nachzug erfüllt ist.
  //
  // Gesperrt während eines Saves, unter offenem Auflösungs-Modal und während
  // einer IME-Komposition — dann wird der Pull vorgemerkt (`_pullPending`) und
  // einmal nachgeholt, sobald der Weg frei ist (`_runPendingPull`: `finally`
  // der Save-Pfade, Schliessen des Modals, `compositionend`). Ohne Vormerkung
  // ginge der Anstoss verloren: der Collab-Feed hat ihn schon verbraucht
  // (`_collabSince` ist weitergerückt), ein zweiter kommt erst mit dem
  // nächsten fremden Save.
  async _pullRemoteIntoEditor(change = null) {
    const app = editorHost();
    const pageId = app.currentPage?.id;
    if (!pageId || !app.editMode) return;
    const session = app._editSession || 0;
    if (app.editSaving || app.conflictResolution || isImeComposing()) {
      this._notePendingPull(pageId, session, change);
      return;
    }
    const run = _pullRun;
    if (run && run.app === app && run.pageId === pageId && run.session === session) {
      run.again = true;
      if (change) run.change = change;
      return run.done;
    }
    const me = { app, pageId, session, again: false, change: null, done: null };
    _pullRun = me;
    me.done = (async () => {
      try {
        if (await this._pullRemoteOnce(pageId, session, change) === 'moved') me.again = true;
      } finally {
        if (_pullRun === me) _pullRun = null;
      }
      // Nachzug: ein Auslöser kam während des GET, oder die Basis rückte währenddessen
      // vor — die Antwort war dann womöglich älter als der jetzt fällige Stand.
      if (me.again && this._stillEditing(pageId, session)) await this._pullRemoteIntoEditor(me.change || change);
    })();
    return me.done;
  },


  // Ein GET + Übernahme. Rückgabe 'moved': die Editor-Basis hat sich während
  // des GET verschoben (Save lief durch, Merge) — Antwort verworfen, der
  // Aufrufer zieht einmal nach.
  async _pullRemoteOnce(pageId, session, change) {
    const app = editorHost();
    // Basis vor dem GET: läuft währenddessen ein Save durch, steht danach ein
    // neuerer Stempel im Editor, und die Antwort kann ein älterer Stand sein —
    // ihn zu übernehmen setzte den Editor zurück (und der nächste Save trüge
    // den Rückfall auf den Server).
    const baseAt = app.currentPage.updated_at;
    const baseHtml = app.originalHtml;
    let remote;
    try { remote = await contentRepo.loadPage(pageId, { fresh: true }); } catch { return; }
    if (!this._stillEditing(pageId, session)) return;
    // Während des GET begann ein Save oder öffnete das Modal: nachholen, wenn frei.
    if (app.editSaving || app.conflictResolution || isImeComposing()) { this._notePendingPull(pageId, session, change); return; }
    if (app.currentPage.updated_at !== baseAt || app.originalHtml !== baseHtml) return 'moved';
    if (!remote?.updated_at || remote.updated_at === baseAt) return;
    // Nur ein echt jüngerer Stand: ein älterer (Cache, verspätete Antwort) ist
    // schon eingearbeitet. Ohne Basis-Stempel zählt jeder Server-Stand.
    if (baseAt && !isNewerStamp(remote.updated_at, baseAt)) return;
    const remoteHtml = remote.html || '';
    const el = this._getEditEl();
    if (el) this._ensureLiveBlockIds();
    const localHtml = el ? stripLektoratMarks(el.innerHTML) : '';
    // Am Editor-Inhalt entscheiden, nicht nur am `editDirty`-Flag: ein
    // Tastendruck, dessen input-Event noch aussteht, ginge sonst beim
    // Überschreiben verloren.
    if (!app.editDirty && isNoChange(localHtml, app.originalHtml)) {
      this._advanceEditorBase(remoteHtml, remoteHtml, remote.updated_at, { base: app.originalHtml, remote: remoteHtml });
      app.updatePageView?.();
      return;
    }
    const source = app.focusActive ? 'focus' : 'main';
    const fromPage = remoteAuthorFrom(remote);
    const author = {
      ...fromPage,
      remoteUserName: change?.last_editor_name || fromPage.remoteUserName,
      remoteIsSelf: change ? !!change.is_self : fromPage.remoteIsSelf,
      remoteDevice: change?.device_label || fromPage.remoteDevice,
    };
    const merge = await this._attemptBlockMerge({
      localHtml, source, pageId, remoteHtml, remoteUpdatedAt: remote.updated_at, liveLocal: true, author, via: 'pull', session, silent: true,
    });
    if (merge?.stale || merge?.conflict) return;
    if (merge?.merged) {
      // Kollisionsfrei: `_attemptBlockMerge` hat DOM, Basis und Stempel schon
      // vorgerückt. Eigener verspäteter Save (`own`): der Editor-Inhalt ist
      // Nachfahre des Server-Stands, die Basis rückt ohne DOM-Änderung vor.
      if (merge.own) { app.originalHtml = remoteHtml; app.currentPage.updated_at = remote.updated_at; }
      // Draft auf die neue Basis umschreiben: mit der alten Basis liefe er beim
      // nächsten Öffnen (startEdit → _reconcileDraftWithServer) noch einmal
      // gegen den schon eingearbeiteten Remote-Stand.
      this._flushDraftSaveNow();
      if (!merge.own) app.setStatus(app.t('edit.conflict.merged.silent'), false, 5000);
      return;
    }
    app.editConflict = this._conflictBannerFrom({ ...author, remoteUpdatedAt: remote.updated_at });
  },


  // Pull vormerken (siehe `_pullRemoteIntoEditor`). Ein späterer Anstoss
  // ersetzt den Change (Urheber im Banner), der Pull läuft trotzdem nur einmal.
  // Während einer IME-Komposition holt `compositionend` ihn nach.
  _notePendingPull(pageId, session, change) {
    const app = editorHost();
    const prev = app._pullPending;
    const same = prev && prev.pageId === pageId && prev.session === session;
    app._pullPending = { pageId, session, change: change || (same ? prev.change : null) };
    if (isImeComposing()) afterImeComposition('notebook-pull', () => this._runPendingPull());
  },


  // Vorgemerkten Pull einlösen, sobald nichts mehr sperrt. Aufrufer: `finally`
  // von saveEdit, quickSave, submitConflictResolution, Abschnitt teilen; Ende
  // von cancelConflictResolution; `compositionend`. Gehört der Vermerk einer
  // anderen Seite/Session, fällt er (die neue Session lädt frisch).
  _runPendingPull() {
    const app = editorHost();
    const p = app?._pullPending;
    if (!p) return;
    if (!this._stillEditing(p.pageId, p.session)) { app._pullPending = null; return; }
    if (app.editSaving || app.conflictResolution || isImeComposing()) return;
    app._pullPending = null;
    this._pullRemoteIntoEditor(p.change);
  },
};
