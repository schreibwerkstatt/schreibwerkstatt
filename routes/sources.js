'use strict';
// Quellen-Bibliothek: CRUD auf dem User-Pool `sources`, Ver-/Entknuepfen mit
// einem Buch (`book_source_links`) und der Lesepfad auf den abgeleiteten
// Fund-Index `source_citations` („wo wird diese Quelle belegt").
//
// Zugriffsmodell — zwei Achsen, bewusst getrennt:
//   BESITZ (owner_email)  Anlegen, Aendern, Loeschen im Pool. Nur der Besitzer.
//                         Warum: die Quelle liegt in seinen anderen Arbeiten mit
//                         drin; ein Co-Autor, der hier den Titel korrigiert,
//                         aendert fremde Buecher gleich mit.
//   BUCH-ACL              Lesen (ab 'viewer' — auch ein Lektor muss den
//                         Quellen-Marker im Text aufloesen koennen) und
//                         Ver-/Entknuepfen (ab 'editor'). Das ist eine Aussage
//                         ueber das Buch, nicht ueber die fremde Bibliothek.
//
// Ein Co-Autor, der eine Quelle sachlich falsch findet, nimmt sie also aus dem
// Buch oder legt seine eigene an — er editiert nie die Bibliothek des anderen.
//
// Rein kuratierend: nie generativ im Buchtext. Die Quellenangabe im Seiten-HTML ist die
// Wahrheit darueber, wo zitiert wird; diese Routen verwalten nur die Quelle.

const express = require('express');
const {
  db, CSL_TYPES,
  listSources, listPoolSources, getSource, createSource, updateSource, deleteSource,
  findSourceByUrl, findSimilarSource,
  unlinkSource, isSourceLinked, listSourceBooks, getBookQuoteStats,
  listPoolTags,
  listBookCitations, listSourceCitations,
} = require('../db/schema');
const { toIntId } = require('../lib/validate');
const { guardBook, sessionEmail, resolveBookRole } = require('../lib/acl');
const { validateSourceBody, hasSourceIdentity } = require('../lib/source-validate');
const { createBookLinker } = require('../lib/source-link');
const { normalizeUrl } = require('../lib/url-normalize');
const { lookupDoi, lookupIsbn, normalizeDoi, normalizeIsbn } = require('../lib/source-lookup');
const { localIsoDate } = require('../lib/local-date');
const { canRead, isOwner } = require('./sources-acl');
const { recordUsageEvent } = require('../lib/usage-events');
const sourcesDocRouter = require('./sources-doc');
const sourcesEvidenceRouter = require('./sources-evidence');
const sourcesImportRouter = require('./sources-import');
const logger = require('../logger');

const router = express.Router();
const jsonBody = express.json({ limit: '256kb' });
// PDF-Anhang der Quelle: eigener Router unter demselben Mount (Upload/Download/
// Entfernen + Embed-Index-Trigger). Frueh eingehaengt, damit `/:id/doc` nicht
// erst hinter den CRUD-Routen liegt.
router.use('/', sourcesDocRouter);
// Belegvorschlag (`/evidence`): ebenfalls frueh, sonst faengt der `/:id`-Handler
// den Pfad als Id ab. Eigener Router aus demselben Grund wie der Dokument-Teil.
router.use('/', sourcesEvidenceRouter);
// BibTeX/RIS-Import (`/import`): eigener Router mit eigenem Body-Limit, frueh
// aus demselben Grund.
router.use('/', sourcesImportRouter);

// Die zwei Zugriffsachsen liegen in routes/sources-acl.js — der Dokument-Router
// (routes/sources-doc.js) braucht dieselbe Entscheidung, und eine kopierte
// ACL-Pruefung faellt nicht auf, wenn nur eine der Kopien nachgezogen wird.
// Feldpruefung + Identitaets-Minimum liegen aus demselben Grund in
// lib/source-validate.js: routes/capture.js muss durch dieselben Regeln gehen.
//
// Der Buch-Guard kommt aus lib/acl.js#guardBook.

// Typfilter der Listen-Endpunkte. Ein FREITEXTFILTER steht hier bewusst NICHT:
// die Suchfelder einer Quelle sind eine fachliche Entscheidung (zaehlt der
// Verlagsort? der Zitierschluessel?), und sie lag hier in einer dritten Kopie
// neben den beiden Frontend-Kopien — mit abweichender Feldliste. Die Liste ist
// klein genug, dass alle Konsumenten sie ohnehin vollstaendig laden und
// clientseitig ueber public/js/sources/search.js sieben.
function _applyTypeFilter(rows, query) {
  const type = String(query.type || '').trim();
  return CSL_TYPES.includes(type) ? rows.filter(r => r.csl_type === type) : rows;
}

