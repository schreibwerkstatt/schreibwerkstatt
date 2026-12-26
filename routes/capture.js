'use strict';
// POST /capture — Erfassen einer Webseite aus dem Browser (Chrome-Erweiterung,
// schreibwerkstatt-browser-extension).
//
// Warum ein eigener Endpunkt statt der drei bestehenden Aufrufe (POST /research,
// POST /sources, POST /sources/:id/link):
//   1) EIN Roundtrip aus einem Popup, das der User zuklappt, sobald es
//      quittiert. Bei drei Requests hinterlaesst ein Abbruch nach dem zweiten
//      eine Quelle, die in keinem Buch liegt — sichtbar nur in der Bibliothek,
//      also genau da, wo der User sie nicht sucht.
//   2) IDEMPOTENZ. Ein Doppelklick auf „erfassen" ist der Normalfall, nicht der
//      Ausnahmefall; die Entscheidung „ist das schon drin" kann nur der Server
//      treffen, weil er den Bestand kennt.
//   3) Ein Ort, an dem die Erfassungs-Semantik steht: eine Quelle darf pro
//      Dokument nur einmal existieren, ein Fundstueck pro Dokument beliebig oft
//      (zwei Zitate aus derselben Seite sind zwei Funde).
//
// Rein kuratierend wie seine beiden Ziele: schreibt NIE in den Manuskripttext.
// Kein callAI — hier wird nichts erschlossen, nur abgelegt, was der Client
// mitbringt.

const express = require('express');
const { getSource, createSource, isSourceLinked, findSourceByUrl } = require('../db/schema');
const { db } = require('../db/connection');
const { createItem, emitItem } = require('../db/research-items');
const { toIntId } = require('../lib/validate');
const { guardBook, sessionEmail } = require('../lib/acl');
const {
  validateSourceBody, dropInvalidIdentifiers, hasSourceIdentity, literalizeCorporatePersons,
} = require('../lib/source-validate');
const { createBookLinker } = require('../lib/source-link');
const { normalizeUrl } = require('../lib/url-normalize');
const { localIsoDate } = require('../lib/local-date');
const {
  RESEARCH_KINDS, TITLE_MAX, BODY_MAX, SOURCE_MAX, URL_MAX, cleanStr, textFieldError,
  urlsInputError, normalizeUrls, distinctUrls,
} = require('../lib/research-validate');
const { replayIdempotent, rememberIdempotent } = require('../lib/idempotency');
const logger = require('../logger');

const router = express.Router();
// Der Client schickt den lesbaren Haupttext der Seite mit (auf BODY_MAX
// gekuerzt) — dasselbe Limit wie beim Fundstueck-CRUD reicht.
const jsonBody = express.json({ limit: '256kb' });

const MODES = new Set(['research', 'source', 'both']);

// Fenster, in dem ein wortgleicher Fund als Doppel-Klick gilt statt als zweiter
// Fund. Bewusst kurz: nach zehn Minuten ist ein identisch aussehender Fund eine
// Entscheidung des Users, kein verrutschter Mausklick. Gegen das Nachsenden aus
// der Warteschlange der Erweiterung (Stunden spaeter) schuetzt nicht dieses
// Fenster, sondern der `Idempotency-Key`.
const REDUNDANT_WINDOW_MIN = 10;

/** Wortgleicher Fund im selben Buch aus dem Doppelklick-Fenster, oder null.
 *  Verglichen wird der ganze Inhalt (kind + Titel + Text + URLs), nicht nur die
 *  URL: zwei verschiedene Zitate aus derselben Seite sind zwei Fundstuecke und
 *  duerfen sich nicht gegenseitig verschlucken. Der Zwilling muss ALLE Verweise
 *  schon tragen — sonst ginge ein neu mitgeschickter still verloren. */
function _recentTwin(bookId, { kind, title, body, urls }) {
  const rows = db.prepare(
    `SELECT id FROM research_items
      WHERE book_id = ?
        AND kind = ?
        AND IFNULL(title, '') = IFNULL(?, '')
        AND IFNULL(body,  '') = IFNULL(?, '')
        AND archived = 0
        AND datetime(created_at) > datetime('now', ?)
      ORDER BY id DESC`
  ).all(bookId, kind, title, body, `-${REDUNDANT_WINDOW_MIN} minutes`);
  if (!rows.length) return null;
  if (!urls.length) return rows[0].id;
  const wanted = urls.map(u => normalizeUrl(u.url));
  const urlOf = db.prepare(
    'SELECT url FROM research_item_urls WHERE item_id = ? ORDER BY position, id'
  );
  for (const r of rows) {
    const have = new Set(urlOf.all(r.id).map(u => normalizeUrl(u.url)));
    if (wanted.every(u => have.has(u))) return r.id;
  }
  return null;
}

