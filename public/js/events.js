// Zentrale Registry aller App-internen CustomEvent-Namen (der „Event-Bus").
//
// SSoT für jeden `window.dispatchEvent(new CustomEvent(...))` /
// `addEventListener(...)`-Namen, der NICHT ein nativer DOM-Event ist. Ziel:
// ein Umbenennen eines Wire-Namens ist genau eine Änderung hier statt einer
// stillen Bruchstelle über N Dateien, und die Liste ist auffindbar statt
// Tribal Knowledge.
//
// Regeln:
// - Neuer App-Event → hier als Konstante + Payload-Kommentar ergänzen, dann
//   überall via `EVT.NAME` referenzieren. Keine String-Literale mehr in JS.
// - Native DOM-Events (click/input/scroll/online/pagehide/visibilitychange,
//   Service-Worker-Events, alpine:init, unhandledrejection …) bleiben Literale
//   und gehören NICHT hierher.
// - Payload steht im Kommentar als `detail`-Form; `null`/keiner = kein detail.
//
// Templates feuern keine dieser Events (kein `$dispatch`), darum reicht JS.

export const EVT = {
  // ── Job-Queue ───────────────────────────────────────────────────────────
  JOB_ENQUEUED: 'job:enqueued',                 // detail: { type, jobId, job, extra? }
  JOB_FINISHED: 'job:finished',                 // detail: { type, jobId, job, dedupId, bookId }
  JOB_RECONNECT: 'job:reconnect',               // detail: { type, jobId, job, extra? }

  // ── Karten-Lifecycle / Navigation-Signale ───────────────────────────────
  // State-Sync-Broadcasts: Buchwechsel / Voll-Reset / Re-Klick-Refresh.
  // Zentral konsumiert von cards/card-lifecycle.js (Single Chokepoint).
  BOOK_CHANGED: 'book:changed',                 // kein detail
  VIEW_RESET: 'view:reset',                     // kein detail
  CARD_REFRESH: 'card:refresh',                 // detail: { name, source? } — source 'wake' = Tab-Rückkehr
  BOOK_SETTINGS_UPDATED: 'book:settings:updated', // detail: { bookId }
  // Wunsch an eine Karte (Reiter, Session; cards/card-request.js).
  CARD_REQUEST: 'card:request',                 // detail: { key } (Wert liegt im Modul)
  PAGES_LOADED: 'pages:loaded',                 // kein detail
  // Eine Seite wurde lokal aus nav.tree/nav.pages entfernt, OHNE vollen Reload
  // (Remote-Delete aus dem Collab-Feed, tree/build.js#_removePageFromTree).
  // Karten mit eigener Edit-Repräsentation des Baums (Buchorganizer) ziehen
  // darauf ihren Snapshot nach — `pages:loaded` feuert hier bewusst nicht.
  PAGE_REMOVED: 'page:removed',                 // detail: { pageId }
  // Ein Abschnitt wurde geöffnet (app-view/page.js#selectPage, nicht beim
  // Re-Klick auf den offenen). Die Blog-Syncs ziehen darauf den Remote-Status
  // seines Beitrags nach (cards/sync/sync-core.js#refreshRemoteStatus).
  PAGE_OPENED: 'page:opened',                   // detail: { pageId, bookId }
  // Ein Kapitel wurde ausserhalb des Buchorganizers lokal in nav.tree
  // eingehängt, OHNE Reload (Sidebar-Kontextmenü/Leeres-Buch-CTA,
  // tree/load.js#createChapter). Der Organizer zieht darauf seinen Workstate
  // nach — sonst fehlte das Kapitel im nächsten Order-PUT (Server: MISSING_CHAPTER).
  CHAPTER_ADDED: 'chapter:added',               // detail: { chapterId }
  // Gegenstueck: ein Kapitel wurde ausserhalb des Buchorganizers geloescht und
  // lokal aus nav.tree entfernt (Sidebar-Kontextmenue,
  // tree/structure.js#deleteChapterById).
  CHAPTER_REMOVED: 'chapter:removed',           // detail: { chapterId }
  // Ein Abschnitt wurde ausserhalb des Buchorganizers lokal in nav.tree/nav.pages
  // eingehängt oder hat seine echte ID bekommen, OHNE Reload (Sidebar-Kontextmenü,
  // erster Abschnitt eines neuen Kapitels, Offline-Overlay/-Abspielen;
  // tree/structure.js#_insertCreatedPageIntoTree, app-outbox.js). Der Organizer
  // zieht seinen Workstate nach — sonst fehlte die Seite im nächsten Order-PUT
  // (Server: MISSING_PAGE).
  PAGE_ADDED: 'page:added',                     // detail: { pageId? }
  // Ein Struktur-Write dieses Tabs ist beim Server angekommen (Kapitel/Abschnitt
  // anlegen, löschen, verschieben, umbenennen, Order-PUT; repo/content.js). Der
  // Strukturstand des Baums (book/tree/catchup.js) ist danach nicht mehr bekannt.
  STRUCTURE_WRITTEN: 'structure:written',       // detail: { bookId }
  // Seite oder Kapitel wurde ausserhalb des Buchorganizers umbenannt und in
  // nav.tree/nav.pages gespiegelt (Editor-Kopf, Sidebar-Kontextmenü,
  // app-view/page.js#renamePageById, tree-context-menu.js#renameChapterById).
  // Der Organizer zieht seinen Workstate nach — sonst zeigte er den alten Namen.
  TREE_RENAMED: 'tree:renamed',                 // detail: { kind: 'page'|'chapter', id }

  // ── Command-Palette ──────────────────────────────────────────────────────
  PALETTE_OPEN: 'palette:open',                 // detail: { mode? }
  PALETTE_CLOSE: 'palette:close',               // kein detail
  PALETTE_RERENDER: 'palette:rerender',         // kein detail

  // ── Quellenverzeichnis ───────────────────────────────────────────────────
  // Die Quellen-Karte broadcastet Anlage/Änderung/Löschung einer Quelle. Der
  // Beleg-Picker im Notebook-Editor cacht die Quellenliste je Buch und
  // verwirft sie darauf — sonst zeigt er die alte Liste bis zum Buchwechsel.
  SOURCES_CHANGED: 'sources:changed',           // detail: { bookId }
  // Permalink #book/:id/quellen/<sourceId> — aus dem Quellen-Tab des Referenz-
  // Slots. Der Hash-Router dispatcht, die Quellen-Karte hebt die Zeile hervor
  // und klappt ihre Fundstellen auf.
  SOURCES_FOCUS_SOURCE: 'sources:focus-source', // detail: { sourceId }

  // ── Querverweise ─────────────────────────────────────────────────────────
  // Die verweisbaren Ziele eines Buchs (Kapitel + Abbildungen) ändern sich beim
  // Umbauen im Buchorganizer und beim Einfügen/Löschen einer Abbildung. Der
  // Ziel-Picker cacht sie je Buch und verwirft sie darauf.
  XREFS_CHANGED: 'xrefs:changed',               // detail: { bookId }
  // Ideen-Board hat die aktiven Stufen des Buches umgeschaltet; die Ideen-Karte
  // zieht ihr Status-Menue nach (book_settings.ideen_stages).
  IDEEN_STAGES_CHANGED: 'ideen:stages-changed', // detail: { bookId, stages }
  IDEEN_CHANGED: 'ideen:changed',               // detail: { bookId } (Idee aus einem Chat-Vorschlag angelegt/geändert, chat/chat-idee-proposals.js)

  // ── Semantische Suche ────────────────────────────────────────────────────
  SEARCH_SIMILAR: 'search:similar',             // detail: { kind, id, label }
  SEARCH_QUERY: 'search:query',                 // detail: { q, kinds, mode }

  // ── Editor: Focus-Modus (Trampoline aus dem Root) ────────────────────────
  EDITOR_FOCUS_ENTER: 'editor:focus:enter',     // detail: { granularity? }
  EDITOR_FOCUS_EXIT: 'editor:focus:exit',       // kein detail
  EDITOR_FOCUS_ENTER_FROM_PAGEVIEW: 'editor:focus:enter-from-pageview', // kein detail

  // ── Editor: Beleg-Picker (Trampoline aus dem Root) ────────────────────────
  // Der Picker lebt in `editorToolbarCard`, sein Button aber in der
  // Seiten-Toolbar (Root-Scope). Event statt Card-Ref-Forwarder, weil die
  // Toolbar-Karte — anders als `editorNotebookCard` — keinen Selbst-Ref auslegt.
  EDITOR_CITE_OPEN: 'editor:cite:open',         // kein detail
  // «Einfügen»-Gruppe der Seiten-Toolbar → editorToolbarCard (gleicher Grund).
  EDITOR_INSERT: 'editor:insert',               // detail: { kind: 'image'|'table'|'diagram'|'xref'|'hr', files?, target? } (files: Einfügen/Ablegen von Bilddateien)
  // Text programmatisch ins Notebook-Edit-Feld eingefuegt (Diktat) — ohne
  // `input`-Event. Konsument: Entity-Highlights (cards/editor-entities-card.js).
  EDITOR_TEXT_INSERTED: 'editor:text-inserted', // detail: { source: 'stt' }
  // Live-Stilmarkierungen (cards/editor-style-marks-card.js): nach jeder
  // Neuberechnung (Tippen, Scroll, Resize, Einstellung) die Blöcke des Sichtbands;
  // abgeschaltet mit leerer Liste. Andockpunkt für weitere Absatz-Ebenen.
  STYLE_MARKS_UPDATED: 'style-marks:updated',   // detail: { blocks: [{ el, text }] }
  // «Stil»-Menü: Stilmarkierungen an/aus (ohne detail) bzw. eine Kategorie
  // umschalten (detail.kind). Konsument: cards/editor-style-marks-card.js.
  STYLE_MARKS_TOGGLE: 'style-marks:toggle',     // detail: { kind? }
  // Toolbar-Menü «Markierung am Cursor erklären» → Tooltip an der Caret-Marke.
  STYLE_MARKS_TIP_AT_CARET: 'style-marks:tip-at-caret', // kein detail
  // «Stil»-Menü: Marken des Abschnitts zählen (Antwort synchron in detail.counts)
  // bzw. ab dem Caret durchgehen. Konsument: cards/editor-style-marks-card.js.
  STYLE_MARKS_COUNT: 'style-marks:count',       // detail: { counts? } (Rückgabe)
  STYLE_MARKS_WALK: 'style-marks:walk',         // detail: { kind }
  // LanguageTool-Befunde im Editor neu markiert oder geräumt (gebündelt je Tick).
  // Konsument: Stilmarkierungen (Wort-Marke weicht einem Befund).
  SPELLCHECK_MARKS_CHANGED: 'spellcheck:marks-changed', // kein detail
  // Benutzer-Wörterbuch (LanguageTool) geändert: Eintrag aus dem Rechtschreib-
  // Popover oder Liste in den Einstellungen neu geladen. Konsument: Stilmarkierungen
  // (grossgeschriebene Einträge zählen dort als Namen).
  USER_DICTIONARY_CHANGED: 'user-dictionary:changed', // kein detail
  // O-Ton aus einem Interview-Transkript als belegtes Blockzitat einsetzen.
  // detail: { source, text, loc, ack } — `ack` ist ein Objekt, in das der
  // Listener SYNCHRON `{ ok: true|false }` schreibt. dispatchEvent laeuft
  // synchron, der Sender liest das Ergebnis also direkt danach; ein
  // Rueckkanal-Event waere fuer eine Ja/Nein-Antwort zu viel Apparat.
  EDITOR_OTON_INSERT: 'editor:oton:insert',     // detail: { source, text, loc, ack }

  // ── Editor: Draft/Offline-Sync ───────────────────────────────────────────
  DRAFT_CHANGED: 'draft:changed',               // kein detail (Draft-Bestand hat sich geändert)
  DRAFT_PERSIST_FAILED: 'draft:persist-failed',  // detail: { pageId } — Entwurf liess sich lokal nicht sichern (nachträglich, IndexedDB)
  DRAFT_BACKUP: 'draft:backup',                  // detail: { pageId, kind } — Entwurf als Sicherung abgelegt (Dialog „Nicht gespeichert")
  STRUCTURE_QUEUE_CHANGED: 'structure-queue:changed', // kein detail (offline vorgemerkte Strukturänderungen, repo/structure-queue.js)
  IDEEN_QUEUE_CHANGED: 'ideen-queue:changed',     // { queued, flushed? } (offline vorgemerkte Ideen-Writes, repo/ideen-queue.js)

  // ── Editor: Synonyme ─────────────────────────────────────────────────────
  EDITOR_SYNONYM_OPEN: 'editor:synonym:open',   // detail: { range, word, caret? } — öffnet den Picker und lädt
  EDITOR_SYNONYM_CLOSE_PICKER: 'editor:synonym:close-picker', // kein detail

  // ── Editor: Figur-Lookup ─────────────────────────────────────────────────
  EDITOR_FIGUR_LOOKUP_OPEN: 'editor:figur-lookup:open',   // detail: { name, rect }
  EDITOR_FIGUR_LOOKUP_CLOSE: 'editor:figur-lookup:close', // kein detail

  // ── Editor: LanguageTool / Revisionen ────────────────────────────────────
  LANGUAGETOOL_RECHECK: 'languagetool:recheck',                       // kein detail
  LANGUAGETOOL_EXTENSION_DETECTED: 'languagetool:extension-detected', // kein detail
  LANGUAGETOOL_EXTENSION_CLEARED: 'languagetool:extension-cleared',   // kein detail
  PAGE_REVISIONS_CHANGED: 'page-revisions:changed',                   // detail: { pageId }

  // ── Buch-Erstellung ──────────────────────────────────────────────────────
  BOOK_CREATE_OPEN: 'book-create:open',         // kein detail (Root-Trigger → Karte)

  // ── Chats ────────────────────────────────────────────────────────────────
  CHAT_RESET: 'chat:reset',                     // kein detail
  BOOK_CHAT_RESET: 'book-chat:reset',           // kein detail
  // Buch-Chat → Recherche-Chat: Frage zur Aussenwelt übergeben (Empfänger:
  // rechercheCard; Panel öffnen + Eingabe vorbelegen, nicht automatisch senden).
  RESEARCH_CHAT_ASK: 'research-chat:ask',       // detail: { question, bookId }
  // Intern (research-chat-ask.js → rechercheCard): wartende Frage abholen.
  RESEARCH_CHAT_ASK_PENDING: 'research-chat:ask-pending', // kein detail

  // ── Bucheditor / Kommentar-Rail ──────────────────────────────────────────
  BOOK_EDITOR_OPEN_FIND: 'book-editor:open-find',     // kein detail
  BOOK_EDITOR_FIND_REPLACE: 'book-editor:find-replace', // detail: { term, replace, caseSensitive?, wholeWord?, nameForms?, preview? }
  // Synchrone Abfrage: hält ein Editor ungespeicherte Stände an diesen
  // Abschnitten? Empfänger setzen `detail.held = true` (Bucheditor auch
  // ausgeblendet). Fragt der Seitenbaum vor dem Zusammenführen.
  PAGES_UNSAVED_QUERY: 'pages:unsaved-query',   // detail: { ids: number[], held: boolean }
  // Schreibsprint endet (cards/header-sprint.js#finish): Editoren mit
  // ungespeichertem Text speichern sofort und legen das Save-Promise in
  // `detail.waits` — der Server zählt die Bilanz aus den Revisionen. Notebook-
  // und Bucheditor (Autosave 60–120 s); der Focus-Editor speichert nach 1,5 s.
  SPRINT_FLUSH: 'sprint:flush',                 // detail: { waits: Promise[] }
  BOOK_EDITOR_GOTO_COMMENT: 'book-editor:goto-comment', // detail: { token } — Share-Link, dessen ersten offenen Thread öffnen
  COMMENTS_RAIL_GOTO: 'comments-rail:goto',     // detail: { token } — Share-Link, dessen ersten offenen Thread öffnen
  COMMENTS_RAIL_TOGGLE: 'comments-rail:toggle', // kein detail
  BOOK_META_CHANGED: 'book-meta:changed',       // detail: { bookId, kinds } — Bereiche ausserhalb des Manuskripts in einem anderen Tab/Gerät geändert (app-collab-stream.js)
  PAGE_REMOTE_CHANGED: 'page:remote-changed',   // detail: { pageId, kind } — Abschnitt anderswo geschrieben/gelöscht (anderer User, Gerät oder Tab)
  ABLAGE_CHANGED: 'ablage:changed',             // detail: { bookId } — Passage in diesem Tab abgelegt/gelöscht (ablage/ablage-list.js); beide Ablage-Leisten laden neu
  SHARE_COMMENTS_CHANGED: 'share-comments:changed', // detail: { from? } — Leser-/Owner-Kommentare des offenen Buchs haben sich geändert (Buch-Kanal ohne detail; eine Kommentar-Leiste meldet eigene Änderungen mit from: 'notebook'|'bookeditor' und ignoriert ihr Echo); Kommentar-Leisten laden neu

  // ── Cross-Card Selektion / Filter ────────────────────────────────────────
  FIGUR_WERKSTATT_SELECT: 'figur-werkstatt:select',       // detail: { figureId }
  MOTIV_SELECT: 'motiv:select',                           // detail: { motifId }
  PLOT_FOCUS_BEAT: 'plot:focus-beat',                     // detail: { beatId }
  PLOT_FILTER_DRAFT_FIGURE: 'plot:filter-draft-figure',   // detail: { figureId }
  RECHERCHE_FILTER_PAGE: 'recherche:filter-page',         // detail: { pageId }
  RECHERCHE_FILTER_CHAPTER: 'recherche:filter-chapter',   // detail: { chapterId }
  RECHERCHE_FOCUS_ITEM: 'recherche:focus-item',           // detail: { itemId }
  BOOK_STATS_SELECT: 'book-stats:select',                 // detail: { metric, range }
  SHARE_PREFILL: 'share:prefill',                         // detail: { scope, id }
  // Share-Reader (öffentliche Leseansicht, document): Leser-Kommentar erfolgreich
  // gepostet (share-reader/api.js) → share-reader/promo.js.
  SHARE_COMMENT_POSTED: 'share:comment-posted',           // kein detail
  // Schreib-Call des Share-Readers bekam 410 (Link widerrufen/abgelaufen):
  // share-reader/api.js#signalLinkGone → share-reader.js#markLinkGone.
  SHARE_LINK_GONE: 'share:link-gone',                     // kein detail

  // ── Export-Presets ───────────────────────────────────────────────────────
  EXPORT_PRESET: 'export:preset',               // detail: { preset } (PDF)
  EXPORT_EPUB_PRESET: 'export:epub:preset',     // detail: { preset }
  EXPORT_DOCX_PRESET: 'export:docx:preset',     // detail: { preset }

  // ── Tooltip-Layer ────────────────────────────────────────────────────────
  TOOLTIP_HIDE: 'tooltip:hide',                 // kein detail (programmatisches Ausblenden)

  // ── Inhalts-Frische (Service Worker) ─────────────────────────────────────
  // Der SW hat bei der Hintergrund-Revalidierung einer SWR-Antwort einen
  // ANDEREN Inhalt gesehen als den Cache-Stand, den er ausgeliefert hat.
  // `kind` ist die vom Client verstandene Bedeutung des Pfads, nicht der Pfad
  // selbst (public/js/app/boot/content-updated.js).
  CONTENT_UPDATED: 'content:updated',           // detail: { kind: 'books'|'tree', bookId? }

  // ── App-global ───────────────────────────────────────────────────────────
  SESSION_EXPIRED: 'session-expired',           // kein detail
  // Ohne Verbindung wurde eine ausdrückliche Server-Aktion (KI-Job, Diktat,
  // Vorlesen) abgewiesen (app/boot/net-required.js) → einmal Toast.
  NET_REQUIRED: 'net:required',                 // kein detail
  // Server wurde als unerreichbar erkannt bzw. antwortet wieder
  // (app/boot/reachability.js). Browser-`online`/`offline` kommen daneben.
  REACHABILITY: 'net:reachability',             // detail: { unreachable }
  APP_UPDATE_AVAILABLE: 'app:update-available', // kein detail
  FILE_DROP: 'file-drop',                       // detail: { files }
  // Die installierte Web-App wurde mit einer Datei geöffnet (Manifest-
  // `file_handlers`, app/boot/file-launch.js) → Import-Karte übernimmt sie.
  IMPORT_FILE_LAUNCHED: 'import:file-launched', // detail: { file, kind: 'swbook' }
};