// ── Bibliothek des Users ─────────────────────────────────────────────────────
// GET /sources/pool?archived=1&exclude_book_id=&type=
// Speist den „aus Bibliothek hinzufuegen"-Picker. Nur der eigene Pool — eine
// fremde Bibliothek ist nirgends sichtbar, auch nicht fuer Co-Autoren.
//
// Steht VOR /:id, sonst faengt der Id-Handler 'pool' ab.
router.get('/pool', (req, res) => {
  const email = sessionEmail(req);
  if (!email) return res.status(401).json({ error_code: 'NOT_LOGGED_IN' });

  // Das Ausschlussbuch ist ein Anzeigefilter, kein Zugriffsargument — trotzdem
  // gegen die ACL gepruefen, damit die Route nicht verraet, welche Quellen in
  // einem fremden Buch liegen.
  const excludeBookId = toIntId(req.query.exclude_book_id);
  if (req.query.exclude_book_id && !excludeBookId) {
    return res.status(400).json({ error_code: 'INVALID_ID' });
  }
  if (excludeBookId && !guardBook(req, res, excludeBookId, 'viewer')) return;

  const rows = listPoolSources(email, {
    includeArchived: String(req.query.archived || '') === '1',
    excludeBookId: excludeBookId || null,
  });
  res.json(_applyTypeFilter(rows, req.query));
});

// ── Schlagworte der Bibliothek ───────────────────────────────────────────────
// GET /sources/tags → [{ tag, count }]
// Nur der eigene Pool, wie /pool: Vorschlagsliste im Formular und Filter im
// Picker und im Export. Schlagworte an fremden Quellen (Co-Autor) kommen mit
// der jeweiligen Quellenzeile, nicht hier.
//
// Steht VOR /:id, sonst faengt der Id-Handler 'tags' ab.
router.get('/tags', (req, res) => {
  const email = sessionEmail(req);
  if (!email) return res.status(401).json({ error_code: 'NOT_LOGGED_IN' });
  res.json(listPoolTags(email));
});

// ── Zitat-Kennzahlen eines Buchs ─────────────────────────────────────────────
// GET /sources/stats?book_id=
// Zitat-Anteil (woertlich uebernommene Zeichen gegen Manuskript-Zeichen) plus die
// Aufteilung der Nachweise in woertlich vs. Paraphrase. Reine Ableitung aus dem
// Fund-Index + page_stats, kein Scan ueber die Seiten-HTMLs.
//
// Steht VOR /:id, sonst faengt der Id-Handler 'stats' ab.
router.get('/stats', (req, res) => {
  const bookId = toIntId(req.query.book_id);
  if (!bookId) return res.status(400).json({ error_code: 'INVALID_ID' });
  if (!guardBook(req, res, bookId, 'viewer')) return;
  res.json(getBookQuoteStats(bookId));
});

// ── Fund-Index eines Buchs ───────────────────────────────────────────────────
// GET /sources/citations?book_id=
// Alle Fundstellen des Buchs flach, in Buch-Leserichtung (Seitenposition, dann
// Offset). Die Gegenrichtung zu /:id/citations („wo steht DIESE Quelle") und
// Grundlage des Quellen-Tabs im Referenz-Slot neben dem Notebook-Editor: welche
// Quellen sind auf dieser Seite bzw. in diesem Kapitel belegt.
//
// Bewusst OHNE Seiten-/Kapitelnamen: die kennt das Frontend aus dem Buchtree
// (`Alpine.store('nav').pages`), und ein JOIN waere hier ein zweiter Weg zum
// selben Namen. Ein Buch, ein Roundtrip — die Scope-Umschaltung des Slots
// (Seite/Kapitel/Buch) filtert danach clientseitig ohne Nachladen.
//
// Mit den Abschnitten ausgeschlossener Kapitel: der Slot ist Arbeitsansicht, kein
// Export — wer im ausgeschlossenen Kapitel schreibt, sieht dort seine Belege.
//
// Steht VOR /:id, sonst faengt der Id-Handler 'citations' ab.
router.get('/citations', (req, res) => {
  const bookId = toIntId(req.query.book_id);
  if (!bookId) return res.status(400).json({ error_code: 'INVALID_ID' });
  if (!guardBook(req, res, bookId, 'viewer')) return;
  res.json(listBookCitations(bookId, { includeExcluded: true }));
});

