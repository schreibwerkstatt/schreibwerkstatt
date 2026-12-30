'use strict';
// Die Endpunkte, die macOS und Android aufrufen — nicht die ganze API. `x-clients`
// sagt, wer sie nutzt; eine Änderung dort betrifft genau diese Clients.
// Jede Operation hat mindestens einen Fall in
// tests/integration/_helpers/contract-cases.js (Ausnahme: `x-contract-untested`
// mit Begründung — Durchreichen an externe Dienste).

const { str, int, ref, json, error } = require('./dsl');

const BOTH = ['macos', 'android'];
const MAC = ['macos'];
const ANDROID = ['android'];

const pathParam = (name, description) => ({ name, in: 'path', required: true, schema: int(), ...(description ? { description } : {}) });
const query = (name, schema, description) => ({ name, in: 'query', required: false, schema, ...(description ? { description } : {}) });
const body = (name) => ({ required: true, content: { 'application/json': { schema: ref(name) } } });

const AUTH = {
  401: error('NOT_LOGGED_IN', 'Token fehlt, unbekannt, widerrufen oder abgelaufen; Konto gesperrt/gelöscht.'),
  403: error(['DEVICE_SCOPE_FORBIDDEN', 'NO_BOOK_ACCESS', 'INSUFFICIENT_ROLE'], 'Scope oder Buchrolle reicht nicht.'),
};

