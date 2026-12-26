// Standalone-Bootstrap für den Focus-Editor — der Einstiegspunkt, den eine
// fremde Schale (nativer Mac-Focus-Writer in einer WKWebView, ohne Alpine/SPA)
// lädt. Mountet die Focus-Engine auf ein einzelnes contenteditable und treibt
// Laden/Speichern über eine injizierte `bridge` statt über die SPA-Root.
//
// Wiederverwendung statt Fork: die visuelle Engine (_focusInstall /
// _focusUpdateActive / _focusTeardown + enterFocusMode-Setup) kommt unverändert
// aus focus/card.js (focusCardMethods). Der einzige Unterschied zur SPA ist der
// Host (hier bridge-gestützt statt window.__app) und die Escape-Semantik:
// standalone gibt es keinen Lese-Modus zum „Zurückfallen", Escape speichert nur.
//
// Bridge-Vertrag (von der Schale/Stub bereitzustellen):
//   loadPage(): Promise<{ id, name, html }>     — aktuelle Seite + Body
//   savePage({ id, name, html }): Promise<any>  — lokal persistieren + Sync-Queue
//   granularity?: string                        — initiale Fokus-Granularität
//   typewriterAnchor?: number                   — vertikaler Typewriter-Anker
//                                                 0–1 (0.5 Mitte, 0.33 oberes Drittel)
//   locale?: string                             — Sprache des Textes ('de'/'en'),
//                                                 speist die Satz-Segmentierung
//
// Der Bridge-Host erfüllt denselben Vertrag wie window.__app (siehe
// shared/editor-host.js): die Engine merkt keinen Unterschied.

import { focusCardMethods } from './card.js';
import { normGranularity } from './chrome.js';
import { collapseSoftNewlines } from './soft-newlines.js';
import { setEditorHost } from '../shared/editor-host.js';
import { changedHtml } from './save-form.js';
import { handleEditorPastePlain, handleEditorCopy, handleEditorCut } from '../shared/paste.js';
import { createEditHistory } from '../shared/edit-history.js';
import { protectNeighbour, focusMerge } from '../shared/block-edge.js';
import { TODO_LIST_SEL } from '../shared/todo-html.js';
import { MSG_THREAD_SEL } from '../../messages/msg-html.js';
import { markTablesAtomic } from '../../table/table-html.js';
import { captureCaretAnchor, restoreCaretAnchor } from './caret-anchor.js';
import { findBlockFromNode } from './dom-blocks.js';
import { applyBlockMarks } from './recenter.js';
import { caretTop, caretLineRect, caretToStart } from './caret-line.js';
import { typewriterScroll } from './typewriter.js';
import { POINTER_GRACE_MS } from './constants.js';
import { ensureTrailingParagraph } from '../shared/auto-slot.js';
import { isImeComposing } from '../shared/ime-composing.js';

// Blöcke, deren Grenzen in der SPA eigene Toolbar-Handler bedienen (Checkbox-
// Liste, Nachrichtenverlauf). Ohne Toolbar bleiben sie beim Default, statt
// vom schlichten Geschwister-Merge erfasst zu werden — der zöge sonst eine
// Checkbox in die Zeile darüber.
const MERGE_SKIP_SEL = `${TODO_LIST_SEL}, ${MSG_THREAD_SEL}`;

const DEFAULT_AUTOSAVE_MS = 1500;
// Abstand für den Neuversuch nach einem fehlgeschlagenen Save.
const DEFAULT_RETRY_MS = 5000;

// Baut die DOM-Schicht, die die Engine erwartet: ein `.focus-editor` mit
// `.focus-editor__content[contenteditable]`. Idempotent — vorhandene Struktur
// wird wiederverwendet.
function ensureScaffold(mount) {
  let focusEl = mount.querySelector('.focus-editor');
  if (!focusEl) {
    focusEl = document.createElement('div');
    focusEl.className = 'focus-editor';
    const content = document.createElement('div');
    content.className = 'focus-editor__content';
    content.setAttribute('contenteditable', 'true');
    focusEl.appendChild(content);
    mount.appendChild(focusEl);
  }
  return focusEl.querySelector('.focus-editor__content');
}

