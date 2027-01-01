'use strict';
// Antwort- und Request-Formen der Client-Fläche. Massstab für `required`: was
// der Server IMMER liefert und mindestens ein Client als Pflicht dekodiert
// (macOS: Sync/SyncModels.swift u.a., Android: data/net/dto/Dtos.kt). Felder
// ohne `required` liefert der Server, ein Client darf sie aber nicht voraussetzen.

const { str, int, num, bool, arr, ref, nul, obj, volatile, ts } = require('./dsl');

const uuid = (d) => str(d, { format: 'uuid' });

module.exports = {
  Error: obj({
    error_code: str('Maschinenlesbarer Fehlercode — der Vertrag. Texte übersetzt der Client selbst.'),
    params: { type: 'object', description: 'Optionale Parameter zum Code (z.B. `field`, `allowed`).' },
    detail: { description: 'Optionale Diagnose; nicht zum Anzeigen bestimmt.' },
  }, ['error_code']),

  ClientContract: obj({
    api: int('Revision der REST-Fläche (contract/version.json). Steigt bei jeder Vertragsänderung; Feature-Erkennung per `api >= n`.'),
    editorApi: int('Major des OTA-Editor-Bundles. Steigt nur bei einem Bruch.'),
  }, ['api', 'editorApi']),

  Config: obj({
    clientContract: ref('ClientContract'),
    languagetool: obj({ enabled: bool(), debounceMs: int() }, ['enabled', 'debounceMs']),
    stt: obj({
      enabled: bool(),
      provider: str(),
      vad: obj({ silenceMs: int(), threshold: num(), maxSegmentS: int() }),
    }, ['enabled']),
    user: nul(obj({ email: str('Adresse des Kontos, zu dem das Token gehört.') }, ['email'])),
    userSettings: nul(obj({ locale: nul(str()), focus_granularity: nul(str()) })),
  }, ['clientContract', 'languagetool', 'stt']),

  Book: obj({
    id: int(), name: str(), slug: nul(str()), role: str('Rolle des anfragenden Users: owner | editor | lektor | viewer'),
    owner_email: nul(str()), buchtyp: nul(str()),
  }, ['id', 'name', 'role']),

  TreePage: obj({
    id: int(), name: str(), chapter_id: nul(int()), position: nul(int()), updated_at: ts(),
  }, ['id', 'name', 'chapter_id', 'updated_at']),
  TreeChapter: obj({
    id: int(), name: str(), position: nul(int()), parent_chapter_id: nul(int()),
    pages: arr(ref('TreePage')),
    subchapters: arr(ref('TreeChapter'), 'Unterkapitel, gleiche Form (rekursiv).'),
  }, ['id', 'name', 'pages']),
  Tree: obj({
    chapters: arr(ref('TreeChapter')),
    topPages: arr(ref('TreePage'), 'Abschnitte ohne Kapitel; in Lesereihenfolge vor allen Kapiteln.'),
    order_updated_at: nul(ts('Version der Gliederung. Ändert sich bei jedem Anlegen, Umbenennen, Löschen oder Umsortieren von Kapiteln und Abschnitten.')),
  }, ['chapters', 'topPages']),

  SyncPage: obj({
    page_id: int(), page_name: nul(str()), chapter_id: nul(int()),
    updated_at: nul(ts()), html: nul(str()),
  }, ['page_id']),
  SyncDeleted: obj({ page_id: int(), page_name: nul(str()), deleted_at: ts() }, ['page_id']),
  SyncCursor: obj({
    since: nul(ts('Nächster `since`-Parameter; null = noch kein Stand.')),
    since_id: int('Nächster `since_id`-Parameter (Keyset-Gleichstand).'),
  }, ['since', 'since_id']),
  SyncResponse: obj({
    now: ts('Serverzeit der Antwort.'),
    pages: arr(ref('SyncPage'), 'Seit dem Cursor geänderte Abschnitte inkl. eigener Edits, mit vollem HTML.'),
    deleted: arr(ref('SyncDeleted'), 'Seit `since` gelöschte Abschnitte; leer beim Voll-Pull. Idempotent anwenden.'),
    has_more: bool('true → mit `cursor` weiter pagen.'),
    deleted_has_more: bool('true → `deleted` gedeckelt; Abgleich über `…/tree`.'),
    cursor: ref('SyncCursor'),
  }, ['now', 'pages', 'deleted', 'has_more', 'deleted_has_more', 'cursor']),

  Page: obj({
    id: int(), book_id: int(), chapter_id: nul(int()), name: str(), position: nul(int()),
    html: str('Abschnitts-HTML; Blöcke tragen `data-bid` (Basis des Block-Merge).'),
    updated_at: ts(),
    last_save_id: nul(uuid('Save-Kennung des Writes, der diesen Stand schrieb (kleingeschrieben); null nach einem Write ohne Kennung.')),
    save_match: { enum: ['replay', 'own'], description: 'Nur PUT: `replay` = Wiederholung, nichts geschrieben · `own` = veralteter Stempel, aber der Server-Stand war ein eigener früherer Push.' },
    merged: { const: true, description: 'Nur PUT mit `base_html`: der Server hat gegen einen fremden Stand kollisionsfrei block-gemergt. `html` ist der neue Stand — lokal übernehmen. Merge auch innerhalb eines Absatzes, solange sich die Änderungen auf Wort-Ebene nicht überlappen. Nach aussen trägt der gemergte Stand keine Save-Kennung (`last_save_id: null`); eine Wiederholung desselben Pushs (gleiche `save_id`) antwortet `save_match: replay` + `merged: true` ohne Write, ein Nachfolger läuft erneut durch den Merge — Nachfolger mit `base_html` = zuletzt gesendetem Stand.' },
  }, ['id', 'book_id', 'name', 'html', 'updated_at', 'last_save_id']),

  PageSaveRequest: obj({
    html: str('Neuer Abschnitts-HTML-Stand.'),
    name: str('Neuer Name (Umbenennen; allein oder mit `html`).'),
    expected_updated_at: nul(ts('Stempel der Basis, auf der geschrieben wurde. Veraltet → 409 PAGE_CONFLICT.')),
    base_html: str('Optional: HTML der Basis. Dann mergt der Server bei veraltetem Stempel selbst (Antwort `merged: true` bzw. 409 mit `merge_conflicts`).'),
    source: str('Herkunft der Fassung: `macapp` | `main` | …'),
    device_id: uuid('Stabile Geräte-UUID.'),
    save_id: uuid('Kennung dieses Pushs, neu je Push; eine Wiederholung trägt dieselbe.'),
    own_save_ids: arr(uuid(), 'Kennungen früherer unbeantworteter Pushs desselben Schreibers seit der Basis, älteste zuerst. Der Server wertet die letzten 16 aus.'),
  }),
  PageConflict: obj({
    error_code: { const: 'PAGE_CONFLICT' },
    server_updated_at: nul(ts('Aktueller Server-Stempel.')),
    server_editor_email: nul(str()),
    server_editor_name: nul(str()),
    server_is_self: bool('Der fremde Stand stammt vom selben Konto (Zweitgerät).'),
    server_editor_device: nul(str('Gerätename, nur für eigene Geräte.')),
    merge_conflicts: arr(str(), 'Nur wenn `base_html` mitkam: `data-bid` der Blöcke, die beide Seiten verschieden geändert haben. Nichts geschrieben.'),
  }, ['error_code', 'server_updated_at', 'server_is_self']),
  PageLocked: obj({
    error_code: { const: 'PAGE_LOCKED' },
    locked_by_email: str(), expires_at: ts(),
  }, ['error_code', 'locked_by_email', 'expires_at']),

  CreatePageRequest: obj({
    book_id: int(), chapter_id: nul(int()), name: str('Tagebuch: ISO-Tag `YYYY-MM-DD`.'), html: str(),
  }, ['name']),
  CreateChapterRequest: obj({
    book_id: int(), name: str(), position: int(), parent_chapter_id: nul(int()),
  }, ['book_id', 'name']),
  Chapter: obj({
    id: int(), book_id: int(), name: str(), position: nul(int()), parent_chapter_id: nul(int()),
  }, ['id', 'book_id', 'name']),

  Revision: obj({
    id: int(), page_id: int(), book_id: int(),
    chars: nul(int()), words: nul(int()), tok: nul(int()),
    source: nul(str('focus | main | book | chat-apply | lektorat-apply | review | import | conflict | macapp | split | restore | offline | merge. Unbekannter Wert → roh anzeigen.')),
    user_email: nul(str()), client: nul(str('Client-Label (Browser/OS bzw. nativer Client).')),
    created_at: ts(), summary: nul(str('`baseline` = Stand vor dem ersten Save, `restored from #<id>`, `split → #<id>` / `split from #<id>`, `before split`, `merge from #<id>`, `before merge`.')),
    pinned: int('0/1: angeheftet, von der Retention ausgenommen.'), label: nul(str('Name einer angehefteten Revision.')),
    body_html: str('Nur in der Detail-Antwort.'),
  }, ['id', 'page_id', 'created_at']),
  RevisionList: obj({
    revisions: arr(ref('Revision')), has_more: bool(), total: int(),
    older: { ...nul(ref('Revision')), description: 'Vorgängerin der ältesten gelieferten Revision (nur bei `has_more`), ohne `body_html`.' },
    pinned: arr(ref('Revision'), 'Angeheftete Revisionen der Seite, nur in der Antwort ohne Cursor.'),
  }, ['revisions']),
  RevisionDetail: obj({
    revision: ref('Revision'),
    prev: { ...nul(ref('Revision')), description: 'Meta der unmittelbaren Vorgängerin (ohne `body_html`), null bei der ältesten.' },
  }, ['revision']),
  RestoreRequest: obj({
    expected_updated_at: nul(ts('Optional: Stempel des Abschnitts, wie der User ihn sah. Veraltet → 409 PAGE_CONFLICT, nichts geschrieben. Ohne Stempel wird überschrieben (bewusst erzwungen).')),
  }),
  RestoreResponse: obj({ ok: bool(), restored_from: int(), page: ref('Page'), unchanged: bool('true: die Fassung entsprach schon dem gespeicherten Stand (auch bis auf Block-IDs), nichts geschrieben; `page` ist der unveränderte Stand. Fehlt sonst.') }, ['ok', 'restored_from']),

  Ok: obj({ ok: { const: true } }, ['ok']),
  DevicePingRequest: obj({ device_id: uuid(), page_id: nul(int()) }, ['device_id']),
  DevicePingResponse: obj({ ok: { const: true }, self_page_device_count: int(), self_book_device_count: int() }, ['ok']),
  WritingTimeRequest: obj({ book_id: int(), seconds: int('Delta seit dem letzten Ping, idle-gedeckelt.') }, ['book_id', 'seconds']),
  WritingTimeResponse: obj({ ok: { const: true }, added: int() }, ['ok']),
  DictionaryAddRequest: obj({ word: str(), bookId: int('0 = alle Bücher.'), lang: str('`*` = alle Sprachen.') }, ['word']),
  BookSettings: obj({ language: nul(str()), region: nul(str()) }, ['language', 'region']),

  ResearchUrl: obj({ url_id: int('Nur in Server-Antworten.'), url: str(), label: str() }, ['url']),
  ResearchCreateRequest: obj({
    book_id: int(), kind: { enum: ['note', 'link', 'quote', 'fact', 'image'], description: 'Unbekannt → still `note`.' },
    title: nul(str()), body: nul(str()), source: nul(str()),
    urls: arr(ref('ResearchUrl')), tags: arr(str()),
    allow_duplicate: bool('`true` übersteuert `409 DUPLICATE_URL`: zwei Zitate aus derselben Seite sind zwei Fundstücke.'),
  }, ['book_id']),
  ResearchLink: obj({
    link_id: int(), target_kind: str('chapter | page | figure | location | scene | beat | … — unbekannter Wert → Link ignorieren.'),
    target_id: int(), label: str(),
  }, ['target_kind', 'target_id']),
  ResearchItem: obj({
    id: int(), book_id: int(), kind: str(), title: nul(str()), body: nul(str()), source: nul(str()),
    pinned: int('0/1 (SQLite), kein JSON-Boolean.'), archived: int('0/1.'),
    status: str('Einarbeitungs-Stufe: offen | in_arbeit | eingearbeitet | verworfen. Unbekannter Wert → wie `offen` behandeln.'),
    created_at: ts(), updated_at: ts(),
    tags: arr(str()), urls: arr(ref('ResearchUrl')), links: arr(ref('ResearchLink')),
    has_image: bool('Bild abrufbar über `GET /research/{id}/image`.'), has_doc: bool(), doc_name: nul(str()),
  }, ['id', 'book_id', 'kind', 'urls']),
  ResearchScrapeRequest: obj({
    url_id: int('Welcher Link des Fundstücks gelesen wird; ohne Angabe der erste.'),
    overwrite: bool('`true` ersetzt auch gefüllte Felder; sonst wird nur Leeres gefüllt.'),
  }),
  ResearchScrapeResponse: obj({
    item: ref('ResearchItem'),
    filled: arr(str(), 'Übernommene Felder: title | body | source | url_label.'),
    skipped: arr(str(), 'Gefüllte Felder, die stehen blieben (ohne `overwrite`).'),
    truncated: bool('Text an 20 000 Zeichen gekappt.'),
    final_url: str('URL nach Redirects.'),
  }, ['item', 'filled', 'skipped', 'truncated']),
  ResearchClientItem: obj({
    id: int(), kind: str(), title: nul(str()), source: nul(str()),
    created_at: ts(), updated_at: ts(),
    body_snippet: nul(str('Auf 200 Zeichen normalisierter Anriss; der volle Text geht an Device-Token-Requests nicht mit.')),
    urls: arr(ref('ResearchUrl')),
  }, ['id', 'kind', 'urls']),

  // Ideen (Pendenzen) — Zeile aus db/ideen.js#SELECT_ROW + attachLinks. Eine
  // Idee hängt an höchstens einem Anker: Abschnitt (`page_id`), Kapitel
  // (`chapter_id`) oder keinem (Buch-Idee). Ideen sind privat: jeder sieht nur
  // die eigenen, auch auf einem geteilten Buch.
  IdeeStatus: {
    enum: ['offen', 'in_arbeit', 'erledigt', 'verworfen'],
    description: 'Bearbeitungsstufe (lib/ideen-status.js). Reihenfolge = Spaltenfolge im Board. `verworfen` ist eine Stufe, kein Löschen. Unbekannter Wert → wie `offen` behandeln.',
  },
  IdeeCheckHint: obj({
    beleg: str('Textstelle, die die Pendenz nach Ansicht des Auto-Erledigt-Checks erledigt.'),
    page_id: int('Abschnitt, in dem der Beleg steht.'),
    page_name: str('Name dieses Abschnitts (leer, falls unbekannt).'),
    begruendung: str('Begründung des Checks; leer, wenn keine.'),
    at: ts('Zeitpunkt des Hinweises.'),
  }, ['beleg', 'page_id', 'page_name', 'begruendung', 'at']),
  IdeeLink: obj({
    link_id: int('Id der Verknüpfung (zum Lösen).'),
    target_kind: { enum: ['research', 'beat', 'thread', 'motif', 'draft'], description: 'Ziel-Katalog: Recherche-Fundstück, Plot-Beat, Handlungsstrang, Motiv, Werkstatt-Figur. Unbekannter Wert → Link ignorieren.' },
    target_id: int(),
    label: str('Name des Ziels zur Lesezeit; leer, wenn keiner.'),
  }, ['link_id', 'target_kind', 'target_id', 'label']),
  IdeeSource: obj({
    kind: str('Herkunft (lib/ideen-status.js#IDEE_SOURCE_KINDS): vorschlagender Chat (`chat_page`, `chat_book`, `chat_research`, `chat_plot`, `chat_ideen`) oder Analyse-Befund (`chapter_review`, `book_review`, `continuity`, `redundancy`, `narrative_profile`, `plot_consistency`, `plot_abgleich`, `motif_consistency`, `draft_consistency`, `analysis_text`). Unbekannter Wert → Eintrag ignorieren.'),
    ref: nul(str('Schlüssel des Befunds innerhalb seiner Herkunft (nur Dubletten-Sperre, nicht zur Anzeige).')),
    created_at: ts('Wann diese Herkunft entstand (bei einer zusammengeführten Idee: wann der aufgegangene Teil angelegt wurde).'),
  }, ['kind', 'ref', 'created_at']),
  IdeePassage: obj({
    quote: str('Markierter Wortlaut, Leerraum zu einem Leerzeichen zusammengezogen. Der Text kann sich seither geändert haben: dann steht er so nicht mehr im Abschnitt.', { maxLength: 600 }),
    bid: nul(str('Block-ID (`data-bid`), in der die Stelle beginnt.')),
    start: nul(int('Zeichenposition im Textinhalt des Blocks, 0-basiert (UTF-16); nur ein Hinweis, um gleiche Wortlaute zu unterscheiden.')),
  }, ['quote', 'bid', 'start']),
  Idee: obj({
    id: int(), book_id: int(),
    page_id: nul(int('Abschnitts-Anker; null bei Kapitel- oder Buch-Idee.')),
    page_name: nul(str()),
    chapter_id: nul(int('Kapitel-Anker; null bei Abschnitts- oder Buch-Idee.')),
    chapter_name: nul(str()),
    lane_chapter_id: nul(int('Kapitel, unter dem die Idee im Board steht: das Kapitel selbst bzw. das Kapitel ihres Abschnitts; null bei Buch-Idee oder Abschnitt ohne Kapitel.')),
    lane_chapter_name: nul(str()),
    content: str(undefined, { maxLength: 4000 }),
    status: ref('IdeeStatus'),
    status_at: nul(ts('Zeitpunkt des letzten Stufenwechsels; null, solange die Idee in ihrer Anfangsstufe steht.')),
    sort_order: int('Manuelle Reihenfolge innerhalb einer Board-Zelle (0 = ungeordnet, dann neueste zuerst).'),
    created_at: ts(), updated_at: ts(),
    anchored_at: ts('Seit wann die Idee an ihrem aktuellen Ort hängt: Anlage bzw. letzter Anker-Wechsel (Abschnitt, Kapitel, Buch). Bei Ideen von vor api 14 das Anlegedatum.'),
    due_date: nul(str('Optionale Fälligkeit als Kalendertag `YYYY-MM-DD` (keine Uhrzeit, keine Zeitzone); null = ohne Termin. Seit api 15.', { format: 'date' })),
    check_hint: { ...nul(ref('IdeeCheckHint')), description: 'Hinweis des Auto-Erledigt-Checks; null, wenn keiner vorliegt. Fällt mit jedem Stufenwechsel weg.' },
    links: arr(ref('IdeeLink'), 'Verknüpfungen in Katalog-Reihenfolge; leer, wenn keine.'),
    passage: { ...nul(ref('IdeePassage')), description: 'Markierte Textstelle im Abschnitt; null ohne Stelle und bei Ideen ohne Abschnitts-Anker. Seit api 29.' },
    sources: arr(ref('IdeeSource'), 'Herkunft, älteste zuerst; leer = von Hand angelegt. Mehrere Einträge trägt eine Idee, in die andere zusammengeführt wurden.'),
    duplicate: bool('Nur in der Antwort von `POST /ideen`: dieselbe Herkunft (`source.kind` + `source.ref`) war schon festgehalten; geliefert wird die vorhandene Idee, nichts neu angelegt.'),
  }, ['id', 'book_id', 'page_id', 'chapter_id', 'content', 'status', 'created_at', 'updated_at', 'check_hint', 'links', 'sources']),
  IdeenBoard: obj({
    statuses: arr(ref('IdeeStatus'), 'Alle Stufen in Spaltenfolge.'),
    stages: arr(ref('IdeeStatus'), 'Im Buch aktive Stufen (immer mit `offen` und `erledigt`). In eine inaktive Stufe lässt sich nicht wechseln; wer schon dort steht, bleibt sichtbar.'),
    ideen: arr(ref('Idee'), 'Alle eigenen Ideen des Buchs, jede Stufe, neueste zuerst. Ungefiltert — Filter macht der Client.'),
    auto_check: bool('Persönlicher Schalter des Auto-Erledigt-Checks.'),
  }, ['statuses', 'stages', 'ideen']),
  IdeeCreateRequest: obj({
    book_id: int(),
    page_id: nul(int('Abschnitts-Anker. Höchstens einer von `page_id`/`chapter_id`; keiner = Buch-Idee.')),
    chapter_id: nul(int('Kapitel-Anker. Ein Kapitel mit genau einem Abschnitt wird zu diesem Abschnitt.')),
    content: str('Getrimmt 1–4000 Zeichen.', { maxLength: 4000 }),
    due_date: nul(str('Optionale Fälligkeit `YYYY-MM-DD`; fehlt/null = ohne Termin. Ungültiger Tag → `400 INVALID_DUE_DATE`.', { format: 'date' })),
    passage: { ...nul(ref('IdeePassage')), description: 'Optional: markierte Textstelle, zählt nur mit `page_id`. Eine unbrauchbare Stelle verhindert nie das Anlegen. Seit api 29.' },
    source: obj({
      kind: str('Herkunft, ein Wert aus lib/ideen-status.js#IDEE_SOURCE_KINDS. Unbekannter Wert → die Idee wird trotzdem angelegt, nur ohne Herkunft.'),
      ref: nul(str('Schlüssel des Befunds, höchstens 200 Zeichen (länger → ohne Schlüssel gespeichert). Gesetzt: dieselbe Person legt denselben Befund im Buch nur einmal an.')),
    }, ['kind'], { description: 'Optional. Fehlt = von Hand angelegt. Eine ungültige Herkunft verhindert nie das Anlegen.' }),
  }, ['book_id', 'content']),
  IdeeUpdateRequest: obj({
    content: str('Getrimmt 1–4000 Zeichen.', { maxLength: 4000 }),
    status: ref('IdeeStatus'),
    due_date: nul(str('Fälligkeit `YYYY-MM-DD` setzen; `null` entfernt den Termin. Ändert weder Stufe noch Board-Rang.', { format: 'date' })),
    page_id: nul(int('Umzug an diesen Abschnitt (leert `chapter_id`).')),
    chapter_id: nul(int('Umzug an dieses Kapitel (leert `page_id`). `page_id: null` UND `chapter_id: null` zusammen = zurück zur Buch-Idee.')),
    passage: { ...nul(ref('IdeePassage')), description: 'Textstelle setzen, `null` löst sie. Ohne das Feld fällt sie bei einem Umzug weg und bleibt sonst stehen. Seit api 29.' },
  }, [], { description: 'Alle Felder optional, mindestens eines. Umzug nur, solange die Idee offen ist und bleibt (`offen`/`in_arbeit`).' }),

  JobCreated: obj({
    jobId: volatile(str('Id zum Pollen über `GET /jobs/{job_id}`.')),
    existing: bool('Ein Lauf für dasselbe Ziel war schon offen — wird gleich gepollt.'),
  }, ['jobId']),
  CheckJobResult: obj({ fehler: arr({ type: 'object', description: 'Beanstandung; die Felder liest die Web-App, der Client zählt nur.' }) }, ['fehler']),
  Synonym: obj({
    wort: str(),
    hinweis: nul(str()),
    gruppe: int('Nur OpenThesaurus: Bedeutungsgruppe (0, 1, …), Einträge einer Gruppe stehen zusammen. Fehlt bei KI-Vorschlägen.'),
  }, ['wort']),
  SynonymJobResult: obj({ synonyme: arr(ref('Synonym')) }, ['synonyme']),
  JobStatus: obj({
    id: volatile(str()),
    type: str(),
    status: { enum: ['queued', 'running', 'done', 'error', 'cancelled'] },
    progress: int(),
    error: nul(str('Fehler als i18n-Key (z.B. `job.error.…`) oder Freitext.')),
    result: { anyOf: [ref('CheckJobResult'), ref('SynonymJobResult'), { type: 'null' }], description: 'Gesetzt bei `done`; Form je Job-Typ.' },
  }, ['id', 'status', 'result']),

  DeviceToken: obj({
    id: int(), device_name: str(), platform: nul(str()), scopes: str(),
    client_version: nul(str()), last_used_at: nul(ts()), revoked_at: nul(ts()), expires_at: nul(ts()), created_at: ts(),
  }, ['id', 'device_name', 'scopes', 'created_at']),
  DeviceTokenList: obj({ tokens: arr(ref('DeviceToken')) }, ['tokens']),
  AccountDeleteRequest: obj({ confirm: { const: 'DELETE', description: 'Konstanter Protokollwert, nicht lokalisiert.' } }, ['confirm']),
  AccountDeleteResponse: obj({
    ok: { const: true },
    demo_reset: bool('Demo-Konto: zurückgesetzt statt gelöscht, Tokens bleiben gültig.'),
    scheduled_purge_at: nul(ts('Derzeit nie gesetzt (sofortige Löschung).')),
  }, ['ok']),

  BundleManifest: obj({
    sourceCommit: volatile(str('Kurz-Hash des Server-Commits.')),
    editorApi: int('Major des Bundle-Vertrags; muss zu `X-Editor-Api` passen.'),
    jsFiles: volatile(arr(str())), cssFiles: volatile(arr(str())), extraAssets: volatile(arr(str())),
  }, ['sourceCommit', 'editorApi', 'jsFiles', 'cssFiles']),
  EditorApiUnsupported: obj({
    error_code: { const: 'EDITOR_API_UNSUPPORTED' },
    params: obj({ client: arr(int()), server: int() }, ['client', 'server']),
  }, ['error_code', 'params']),

  LtCheckRequest: obj({ text: str(), language: str(), bookId: nul(int()), pageId: nul(str()) }, ['text']),
  SynonymJobRequest: obj({
    wort: str(),
    satz: str(),
    wort_offset: nul(int('Position des Worts in `satz` (Zeichen, 0-basiert). Wählt das gemeinte Vorkommen; fehlt sie oder passt sie nicht, gilt das erste.')),
    book_id: nul(int()),
    page_id: nul(str()),
  }, ['wort']),
  CheckJobRequest: obj({ page_id: int(), book_id: nul(int()), page_name: nul(str()) }, ['page_id']),
  SynonymList: obj({ synonyme: arr(ref('Synonym')), disabled: bool(), lemma: nul(str()) }),
  Transcript: obj({
    text: str(),
    uncertain: bool('Whisper-Konfidenz (seit api 5): true = das Modell ist unsicher, ob Sprache vorlag; false = sicher. Fehlt, wenn das STT-Backend keine Konfidenz liefert.'),
  }, ['text']),
};
