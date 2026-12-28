'use strict';
const { normalizeUrl } = require('./url-normalize');
// Geteilte Validierung/Normalisierung für Recherche-Items. Single Source of Truth
// für Limits + URL/Tag-Regeln, genutzt vom Board-Backend (routes/research.js) und
// vom Recherche-Chat-Vorschlag (routes/jobs/research-chat-tools.js) — sonst driften
// die Caps und die http(s)-/Dedup-Logik zwischen „per Hand angelegt" und „vom Chat
// vorgeschlagen" auseinander.

// Eintragstypen, die per Hand/Chat als Item angelegt oder per PATCH gesetzt
// werden. 'image'/'document'/'transcript' entstehen ausschliesslich ueber die
// Upload-Routen (routes/research-media.js, routes/interview.js), nie ueber
// create/PATCH — sonst gaebe es ein «Bild» ohne Bild.
const RESEARCH_KINDS = new Set(['note', 'link', 'quote', 'fact']);
// Was der Chat vorschlagen darf (kein Upload-only-Kind).
const PROPOSAL_KINDS = new Set(['note', 'link', 'quote', 'fact']);
// Was im List-Filter erlaubt ist (inkl. der Upload-Kinds zum Durchsuchen).
// 'transcript' entsteht ueber den Audio-Upload (routes/interview.js) — wie
// 'image'/'document' nicht ueber `create`, aber filterbar.
const LIST_FILTER_KINDS = new Set(['note', 'link', 'quote', 'fact', 'image', 'document', 'transcript']);

// Einarbeitungs-Stufen eines Fundstuecks (`research_items.status`) — die Achse
// des Status-Boards: wo steht dieser Fund auf dem Weg in den Buchtext.
// Reihenfolge = Spaltenfolge im Board (SSoT; das Frontend spiegelt sie in
// public/js/book/recherche/shared.js#STATUSES, gegated durch
// tests/unit/research-status.test.mjs).
//
// Ein Status-Key ist eine PERSISTENZ-Konstante (Spaltenwert + CHECK + i18n-Key):
// ergaenzen ja, umbenennen nein. `verworfen` ist bewusst eine Stufe und NICHT
// `archived`: archiviert heisst „aus dem Board geraeumt", verworfen heisst
// „geprueft, nicht verwendet" — und das soll man sehen.
const RESEARCH_STATUSES = ['offen', 'in_arbeit', 'eingearbeitet', 'verworfen'];
const RESEARCH_STATUS_SET = new Set(RESEARCH_STATUSES);
const DEFAULT_RESEARCH_STATUS = 'offen';
// Stufen, die noch Arbeit bedeuten — nur sie zaehlen in den Seiten-/Kapitel-
// Indikatoren (Seitenbaum, Notebook, Kapitelbewertung). Feste Konstanten, darum
// ohne Platzhalter im SQL.
const RESEARCH_OPEN_STATUSES = ['offen', 'in_arbeit'];
const RESEARCH_OPEN_STATUS_LIST_SQL = RESEARCH_OPEN_STATUSES.map(s => `'${s}'`).join(',');

const TITLE_MAX = 300;
const BODY_MAX = 20000;
// Deckel des FTS5-Vorfilters in der Listen-Route: mehr Treffer holt sie nie,
// egal welches `limit` danach greift. Steht hier statt als Zahl in der Route,
// weil ihn der Client kennen muss — wer mehr als so viele Funde in einem Buch
// hat, bekommt bei einer sehr breiten Suche NICHT die aeltesten mit.
const FTS_PREFILTER_LIMIT = 500;
// Listen-Deckel fuer Client-Lesepfade (Browser-Erweiterung). Die SPA laedt das
// Board weiterhin ungedeckelt; ein Popup, das nur „kenne ich diese Seite schon"
// fragt, braucht keine 800 Zeilen.
const CLIENT_LIST_LIMIT = 50;
const LIST_LIMIT_MAX = 200;
// Laenge des Text-Anrisses in der Client-Form. Der volle `body` traegt bis zu
// BODY_MAX Zeichen extrahierten Seitentext — den hat der Client selbst erfasst
// und schickt ihn sich sonst bei jeder Dublettenpruefung erneut zu.
const SNIPPET_MAX = 200;
const URL_MAX = 2000;
const URL_LABEL_MAX = 300;
const MAX_URLS = 20;
const SOURCE_MAX = 1000;
const TAG_MAX = 60;
const MAX_TAGS = 20;