// ── DOI-/ISBN-Lookup ─────────────────────────────────────────────────────────
// GET /sources/lookup?doi=…  bzw.  ?isbn=…
// Liefert einen Quellen-ENTWURF (nichts wird gespeichert) — der User bestaetigt
// ihn in der Quellen-Karte. Proxy gegen Crossref bzw. OpenLibrary; kein KI-Call,
// darum keine Job-Queue (Begruendung im Modulkopf von lib/source-lookup.js).
//
// Steht VOR /:id, sonst faengt der Id-Handler 'lookup' ab.
router.get('/lookup', async (req, res) => {
  const rawDoi = String(req.query.doi || '').trim();
  const rawIsbn = String(req.query.isbn || '').trim();
  if (!rawDoi && !rawIsbn) return res.status(400).json({ error_code: 'LOOKUP_PARAM_REQUIRED' });
  if (rawDoi && rawIsbn) return res.status(400).json({ error_code: 'LOOKUP_PARAM_AMBIGUOUS' });

  if (rawDoi && !normalizeDoi(rawDoi)) return res.status(400).json({ error_code: 'INVALID_DOI' });
  if (rawIsbn && !normalizeIsbn(rawIsbn)) return res.status(400).json({ error_code: 'INVALID_ISBN' });

  try {
    const draft = rawDoi ? await lookupDoi(rawDoi) : await lookupIsbn(rawIsbn);
    if (!draft) return res.status(404).json({ error_code: 'LOOKUP_NOT_FOUND' });
    res.json(draft);
  } catch (e) {
    // Der Fremd-Dienst ist nicht unser Ausfall — 502 statt 500, und der User kann
    // die Quelle jederzeit per Hand erfassen (non-fatal, wie beim Geocoding).
    logger.warn(`[quellen] lookup fehlgeschlagen (${rawDoi ? 'doi' : 'isbn'}): ${e.message}`);
    res.status(502).json({ error_code: e.code === 'LOOKUP_UNAVAILABLE' ? 'LOOKUP_UNAVAILABLE' : 'LOOKUP_FAILED' });
  }
});

// ── Dublettenpruefung nach URL ───────────────────────────────────────────────
// GET /sources/by-url?url=…&book_id=
// „Liegt dieses Dokument schon in meiner Bibliothek?" — die Frage, die die
// Browser-Erweiterung vor dem Erfassen stellt. Antwortet 404, wenn nicht.
//
// Nur der EIGENE Pool: eine fremde Bibliothek ist nirgends sichtbar, auch nicht
// als Ja/Nein-Auskunft. `book_id` ist optional und entscheidet nur, ob die
// Kennzahlen buch-skopiert kommen; `linked_to_book` sagt, ob die gefundene
// Quelle diesem Buch schon zugeordnet ist (dann ist nichts mehr zu tun).
//
// Steht VOR /:id, sonst faengt der Id-Handler 'by-url' ab.
router.get('/by-url', (req, res) => {
  const email = sessionEmail(req);
  if (!email) return res.status(401).json({ error_code: 'NOT_LOGGED_IN' });

  const raw = String(req.query.url || '').trim();
  if (!raw) return res.status(400).json({ error_code: 'URL_REQ' });
  if (!normalizeUrl(raw)) return res.status(400).json({ error_code: 'INVALID_URL' });

  const bookId = req.query.book_id === undefined ? null : toIntId(req.query.book_id);
  if (req.query.book_id !== undefined && !bookId) {
    return res.status(400).json({ error_code: 'INVALID_ID' });
  }
  if (bookId && !guardBook(req, res, bookId, 'viewer')) return;

  const src = findSourceByUrl(email, raw, bookId);
  if (!src) return res.status(404).json({ error_code: 'NOT_FOUND' });
  res.json({
    source: src,
    linked_to_book: bookId ? isSourceLinked(bookId, src.id) : null,
  });
});

