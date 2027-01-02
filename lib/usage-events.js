'use strict';
// Nutzungs-Events (docs/usage-events.md): Katalog + einziger Schreibweg.
//
// Der Katalog ist die Allowlist. Ein Event, das hier fehlt, wird verworfen; ein
// Meta-Feld, das in seiner Spec fehlt oder deren Form verletzt, faellt still weg.
// Erlaubt sind nur kategoriale Werte (Enum, Slug, Ganzzahl) — Freitext hat
// keinen Typ, damit kein Manuskript-, Chat- oder Suchtext in die Tabelle geraten
// kann. `origin` sagt, wer das Event ausloest: 'client' kommt ueber
// POST /usage/event, 'server' nur aus dem Code. Der Client darf kein Server-Event
// faelschen (sonst liessen sich Logins oder Jobs erfinden).
//
// Gegated durch tests/unit/usage-events.test.mjs: jeder Aufrufer im Code nennt
// ein Event aus diesem Katalog mit passender Herkunft.

const logger = require('../logger');
const { getVersion } = require('./version');
const { clientTimestamp } = require('./client-time');

const SLUG = { type: 'slug' };
const INT = { type: 'int' };
const enumOf = (...values) => ({ type: 'enum', values });

const CHAT_KINDS = enumOf('page', 'book', 'research', 'plot', 'ideen');
const EDITORS = enumOf('notebook', 'focus', 'book');
// Werkzeuge am Abschnitt (public/js/usage-sessions.js#PANELS): Leiste neben dem
// Editor (chat/ideen/reference/ablage/kontinuitaet/peek), Befundliste, Suchen/Ersetzen, Kommentarleiste,
// Revisionsansicht, dazu die Chats neben Plot-Werkstatt, Ideen-Board und Recherche.
// `pair`: zwei Leisten zugleich, `pair-ablage`: Ablage als zweiter Abschnitt einer
// Leiste; beide zusätzlich zu den einzelnen, `combo` nennt die zwei.
const PANELS = enumOf('chat', 'ideen', 'ideen-chapter', 'reference', 'ablage', 'kontinuitaet', 'peek', 'plot-chat', 'ideen-chat', 'research-chat', 'pair', 'pair-ablage', 'lektorat', 'find', 'comments', 'revisions');
// Wie eine Leiste aufging; `auto` = wiederhergestellt oder mitgegangen, nicht gewählt.
const PANEL_VIA = enumOf('click', 'shortcut', 'palette', 'auto');
const YES_NO = enumOf('yes', 'no');
const OFFLINE_KIND = enumOf('pinned', 'auto');
// Wer einen Job angestossen hat (lib/job-trigger.js): `user` (Klick, HTTP-Request),
// `auto` (Automatik im Client oder nach einem Save), `cron` (Nacht-Lauf/Start),
// `chain` (Folge-Job eines anderen Jobs).
const JOB_TRIGGERS = enumOf('user', 'auto', 'cron', 'chain');
const DICT_SCOPE = enumOf('book', 'all');
// Kategorien der Stilmarkierungen (public/js/shared/style-analysis.js#STYLE_KINDS).
const STYLE_KINDS = enumOf('filler', 'weak', 'long', 'repeat');

