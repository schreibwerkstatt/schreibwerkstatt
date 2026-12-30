// Konsolidierter Zeitstrahl eines Buchs: GET /figures/zeitstrahl/:book_id,
// Pflege eines Ereignisses: PATCH /figures/zeitstrahl/:book_id/:event_id.
//
// Eigenes Modul, weil der Zeitstrahl kein Figuren-Thema ist — er liest
// `zeitstrahl_events` (+ die drei Bruecken-Tabellen) und leitet daraus die
// Buch-Chronologie ab; mit `figures` teilt er nur den Router-Prefix und dessen
// ACL-Guard. Registriert wird er wie die History-Submodule ueber `register(router)`
// vom Facade-Router (../figures.js) — auf DEMSELBEN Router, damit `router.param`
// (ACL + Log-Kontext) und die Reihenfolge vor `/:book_id` erhalten bleiben.
const { getBookSettings } = require('../../db/schema');
const { listZeitstrahlEvents, listZeitstrahlEventRefs } = require('../../db/zeitstrahl');
const { getOrder } = require('../../db/book-order');
const { sessionEmail } = require('../../lib/acl');
const {
  validateEventPatch, patchZeitstrahlEvent, resetZeitstrahlEvent, deleteZeitstrahlEvent,
} = require('../../db/zeitstrahl-patch');
const { fillLazyDatum, resolveAgeLabels, computeChronology, readingOrdinalMap } = require('../../lib/zeitstrahl-read');
const { birthYearsForBook } = require('../../lib/figure-years');
const { eventModel } = require('../../lib/esm-bridge');
const { toIntId } = require('../../lib/validate');
const express = require('express');
const logger = require('../../logger');

// Lese-Aufbereitung (Lazy-Parse, Altersangaben, Chronologie): lib/zeitstrahl-read.js.
// Die Chronologie hat zwei Lesarten — nur sicher datierte Ereignisse und inklusive
// geschätzter («ca.», aus dem Alter abgeleitet); die Karte schaltet zwischen beiden.
// Die Lese-Reihenfolge der Kapitel kommt aus dem gespeicherten book_order-Baum
// (getOrder, reiner Lesezugriff — ein GET schreibt keinen Baum).

