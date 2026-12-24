'use strict';
// POST /sources/import — BibTeX/RIS in die Bibliothek des Users und ins Buch.
// Ausgelagert aus routes/sources.js (LOC-Cap); dort unter demselben Mount
// frueh eingehaengt. Parser: lib/bib-parse.js (pure, kein Netz, kein KI-Call).

const express = require('express');
const { db, createSource, findImportDuplicate } = require('../db/schema');
const { toIntId } = require('../lib/validate');
const { guardBook, sessionEmail } = require('../lib/acl');
const { BIB_FORMATS, parseBib } = require('../lib/bib-parse');
const { dropInvalidIdentifiers, hasSourceIdentity } = require('../lib/source-validate');
const { createBookLinker } = require('../lib/source-link');
const logger = require('../logger');

const router = express.Router();
// Import-Text ist eine hochgeladene Datei im JSON-Feld — eine Zotero-Bibliothek
// sprengt das CRUD-Limit muehelos. Eigener Parser mit eigenem Limit statt das
// CRUD-Limit fuer alle Routen anzuheben.
const importBody = express.json({ limit: '4mb' });

const IMPORT_MAX_CHARS = 2_000_000;
const IMPORT_MAX_ENTRIES = 500;

// ── Import aus BibTeX/RIS ────────────────────────────────────────────────────
// POST /sources/import  Body: { book_id, format: 'bibtex'|'ris', text }
// Legt je Eintrag eine Quelle im Pool des Users an und ordnet sie dem Buch zu.
// Parser: lib/bib-parse.js (pure, kein Netz, kein KI-Call).
//
// Antwort: { total, imported, skipped, linked, errors: [{ index, error_code }] }
//   total     geparste Eintraege (Grundlage der `index`-Werte in `errors`)
//   imported  neu angelegte Quellen
//   skipped   Eintraege, die es in der Bibliothek schon gibt (Zitierschluessel
//             belegt) — davon `linked` neu diesem Buch zugeordnet
//   errors    Eintraege, die nicht importierbar waren
//
// EIN kaputter Eintrag bricht den Import NICHT ab: ein Fremd-Export ist entweder
// ganz oder gar nicht brauchbar, und ein Abbruch bei Eintrag 37 von 200 hinterlaesst
// einen halb gefuellten Pool, dessen Rest der User nicht nachladen kann, ohne die
// ersten 36 als Duplikate zu riskieren.
//
// Der Zitierschluessel ist in der BIBLIOTHEK eindeutig (UNIQUE(owner_email,
// citekey)), nicht pro Buch. Ein Treffer wird darum nicht dupliziert, sondern —
// falls noch nicht vorhanden — dem Zielbuch zugeordnet: dieselbe .bib zweimal in
// zwei Arbeiten importiert soll in der zweiten Arbeit die Quellen sichtbar machen,
// nicht 200 Zeilen „uebersprungen" melden.
//
// Eintraege OHNE Zitierschluessel (RIS-Exporte haben oft keinen) werden ueber
// Gattung + Titel + Jahr erkannt. Sonst wuerde derselbe Import zweimal
// ausgefuehrt die Bibliothek verdoppeln, und der einzige Weg zurueck waere
// Loeschen von Hand. Zwei Werke gleicher Gattung mit identischem Titel UND
// identischem Jahr in einer Bibliothek sind praktisch immer dasselbe Werk.
//
// Kennungen (ISBN, DOI, Link, Werktitel), die die Feldpruefung nicht besteht,
// fallen still weg (lib/source-validate.js#dropInvalidIdentifiers) — ein
// Fremd-Export mit Platzhalter-ISBN ist trotzdem ein brauchbarer Eintrag.
//
router.post('/import', importBody, async (req, res) => {
  const body = req.body || {};
  const bookId = toIntId(body.book_id);
  if (!bookId) return res.status(400).json({ error_code: 'INVALID_ID' });
  if (!guardBook(req, res, bookId, 'editor')) return;   // antwortet selbst mit 401/403
  const email = sessionEmail(req);

  const format = String(body.format || '').toLowerCase();
  if (!BIB_FORMATS.includes(format)) {
    return res.status(400).json({ error_code: 'IMPORT_FORMAT_INVALID', params: { allowed: BIB_FORMATS.join(', ') } });
  }
  const text = typeof body.text === 'string' ? body.text : '';
  if (!text.trim()) return res.status(400).json({ error_code: 'IMPORT_TEXT_REQUIRED' });
  if (text.length > IMPORT_MAX_CHARS) return res.status(400).json({ error_code: 'IMPORT_TOO_LARGE' });

  // `@string`-Makros koennen sich per `#` exponentiell aufblaehen; der Parser
  // deckelt das und wirft IMPORT_EXPANSION_TOO_LARGE (lib/bib-parse.js#MAX_VALUE_CHARS).
  let parsed;
  try {
    parsed = parseBib(format, text);
  } catch (e) {
    if (e.code !== 'IMPORT_EXPANSION_TOO_LARGE') throw e;
    logger.warn(`[quellen] import format=${format} book=${bookId}: Makro-Expansion zu gross, abgelehnt`);
    return res.status(400).json({ error_code: 'IMPORT_EXPANSION_TOO_LARGE' });
  }
  if (!parsed.length) return res.status(400).json({ error_code: 'IMPORT_EMPTY' });

  const errors = [];
  const entries = parsed.slice(0, IMPORT_MAX_ENTRIES);
  if (parsed.length > entries.length) {
    // Kein stiller Cap: der Rest wird als Fehler-Zeile gemeldet, damit die Karte
    // „Eintrag 500 und folgende nicht importiert" anzeigen kann.
    errors.push({ index: entries.length, error_code: 'IMPORT_TOO_MANY', params: { max: IMPORT_MAX_ENTRIES } });
  }

  let imported = 0, skipped = 0, linked = 0;
  const linker = createBookLinker(bookId, email);
  // Anlegen + Zuordnen als Einheit: sonst bliebe bei einem Fehler dazwischen
  // eine Quelle im Pool, die in keinem Buch liegt.
  const createAndLink = db.transaction((fields) => {
    const created = createSource(email, fields);
    linker.link(created.id);
    return created;
  });

  // `label` macht eine Fehlerzeile in der Datei auffindbar: der laufende Index
  // zaehlt nur die lesbaren Eintraege (@comment/@string zaehlen nicht mit).
  const labelOf = (e) => e?.citekey || e?.title || null;
  entries.forEach((raw, index) => {
    const { body: entry, dropped } = dropInvalidIdentifiers(raw || {});
    try {
      if (!hasSourceIdentity(entry)) { errors.push({ index, label: labelOf(entry), error_code: 'SOURCE_IDENTITY_REQ' }); return; }
      if (dropped.length) logger.info(`[quellen] import eintrag ${index}: unbrauchbar verworfen ${dropped.join(', ')}`);
      const existing = findImportDuplicate(email, entry);
      if (existing) {
        skipped++;
        if (linker.link(existing.id)) linked++;
        return;
      }
      createAndLink(entry);
      imported++;
    } catch (e) {
      // Wettlauf gegen einen parallelen Import derselben Datei: der UNIQUE-Index
      // ist die Wahrheit, die Vorab-Abfrage nur die Abkuerzung. Die Quelle des
      // Gewinners wird dem Zielbuch zugeordnet wie jeder andere Treffer.
      if (/UNIQUE/i.test(e.message || '')) {
        skipped++;
        const winner = entry.citekey ? findImportDuplicate(email, { citekey: entry.citekey }) : null;
        if (winner && linker.link(winner.id)) linked++;
        return;
      }
      logger.warn(`[quellen] import eintrag ${index} fehlgeschlagen: ${e.message}`);
      errors.push({ index, label: labelOf(entry), error_code: 'IMPORT_ENTRY_FAILED' });
    }
  });
  await linker.flush();

  logger.info(
    `[quellen] import format=${format} book=${bookId} eintraege=${parsed.length} `
    + `neu=${imported} vorhanden=${skipped} (davon zugeordnet=${linked}) fehler=${errors.length}`
  );
  res.json({ total: parsed.length, imported, skipped, linked, errors });
});

module.exports = router;