module.exports = {
  '/config': {
    get: {
      'x-clients': BOTH,
      summary: 'Server-Konfiguration (Vertragsstand, LanguageTool, STT, User-Einstellungen)',
      responses: { 200: json(ref('Config')), ...AUTH },
    },
  },

  '/content/books': {
    get: {
      'x-clients': BOTH,
      summary: 'Bücher des Users',
      responses: { 200: json({ type: 'array', items: ref('Book') }), ...AUTH },
    },
  },
  '/content/books/{book_id}/tree': {
    get: {
      'x-clients': BOTH,
      summary: 'Gliederung: Kapitel (rekursiv) und Abschnitte',
      parameters: [pathParam('book_id')],
      responses: { 200: json(ref('Tree')), ...AUTH },
    },
  },
  '/content/books/{book_id}/sync': {
    get: {
      'x-clients': BOTH,
      summary: 'Delta-Pull für den lokalen Spiegel',
      description: 'Keyset-Cursor `(updated_at, page_id)`. Ohne `since` = Voll-Pull. Paginieren bis `has_more=false`.',
      parameters: [
        pathParam('book_id'),
        query('since', str(undefined, { format: 'date-time' }), '`cursor.since` der vorigen Antwort.'),
        query('since_id', int(), '`cursor.since_id` der vorigen Antwort.'),
        query('limit', int(undefined, { maximum: 200 })),
      ],
      responses: { 200: json(ref('SyncResponse')), ...AUTH },
    },
  },
  '/content/books/{book_id}/device-ping': {
    post: {
      'x-clients': ANDROID,
      summary: 'Buch-Heartbeat (Multi-Device-Erkennung im Browser)',
      parameters: [pathParam('book_id')],
      requestBody: body('DevicePingRequest'),
      responses: { 200: json(ref('DevicePingResponse')), ...AUTH },
    },
  },

  '/content/pages': {
    post: {
      'x-clients': BOTH,
      summary: 'Abschnitt anlegen',
      description: 'Optionaler Header `Idempotency-Key` (8–100 Zeichen `[A-Za-z0-9_-]`): derselbe Schlüssel desselben Kontos liefert 24 h lang die erste Antwort noch einmal (Header `Idempotent-Replayed: true`) statt erneut anzulegen — für ein Nachspielen nach verlorener Antwort.',
      parameters: [{ name: 'Idempotency-Key', in: 'header', required: false, schema: str() }],
      requestBody: body('CreatePageRequest'),
      responses: { 200: json(ref('Page')), 400: error(['BOOKID_REQ', 'NAME_REQ', 'INVALID_VALUE']), ...AUTH },
    },
  },
  '/content/pages/{page_id}': {
    get: {
      'x-clients': BOTH,
      summary: 'Abschnitt mit HTML',
      parameters: [pathParam('page_id')],
      responses: { 200: json(ref('Page')), 404: error('PAGE_NOT_FOUND'), ...AUTH },
    },
    put: {
      'x-clients': BOTH,
      summary: 'Push (Body und/oder Name)',
      description: [
        'Optimistic Concurrency über `expected_updated_at`. Veraltet → 409, ausser:',
        '- `save_id` = Server-`last_save_id` → 200 `save_match: "replay"` (nichts geschrieben);',
        '- Server-`last_save_id` ∈ `own_save_ids` → 200 `save_match: "own"`;',
        '- `base_html` mitgeschickt und Block-Merge kollisionsfrei → 200 `merged: true` (geschrieben; `html` übernehmen).',
        'Echte Block-Kollision mit `base_html` → 409 mit `merge_conflicts`.',
      ].join('\n'),
      parameters: [pathParam('page_id')],
      requestBody: body('PageSaveRequest'),
      responses: {
        200: json(ref('Page')),
        400: error('EMPTY_BODY', 'Weder `html` noch `name`.'),
        409: json(ref('PageConflict')),
        422: error('HTML_SANITIZE_FAILED', 'Nichts geschrieben; derselbe Push scheitert erneut.'),
        423: json(ref('PageLocked')),
        ...AUTH,
      },
    },
    delete: {
      'x-clients': MAC,
      summary: 'Abschnitt löschen',
      parameters: [pathParam('page_id'), query('device_id', str(undefined, { format: 'uuid' }))],
      responses: { 200: json(ref('Ok')), 423: json(ref('PageLocked')), ...AUTH },
    },
  },
  '/content/pages/{page_id}/revisions': {
    get: {
      'x-clients': BOTH,
      summary: 'Fassungen eines Abschnitts (ohne HTML)',
      parameters: [pathParam('page_id'), query('limit', int())],
      responses: { 200: json(ref('RevisionList')), ...AUTH },
    },
  },
  '/content/pages/{page_id}/revisions/{rev_id}': {
    get: {
      'x-clients': BOTH,
      summary: 'Eine Fassung mit HTML',
      parameters: [pathParam('page_id'), pathParam('rev_id')],
      responses: { 200: json(ref('RevisionDetail')), 404: error('REVISION_NOT_FOUND'), ...AUTH },
    },
  },
  '/content/pages/{page_id}/revisions/{rev_id}/restore': {
    post: {
      'x-clients': BOTH,
      summary: 'Fassung wiederherstellen',
      parameters: [pathParam('page_id'), pathParam('rev_id')],
      requestBody: { required: false, content: { 'application/json': { schema: ref('RestoreRequest') } } },
      responses: {
        200: json(ref('RestoreResponse')),
        400: error('INVALID_EXPECTED_UPDATED_AT'),
        404: error('REVISION_NOT_FOUND'),
        409: json(ref('PageConflict')),
        ...AUTH,
      },
    },
  },
  '/content/chapters': {
    post: {
      'x-clients': ANDROID,
      summary: 'Kapitel anlegen (Tagebuch: Jahr/Monat)',
      requestBody: body('CreateChapterRequest'),
      responses: { 200: json(ref('Chapter')), ...AUTH },
    },
  },

  '/content/editor-bundle.zip': {
    get: {
      'x-clients': BOTH,
      summary: 'OTA-Editor-Bundle (ZIP mit bundle-manifest.json)',
      description: 'Header `X-Editor-Api` = Majors, die die Schale kann (`1` oder `1,2`); ohne Header gilt 1. `If-None-Match` mit dem ETag → 304.',
      parameters: [
        { name: 'X-Editor-Api', in: 'header', required: false, schema: str() },
        { name: 'If-None-Match', in: 'header', required: false, schema: str() },
      ],
      responses: {
        200: { description: 'ZIP; `bundle-manifest.json` hat die Form `BundleManifest`.', content: { 'application/zip': { schema: { type: 'string', format: 'binary' } } }, 'x-manifest': ref('BundleManifest') },
        304: { description: 'Unverändert.' },
        409: json(ref('EditorApiUnsupported'), 'Kein passender Major — gecachtes Bundle behalten, Update-Hinweis zeigen.'),
        ...AUTH,
      },
    },
  },
  '/research': {
    get: {
      'x-clients': ANDROID,
      summary: 'Recherche-Board eines Buchs (Device-Token: reduzierte Form, mit `view=board` die volle)',
      description: 'Ohne `view` die reduzierte Form `ResearchClientItem` (Bestandsblick der Browser-Erweiterung). `view=board` liefert die volle Form `ResearchItem` wie die Web-App — nur mit `content:write`-Token, sonst `403 DEVICE_SCOPE_FORBIDDEN`. `limit` Default 50, Maximum 200. Seitenweise per `offset`: weiterladen, bis eine Seite kürzer als `limit` ist. Ohne `archived=1` nur nicht archivierte Fundstücke.',
      parameters: [
        query('book_id', int()), query('kind', str()), query('sort', str()), query('q', str()),
        query('tag', str()), query('archived', int(), '`1` = archivierte mitliefern.'),
        query('view', { enum: ['board'] }, '`board` = volle Item-Form (nur `content:write`).'),
        query('limit', int(undefined, { maximum: 200 })),
        query('offset', int(), 'Überspringt so viele Treffer derselben Sortierung (seitenweises Laden).'),
      ],
      responses: {
        200: json({ anyOf: [
          { type: 'array', items: ref('ResearchItem') },
          { type: 'array', items: ref('ResearchClientItem') },
        ] }, 'Mit `view=board`: `ResearchItem[]`, sonst `ResearchClientItem[]`.'),
        400: error('INVALID_ID'),
        503: error('SEARCH_FAILED', 'Nur mit `q`: die Volltextsuche ist gescheitert (keine ungefilterte Liste).'),
        ...AUTH,
      },
    },
    post: {
      'x-clients': ANDROID,
      summary: 'Fundstück anlegen (geteilter Link)',
      description: 'Optionaler Header `Idempotency-Key` (8–100 Zeichen `[A-Za-z0-9_-]`): derselbe Schlüssel desselben Kontos liefert 24 h lang die erste Antwort noch einmal (Header `Idempotent-Replayed: true`) statt erneut anzulegen — auch vor der Dubletten-Prüfung, eine Wiederholung bekommt also kein `409` auf sich selbst.',
      parameters: [{ name: 'Idempotency-Key', in: 'header', required: false, schema: str() }],
      requestBody: body('ResearchCreateRequest'),
      responses: {
        200: json(ref('ResearchItem')),
        400: error(['BOOKID_REQ', 'EMPTY', 'INVALID_URL', 'INVALID_FIELD'], '`INVALID_URL`: eine URL ist nicht http(s) oder länger als 2000 Zeichen (`params.max`). `INVALID_FIELD`: `title`/`body`/`source` ist weder String noch null (`params.field`).'),
        409: error('DUPLICATE_URL', 'Trägt `existing_id`; übersteuerbar mit `allow_duplicate: true`.'),
        ...AUTH,
      },
    },
  },
  '/research/{id}/image': {
    post: {
      'x-clients': ANDROID,
      summary: 'Bild an ein Fundstück hängen (ersetzt ein vorhandenes)',
      description: 'Body = Bildbytes, `Content-Type: image/*`, bis 12 MB. Der Server normalisiert (sharp). Ein `note`/`link`-Fundstück wird dabei zu `kind: image`.',
      parameters: [pathParam('id')],
      requestBody: { required: true, content: { 'image/*': { schema: { type: 'string', format: 'binary' } } } },
      responses: {
        200: json(ref('ResearchItem')),
        400: error(['INVALID_ID', 'NO_IMAGE', 'IMAGE_INVALID'], '`NO_IMAGE`: leerer Body oder kein `image/*`. `IMAGE_INVALID`: Bild nicht lesbar.'),
        404: error('ITEM_NOT_FOUND'),
        ...AUTH,
      },
    },
  },
  '/research/{id}/scrape': {
    post: {
      'x-clients': ANDROID,
      summary: 'Link eines Fundstücks serverseitig lesen und Titel/Text/Herkunft übernehmen',
      description: 'Nicht-destruktiv per Default: gefüllt wird nur, was leer ist (`skipped` nennt den Rest). Kein KI-Aufruf. Nur `content:write`.',
      parameters: [pathParam('id')],
      requestBody: body('ResearchScrapeRequest'),
      responses: {
        200: json(ref('ResearchScrapeResponse')),
        400: error(['INVALID_ID', 'NO_URL', 'INVALID_URL', 'SCRAPE_BLOCKED', 'SCRAPE_NOT_HTML']),
        404: error('ITEM_NOT_FOUND'),
        422: error('SCRAPE_EMPTY', 'Seite erreicht, aber ohne Text (setzt ihren Inhalt erst im Browser zusammen).'),
        502: error(['SCRAPE_HTTP_ERROR', 'SCRAPE_TOO_LARGE', 'SCRAPE_UNAVAILABLE', 'SCRAPE_FAILED']),
        504: error('SCRAPE_TIMEOUT'),
        ...AUTH,
      },
    },
  },
  '/ideen/board': {
    get: {
      'x-clients': ANDROID,
      summary: 'Ideen-Board eines Buchs: alle eigenen Ideen, Stufen',
      parameters: [query('book_id', int())],
      responses: { 200: json(ref('IdeenBoard')), 400: error('INVALID_ID'), ...AUTH },
    },
  },
  '/ideen': {
    post: {
      'x-clients': ANDROID,
      summary: 'Idee anlegen (an Abschnitt, Kapitel oder Buch)',
      description: 'Optionaler Header `Idempotency-Key` (8–100 Zeichen `[A-Za-z0-9_-]`): derselbe Schlüssel desselben Kontos liefert 24 h lang die erste Antwort noch einmal (Header `Idempotent-Replayed: true`) statt erneut anzulegen — für ein Nachspielen nach verlorener Antwort.',
      parameters: [{ name: 'Idempotency-Key', in: 'header', required: false, schema: str() }],
      requestBody: body('IdeeCreateRequest'),
      responses: {
        200: json(ref('Idee')),
        400: error(['BOOKID_REQ', 'INVALID_SCOPE', 'CONTENT_REQ', 'CONTENT_TOO_LONG', 'INVALID_DUE_DATE', 'BOOK_MISMATCH'], '`INVALID_SCOPE`: `page_id` und `chapter_id` zugleich. `CONTENT_TOO_LONG`: über 4000 Zeichen nach dem Trimmen. `INVALID_DUE_DATE`: `due_date` kein gültiger Tag `YYYY-MM-DD`. `BOOK_MISMATCH`: Anker gehört nicht zum Buch.'),
        ...AUTH,
      },
    },
  },
  '/ideen/{id}': {
    patch: {
      'x-clients': ANDROID,
      summary: 'Idee ändern: Text, Stufe, Fälligkeit, Anker-Umzug',
      description: 'Ein Wechsel der Stufe oder des Ankers ist ein Zellwechsel im Board: `sort_order` wird 0 (oben in der neuen Zelle). Ein Anker-Wechsel setzt ausserdem `anchored_at` neu. Gleiche Stufe bzw. gleicher Anker ändert beides nicht.',
      parameters: [pathParam('id')],
      requestBody: body('IdeeUpdateRequest'),
      responses: {
        200: json(ref('Idee')),
        400: error(['INVALID_ID', 'CONTENT_REQ', 'CONTENT_TOO_LONG', 'INVALID_STATUS', 'IDEE_STATUS_INACTIVE', 'INVALID_DUE_DATE', 'INVALID_SCOPE', 'INVALID_PAGE_ID', 'INVALID_CHAPTER_ID', 'IDEE_CLOSED', 'BOOK_MISMATCH', 'NO_FIELDS'],
          '`IDEE_STATUS_INACTIVE`: Stufe im Buch abgeschaltet (`stages`). `IDEE_CLOSED`: Umzug einer erledigten/verworfenen Idee oder Umzug und Abschluss im selben Request. `NO_FIELDS`: kein auswertbares Feld.'),
        404: error('IDEE_NOT_FOUND', 'Gibt es nicht oder gehört einem anderen Konto.'),
        ...AUTH,
      },
    },
    delete: {
      'x-clients': ANDROID,
      summary: 'Idee löschen (endgültig; «verworfen» ist die Stufe dafür)',
      parameters: [pathParam('id')],
      responses: {
        200: json(ref('Ok')),
        400: error('INVALID_ID'),
        404: error('IDEE_NOT_FOUND', 'Gibt es nicht (mehr) oder gehört einem anderen Konto — bei einer Wiederholung als erledigt werten.'),
        ...AUTH,
      },
    },
  },
  '/dictionary': {
    post: {
      'x-clients': BOTH,
      summary: 'Wort ins persönliche Wörterbuch',
      requestBody: body('DictionaryAddRequest'),
      responses: { 200: json(ref('Ok')), ...AUTH },
    },
  },
  '/history/writing-time': {
    post: {
      'x-clients': BOTH,
      summary: 'Schreibzeit-Heartbeat',
      requestBody: body('WritingTimeRequest'),
      responses: { 200: json(ref('WritingTimeResponse')), ...AUTH },
    },
  },
  '/booksettings/{book_id}': {
    get: {
      'x-clients': MAC,
      summary: 'Buch-Einstellungen (Sprache/Region)',
      parameters: [pathParam('book_id')],
      responses: { 200: json(ref('BookSettings')), ...AUTH },
    },
  },
  '/export/book/{book_id}/md': {
    get: {
      'x-clients': MAC,
      summary: 'Buch als Markdown',
      parameters: [pathParam('book_id')],
      responses: { 200: { description: 'Markdown-Text.', content: { 'text/markdown': { schema: { type: 'string' } } } }, ...AUTH },
    },
  },

  '/jobs/check': {
    post: {
      'x-clients': MAC,
      summary: 'Lektorat des offenen Abschnitts starten',
      requestBody: body('CheckJobRequest'),
      responses: { 200: json(ref('JobCreated')), ...AUTH },
    },
  },
  '/jobs/synonym': {
    post: {
      'x-clients': MAC,
      summary: 'KI-Synonyme starten',
      requestBody: body('SynonymJobRequest'),
      responses: { 200: json(ref('JobCreated')), ...AUTH },
    },
  },
  '/jobs/{job_id}': {
    get: {
      'x-clients': MAC,
      summary: 'Job-Status pollen',
      parameters: [{ name: 'job_id', in: 'path', required: true, schema: str() }],
      responses: { 200: json(ref('JobStatus')), 404: error('JOB_NOT_FOUND'), ...AUTH },
    },
  },

  '/me/device-tokens': {
    get: {
      'x-clients': MAC,
      summary: 'Eigene Device-Tokens (prüft nebenbei, ob das Token gilt)',
      responses: { 200: json(ref('DeviceTokenList')), ...AUTH },
    },
  },
  '/me/account': {
    delete: {
      'x-clients': MAC,
      summary: 'Konto löschen (App-Store-Guideline 5.1.1(v))',
      description: 'Ein 404 OHNE `error_code` heisst «Server kennt die Route nicht» → Browser-Fallback `…/#profil`.',
      requestBody: body('AccountDeleteRequest'),
      responses: {
        200: json(ref('AccountDeleteResponse')),
        400: error('CONFIRM_REQUIRED'),
        403: error(['ACCOUNT_DELETE_FORBIDDEN', 'DEVICE_SCOPE_FORBIDDEN']),
        404: error('USER_NOT_FOUND'),
        500: error('ACCOUNT_DELETE_FAILED'),
        401: AUTH[401],
      },
    },
  },

  '/languagetool/check': {
    post: {
      'x-clients': BOTH,
      'x-contract-untested': 'Proxy auf den admin-konfigurierten LanguageTool-Server; die Antwort ist dessen Format.',
      summary: 'Rechtschreibprüfung (Durchreichen an LanguageTool)',
      requestBody: body('LtCheckRequest'),
      responses: { 200: { description: 'LanguageTool-Antwort (`matches[]`).' }, ...AUTH },
    },
  },
  '/openthesaurus/synonyms': {
    get: {
      'x-clients': MAC,
      'x-contract-untested': 'Proxy auf OpenThesaurus (externer Dienst).',
      summary: 'Synonyme aus OpenThesaurus',
      parameters: [
        query('word', str(), 'Höchstens 120 Zeichen; ein längeres «Wort» liefert eine leere Liste ohne Abruf.'),
        query('book_id', int(), 'Buch: bestimmt die Sprache (nur Deutsch), die Schweizer Schreibung (ss statt ß, wie bei den KI-Synonymen) und verlangt mindestens Rolle lektor.'),
      ],
      responses: {
        200: json(ref('SynonymList')),
        403: error(['NO_BOOK_ACCESS', 'INSUFFICIENT_ROLE']),
        502: error('THESAURUS_UNAVAILABLE'),
        ...AUTH,
      },
    },
  },
  '/stt/transcribe': {
    post: {
      'x-clients': ANDROID,
      'x-contract-untested': 'Proxy auf den admin-konfigurierten STT-Dienst.',
      summary: 'Diktat-Segment transkribieren',
      parameters: [query('bookId', int()), query('pageId', int())],
      requestBody: { required: true, content: { 'audio/wav': { schema: { type: 'string', format: 'binary' } } } },
      responses: { 200: json(ref('Transcript')), ...AUTH },
    },
  },
};