function register(router) {
  router.get('/zeitstrahl/:book_id', (req, res) => {
    const bookId = req.bookId;
    const userEmail = sessionEmail(req);
    const rows = listZeitstrahlEvents(bookId, userEmail);
    if (!rows.length) return res.json({ ereignisse: null });

    fillLazyDatum(rows);

    const { chRows, pgRows, fgRows } = listZeitstrahlEventRefs(rows.map(r => r.id));

    const chByEvt = new Map();
    for (const r of chRows) {
      if (!chByEvt.has(r.event_id)) chByEvt.set(r.event_id, { kapitel: [], chapter_ids: [] });
      // Name und ID immer als Paar (kapitel[i] ↔ chapter_ids[i]), nie je Liste
      // gefiltert — sonst rutscht ein Verweis auf die ID des Nachbarn.
      if (!r.chapter_name) continue;
      const b = chByEvt.get(r.event_id);
      b.kapitel.push(r.chapter_name);
      b.chapter_ids.push(r.chapter_id);
    }
    const pgByEvt = new Map();
    for (const r of pgRows) {
      if (!pgByEvt.has(r.event_id)) pgByEvt.set(r.event_id, { seiten: [], page_ids: [] });
      if (!r.page_name) continue;
      const b = pgByEvt.get(r.event_id);
      b.seiten.push(r.page_name);
      b.page_ids.push(r.page_id);
    }
    const fgByEvt = new Map();
    for (const r of fgRows) {
      if (!fgByEvt.has(r.event_id)) fgByEvt.set(r.event_id, []);
      if (!r.name) continue;
      const out = { name: r.name };
      if (r.fig_id) out.id = r.fig_id;
      if (r.typ) out.typ = r.typ;
      // Nur für die Altersauflösung (resolveAgeLabels), nicht in der Antwort.
      Object.defineProperty(out, 'rowId', { value: r.fig_row_id ?? null, enumerable: false });
      Object.defineProperty(out, 'kurzname', { value: r.kurzname || null, enumerable: false });
      fgByEvt.get(r.event_id).push(out);
    }

    const ereignisse = rows.map(r => ({
      id:               r.id,
      datum:            r.datum,
      datum_label:      r.datum_label || r.datum || '',
      datum_year:       r.datum_year,
      datum_month:      r.datum_month,
      datum_day:        r.datum_day,
      datum_ende_year:  r.datum_ende_year,
      datum_ende_month: r.datum_ende_month,
      datum_ende_day:   r.datum_ende_day,
      story_tag:        r.story_tag,
      datum_unsicher:   !!r.datum_unsicher,
      ereignis:         r.ereignis,
      typ:              r.typ || 'persoenlich',
      subtyp:           r.subtyp || 'sonstiges',
      bedeutung:        r.bedeutung || '',
      storyline_id:     r.storyline_id,
      manually_edited:  !!r.manually_edited,
      manual_fields:    r.manual_fields,
      sort_order:       r.sort_order ?? 0,
      kapitel:          chByEvt.get(r.id)?.kapitel     || [],
      chapter_ids:      chByEvt.get(r.id)?.chapter_ids || [],
      seiten:           pgByEvt.get(r.id)?.seiten      || [],
      page_ids:         pgByEvt.get(r.id)?.page_ids    || [],
      figuren:          fgByEvt.get(r.id) || [],
    }));

    // Altersangaben («mit 13») → geschätztes Jahr über das Geburtsjahr der Figur.
    if (ereignisse.some(e => e.datum_year == null && e.story_tag == null && e.datum_label)) {
      resolveAgeLabels(ereignisse, birthYearsForBook(bookId, userEmail));
    }
    for (const e of ereignisse) e.datum_unsicher = !!e.datum_unsicher;

    // Jahres-Anzeige nur bei Romanen mit "echter Zeitlinie" (book_settings.zeitlinie_real).
    const { zeitlinie_real } = getBookSettings(bookId, userEmail);
    let chronology = null, chronologyEstimated = null;
    if (zeitlinie_real) {
      const ordinal = readingOrdinalMap(getOrder(bookId)?.tree);
      chronology = computeChronology(ereignisse, ordinal);
      chronologyEstimated = computeChronology(ereignisse, ordinal, { includeEstimated: true });
    }
    res.json({ ereignisse, chronology, chronologyEstimated });
  });

  // Einzelnes Ereignis pflegen (Ereignisse-Karte, «Bearbeiten»). Nur die
  // übergebenen Felder; geänderte landen in manual_fields — die Komplettanalyse
  // lässt genau diese stehen. Schreibkern + Validierung: db/zeitstrahl-patch.js.
  router.patch('/zeitstrahl/:book_id/:event_id', express.json(), async (req, res) => {
    const eventId = toIntId(req.params.event_id);
    if (!eventId) return res.status(400).json({ error_code: 'INVALID_ID' });
    const { fields, error } = validateEventPatch(req.body);
    if (error) return res.status(400).json(error);
    const { eventGroupKey } = await eventModel();
    const r = patchZeitstrahlEvent(req.bookId, sessionEmail(req), eventId, fields, eventGroupKey);
    if (!r) return res.status(404).json({ error_code: 'NOT_FOUND' });
    logger.info(r.changed.length
      ? `Zeitstrahl-Ereignis bearbeitet: event=${eventId}, Felder ${r.changed.join(',')}.`
      : `Zeitstrahl-Ereignis gespeichert ohne Änderung: event=${eventId}.`);
    res.json({ ok: true, changed: r.changed });
  });

  // Bearbeitung verwerfen: die Zeile gehört wieder der Komplettanalyse — der
  // nächste Lauf ersetzt sie durch seinen Stand oder lässt sie weg, wenn die
  // Stelle nicht mehr im Text steht. Nur für vom Autor bearbeitete Ereignisse.
  router.post('/zeitstrahl/:book_id/:event_id/reset', (req, res) => {
    const eventId = toIntId(req.params.event_id);
    if (!eventId) return res.status(400).json({ error_code: 'INVALID_ID' });
    const r = resetZeitstrahlEvent(req.bookId, sessionEmail(req), eventId);
    if (r === 'not_found') return res.status(404).json({ error_code: 'NOT_FOUND' });
    if (r === 'not_manual') return res.status(409).json({ error_code: 'EVENT_NOT_MANUAL' });
    logger.info(`Zeitstrahl-Ereignis zurückgesetzt (wieder KI-verwaltet): event=${eventId}.`);
    res.json({ ok: true });
  });

  // Vom Autor bearbeitetes Ereignis löschen. KI-Ereignisse nicht: die nächste
  // Analyse legte sie wieder an — dort hilft nur der Text.
  router.delete('/zeitstrahl/:book_id/:event_id', (req, res) => {
    const eventId = toIntId(req.params.event_id);
    if (!eventId) return res.status(400).json({ error_code: 'INVALID_ID' });
    const r = deleteZeitstrahlEvent(req.bookId, sessionEmail(req), eventId);
    if (r === 'not_found') return res.status(404).json({ error_code: 'NOT_FOUND' });
    if (r === 'not_manual') return res.status(409).json({ error_code: 'EVENT_NOT_MANUAL' });
    logger.info(`Zeitstrahl-Ereignis gelöscht: event=${eventId}.`);
    res.json({ ok: true });
  });
}

module.exports = { register };