// Ein Save-Durchlauf. Nur über `host.quickSave` aufrufen — der serialisiert.
async function saveOnce(host, bridge) {
  // Seite beim Start festhalten: wechselt die Schale während des Saves die
  // Seite (`setPage`), gehört das Ergebnis nicht mehr zum offenen Stand.
  const page = host.currentPage;
  if (!page) return;
  // Eingaben-Stand beim Auslesen des DOM: kommt während `savePage` eine
  // Eingabe dazu, ist der gesendete Stand schon wieder überholt, und das
  // Dirty-Flag muss stehen bleiben, bis der Folge-Save auch sie sichert.
  const seq = host._inputSeq;
  const content = document.querySelector('.focus-editor.is-active .focus-editor__content');
  const html = content ? changedHtml(content, host.originalHtml) : null;
  // Inhaltsgleich → kein PUT. quickSave feuert auch bei Escape/Seitenwechsel/
  // destroy, nicht nur beim Tippen; die Fokus-Engine normalisiert das DOM
  // beim Mount (Block-Wrap, Schluss-<p>), sodass roher innerHTML nie
  // byte-gleich zum geladenen Stand ist. Ohne diesen Gate bumpt jeder
  // Öffnen/Wechsel updated_at unnötig. isNoChange bringt beide Seiten via
  // normalizeForCompare auf dieselbe Normalform.
  if (html == null) { host.editDirty = false; return; }
  host.editSaving = true;
  // Gesendeter Stand + Inhalts-Generation für `replaceContent`: der gemergte
  // Server-Stand kommt oft noch WÄHREND `savePage` (die Schale pusht darin).
  host._lastSentHtml = html;
  const gen = host._contentGen;
  try {
    await bridge.savePage({ id: page.id, name: page.name, html });
    // Seite inzwischen gewechselt: `originalHtml` gehört schon der neuen
    // Seite und darf nicht mit dem alten Stand überschrieben werden (der
    // nächste Vergleich hielte die frisch geladene Seite sonst für geändert).
    // Dasselbe, wenn `replaceContent` inzwischen einen Server-Stand
    // eingespielt hat: der ist dann die Baseline, nicht der gesendete.
    if (host.currentPage?.id === page.id && host._contentGen === gen) {
      host.originalHtml = html;
      if (host._inputSeq === seq) host.editDirty = false;
    }
  } finally {
    host.editSaving = false;
  }
}