// ── Recherche-Fundstueck → Quelle ────────────────────────────────────────────
// POST /sources/from-research  Body: { item_id, url_id? }
// Uebernimmt ein Fundstueck des Recherche-Boards als Quellen-Entwurf in die
// Bibliothek und ordnet es dem Buch des Fundstuecks zu. Die Felder sind
// VORBELEGT, nicht fertig — der User schaerft sie danach in der Karte nach.
// Das Fundstueck bleibt unangetastet (es ist die Notiz, die Quelle ist der Nachweis).
//
// `url_id` waehlt GEZIELT einen der Links des Fundstuecks: ein Fundstueck
// sammelt beliebig viele URLs (`research_item_urls`), und welche davon der
// Nachweis ist, weiss nur der User. Ohne Angabe bleibt es bei der ersten — das
// ist der Aufruf „ganzes Fundstueck uebernehmen".
//
// Bewusst nicht idempotent: derselbe Fund darf zweimal uebernommen werden (zwei
// Zitate aus derselben Seite mit unterschiedlichen Angaben). Damit ein
// versehentlicher Doppel-Klick nachvollziehbar bleibt, meldet das Log einen
// bereits vorhandenen Treffer mit gleicher URL/gleichem Titel.
//
// Steht VOR /:id, sonst faengt der Id-Handler 'from-research' ab.
router.post('/from-research', jsonBody, async (req, res) => {
  const email = sessionEmail(req);
  if (!email) return res.status(401).json({ error_code: 'NOT_LOGGED_IN' });

  const itemId = toIntId(req.body?.item_id);
  if (!itemId) return res.status(400).json({ error_code: 'INVALID_ID' });

  const item = db.prepare(
    'SELECT id, book_id, kind, title, body, source FROM research_items WHERE id = ?'
  ).get(itemId);
  if (!item) return res.status(404).json({ error_code: 'RESEARCH_ITEM_NOT_FOUND' });
  if (!guardBook(req, res, item.book_id, 'editor')) return;

  const rawUrlId = req.body?.url_id;
  const urlId = rawUrlId == null || rawUrlId === '' ? null : toIntId(rawUrlId);
  if (rawUrlId != null && rawUrlId !== '' && !urlId) return res.status(400).json({ error_code: 'INVALID_ID' });

  const urlRow = urlId
    ? db.prepare('SELECT url, label FROM research_item_urls WHERE id = ? AND item_id = ?').get(urlId, itemId)
    : db.prepare(
        'SELECT url, label FROM research_item_urls WHERE item_id = ? ORDER BY position, id LIMIT 1'
      ).get(itemId);
  // Ein `url_id`, das nicht zu diesem Fundstueck gehoert, ist ein Fehler und
  // KEIN stiller Rueckfall auf die erste URL — sonst landet der falsche Link
  // mit dem Anschein des gewaehlten in der Bibliothek.
  if (urlId && !urlRow) return res.status(404).json({ error_code: 'RESEARCH_URL_NOT_FOUND' });

  const firstUrl = urlRow?.url || null;

  const draft = {
    // Mit URL ist es ein Online-Nachweis, ohne URL bleibt die Gattung offen —
    // der User waehlt sie in der Karte. Nichts wird geraten.
    csl_type: firstUrl ? 'website' : 'other',
    // Der Titel des Fundstuecks benennt das Werk und hat Vorrang; das Link-Label
    // ist nur Fallback fuer ein unbenanntes Fundstueck (sonst scheitert die
    // Identitaets-Pruefung an einem Fund, der als Link durchaus benannt ist).
    // Nicht zusammengesetzt — geraten wird hier nichts.
    title: item.title || urlRow?.label || null,
    url: firstUrl,
    note: item.source || null,
    // Abrufdatum ist bei einem Online-Nachweis Pflichtangabe und heute die
    // Wahrheit: der Fund wurde eben uebernommen. lib/local-date.js statt
    // toISOString(), damit das Datum der App-Zeitzone folgt.
    accessed_at: firstUrl ? localIsoDate() : null,
  };
  if (!hasSourceIdentity(draft)) return res.status(400).json({ error_code: 'SOURCE_IDENTITY_REQ' });

  const dupe = findSimilarSource(email, { url: draft.url, title: draft.title });
  if (dupe) {
    logger.info(`[quellen] from-research doppelt? item=${itemId} aehnlich zu quelle id=${dupe.id}`);
  }

  const linker = createBookLinker(item.book_id, email);
  const created = db.transaction(() => {
    const c = createSource(email, draft);
    linker.link(c.id);
    return c;
  })();
  await linker.flush();
  logger.info(`[quellen] from-research item=${itemId} url=${urlId ?? 'erste'} book=${item.book_id} quelle=${created.id}`);
  res.json(getSource(created.id, item.book_id));
});