// POST /capture
// Body: { book_id, mode: 'research'|'source'|'both',
//         url, urls: [{ url, label }], title, body, kind, tags, source,
//         authors, editors, container_title, publisher, place, year,
//         issued_date, doi, isbn, csl_type, accessed_at, note }
// `urls`: weitere Verweise des Fundstuecks (PDF, Permalink) hinter `url`. Die
// Quelle traegt weiterhin nur `url`.
// Header `Idempotency-Key` (optional): lib/idempotency.js.
//
// Antwort: { research_item, research_created, source, source_created,
//            source_linked } — jeder Teil sagt einzeln, ob er neu entstanden
// ist. Ein Client, der nur „ok" braucht, ignoriert die Flags; einer, der dem
// User „war schon drin" zeigen will, hat die Information ohne zweiten Request.
router.post('/', jsonBody, async (req, res) => {
  const bookId = toIntId(req.body?.book_id);
  if (!bookId) return res.status(400).json({ error_code: 'BOOKID_REQ' });
  // 'editor' wie POST /research: Erfassen ist eine Aenderung am Buch. Die 401
  // (`NOT_LOGGED_IN`) kommt aus dem Guard — keine zweite Login-Pruefung davor.
  if (!guardBook(req, res, bookId, 'editor')) return;
  const userEmail = sessionEmail(req);

  const mode = req.body?.mode === undefined ? 'research' : String(req.body.mode);
  if (!MODES.has(mode)) {
    return res.status(400).json({
      error_code: 'INVALID_VALUE',
      params: { field: 'mode', allowed: [...MODES].join(', ') },
    });
  }

  // Gleiche Strenge wie POST /research (lib/research-validate): eine URL ueber
  // URL_MAX wird abgewiesen, nicht abgeschnitten; Textfelder nur als String.
  const rawUrl = String(req.body?.url || '').trim();
  if (rawUrl && (rawUrl.length > URL_MAX || !normalizeUrl(rawUrl))) {
    return res.status(400).json({ error_code: 'INVALID_URL', params: { max: URL_MAX } });
  }
  const badUrls = urlsInputError(req.body?.urls);
  if (badUrls) return res.status(400).json(badUrls);
  // `https://` ohne Host besteht die Schema-Pruefung, ist aber keine Adresse —
  // dieselbe Strenge wie bei `url`, auch jenseits des Deckels.
  if (normalizeUrls(req.body?.urls, { max: Infinity }).urls.some(u => !normalizeUrl(u.url))) {
    return res.status(400).json({ error_code: 'INVALID_URL', params: { max: URL_MAX } });
  }
  const badText = textFieldError('title', req.body?.title) || textFieldError('body', req.body?.body)
    || textFieldError('source', req.body?.source);
  if (badText) return res.status(400).json(badText);

  const title = cleanStr(req.body?.title, TITLE_MAX);
  const urls = distinctUrls([{ url: rawUrl, label: title || '' }, ...(req.body?.urls || [])]);
  const kind = RESEARCH_KINDS.has(req.body?.kind) ? req.body.kind : (urls.length ? 'link' : 'note');
  const body = cleanStr(req.body?.body, BODY_MAX);
  const source = cleanStr(req.body?.source, SOURCE_MAX);

  const wantsResearch = mode === 'research' || mode === 'both';
  const wantsSource = mode === 'source' || mode === 'both';

  // Ein Fundstueck ohne Titel, Text und Link waere ein leerer Zettel.
  if (wantsResearch && !title && !body && !urls.length) {
    return res.status(400).json({ error_code: 'EMPTY' });
  }

  // Der Quellen-Entwurf traegt dieselben Regeln wie ueber POST /sources: der
  // Client soll nicht ueber diesen Weg an der Feldpruefung vorbeikommen.
  // Ausnahme Kennungen: eine ISBN/DOI mit falscher Form oder ein Werktitel, der
  // nur eine Webadresse ist, faellt WEG statt 400 — die Erweiterung erntet sie
  // aus fremden Metadaten, der User sieht sie vor dem Klick nicht, und ein
  // Fehler nach dem Klick hinterliesse gar nichts (Client-Vertrag: additiv).
  // Die `url` bleibt streng (INVALID_URL oben), sie ist der Kern des Fundes.
  let srcDraft = null;
  if (wantsSource) {
    const rawDraft = {
      csl_type: req.body?.csl_type || 'website',
      title: req.body?.title ?? null,
      // Die Erweiterung zerlegt Namen aus Seiten-Metadaten selbst; eine
      // Organisation darunter wird hier wieder ganz (`{literal}`).
      authors: literalizeCorporatePersons(req.body?.authors ?? []),
      editors: literalizeCorporatePersons(req.body?.editors ?? []),
      container_title: req.body?.container_title ?? null,
      publisher: req.body?.publisher ?? null,
      place: req.body?.place ?? null,
      year: req.body?.year ?? null,
      // Erscheinungsdatum (z.B. aus `article:published_time`); ISO oder TT.MM.JJJJ.
      issued_date: req.body?.issued_date ?? null,
      doi: req.body?.doi ?? null,
      isbn: req.body?.isbn ?? null,
      url: rawUrl || null,
      // Zugriffsdatum ist bei einer Webseite Teil des Belegs — der Client darf
      // es setzen, sonst gilt heute (Server-Zeitzone, wie ueberall sonst).
      accessed_at: req.body?.accessed_at || localIsoDate(),
      note: req.body?.note ?? null,
    };
    const { body: cleaned, dropped } = dropInvalidIdentifiers(rawDraft);
    if (dropped.length) logger.info(`[capture] book=${bookId} unbrauchbar verworfen: ${dropped.join(', ')}`);
    srcDraft = cleaned;
    const bad = validateSourceBody(srcDraft);
    if (bad) return res.status(400).json(bad);
    if (!hasSourceIdentity(srcDraft)) return res.status(400).json({ error_code: 'SOURCE_IDENTITY_REQ' });
  }

  // Nachgesendet aus der Warteschlange der Erweiterung: derselbe Schluessel
  // liefert die erste Antwort. NACH allen Pruefungen (ein 400 belegt den
  // Schluessel nicht), VOR dem Schreiben.
  if (await replayIdempotent(req, res, 'POST /capture', userEmail)) return;

  const out = {
    research_item: null, research_created: false,
    source: null, source_created: false, source_linked: false,
  };

  const linker = createBookLinker(bookId, userEmail);
  // Beides in EINER Transaktion: bei einem Fehler in der zweiten Haelfte darf
  // nicht die erste stehen bleiben — sonst ist genau der Zustand da, den dieser
  // Endpunkt verhindern soll (Quelle ohne Buch, Fund ohne Quelle).
  const run = db.transaction(() => {
    if (wantsResearch) {
      const twinId = _recentTwin(bookId, { kind, title, body, urls });
      if (twinId) {
        out.research_item = emitItem(twinId);
      } else {
        const id = createItem({
          bookId, userEmail, kind, title, body, source, urls,
          tags: req.body?.tags,
        });
        out.research_item = emitItem(id);
        out.research_created = true;
      }
    }

    if (wantsSource) {
      // Eine Quelle pro Dokument, buchuebergreifend: die Bibliothek ist der
      // Ort, an dem dieselbe Literatur EINMAL steht (siehe db/sources.js).
      const existing = rawUrl ? findSourceByUrl(userEmail, rawUrl, bookId) : null;
      if (existing) {
        out.source = existing;
        if (!isSourceLinked(bookId, existing.id)) {
          linker.link(existing.id);
          out.source_linked = true;
        }
      } else {
        const created = createSource(userEmail, srcDraft);
        linker.link(created.id);
        out.source = created;
        out.source_created = true;
        out.source_linked = true;
      }
    }
  });

  try {
    run();
  } catch (e) {
    // Der Entwurf traegt bewusst KEINEN citekey — den Zitierschluessel vergibt
    // der Autor, nicht die Erweiterung —, ein UNIQUE(owner_email, citekey) ist
    // hier also nicht zu erwarten. Faellt er trotzdem, ist 409 dieselbe Antwort
    // wie bei POST /sources und kein 500.
    if (/UNIQUE/i.test(e.message || '')) return res.status(409).json({ error_code: 'CITEKEY_TAKEN' });
    throw e;
  }
  // Nach dem Commit: Marker einer neu zugeordneten Quelle, die schon im Text
  // stehen, in den Fund-Index (lib/source-link.js); die Antwort traegt danach
  // die buch-skopierten Kennzahlen.
  await linker.flush();
  if (out.source_linked) out.source = getSource(out.source.id, bookId);

  logger.info(
    `[capture] mode=${mode} fund=${out.research_created ? 'neu' : (out.research_item ? 'bekannt' : '-')} `
    + `quelle=${out.source_created ? 'neu' : (out.source ? 'bekannt' : '-')} urls=${urls.length}`
  );
  rememberIdempotent(req, 'POST /capture', userEmail, out);
  res.json(out);
});

module.exports = router;