const USAGE_EVENTS = {
  // ── Sitzung + Konto ───────────────────────────────────────────────────────
  // `winW`/`winH` = Fenster beim Start, `screenW`/`screenH` = Bildschirm, beides in
  // CSS-Pixeln (Zoom und Skalierung eingerechnet: daran kippt die Fensteraufteilung).
  'session.start':   { origin: 'client', meta: {
    surface: enumOf('browser', 'pwa'), viewport: enumOf('mobile', 'tablet', 'desktop'), locale: enumOf('de', 'en'),
    winW: INT, winH: INT, screenW: INT, screenH: INT,
  } },
  'auth.login':      { origin: 'server', meta: { method: SLUG } },
  'account.created': { origin: 'server', meta: { method: enumOf('local', 'oidc'), via: enumOf('invite', 'open-signup') } },
  'book.created':    { origin: 'server', meta: { via: enumOf('manual', 'book-import', 'manuscript-import', 'folder-import', 'demo-seed') } },

  // ── Features ──────────────────────────────────────────────────────────────
  // Karten-Oeffnung; geschrieben von POST /usage/track, nicht vom Client direkt.
  'card.open':       { origin: 'server', meta: { feature: SLUG } },
  // Command-Palette geschlossen: mit Auswahl ('chose') oder ohne ('dismissed').
  // `mode` = Praefix-Modus der Eingabe, `qlen` = Laenge der Eingabe ohne
  // Praefix (nie der Text), `blocked` = Klicks auf deaktivierte Eintraege.
  // Nur bei 'chose': `target` = Art des Ziels (card/action/recentPage oder
  // Provider-Key wie pages/figuren/fulltext/fulltextAll), `feature` = Karten-
  // bzw. Aktions-Key, `section` = Sektion, `rank` = Platz in der Liste (1-basiert).
  'palette.close':   { origin: 'client', meta: {
    outcome: enumOf('chose', 'dismissed'),
    mode: enumOf('all', 'commands', 'pages', 'chapters', 'figuren', 'orte', 'szenen', 'ereignisse', 'fulltext'),
    qlen: INT, blocked: INT, target: SLUG, feature: SLUG, section: SLUG, rank: INT,
  } },

  // ── Schreiben ─────────────────────────────────────────────────────────────
  'editor.open':     { origin: 'client', meta: { editor: EDITORS } },
  'editor.close':    { origin: 'client', meta: { editor: EDITORS, durationSec: INT } },
  'dictation.start': { origin: 'client', meta: {} },
  'tts.start':       { origin: 'client', meta: {} },
  // Synonym eingesetzt; `source` = aus welchem Abschnitt des Pickers, `rank` =
  // Listenplatz darin (1-basiert), `model` = Modell der KI-Liste (nur bei 'ai').
  // Offline geschrieben (public/js/editor/notebook/save-outage.js): ein Save-
  // Ausfall, bei dem der Browser durchgehend offline war, gemeldet beim ersten
  // gelungenen Save danach. `chars` = Zeichen-Zuwachs, `attempts` = gescheiterte
  // Saves, `reloads` = Neuladen während des Ausfalls.
  'edit.offline':    { origin: 'client', meta: { editor: EDITORS, durationSec: INT, attempts: INT, chars: INT, reloads: INT } },
  'synonym.applied': { origin: 'client', meta: { source: enumOf('thesaurus', 'ai'), rank: INT, model: SLUG } },

  // ── Abschnitts-Revisionen (docs/revisionen.md) ─────────────────────────────
  // Viewer einmal geoeffnet und wieder geschlossen: Vergleich benutzt, Vergleich
  // gegen den aktuellen Stand benutzt, Zahl der ‹/›-Schritte. Gemeldet beim
  // Schliessen, damit eine Sitzung ein Event ist und nicht jeder Klick.
  'revision.view':    { origin: 'client', meta: { diff: enumOf('yes', 'no'), current: enumOf('yes', 'no'), steps: INT } },
  // Wiederhergestellt (auch «Stand davor»); `ageBucket` = Alter der Ziel-
  // Revision. Server-seitig, damit die nativen Clients mitzaehlen.
  'revision.restore': { origin: 'server', meta: { ageBucket: enumOf('hour', 'day', 'week', 'older') } },
  // Anheften/Loesen; `rename` = Name einer schon angehefteten Revision geaendert.
  'revision.pin':     { origin: 'server', meta: { action: enumOf('pin', 'unpin', 'rename'), named: enumOf('yes', 'no') } },

  // «Buch offline halten» (Seitenbaum-Knopf): Anheften/Loesen beim Klick, und
  // wie der dadurch ausgeloeste Erst-Sync ausging. `status` = HTTP-Status beim
  // Abbruch (0 = Netz), `persisted` = Browser hat dauerhaften Speicher gewaehrt.
  'offline.pin':     { origin: 'client', meta: { action: enumOf('pin', 'unpin') } },
  'offline.pin.result': { origin: 'client', meta: { result: enumOf('done', 'partial', 'failed'), total: INT, failed: INT, status: INT, durationSec: INT, persisted: YES_NO } },
  // Jeder Sync einer Offline-Kopie, egal wer ihn ausloest: `trigger` = Anlass
  // (Anheften, Buch geoeffnet, App-Start, wieder online, Automatik
  // eingeschaltet, Baum-Drift im SW), `kind` = angeheftet oder Automatik,
  // `fetched` = tatsaechlich geladene Abschnitte (Rest war aktuell).
  'offline.sync':    { origin: 'client', meta: { trigger: enumOf('pin', 'open', 'boot', 'online', 'auto-on', 'drift'), kind: OFFLINE_KIND, result: enumOf('done', 'partial', 'failed'), total: INT, fetched: INT, failed: INT, status: INT, durationSec: INT, persisted: YES_NO } },
  // Buch faellt aus der Offline-Ablage des Geraets.
  'offline.remove':  { origin: 'client', meta: { reason: enumOf('unpin', 'auto-rotated', 'auto-off', 'save-data', 'denied') } },
  // Automatik «zuletzt geoeffnete Buecher offline» in den Benutzer-Einstellungen.
  'offline.auto':    { origin: 'client', meta: { action: enumOf('on', 'off') } },
  // Bestand: einmal am Tag je Geraet und Buch, das offline liegt. `ageHours` =
  // Alter des letzten erfolgreichen Syncs.
  'offline.held':    { origin: 'client', meta: { kind: OFFLINE_KIND, total: INT, failed: INT, ageHours: INT, persisted: YES_NO } },

  // ── Erzeugen & Teilen ───────────────────────────────────────────────────────
  // Etwas Neues im Buch: Quelle, Idee, Beat, Abschnitt, Kapitel, Figur. Der
  // Server schreibt das beim Anlegen — unabhaengig vom Client, also auch fuer
  // die nativen Clients gemessen.
  'content.created':    { origin: 'server', meta: { kind: enumOf('source', 'idea', 'beat', 'page', 'chapter', 'figure', 'submission') } },
  // Bestehende Idee geändert (routes/ideen.js PATCH): `status` = neue Stufe
  // (Slug der Ideen-Stufen), `to` = neuer Anker beim Verschieben, `due` = Termin
  // gesetzt/entfernt, `content` = Text bearbeitet. Ein PATCH kann mehrere tragen.
  'idea.update':        { origin: 'server', meta: { status: SLUG, to: enumOf('page', 'chapter', 'book'), due: enumOf('set', 'cleared'), content: YES_NO } },
  // Share-Link erstellt: Buch, Kapitel oder Abschnitt an Leser:innen.
  'share.link.created': { origin: 'server', meta: { kind: enumOf('page', 'chapter', 'book') } },
  // Owner-Aktion auf einem Leser-Kommentar: antworten, aufloesen, loeschen.
  // Kommentare der Leser:innen sind anonym — sie haben kein Konto und stehen
  // deshalb nicht hier (ihre Verweildauer steht in den Share-Link-Tabellen).
  'comment.action':     { origin: 'server', meta: { action: enumOf('reply', 'resolve', 'delete', 'accept', 'reject') } },
  // Download eines Exports ausserhalb der Job-Queue (Job-Exporte zaehlt
  // `job.queued`): Schnell-Export (routes/export.js), Fassungs-Export, Exposé
  // als Word, Buchpaket .swbook. `scope` nur beim Schnell-Export.
  'export.download':    { origin: 'server', meta: {
    via: enumOf('quick', 'snapshot', 'expose', 'swbook'),
    format: enumOf('pdf', 'html', 'txt', 'md', 'substack', 'epub', 'docx', 'swbook'),
    scope: enumOf('book', 'chapter', 'page'),
  } },
  // Querverweis im Editor eingefuegt; `kind` = Zieltyp (chapter/figure/table/page).
  'xref.applied':       { origin: 'client', meta: { kind: SLUG } },
  // Suchen/Ersetzen: einzelner Treffer (`one`) oder «Alle ersetzen» (`all`,
  // Bucheditor nach der Vorschau); `count` = tatsächlich ersetzte Stellen.
  'find.replace':       { origin: 'client', meta: { editor: EDITORS, mode: enumOf('one', 'all'), count: INT } },
  // Rechtschreibprüfung (LanguageTool): Vorschlag im Editor übernommen
  // (editor-spellcheck/dispatch.js; die nativen Clients melden nichts).
  'spellcheck.applied': { origin: 'client', meta: { editor: EDITORS } },
  // Persönliches Wörterbuch (routes/dictionary.js): Wort aufgenommen (Popover
  // oder Profil), Import, Bearbeiten, Entfernen — auch aus den nativen Clients.
  'dictionary.change':  { origin: 'server', meta: { action: enumOf('add', 'import', 'edit', 'remove'), scope: DICT_SCOPE, count: INT } },
  // LanguageTool-Regel abgeschaltet bzw. wieder eingeschaltet (routes/languagetool.js).
  'spellcheck.rule':    { origin: 'server', meta: { action: enumOf('off', 'on'), scope: DICT_SCOPE } },
  // Stilmarkierungen im Notebook-Editor: Aktion im Popover einer Markierung
  // (editor-style-marks-card.js) — geöffnet (Klick, Tastatur oder Durchgang), Wort
  // entfernt, Synonyme gesucht, Wort im Buch ignoriert, Kategorie ausgeblendet.
  // `kind` = Kategorie, `rule` = Unterregel von `weak` (adverb/passive) bzw. `filler`.
  'stylemark.action':   { origin: 'client', meta: { action: enumOf('open', 'remove', 'synonyms', 'ignore-word', 'hide-kind'), kind: STYLE_KINDS, rule: SLUG, via: enumOf('click', 'keyboard', 'walk') } },
  // Einstellung der Stilmarkierungen geändert (lib/style-marks-usage.js), global
  // oder je Buch: Stand danach (Ebene an, je Kategorie an), `thresholds` = Satzlänge
  // oder Wiederholungs-Fenster geändert, `reset` = Buch wieder «wie global».
  'stylemarks.settings': { origin: 'server', meta: { scope: DICT_SCOPE, enabled: YES_NO, filler: YES_NO, weak: YES_NO, long: YES_NO, repeat: YES_NO, thresholds: YES_NO, reset: YES_NO } },
  // Stilprüfung in einem einzelnen Abschnitt aus- bzw. wieder eingeblendet.
  'stylemarks.section': { origin: 'server', meta: { action: enumOf('hide', 'show'), kind: enumOf('all', 'filler', 'weak', 'long', 'repeat', 'readability') } },
  // Geo-Karte der Schauplätze (docs/geocode.md): Tab geöffnet und die Hand-/KI-
  // Aktionen darauf. `located`/`total` nur bei `open` — wie viele Orte schon
  // einen Pin haben (misst, ob freigeschaltete Bücher die Karte je befüllen).
  // Reiter der Wortschatz-Karte angezeigt (Klick oder Sprung). Diagnose: welche
  // der sechs Reiter überhaupt genutzt werden.
  'wortschatz.tab':     { origin: 'client', meta: { tab: enumOf('terms', 'phrases', 'hapax', 'cloud', 'chapters', 'figures') } },
  'orte.map':           { origin: 'client', meta: { action: enumOf('open', 'geocode', 'geocode-all', 'drag', 'place', 'undo', 'redo', 'clear', 'clear-all', 'stack-expand', 'parent-accept', 'parent-dismiss'), located: INT, total: INT } },
  // Filter oder Ansichts-Schalter vom User geändert (public/js/filter-usage.js),
  // je Feld ein Event: `filter` = Filterleiste, `field` = Feldname, `set`/`clear`
  // = abweichend vom Standard bzw. zurück darauf. Nie der Wert.
  'filter.use':         { origin: 'client', meta: { filter: SLUG, field: SLUG, action: enumOf('set', 'clear') } },
  // Recherche-Liste mit aktivem Filter geladen (Diagnose: woher kam ein Filter,
  // blieb die Liste leer?). `via`: Auslöser des Ladens — Karte geöffnet,
  // Buchwechsel, Filterleiste, Sprung vom Abschnitts-/Kapitel-Indikator, Tag-Chip.
  // Gemeldet nur, wenn der Filter nicht aus der Leiste kam oder die Liste leer
  // blieb (book/recherche/board.js#_trackRechercheFilter). `linked` = Zielart.
  'recherche.filter':   { origin: 'client', meta: { via: enumOf('open', 'book', 'bar', 'page-jump', 'chapter-jump', 'tag-chip'), kind: YES_NO, tag: YES_NO, linked: SLUG, text: YES_NO, archived: YES_NO, count: INT, result: enumOf('ok', 'error') } },

  // ── KI-Ergebnisse ─────────────────────────────────────────────────────────
  'job.queued':      { origin: 'server', meta: { type: SLUG, trigger: JOB_TRIGGERS } },
  // `proposals`: Zahl der Vorschlaege, die eine fertige Chat-Runde brachte
  // (Chat-Jobs, sonst leer) — Basis von «Runden mit/ohne Vorschlag».
  'job.finished':    { origin: 'server', meta: { type: SLUG, trigger: JOB_TRIGGERS, status: enumOf('done', 'error', 'cancelled'), durationSec: INT, proposals: INT } },
  // Ein Vorschlag aus einem der fuenf Chats; `kind` ist der Vorschlagstyp
  // (korrektur/stil, idee_create, beat_update, note …), `count` > 1 bei «alle».
  // `failed.reason`: Guard-Gruende des Abschnitts-Chats (page-chat-apply.js#REASON_KEYS),
  // die Skip-Gruende des Server-Wegs (lektorat.js#_skipSummary, u.a. 'noCorrection')
  // und 'error' = Speichern/Laden gescheitert; Plot-/Ideen-Chat (proposal-status.js)
  // 'error' (Schreiben) bzw. 'status' (nur der Vermerk). Gegated: usage-events.test.mjs.
  'chat.proposal':   { origin: 'client', meta: { chat: CHAT_KINDS, action: enumOf('applied', 'discarded', 'reopened', 'undone', 'edited', 'failed'), kind: SLUG, count: INT,
    reason: enumOf('notFound', 'ambiguous', 'spansLink', 'spansMarker', 'boundary', 'paragraphSplit', 'unchanged', 'focus', 'notEditing', 'busy', 'noCorrection', 'error', 'status') } },
  // Abschnitts-Lektorat gestartet, `via` = Startweg: Knopf in der Kopfleiste, Kürzel,
  // Rechtsklick-Menü im Seitenbaum, Tipp über dem Text, «Erste Schritte».
  'lektorat.start':   { origin: 'client', meta: { via: enumOf('toolbar', 'shortcut', 'tree-menu', 'tip', 'onboarding') } },
  // Abschnitts-Lektorat «Korrekturen uebernehmen»: angezeigt / angehakt /
  // tatsaechlich angewendet / beim Anwenden uebersprungen.
  'lektorat.applied': { origin: 'client', meta: { shown: INT, selected: INT, applied: INT, skipped: INT } },

  // Verweildauern: alle `durationSec` zählen nur sichtbare Zeit (Tab im
  // Vordergrund), gedeckelt (public/js/usage-sessions.js#MAX_SESSION_SEC).
  'card.close':      { origin: 'client', meta: { feature: SLUG, durationSec: INT } },
  'panel.open':      { origin: 'client', meta: { panel: PANELS, editor: EDITORS, combo: SLUG, via: PANEL_VIA } },
  'panel.close':     { origin: 'client', meta: { panel: PANELS, editor: EDITORS, combo: SLUG, durationSec: INT } },
  // Fensteraufteilung (public/js/usage-layout.js): Seitenbaum aus/ein, ausgeblendeten
  // Baum kurz hervorgeholt (`tree-peek`), F6-Folge, Leiste «kurz gross» (`where`),
  // Höhe des Leisten-Paars verstellt, Chat ging beim Abschnittswechsel mit.
  'layout.action':   { origin: 'client', meta: { action: enumOf('tree-hide', 'tree-show', 'tree-peek', 'pane-cycle', 'zoom', 'stack-resize', 'chat-follow', 'aside-place', 'aside-swap', 'column-close'), where: enumOf('notebook', 'kapitel', 'plot', 'ideen', 'research') } },
  'page.view':       { origin: 'client', meta: { pageId: INT, durationSec: INT, editSec: INT, changed: YES_NO } },

  // Reibung: wo Arbeit fast oder ganz verloren ging.
  'save.conflict':   { origin: 'server', meta: { outcome: enumOf('merged', 'rejected'), self: YES_NO, source: SLUG } },
  'save.failed':     { origin: 'client', meta: { editor: EDITORS, reason: enumOf('network', 'server', 'auth', 'locked', 'forbidden', 'notFound', 'rejected') } },
  'outbox.flush':    { origin: 'client', meta: { synced: INT, conflicts: INT, dropped: INT, stuck: INT } },
  'discard.prompt':  { origin: 'client', meta: { editor: EDITORS, answer: enumOf('keep', 'discard') } },
};