// ── Liste eines Buchs ────────────────────────────────────────────────────────
// GET /sources?book_id=&archived=1&type=book
router.get('/', (req, res) => {
  const bookId = toIntId(req.query.book_id);
  if (!bookId) return res.status(400).json({ error_code: 'INVALID_ID' });
  if (!guardBook(req, res, bookId, 'viewer')) return;

  const rows = listSources(bookId, { includeArchived: String(req.query.archived || '') === '1' });
  res.json(_applyTypeFilter(rows, req.query));
});

// ── Einzelne Quelle ──────────────────────────────────────────────────────────
// Optionales `book_id` waehlt die Kennzahl-Sicht (buch-skopiert statt Pool).
// `canRead` prueft die QUELLE, nicht das Buch: die buch-skopierten Kennzahlen
// (cite_count/cite_pages/quote_chars) verraten etwas ueber das genannte Buch und
// brauchen darum zusaetzlich Leserecht dort — gleiche Schranke wie /:id/citations.
//
// OHNE `book_id` sind die Kennzahlen buch-UEBERGREIFEND (Pool-Sicht, dazu
// `book_count`) und darum nur fuer den Besitzer — ein Co-Autor laese sonst ab,
// in wie vielen weiteren Arbeiten und wie oft die Quelle belegt ist (gleiche
// Begruendung wie bei /:id/books). Er bekommt die Quelle ohne diese Felder.
const POOL_AGGREGATE_FIELDS = ['book_count', 'cite_count', 'cite_pages', 'quote_chars', 'paraphrase_count'];
router.get('/:id', (req, res) => {
  const id = toIntId(req.params.id);
  if (!id) return res.status(400).json({ error_code: 'INVALID_ID' });
  const bookId = toIntId(req.query.book_id);
  const src = getSource(id, bookId || null);
  if (!src) return res.status(404).json({ error_code: 'NOT_FOUND' });
  if (!canRead(req, src)) return res.status(403).json({ error_code: 'NO_BOOK_ACCESS' });
  if (bookId && !guardBook(req, res, bookId, 'viewer')) return;
  if (!bookId && !isOwner(req, src)) {
    for (const f of POOL_AGGREGATE_FIELDS) delete src[f];
  }
  res.json(src);
});

// ── Fundstellen einer Quelle ─────────────────────────────────────────────────
// Namen kommen per JOIN zur Lesezeit (keine Snapshot-Spalten im Index).
// `book_id` grenzt auf ein Buch ein — die Quellen-Karte ist buchweit, und die
// Fundstellen aus einer anderen Arbeit gehoeren dort nicht in die Liste.
//
// OHNE `book_id` ist die Antwort buch-UEBERGREIFEND und darum nur fuer den
// Besitzer der Quelle. `canRead` reicht hier NICHT: es laesst jeden durch, der
// auf IRGENDEINEM verknuepften Buch Viewer ist — ein Mitarbeiter am geteilten
// Blog bekaeme damit Seiten- und Kapitelnamen aus der privaten Dissertation,
// sobald dort dieselbe Quelle haengt. Gleiche Begruendung und gleiche Schranke
// wie bei GET /:id/books darunter.
router.get('/:id/citations', (req, res) => {
  const id = toIntId(req.params.id);
  if (!id) return res.status(400).json({ error_code: 'INVALID_ID' });
  const src = getSource(id);
  if (!src) return res.status(404).json({ error_code: 'NOT_FOUND' });

  const bookId = toIntId(req.query.book_id);
  if (bookId) {
    if (!guardBook(req, res, bookId, 'viewer')) return;
  } else if (!isOwner(req, src)) {
    return res.status(403).json({ error_code: 'NOT_SOURCE_OWNER' });
  }

  const rows = listSourceCitations(id, bookId || null);
  // Buchuebergreifend nur Fundstellen in Buechern, die der Besitzer noch lesen
  // darf: eine Quelle, die er einmal als Co-Autor in ein fremdes Buch gehaengt
  // hat, bleibt dort zugeordnet, auch wenn ihm der Zugang entzogen wurde.
  res.json(bookId ? rows : rows.filter(_readableBook(req)));
});

/** Praedikat ueber Zeilen mit `book_id`: liest der Anfragende das Buch? Je Buch
 *  einmal aufgeloest. */