// Bridge-gestützter Host. Erfüllt den editor-host-Vertrag; alles, was der
// Standalone-Modus nicht kennt (Synonyme, Figur-Lookup, Online-Retry,
// Normal-Editor-Roundtrip), ist no-op.
function makeHost(bridge, scheduleSave) {
  // Serialisierung der Saves (siehe quickSave): das laufende Promise und die
  // Vormerkung eines Folgelaufs.
  let inflight = null;
  let again = false;
  // `onSaved`-Abonnenten (siehe Handle).
  const savedListeners = new Set();
  const notifySaved = (host) => {
    const evt = { dirty: !!host.editDirty, pageId: host.currentPage ? host.currentPage.id : null };
    for (const cb of [...savedListeners]) {
      try { cb(evt); } catch (err) { console.error('[focus:standalone:onSaved]', err); }
    }
  };
  return {
    // Lesefelder
    editMode: true,
    showEditorCard: true,
    focusActive: false,        // enterFocusMode setzt true
    editDirty: false,
    editSaving: false,
    focusGranularity: normGranularity(bridge.granularity),
    // Vertikaler Typewriter-Anker (0–1). Roh durchgereicht — typewriter.js
    // normalisiert ungültige/fehlende Werte auf 0.5 (Mitte).
    typewriterAnchor: bridge.typewriterAnchor,
    // Roh durchgereicht — sentence.js fällt ohne Wert auf DEFAULT_LOCALE zurück.
    contentLocale: bridge.locale,
    currentPage: null,
    renderedPageHtml: null,
    originalHtml: null,
    // Zuletzt an `savePage` gegebener Stand und Zähler der Inhaltstausche
    // durch `replaceContent`/`setPage` (siehe saveOnce).
    _lastSentHtml: null,
    _contentGen: 0,
    // Zähler der Eingaben (siehe saveOnce).
    _inputSeq: 0,
    _savedListeners: savedListeners,
    _figurLookupOpen: false,
    _synonymMenuOpen: false,
    _synonymPickerOpen: false,
    _editCounterCtx: null,
    // Counter-Anzeigefelder (von installEditCounter befüllt; UI optional)
    focusCountChars: 0,
    focusCountWords: 0,
    focusCountWordsDelta: '',
    focusCountCharsDelta: '',
    // Schreibmarkierung → debounced Save über die Bridge.
    _markEditDirty() { this._inputSeq++; this.editDirty = true; scheduleSave(); },
    // Saves laufen strikt nacheinander. Autosave-Timer, Escape, `save()` und
    // `destroy()` können sich überlappen; parallel abgesetzt entschiede die
    // Bridge über die Reihenfolge, und ein später fertig werdender älterer
    // Stand überschriebe den neueren. Ein Aufruf während eines laufenden Saves
    // merkt nur einen Folgelauf vor und bekommt dasselbe Promise — es löst
    // erst auf, wenn auch der Folgelauf (mit dem dann aktuellen DOM) durch ist.
    //
    // Nach einem erfolgreichen Lauf — auch einem, den isNoChange übersprungen
    // hat — bekommen die `onSaved`-Abonnenten den Dirty-Zustand. Erst nach dem
    // Freigeben von `inflight`: ein Abonnent, der selbst speichert, startet so
    // einen eigenen Lauf, statt still an den gerade endenden angehängt zu werden.
    quickSave() {
      if (inflight) { again = true; return inflight; }
      inflight = (async () => {
        try {
          do { again = false; await saveOnce(this, bridge); } while (again);
        } finally {
          inflight = null;
        }
        notifySaved(this);
      })();
      return inflight;
    },
    // Erfüllt sich, sobald kein Save mehr läuft (auch nach einem Fehlschlag).
    _whenSaveIdle() { return inflight ? inflight.catch(() => {}) : Promise.resolve(); },
    // cancelEdit (Verwerfen) existiert standalone nicht: es gibt keinen
    // Lese-Modus zum Zurückfallen. Escape läuft über exitFocusMode, das der
    // Controller unten überschreibt (speichern, im Editor bleiben).
    startEdit() {},
    _flushDraftSaveNow() {},
    _stopAutosave() {},
    _uninstallOnlineRetry() {},
    closeSynonymMenu() {},
    closeSynonymPicker() {},
    closeFigurLookup() {},
    _syncPageStatsAfterSave() {},
    updatePageView() {},
  };
}