// Quelle einer Karten-Oeffnung (`card.open`), bestimmt im Client aus der
// letzten Geste (public/js/usage-source.js): palette, sidebar, tile (Widget der
// Buch-Uebersicht), header (Kopfzeile/Avatar-Menue), card (Querverweis aus
// einer anderen Karte), shortcut, other (Klick anderswo), auto (keine Geste).
const SOURCES = new Set(['palette', 'tools', 'tile', 'sidebar', 'shortcut', 'header', 'card', 'other', 'auto']);
const SLUG_RE = /^[a-z0-9][a-z0-9_.:-]{0,47}$/i;
const MAX_INT = 10_000_000;

function _cleanValue(spec, v) {
  switch (spec.type) {
    case 'enum': return spec.values.includes(v) ? v : undefined;
    case 'slug': return (typeof v === 'string' && SLUG_RE.test(v)) ? v : undefined;
    case 'int': {
      const n = typeof v === 'number' ? v : NaN;
      return (Number.isInteger(n) && n >= 0 && n <= MAX_INT) ? n : undefined;
    }
    default: return undefined;
  }
}

// Meta auf die Spec des Events zuschneiden. Liefert null, wenn nichts bleibt.
function sanitizeMeta(event, meta) {
  const spec = USAGE_EVENTS[event]?.meta;
  if (!spec || !meta || typeof meta !== 'object') return null;
  const out = {};
  for (const [k, fieldSpec] of Object.entries(spec)) {
    const v = _cleanValue(fieldSpec, meta[k]);
    if (v !== undefined) out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

function isEvent(event, origin) {
  const def = USAGE_EVENTS[event];
  return !!def && (!origin || def.origin === origin);
}

// Best-Effort: wirft nie. Ein Tracking-Fehler darf keinen Login, Job oder Save
// abbrechen. `db/usage-events` lazy, damit dieses Modul in Minimal-Test-Schemata
// ohne die Tabelle importierbar bleibt.
// Zeitpunkt eines offline gepufferten Client-Events (public/js/usage-event.js):
// Regel und Deckel in lib/client-time.js.
function clientEventTime(at, now = Date.now()) { return clientTimestamp(at, now); }

function recordUsageEvent({ userEmail, event, bookId = null, source = null, meta = null, createdAt = null }) {
  try {
    if (!userEmail || !USAGE_EVENTS[event]) return false;
    const book = Number.isInteger(Number(bookId)) && Number(bookId) > 0 ? Number(bookId) : null;
    require('../db/usage-events').insertUsageEvent({
      userEmail,
      bookId: book,
      event,
      source: SOURCES.has(source) ? source : null,
      meta: sanitizeMeta(event, meta),
      appVersion: getVersion(),
      createdAt,
    });
    return true;
  } catch (e) {
    logger.warn(`[usage-events] ${event} nicht gespeichert: ${e.message}`);
    return false;
  }
}

module.exports = { USAGE_EVENTS, SOURCES, sanitizeMeta, isEvent, recordUsageEvent, clientEventTime };