function _readableBook(req) {
  const memo = new Map();
  return (row) => {
    if (!memo.has(row.book_id)) memo.set(row.book_id, !!resolveBookRole(req, row.book_id));
    return memo.get(row.book_id);
  };
}

// ── Buecher, die eine Quelle nutzen ──────────────────────────────────────────
// Basis der Loesch-Warnung: „wird in 3 Arbeiten verwendet". Nur der Besitzer —
// sonst waere aus einem geteilten Buch ableitbar, an welchen anderen Arbeiten
// jemand sitzt.
router.get('/:id/books', (req, res) => {
  const id = toIntId(req.params.id);
  if (!id) return res.status(400).json({ error_code: 'INVALID_ID' });
  const src = getSource(id);
  if (!src) return res.status(404).json({ error_code: 'NOT_FOUND' });
  if (!isOwner(req, src)) return res.status(403).json({ error_code: 'NOT_SOURCE_OWNER' });
  // Buecher ohne Leserecht zaehlen mit (die Loesch-Warnung muss sie nennen:
  // Loeschen trifft sie mit), aber ohne Namen und ID.
  const readable = _readableBook(req);
  const rows = listSourceBooks(id);
  res.json([
    ...rows.filter(readable),
    ...rows.filter(r => !readable(r)).map(() => ({ book_id: null, name: null, hidden: true })),
  ]);
});

// ── Anlegen ──────────────────────────────────────────────────────────────────
// POST /sources  Body: { book_id?, csl_type?, title?, authors?, … }
// Legt im Pool des Users an. `book_id` ordnet gleich zu — der Normalfall aus der
// Quellen-Karte heraus. Ohne `book_id` entsteht ein reiner Bibliothekseintrag.
router.post('/', jsonBody, async (req, res) => {
  const email = sessionEmail(req);
  if (!email) return res.status(401).json({ error_code: 'NOT_LOGGED_IN' });

  const body = req.body || {};
  const bookId = body.book_id === undefined || body.book_id === null
    ? null
    : toIntId(body.book_id);
  if (body.book_id !== undefined && body.book_id !== null && !bookId) {
    return res.status(400).json({ error_code: 'INVALID_ID' });
  }
  if (bookId && !guardBook(req, res, bookId, 'editor')) return;

  const bad = validateSourceBody(body);
  if (bad) return res.status(400).json(bad);
  if (!hasSourceIdentity(body)) return res.status(400).json({ error_code: 'SOURCE_IDENTITY_REQ' });

  let created;
  const linker = bookId ? createBookLinker(bookId, email) : null;
  try {
    created = db.transaction(() => {
      const c = createSource(email, body);
      linker?.link(c.id);
      return c;
    })();
  } catch (e) {
    // UNIQUE(owner_email, citekey) — der Zitierschluessel muss in der Bibliothek
    // eindeutig sein, sonst zeigen zwei Eintraege denselben Kurzbeleg.
    if (/UNIQUE/i.test(e.message || '')) return res.status(409).json({ error_code: 'CITEKEY_TAKEN' });
    throw e;
  }
  await linker?.flush();
  logger.info(`[quellen] create id=${created.id} book=${bookId || '-'} typ=${created.csl_type}`);
  recordUsageEvent({ userEmail: email, event: 'content.created', bookId: bookId || null, meta: { kind: 'source' } });
  res.json(bookId ? getSource(created.id, bookId) : created);
});

// ── Aktualisieren ────────────────────────────────────────────────────────────
// PATCH-artig: nur uebergebene Felder aendern sich. Nur der Besitzer — die
// Quelle liegt in seinen anderen Arbeiten mit drin.
router.put('/:id', jsonBody, (req, res) => {
  const id = toIntId(req.params.id);
  if (!id) return res.status(400).json({ error_code: 'INVALID_ID' });
  const src = getSource(id);
  if (!src) return res.status(404).json({ error_code: 'NOT_FOUND' });
  if (!isOwner(req, src)) return res.status(403).json({ error_code: 'NOT_SOURCE_OWNER' });

  const body = req.body || {};
  const bad = validateSourceBody(body);
  if (bad) return res.status(400).json(bad);
  if (!hasSourceIdentity({ ...src, ...body })) return res.status(400).json({ error_code: 'SOURCE_IDENTITY_REQ' });

  // `book_id` waehlt nur die Kennzahl-Sicht der Antwort — aber buchbezogene
  // Zahlen gibt es nur mit Leserecht auf dem Buch, wie bei GET /:id.
  const bookId = toIntId(req.query.book_id);
  if (bookId && !guardBook(req, res, bookId, 'viewer')) return;

  try {
    updateSource(id, body);
    res.json(getSource(id, bookId || null));
  } catch (e) {
    if (/UNIQUE/i.test(e.message || '')) return res.status(409).json({ error_code: 'CITEKEY_TAKEN' });
    throw e;
  }
});