// Mountet den Standalone-Focus-Editor. Liefert ein Handle:
//   { host, controller, save(), setPage(), replaceContent(), setGranularity(),
//     destroy(), undo(), redo(), canUndo(), canRedo(), onSaved(), onSaveFailed(),
//     revealCaret(), insertHr() }
//
// Undo/Redo liegt zusaetzlich programmatisch am Handle, weil im macOS-Client
// Cmd+Z NIE in der WebView ankommt: das AppKit-Menue „Bearbeiten ▸ Widerrufen"
// verbraucht das Tastenkuerzel, bevor die WebView ein `keydown` sieht
// (nachgemessen). Die Schale verdrahtet ihre Menuepunkte darum hierauf — analog
// zum Format-Menue (Cmd+B/I/U).
export async function mountStandaloneFocus({ mount, bridge, autosaveMs = DEFAULT_AUTOSAVE_MS, retryMs = DEFAULT_RETRY_MS }) {
  if (!mount) throw new Error('mountStandaloneFocus: mount element required');
  if (!bridge || typeof bridge.loadPage !== 'function' || typeof bridge.savePage !== 'function') {
    throw new Error('mountStandaloneFocus: bridge mit loadPage/savePage erforderlich');
  }

  const content = ensureScaffold(mount);

  let saveTimer = 0;
  let destroyed = false;
  // Listener am Content-Element: `destroy` räumt sie ab. Das Gerüst bleibt stehen
  // und wird beim nächsten Mount wiederverwendet — ein alter `input`-Listener
  // speicherte dort den neuen Text unter dem alten Abschnitt.
  const listeners = new AbortController();
  const { signal } = listeners;
  const saveFailedListeners = new Set();
  const scheduleSave = (delay = autosaveMs) => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(runAutosave, delay);
  };
  // Ein fehlgeschlagener Save wird nach `retryMs` wiederholt, statt bis zum
  // nächsten Tastendruck liegen zu bleiben — wer nach dem letzten Satz nichts
  // mehr tippt, hätte sonst ungesicherten Text, ohne es zu merken. Hat eine
  // Eingabe den Timer inzwischen neu gestellt, gilt deren Takt. Beim nächsten
  // Lauf greift der isNoChange-Gate, ein bereits gesicherter Stand geht also
  // nicht doppelt raus.
  const retryAfterFailure = (err) => {
    console.error('[focus:standalone:save]', err);
    if (!destroyed && !saveTimer) scheduleSave(retryMs);
  };
  function runAutosave() {
    saveTimer = 0;
    host.quickSave().catch(retryAfterFailure);
  }

  const host = makeHost(bridge, scheduleSave);
  setEditorHost(host);

  // Seite laden + Body rendern. Local-Store-Inhalt ist eigenes, server-seitig
  // bereits sanitisiertes Buch-HTML → innerHTML ist hier der natürliche Render-
  // Pfad (kein fremder Input).
  const page = await bridge.loadPage();
  content.innerHTML = (page && page.html) || '<p><br></p>';
  // Tabellen sind atomar wie im Notebook-Mount (Eingabe nur im Gitter-Dialog
  // der Web-App). Laufzeit-Attribut: stripLektoratMarks entfernt es vor
  // Vergleich und Save.
  markTablesAtomic(content);
  // Vor dem originalHtml-Capture normalisieren (Invariante 11c): sonst zeigt
  // der pre-wrap-Block rohe Umbrüche aus Alt-Beständen als Phantom-Zeilen —
  // und ein späteres Einebnen wäre gegenüber `originalHtml` eine Änderung, die
  // ohne Zutun des Users speichert.
  collapseSoftNewlines(content);
  host.currentPage = page ? { id: page.id, name: page.name } : null;
  host.renderedPageHtml = content.innerHTML;
  host.originalHtml = content.innerHTML;

  // Eigene Undo/Redo-Historie (geteilter Kern, siehe shared/edit-history.js).
  // Zwingend eigene Instanz: hier gibt es keine Notebook-Karte, an deren
  // Session-Historie der SPA-Fokusmodus haengt.
  //
  // `mountHtml` ist die Mount-Pipeline dieses Moduls (innerHTML +
  // collapseSoftNewlines), nicht die des Notebooks: `shared/mount-html.js`
  // zoege cite-/xref-/mermaid-/table-html in die Import-Closure und damit ins
  // OTA-Bundle des Clients.
  //
  // EINZIGER Unterschied zum Mount: `trimEdges: false`. Ein Restore muss seine
  // Momentaufnahme ZEICHENGENAU reproduzieren — der Blockrand-Trim gehoert an
  // die Grenze, an der fremdes HTML hereinkommt, nicht in einen
  // editor-internen Zustandswechsel. Sonst frisst jedes Undo das Leerzeichen
  // am Blockende und der wiederhergestellte Caret klebt am letzten Wort.
  // Damit verhaelt sich der Restore hier wie der des Notebooks
  // (`mountEditorHtml` trimmt Textraender ebenfalls nicht).
  const history = createEditHistory({
    getRoot: () => content,
    mountHtml: (el, html) => { el.innerHTML = html; collapseSoftNewlines(el, { trimEdges: false }); markTablesAtomic(el); },
  });
  history.reset(content.innerHTML);

  // Controller = Engine-Methoden (wie die SPA-Karte / Test-Harness) + Sub-State.
  // exitFocusMode standalone-überschrieben: kein Lese-Modus → Escape speichert.
  const controller = {
    ...focusCardMethods,
    _focusState: 'idle',
    _focusGen: 0,
    _focusListeners: null,
    _focusRaf: null,
    _focusPending: null,
    _focusAutoAddedP: null,
    $nextTick: (fn) => Promise.resolve().then(fn),
    async exitFocusMode() {
      try { await host.quickSave(); } catch (err) { retryAfterFailure(err); }
    },
    // Ueberschreibt die SPA-Defaults aus focusCardMethods (die auf die
    // Notebook-Karte zeigen, die es hier nicht gibt). Aufrufer ist der
    // Tastengriff in listeners.js#onHistoryKey.
    focusUndo() { history.undo(); },
    focusRedo() { history.redo(); },
  };

  // Eingaben markieren dirty (Engine ruft _markEditDirty nur bei Inline-Format)
  // und schieben einen entprellten Snapshot in die Historie. `pushSoon` ist
  // waehrend eines laufenden Restores ein No-op — das vom Restore selbst
  // gefeuerte `input` wird also nicht zum neuen Stack-Eintrag.
  content.addEventListener('input', () => { host._markEditDirty(); history.pushSoon(); }, { signal });

  // Einfügen immer als reiner Text — Formatierung aus der Zwischenablage wird
  // im ablenkungsfreien Focus-Editor grundsätzlich verworfen.
  content.addEventListener('paste', (e) => {
    if (handleEditorPastePlain(e)) host._markEditDirty();
  }, { signal });
  // Kopieren/Ausschneiden schreiben analog nur text/plain ins Clipboard.
  content.addEventListener('copy', (e) => { handleEditorCopy(e); }, { signal });
  content.addEventListener('cut', (e) => { if (handleEditorCut(e)) host._markEditDirty(); }, { signal });

  // Grenzschutz beim Löschen (shared/block-edge.js) — in der SPA übernimmt ihn
  // die Notebook-Toolbar, die hier nicht geladen ist. Geschützt ist nur die
  // Tabelle: Bild und Trennlinie bleiben beim Default, weil die Schalen sie
  // selbst anlegen und zeigen (Android: `insertHr`, sichtbare Linie im Host-
  // CSS) — dort wäre Backspace der einzige Weg, sie wieder loszuwerden. Der
  // Geschwister-Merge vermeidet eingebackene Inline-`style`. Manuelle DOM-
  // Mutation feuert kein `input`: Dirty-Flag, Absatz-Markierung und Undo-
  // Historie hängen daran.
  const changed = () => content.dispatchEvent(new Event('input', { bubbles: true }));
  content.addEventListener('keydown', (e) => {
    if (e.isComposing || e.defaultPrevented) return;
    if (protectNeighbour(e, content, { onChange: changed })) return;
    focusMerge(e, content, { skipSel: MERGE_SKIP_SEL, onChange: changed });
  }, { signal });

  // Der Eintritt hängt den leeren Schreib-Slot an (im `$nextTick`). Er gehört zur
  // Undo-Baseline, sonst wäre er ein eigener Schritt ohne sichtbare Wirkung.
  const enter = () => {
    controller.enterFocusMode();
    controller.$nextTick(() => { if (!destroyed && !history.canUndo()) history.reset(content.innerHTML); });
  };
  enter();

  // Save ohne Neuversuch gescheitert (Abschnittswechsel, Abbau): `html` ist die
  // letzte Kopie des Texts, die Schale muss sie selbst sichern.
  const reportSaveFailed = (page, html, error) => {
    for (const cb of [...saveFailedListeners]) {
      try { cb({ pageId: page.id, name: page.name, html, error }); }
      catch (e) { console.error('[focus:standalone:onSaveFailed]', e); }
    }
  };

  // Ungespeichertes der offenen Seite sichern, bevor `setPage` auf eine ANDERE
  // Seite wechselt (siehe dort). HTML und Seite werden jetzt festgehalten —
  // der DOM gehört gleich der neuen Seite —, der Save läuft hinter einem
  // laufenden quickSave, damit er dessen älteren Stand nicht überholt.
  const savePreviousPage = (next) => {
    const prev = host.currentPage;
    if (!prev || (next && next.id === prev.id)) return Promise.resolve();
    const html = changedHtml(content, host.originalHtml);
    if (html == null) return Promise.resolve();
    return host._whenSaveIdle()
      .then(() => bridge.savePage({ id: prev.id, name: prev.name, html }))
      .catch((err) => {
        console.error('[focus:standalone:setPage-save]', err);
        reportSaveFailed(prev, html, err);
      });
  };

  return {
    host,
    controller,
    // Inhalt austauschen — für fremde Schalen, die die Seite wechseln
    // (nativer Picker) oder einen frischeren Server-Stand still einspielen
    // (Sync-Pull der sauberen offenen Seite). Fokus-Engine wird neu aufgesetzt.
    //
    // Gleiche Seite: KEIN Save. Der neue Stand IST bereits die Quelle der
    // Wahrheit; ein Save würde ihn mit dem alten Inhalt überschreiben.
    //
    // Andere Seite: Ungespeichertes der bisherigen Seite wird vorher gesichert.
    // Der offene Autosave-Timer fiele sonst mit `clearTimeout` weg und die
    // letzten Sekunden Tippen wären verloren, wenn die Schale nicht selbst
    // vorher `save()` gerufen hat. Der Stand wird hier synchron festgehalten
    // und hinter einem laufenden Save eingereiht (Reihenfolge wie bei
    // quickSave). Rückgabe: Promise dieses Saves — wer sie ignoriert, bleibt
    // beim bisherigen synchronen Verhalten.
    setPage(next) {
      clearTimeout(saveTimer);
      saveTimer = 0;
      const savedPrev = savePreviousPage(next);
      controller._focusTeardown();
      controller._focusState = 'idle';
      content.innerHTML = (next && next.html) || '<p><br></p>';
      markTablesAtomic(content);
      collapseSoftNewlines(content);   // wie beim Mount, vor originalHtml
      host.currentPage = next ? { id: next.id, name: next.name } : null;
      host.renderedPageHtml = content.innerHTML;
      host.originalHtml = content.innerHTML;
      host._lastSentHtml = null;
      host._contentGen++;   // laufender Save derselben Seite: nicht mehr die Baseline
      host.editDirty = false;
      // Historie ist PRO SEITE: neue Seite = neue Baseline, alte Schritte weg.
      // Bewusst der einzige Reset-Punkt neben dem Mount — insbesondere NICHT
      // beim Speichern: hier wird ununterbrochen weitergeschrieben und alle
      // 1,5 s automatisch gespeichert, ein Clear am Save nähme dem User genau
      // die Schritte weg, die er zurückholen will.
      history.reset(content.innerHTML);
      enter();
      return savedPrev;
    },
    // Neuen Server-Stand DESSELBEN Abschnitts einspielen, ohne Abschnittswechsel
    // — Anlass: die Antwort `200 merged: true` auf einen Push mit `base_html`
    // (der Server hat fremde Blöcke dazugemergt). Anders als `setPage`:
    //   - Caret bleibt im selben Block an derselben Textstelle (caret-anchor.js,
    //     auch im letzten Block), die Caret-Zeile bleibt an ihrer Bildschirm-
    //     position — kein Sprung ans Ende, kein neuer Auto-Slot. Sass der Caret
    //     im leeren Schluss-Absatz, den der Server strippt, kommt genau dieser
    //     wieder hin.
    //   - Die Undo-Historie bleibt; der Tausch ist EIN Schritt (davor wird eine
    //     offene Tipp-Strecke als eigener Schritt abgeschlossen).
    //   - Kein Save, keine Engine-Neuinstallation.
    //
    // Abgelehnt (Rückgabe false, nichts passiert), wenn im Editor inzwischen
    // weitergeschrieben wurde: der Server-Stand kennt diese Eingaben nicht und
    // überschriebe sie. Der ohnehin vorgemerkte Autosave pusht sie dann mit
    // dem gesendeten Stand als `base_html`, der Server mergt erneut, und dessen
    // Antwort spielt sich ein, sobald das Tippen pausiert. Ebenso während einer
    // offenen IME-Komposition: der Tausch bräche sie ab, die Tastatur setzte das
    // Wort danach ein zweites Mal ein.
    replaceContent(html) {
      if (isImeComposing()) return false;
      const clean = changedHtml(content, host.originalHtml) == null
        || (host._lastSentHtml != null && changedHtml(content, host._lastSentHtml) == null);
      if (!clean) return false;
      clearTimeout(saveTimer);
      saveTimer = 0;
      history.pushNow();
      const ctx = controller._focusState === 'active' ? controller._focusListeners : null;
      const addr = ctx ? captureCaretAnchor(content) : null;
      const topBefore = ctx ? caretTop(content) : null;

      content.innerHTML = html || '<p><br></p>';
      markTablesAtomic(content);
      collapseSoftNewlines(content);   // wie beim Mount, vor originalHtml
      host._contentGen++;
      host.renderedPageHtml = content.innerHTML;
      host.originalHtml = content.innerHTML;
      host._lastSentHtml = null;
      host.editDirty = false;

      if (ctx) {
        controller._focusAutoAddedP = null;
        // Das `selectionchange` des Caret-Restores wie einen Klick behandeln:
        // kein Typewriter-Recenter, der eine Zeile neben dem Anker (nach Klick
        // oder Lese-Scroll) auf den Anker zöge.
        ctx.pointerIntent = true;
        clearTimeout(ctx.pointerTimer);
        ctx.pointerTimer = setTimeout(() => { ctx.pointerIntent = false; }, POINTER_GRACE_MS);
        // Kein Caret im Editor (Fokus beim nativen UI) → keinen erfinden.
        if (addr?.slot) {
          controller._focusAutoAddedP = ensureTrailingParagraph(content);
          caretToStart(content.lastElementChild);
        } else if (addr) {
          restoreCaretAnchor(content, addr);
        }
        if (addr) {
          try { content.focus({ preventScroll: true }); } catch { content.focus(); }
        }
        // Markierung synchron setzen: ohne aktiven Block dimmt die Regel den
        // ganzen Text bis zum nächsten Frame.
        const anchor = document.getSelection()?.anchorNode;
        const block = anchor && content.contains(anchor) ? findBlockFromNode(anchor, content) : null;
        if (block) applyBlockMarks(content, block, host.focusGranularity, ctx._marks);
        ctx._lastBlock = null;
        // Fremde Blöcke über dem Caret schöben die Schreibzeile nach unten —
        // um genau diese Differenz nachscrollen, als programmatischer Scroll
        // markiert (sonst hielte onScroll ihn für Lese-Scrollen).
        const topAfter = caretTop(content);
        if (topBefore != null && topAfter != null && topAfter !== topBefore) {
          const box = ctx.scrollBox || content;
          box.scrollTop += topAfter - topBefore;
          ctx.progScroll = { box, top: box.scrollTop };
        }
        controller._focusUpdateActive(false);
      }
      history.pushNow();
      return true;
    },
    // Programmatische Undo/Redo-Einstiegspunkte fuer das AppKit-Menue der
    // Schale (Cmd+Z erreicht die WebView nicht, siehe Modulkopf).
    undo() { return history.undo(); },
    redo() { return history.redo(); },
    canUndo() { return history.canUndo(); },
    canRedo() { return history.canRedo(); },
    // Fokus-Granularität live umschalten — für fremde Schalen (nativer
    // macOS-Client), die die Stufe zur Laufzeit ändern. Spiegelt das
    // $watch-Verhalten der SPA-Karte: Host-Feld setzen, die `focus-mode--`-
    // Klasse tauschen (wie enterFocusMode sie initial setzt) und das
    // Fokus-Overlay neu rechnen. Kapselt den internen `_focusUpdateActive`-
    // Aufruf, damit die Schale nicht auf Engine-Interna zugreifen muss.
    setGranularity(g) {
      const gran = normGranularity(g);
      host.focusGranularity = gran;
      try { controller.applyFocusGranularity(gran, mount); } catch (_) {}
    },
    // Abonniert das Ende jedes Save-Laufs (Autosave, `save()`, Escape,
    // `destroy()`), auch wenn isNoChange den Save übersprungen hat: `cb({ dirty,
    // pageId })` mit dem Dirty-Zustand danach — `true`, wenn während des Saves
    // weitergetippt wurde. Ein fehlgeschlagener Save meldet nichts (der Stand
    // bleibt dirty, der Neuversuch meldet). Rückgabe: Abmelde-Funktion.
    onSaved(cb) {
      if (typeof cb !== 'function') throw new TypeError('onSaved: Funktion erwartet');
      host._savedListeners.add(cb);
      return () => { host._savedListeners.delete(cb); };
    },
    // Meldet die beiden Saves ohne Neuversuch, wenn sie scheitern: den der
    // bisherigen Seite bei `setPage` und den letzten von `destroy()`.
    // `cb({ pageId, name, html, error })`, siehe reportSaveFailed.
    onSaveFailed(cb) {
      if (typeof cb !== 'function') throw new TypeError('onSaveFailed: Funktion erwartet');
      saveFailedListeners.add(cb);
      return () => { saveFailedListeners.delete(cb); };
    },
    // Caret-Zeile auf den Typewriter-Anker ziehen — dieselbe Geometrie, mit der
    // die Engine beim Tippen scrollt (`typewriterScroll`, Anker aus
    // `host.typewriterAnchor`). Der Scroll ist als eigener markiert, die Engine
    // hält ihn also nicht für Lese-Scrollen. `threshold` (Default 0 = exakt):
    // darunter bleibt die Zeile stehen — für wiederholtes Nachziehen, solange
    // sich das Layout noch setzt. Rückgabe: gefahrene Strecke in px (0 = nichts
    // bewegt: schon auf dem Anker, Scroll-Anschlag, kein Caret im Editor oder
    // Engine nicht aktiv).
    revealCaret({ threshold = 0 } = {}) {
      const ctx = controller._focusState === 'active' ? controller._focusListeners : null;
      if (!ctx) return 0;
      const rect = caretLineRect(content);
      if (!rect) return 0;
      return typewriterScroll(content, rect, ctx, threshold, host.typewriterAnchor);
    },
    // Trennlinie für die Toolbar einer fremden Schale: `<hr>` hinter dem
    // Top-Level-Block des Carets (ohne Caret im Editor: ans Ende), dahinter ein
    // Folge-Absatz `<p><br></p>` mit dem Caret darin. Feuert `input` (dirty,
    // Autosave, Absatz-Markierung) und ist EIN Undo-Schritt: eine offene
    // Tipp-Strecke wird vorher abgeschlossen, der Einfüge-Stand danach sofort
    // eingelöst statt in den Debounce der nächsten Eingabe zu fallen.
    insertHr() {
      history.pushNow();
      const sel = document.getSelection();
      const anchor = sel?.rangeCount ? sel.anchorNode : null;
      let block = anchor && content.contains(anchor) && anchor !== content
        ? (anchor.nodeType === 1 ? anchor : anchor.parentElement) : null;
      while (block && block.parentElement !== content) block = block.parentElement;
      const hr = document.createElement('hr');
      const p = document.createElement('p');
      p.appendChild(document.createElement('br'));
      if (block) block.after(hr, p);
      else content.append(hr, p);
      try { content.focus({ preventScroll: true }); } catch { content.focus(); }
      caretToStart(p);
      changed();
      history.pushNow();
    },
    // Sofort speichern (z.B. vor Fenster-Schliessen / Seitenwechsel).
    async save() {
      clearTimeout(saveTimer);
      saveTimer = 0;
      try { await host.quickSave(); }
      catch (err) { retryAfterFailure(err); throw err; }
    },
    // Sauberes Herunterfahren: speichern, Engine-Listener abräumen, Host lösen.
    async destroy() {
      destroyed = true;
      clearTimeout(saveTimer);
      saveTimer = 0;
      const seq = host._inputSeq;
      let failed = null;
      const lastSave = () => host.quickSave().then(() => { failed = null; }, (error) => { failed = { error }; });
      await lastSave();
      // Während des Saves getippt: noch einmal sichern, danach zählt nichts mehr.
      listeners.abort();
      if (host._inputSeq !== seq) await lastSave();
      if (failed) {
        console.error('[focus:standalone:save]', failed.error);
        const html = host.currentPage ? changedHtml(content, host.originalHtml) : null;
        if (html != null) reportSaveFailed(host.currentPage, html, failed.error);
      }
      clearTimeout(saveTimer);
      saveTimer = 0;
      history.clear();          // offener Debounce-Timer mit weg (Leak-Freiheit)
      controller._focusTeardown();
      controller._focusState = 'idle';
      setEditorHost(null);
    },
  };
}