/** Teilmenge der eigenen URLs (`[{ url, label }]`), die `keep` (Strings oder
 *  `{ url }`) nennt — Vergleich normalisiert. `keep` kein Array → alle. Neue URLs aus
 *  `keep` kommen nie dazu: der User wählt beim Übernehmen nur ab. */
function keptUrls(own, keep) {
  const list = own || [];
  if (!Array.isArray(keep)) return list;
  const wanted = new Set(keep.map(k => normalizeUrl(typeof k === 'string' ? k : k?.url)).filter(Boolean));
  return list.filter(u => wanted.has(normalizeUrl(u.url)));
}

// Trim + cap; '' / non-string → null.
function cleanStr(v, max) {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  if (!t) return null;
  return t.slice(0, max);
}

// urls: Array von { url, label? } ODER reinen URL-Strings → [{ url, label }]
// (label '' wenn keins). http(s)-only (XSS-/Schema-Schutz beim späteren :href-
// Binding), je URL einmal, auf MAX_URLS gedeckelt. Eine URL ueber URL_MAX faellt
// weg statt gekuerzt zu werden — eine abgeschnittene URL zeigt woandershin.
// `hadBadUrl` meldet, ob eine URL verworfen wurde (Schema oder Laenge), damit
// Aufrufer 400 INVALID_URL antworten koennen (urlsInputError).
function normalizeUrls(input, { max = MAX_URLS } = {}) {
  const seen = new Set();
  const urls = [];
  let hadBadUrl = false;
  for (const raw of (Array.isArray(input) ? input : [])) {
    const u = cleanStr(typeof raw === 'string' ? raw : raw?.url, Infinity);
    if (!u) continue;
    if (u.length > URL_MAX || !/^https?:\/\//i.test(u)) { hadBadUrl = true; continue; }
    if (seen.has(u)) continue;
    seen.add(u);
    const label = (typeof raw === 'object' ? cleanStr(raw?.label, URL_LABEL_MAX) : null) || '';
    urls.push({ url: u, label });
    if (urls.length >= max) break;
  }
  return { urls, hadBadUrl };
}

/** Wie normalizeUrls, aber Schreibweisen desselben Dokuments (url-normalize) nur
 *  einmal: die erste bleibt im Wortlaut stehen, ein fehlendes Label kommt von der
 *  spaeteren. Der Deckel zaehlt erst nach dem Zusammenfassen. */
function distinctUrls(input, { max = MAX_URLS } = {}) {
  const byKey = new Map();
  for (const u of normalizeUrls(input, { max: Infinity }).urls) {
    const key = normalizeUrl(u.url) || u.url;
    const known = byKey.get(key);
    if (!known) byKey.set(key, u);
    else if (!known.label) known.label = u.label;
  }
  return [...byKey.values()].slice(0, max);
}

// ── Strikte Eingangspruefung der Schreib-Routen ─────────────────────────────
// (POST/PATCH /research, POST /capture). Jede liefert null (ok) oder den
// 400-Body. Ein Feld mit falschem Typ wird abgewiesen statt still zu `null` zu
// werden: ein Client, der `title: 42` schickt, wuerde sonst den Titel loeschen.
const _fieldError = (field) => ({ error_code: 'INVALID_FIELD', params: { field } });

/** Textfeld: fehlt, null oder String. */
function textFieldError(field, v) {
  return v === undefined || v === null || typeof v === 'string' ? null : _fieldError(field);
}

/** Schalter (pinned/archived): Boolean oder 0/1 (so liefert SQLite sie aus). */
function flagFieldError(field, v) {
  return v === undefined || typeof v === 'boolean' || v === 0 || v === 1 ? null : _fieldError(field);
}

/** urls: fehlt, null oder Array; jede nicht leere URL muss http(s) und hoechstens
 *  URL_MAX lang sein, sonst 400 INVALID_URL (statt sie still zu verwerfen). */
function urlsInputError(v) {
  if (v === undefined || v === null) return null;
  if (!Array.isArray(v)) return _fieldError('urls');
  return normalizeUrls(v, { max: Infinity }).hadBadUrl
    ? { error_code: 'INVALID_URL', params: { max: URL_MAX } }
    : null;
}

// tags: Array → distinkte (case-insensitive) getrimmte Strings, gedeckelt.
function normalizeTags(input, { max = MAX_TAGS } = {}) {
  const seen = new Set();
  const out = [];
  for (const raw of (Array.isArray(input) ? input : [])) {
    const tag = cleanStr(String(raw ?? ''), TAG_MAX);
    if (!tag || seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    out.push(tag);
    if (out.length >= max) break;
  }
  return out;
}

// `limit` einer Listen-Abfrage → Zahl oder `fallback`. Unbrauchbare Eingaben
// (leer, 0, negativ, Text) fallen auf den Default zurueck statt 400 zu werfen:
// ein Lesepfad soll an einem vertippten Query-Parameter nicht scheitern.
// `fallback = null` heisst „kein LIMIT" (Verhalten der SPA).
function clampListLimit(raw, fallback = null) {
  const n = Number.parseInt(String(raw ?? '').trim(), 10);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(n, LIST_LIMIT_MAX);
}

// `offset` fuer seitenweises Laden (GET /research). Unbrauchbar (fehlt, 0,
// negativ, Text) → 0: wie beim Limit scheitert ein Lesepfad nicht an einem
// vertippten Parameter. Seitenweise heisst hier OFFSET, nicht Keyset: die Liste
// kennt frei waehlbare Sortierungen (Titel, Art, verknuepfte Entitaet), fuer die
// es keinen stabilen Cursor ueber eine Spalte gibt.
function clampListOffset(raw) {
  const n = Number.parseInt(String(raw ?? '').trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

// Whitespace-normalisierter Anriss des Item-Texts.
function bodySnippet(body, max = SNIPPET_MAX) {
  const s = String(body ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

// Titel-Vergleichsform fuer die Dubletten-Achse „gleicher Titel" (db/research-
// items.js#findDuplicateItem): Unicode-NFC, Kleinschreibung, Whitespace und
// Satzzeichen an den Raendern weg. Kurze Titel („Notiz", „Link") sind zu
// generisch fuer einen Treffer — darum der Mindestumfang TITLE_MATCH_MIN.
const TITLE_MATCH_MIN = 8;
function normalizeTitleForMatch(title) {
  return String(title ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[\s"'«»„“”‚‘’.,:;!?–—-]+|[\s"'«»„“”‚‘’.,:;!?–—-]+$/g, '');
}

// Item-Zeile (inkl. angehaengter Relationen) → reduzierte Client-Form.
// `urls` bleibt drin, obwohl es kein Skalarfeld ist: die Frage, fuer die dieser
// Lesepfad existiert („ist diese Seite schon erfasst?"), ist ohne die URLs des
// Fundstuecks nicht beantwortbar. `body` faellt raus, `tags`/`links`/`doc_*`
// ebenso — das ist Board-Zubehoer, kein Erfassungs-Kontext.
function toClientItem(row) {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title || null,
    source: row.source || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    body_snippet: bodySnippet(row.body),
    urls: (row.urls || []).map(u => ({ url: u.url, label: u.label || '' })),
  };
}

module.exports = {
  keptUrls,
  RESEARCH_KINDS, PROPOSAL_KINDS, LIST_FILTER_KINDS,
  RESEARCH_STATUSES, RESEARCH_STATUS_SET, DEFAULT_RESEARCH_STATUS,
  RESEARCH_OPEN_STATUSES, RESEARCH_OPEN_STATUS_LIST_SQL,
  TITLE_MAX, BODY_MAX, URL_MAX, URL_LABEL_MAX, MAX_URLS, SOURCE_MAX, TAG_MAX, MAX_TAGS,
  FTS_PREFILTER_LIMIT, CLIENT_LIST_LIMIT, LIST_LIMIT_MAX, SNIPPET_MAX,
  cleanStr, normalizeUrls, distinctUrls, normalizeTags,
  textFieldError, flagFieldError, urlsInputError,
  clampListLimit, clampListOffset, bodySnippet, toClientItem,
  normalizeTitleForMatch, TITLE_MATCH_MIN,
};