// ── Einem Buch zuordnen ──────────────────────────────────────────────────────
// POST /sources/:id/link  Body: { book_id }
// Zwei Rechte gleichzeitig: Editor des Buchs (man aendert das Buch) UND
// Besitzer der Quelle (man verteilt nicht fremde Bibliothekseintraege).
//
// Eine NEUE Zuordnung zieht den Fund-Index der Abschnitte nach, die schon Marker
// dieser Quelle tragen (lib/source-link.js) — `source` kommt danach mit den
// richtigen Kennzahlen zurueck.
router.post('/:id/link', jsonBody, async (req, res) => {
  const id = toIntId(req.params.id);
  const bookId = toIntId(req.body?.book_id);
  if (!id || !bookId) return res.status(400).json({ error_code: 'INVALID_ID' });
  const src = getSource(id);
  if (!src) return res.status(404).json({ error_code: 'NOT_FOUND' });
  if (!guardBook(req, res, bookId, 'editor')) return;
  if (!isOwner(req, src)) return res.status(403).json({ error_code: 'NOT_SOURCE_OWNER' });

  const linker = createBookLinker(bookId, sessionEmail(req));
  const added = linker.link(id);
  const reindexed = await linker.flush();
  if (added) logger.info(`[quellen] link id=${id} book=${bookId} reindex_abschnitte=${reindexed}`);
  res.json({ ok: true, added, source: getSource(id, bookId) });
});

// ── Aus dem Buch entfernen ───────────────────────────────────────────────────
// DELETE /sources/:id/link?book_id=
// Buch-Operation, kein Bibliotheks-Eingriff: reicht ab 'editor', der Pool-
// Eintrag bleibt unangetastet. Die Fundstellen DIESES Buchs raeumt die
// DB-Schicht mit weg; die Quellen-Marker im Seitentext bleiben stehen (die
// Seiten werden nicht hinter dem Ruecken des Users umgeschrieben).
router.delete('/:id/link', (req, res) => {
  const id = toIntId(req.params.id);
  const bookId = toIntId(req.query.book_id);
  if (!id || !bookId) return res.status(400).json({ error_code: 'INVALID_ID' });
  if (!guardBook(req, res, bookId, 'editor')) return;
  if (!isSourceLinked(bookId, id)) return res.status(404).json({ error_code: 'NOT_FOUND' });

  const src = getSource(id, bookId);
  const orphaned = src?.cite_pages || 0;
  unlinkSource(bookId, id);
  logger.info(`[quellen] unlink id=${id} book=${bookId} fundstellen=${orphaned}`);
  res.json({ ok: true, orphaned_citations: orphaned });
});

// ── Aus der Bibliothek loeschen ──────────────────────────────────────────────
// Wirkt in ALLEN Buechern — darum nur der Besitzer. Zuordnungen und Fundstellen
// verschwinden per FK-CASCADE. Quellen-Marker im Seiten-HTML bleiben stehen und
// werden zu Quellenangaben ohne Ziel — bewusst: die Seiten werden nicht hinter
// dem Ruecken des Users umgeschrieben. Die Antwort meldet Fundstellen und
// betroffene Buecher, damit die Karte davor warnen kann.
router.delete('/:id', (req, res) => {
  const id = toIntId(req.params.id);
  if (!id) return res.status(400).json({ error_code: 'INVALID_ID' });
  const src = getSource(id);
  if (!src) return res.status(404).json({ error_code: 'NOT_FOUND' });
  if (!isOwner(req, src)) return res.status(403).json({ error_code: 'NOT_SOURCE_OWNER' });

  const books = listSourceBooks(id).length;
  deleteSource(id);
  logger.info(`[quellen] delete id=${id} buecher=${books} fundstellen=${src.cite_pages}`);
  res.json({ ok: true, orphaned_citations: src.cite_pages, affected_books: books });
});

module.exports = router;
