'use strict';
// Geocode-Resolve-Job (KI-first): normalisiert beschreibende/fiktive Schauplatz-
// Labels der Orte-Karte auf eine praezise reale Anfrage (Toponym + Laendercode)
// und geocodet diese. Laeuft VOR dem externen Geocoder, weil dieser auf rohe
// Labels («Badi Olten») oft Fehltreffer liefert. Rein rueckwaertsgewandt (liest
// bestehende Ortslabels, kein Buchtext-Generieren). KI-Call laeuft als Job →
// Token-/Statistik-Tracking via aiCall.
//
// Kontext fuers Disambiguieren (alles optional): Buch-Land (schauplatz_land),
// Buch-Kontext-Freitext (buch_kontext) und die Wohnadressen der mit dem Ort
// verknuepften Figuren (location_figures → figures.wohnadresse).
//
// Adressiert wird durchgehend die ZEILE (locations.id, `row`): eine Komplettanalyse
// vergibt die loc_ids neu, auch waehrend dieser Job wartet oder laeuft. Die loc_id der
// Anfrage dient nur noch als Echo im Ergebnis.
const express = require('express');
const { db, getBookSettings } = require('../../db/schema');
const {
  makeJobLogger, updateJob, completeJob, failJob, i18nError,
  aiCall, getPrompts, tps,
  createJob, enqueueJob, findActiveJobId, jsonBody,
  applyTierAiOverrides, jobAbortSignal } = require('./shared');
const { resolveProvider } = require('../../lib/ai');
const { geocodeAnchored } = require('../../lib/geocode');
const { NOW_ISO_SQL } = require('../../db/now');
const { toIntId, qMarks } = require('../../lib/validate');
const { guardBook, sessionEmail } = require('../../lib/acl');
const { parseRowId } = require('../expect-row');
const { throwIfAborted } = require('../../lib/abort.js');
const { emitBookMeta } = require('../../lib/book-events');

const geocodeRouter = express.Router();
const MAX_ITEMS = 200;
const BOOK_CONTEXT_MAX = 400;
const MAX_HINTS_PER_ITEM = 3;

// Angefragte Orte → [{ id, row, name }] der vorhandenen Zeilen des Buchs. Mit `row_id`
// gilt die Zeile, sonst die loc_id (Stand beim Eingang der Anfrage). Der Name kommt aus
// der DB: er passt dann immer zur Zeile, auch wenn der Katalog des Browsers alt ist.
function _resolveRows(items, bookId, userEmail) {
  const cols = 'SELECT id, name FROM locations WHERE book_id = ? AND user_email IS ?';
  const byRow = db.prepare(`${cols} AND id = ?`);
  const byLoc = db.prepare(`${cols} AND loc_id = ?`);
  const out = new Map();
  for (const it of items) {
    const r = it.rowId ? byRow.get(bookId, userEmail || null, it.rowId) : byLoc.get(bookId, userEmail || null, it.id);
    if (r && !out.has(r.id)) out.set(r.id, { id: it.id, row: r.id, name: r.name });
  }
  return [...out.values()];
}

// KI-Resultat → Map(row → { ort, land }), nur fuer die gefragten Zeilen (`rows`: Set).
// `ort` leer = kein realer Anker (rein fiktiv) — bewusst BEHALTEN, damit der Cache
// (geo_query='') die KI bei einem Re-Run nicht erneut nach demselben fiktiven Label
// fragt; der Geocode-Schritt ueberspringt leere Anker. land nur als gueltiger ISO-2-Code.
const _iso2 = (v) => (/^[A-Za-z]{2}$/.test(String(v || '').trim()) ? String(v).trim().toLowerCase() : null);
function _parseResolved(result, rows) {
  const map = new Map();
  for (const r of Array.isArray(result?.orte) ? result.orte : []) {
    const row = Number(r?.id);
    if (rows.has(row)) map.set(row, { ort: String(r.ort || '').trim(), land: _iso2(r.land) });
  }
  return map;
}

// Persistierte Aufloesungen (geo_query/geo_land) → Map(row → { ort, land }). Nur Rows
// mit gesetztem geo_query (NULL = nie aufgeloest). `ort` kann '' sein (fiktiv, kein
// Anker). Per Umbenennung wird der Cache im Schreibpfad genullt, daher ist ein Treffer
// hier fuer das aktuelle Label gueltig.
function _loadResolved(rows) {
  const map = new Map();
  if (!rows.length) return map;
  for (const r of db.prepare(
    `SELECT id, geo_query, geo_land FROM locations WHERE id IN (${qMarks(rows)}) AND geo_query IS NOT NULL`
  ).all(...rows)) map.set(r.id, { ort: String(r.geo_query || ''), land: _iso2(r.geo_land) });
  return map;
}

// Frisch aufgeloeste Toponyme (Map wie oben) zurueckschreiben — Cache des naechsten Laufs.
function _persistResolved(fresh) {
  const stmt = db.prepare('UPDATE locations SET geo_query = ?, geo_land = ? WHERE id = ?');
  db.transaction(() => { for (const [row, { ort, land }] of fresh) stmt.run(ort, land, row); })();
}

// Gefundene Koordinaten direkt persistieren — der Job ist die SSoT der Verortung,
// NICHT der Client.
// Why: lat/lng nur als Job-Result zurueckzugeben und auf einen Client-Save zu
// vertrauen ist fragil — ein fehlender/fehlgeschlagener Save (ACL: Geocoden
// braucht 'lektor', der Koordinaten-Patch 'editor'; Wegnavigieren bei langem
// Batch) liesse die gefundene Verortung verschwinden, obwohl der teure KI- +
// Geocoder-Lauf schon gelaufen ist. Das Frontend spiegelt die Werte nur.
// Nur auf noch leere Koordinaten: setzt der User waehrend des Laufs einen Pin von
// Hand (Ziehen, Platzieren), gewinnt seine Position. Liefert das Set der Zeilen,
// die tatsaechlich geschrieben wurden (ein inzwischen geloeschter Ort fehlt darin).
function _persistCoords(entries, bookId, userEmail) {
  const written = new Set();
  if (!entries.length || !bookId) return written;
  const stmt = db.prepare(
    `UPDATE locations SET lat = ?, lng = ?, geo_fallback = ?, updated_at = ${NOW_ISO_SQL}
      WHERE book_id = ? AND user_email IS ? AND id = ? AND lat IS NULL AND lng IS NULL`
  );
  db.transaction(() => {
    for (const { row_id, lat, lng, fallback } of entries) {
      if (stmt.run(lat, lng, fallback || null, bookId, userEmail || null, row_id).changes) written.add(row_id);
    }
  })();
  return written;
}

// Wohnadressen der mit den Orten verknuepften Figuren → Map(row → [adr]).
// Soft-Hinweis fuers Disambiguieren (z.B. gleichnamige Orte); die KI gewichtet,
// der geografische Anker des Labels selbst hat im Prompt Vorrang.
function _figureHints(rows) {
  const out = new Map();
  if (!rows.length) return out;
  for (const r of db.prepare(
    `SELECT lf.location_id AS row, f.wohnadresse AS wohn
       FROM location_figures lf JOIN figures f ON f.id = lf.figure_id
      WHERE lf.location_id IN (${qMarks(rows)})
        AND f.wohnadresse IS NOT NULL AND TRIM(f.wohnadresse) != ''`
  ).all(...rows)) {
    if (!out.has(r.row)) out.set(r.row, []);
    const list = out.get(r.row);
    const v = String(r.wohn).trim();
    if (list.length < MAX_HINTS_PER_ITEM && !list.includes(v)) list.push(v);
  }
  return out;
}

// Elternkette je Ort (nächster Elternort zuerst, max. 3 Ebenen) als Kontext fürs
// Disambiguieren — die Hierarchie steht in locations.parent_id.
const MAX_PARENT_DEPTH = 3;
function _parentChains(rows) {
  const out = new Map();
  const up = db.prepare('SELECT p.id, p.name FROM locations c JOIN locations p ON p.id = c.parent_id WHERE c.id = ?');
  for (const row of rows) {
    const chain = [];
    const seen = new Set([row]);
    for (let p = up.get(row); p && chain.length < MAX_PARENT_DEPTH && !seen.has(p.id); p = up.get(p.id)) {
      seen.add(p.id);
      chain.push(p.name);
    }
    if (chain.length) out.set(row, chain);
  }
  return out;
}

// Schwerpunkt der Buch-Region: Median der schon verorteten Orte im Buch-Land.
// Bias fuer den Geocoder — ein mehrdeutiger Name («Engelberg», «Schafmatt»)
// landet so beim gleichnamigen Ort in der Gegend des Buchs statt beim
// bekanntesten. Median statt Mittel: ein paar Orte am anderen Landesende ziehen
// ihn nicht weg. Erst ab MIN_BIAS_POINTS, sonst ist der «Schwerpunkt» Zufall.
const MIN_BIAS_POINTS = 5;
function _regionCenter(bookId, userEmail, region) {
  if (!bookId || !region) return null;
  const rows = db.prepare(
    `SELECT lat, lng FROM locations
      WHERE book_id = ? AND user_email IS ? AND lat IS NOT NULL AND lng IS NOT NULL
        AND LOWER(COALESCE(geo_land, land, '')) = ?`
  ).all(bookId, userEmail || null, region.toLowerCase());
  if (rows.length < MIN_BIAS_POINTS) return null;
  const med = (arr) => { const s = arr.slice().sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
  return { lat: med(rows.map(r => r.lat)), lng: med(rows.map(r => r.lng)) };
}

// items: [{ id, row, name }] aus _resolveRows.
async function runGeocodeResolveJob(jobId, items, bookId, userEmail) {
  const logger = makeJobLogger(jobId);
  // Stufe «leicht» (shared/model-tier.js) — vor chunkLimitsFor, die liest das Bag-Modell.
  applyTierAiOverrides(jobId, 'geocode-resolve', resolveProvider({ userEmail }), logger);
  try {
    logger.info(`Geocode-Resolve: ${items.length} Label(s)`);
    updateJob(jobId, { statusText: 'job.phase.geocodeResolving', progress: 10 });
    const settings = bookId ? getBookSettings(bookId, userEmail) : null;
    const language = settings?.language || 'de';
    const region = settings?.schauplatz_land || null;
    const bookContext = (settings?.buch_kontext || '').trim().slice(0, BOOK_CONTEXT_MAX) || null;

    // Schon aufgeloeste Labels aus dem Cache nehmen; nur die offenen an die KI.
    const resolved = _loadResolved(items.map(it => it.row));
    const toResolve = items.filter(it => !resolved.has(it.row));

    const tok = { in: 0, out: 0, ms: 0 };
    if (toResolve.length) {
      const rows = toResolve.map(it => it.row);
      const hintsByRow = _figureHints(rows);
      const parentsByRow = _parentChains(rows);
      const { buildSystemGeocodeResolve, buildGeocodeResolvePrompt, SCHEMA_GEOCODE_RESOLVE } = await getPrompts();
      const promptItems = toResolve.map(it => ({
        id: String(it.row),
        name: it.name,
        hints: hintsByRow.get(it.row) || [],
        within: parentsByRow.get(it.row) || [],
      }));
      // Output skaliert mit der Label-Anzahl: pro Label ein { id, ort, land }-Objekt
      // (~30 Output-Tokens). Statischer Cap truncated sonst grosse Batches still.
      const maxOut = 800 + promptItems.length * 60;
      const expectedChars = Math.max(1200, promptItems.length * 70);
      const result = await aiCall(jobId, tok,
        buildGeocodeResolvePrompt(promptItems, { region, bookContext }),
        buildSystemGeocodeResolve(),
        10, 60, expectedChars, 0.3, maxOut, undefined, SCHEMA_GEOCODE_RESOLVE,
      );
      if (!Array.isArray(result?.orte)) throw i18nError('job.error.geocodeOrteMissing');
      const fresh = _parseResolved(result, new Set(rows));
      for (const [row, v] of fresh) resolved.set(row, v);
      _persistResolved(fresh);
    } else {
      logger.info('Alle Labels aus Cache aufgeloest — KI uebersprungen.');
    }

    updateJob(jobId, { statusText: 'job.phase.geocodeLookup', progress: 65 });
    const signal = jobAbortSignal(jobId);
    // Identische (Toponym + effektive Region) nur EINMAL geocodieren — viele Szenen
    // teilen sich denselben realen Ort. Spart externe Calls (auf Public-Nominatim
    // je ≥1.1 s serialisiert).
    const lookupCache = new Map();
    const center = _regionCenter(bookId, userEmail, region);
    const results = [];
    for (const it of items) {
      const r = resolved.get(it.row);
      const ref = { id: it.id, row_id: it.row };
      // Kein Eintrag oder leerer Anker (rein fiktiv) → unverortet, kein Geocoder-Call.
      if (!r || !r.ort) { results.push({ ...ref, lat: null, lng: null }); continue; }
      const effRegion = r.land || region;
      const key = `${r.ort} ${effRegion || ''}`;
      if (!lookupCache.has(key)) {
        // Abbruch (User-Cancel) nicht bis zum letzten Label durchlaufen.
        throwIfAborted(signal);
        // Bias nur fuer Orte im Buch-Land — «Paris» soll nicht an den Pariser
        // Ort gezogen werden, der Olten am naechsten liegt.
        const bias = center && String(effRegion).toLowerCase() === region.toLowerCase() ? center : null;
        const cands = await geocodeAnchored(r.ort, { lang: language, region: effRegion, bias });
        const c = cands[0];
        lookupCache.set(key, c ? { lat: c.lat, lng: c.lng, displayName: c.displayName, fallback: c.fallback || null } : null);
      }
      const c = lookupCache.get(key);
      results.push(c
        ? { ...ref, lat: c.lat, lng: c.lng, displayName: c.displayName, ort: r.ort, land: r.land || null, fallback: c.fallback }
        : { ...ref, lat: null, lng: null, ort: r.ort, land: r.land || null });
    }

    // Treffer serverseitig persistieren (SSoT) — Frontend spiegelt nur noch. Ein
    // inzwischen von Hand gesetzter Ort bleibt unangetastet (ebenso ein gelöschter);
    // sein Treffer geht als
    // `skipped` zurück, damit der Browser ihn nicht über die Hand-Position legt.
    const written = _persistCoords(
      results.filter(r => r.lat != null && r.lng != null),
      bookId, userEmail,
    );
    for (const r of results) {
      if (r.lat != null && !written.has(r.row_id)) r.skipped = true;
    }
    if (written.size) emitBookMeta(bookId, 'orte');

    const hits = written.size;
    const cached = items.length - toResolve.length;
    completeJob(jobId, { results, tokensIn: tok.in, tokensOut: tok.out },
      tps(tok), `${hits}/${items.length} verortet${cached ? `, ${cached} aus Cache` : ''}`);
  } catch (e) {
    if (e.name !== 'AbortError') logger.error(`Geocode-Resolve Fehler: ${e.message}`, { stack: e.stack });
    failJob(jobId, e);
  }
}

geocodeRouter.post('/geocode-resolve', jsonBody, (req, res) => {
  const book_id = toIntId(req.body?.book_id);
  if (!book_id) return res.status(400).json({ error_code: 'BOOK_ID_REQUIRED' });
  // id ist die loc_id (TEXT, vom Frontend als o.id geliefert), row_id die Zeile dazu.
  const asked = (Array.isArray(req.body?.items) ? req.body.items : [])
    .map(it => ({ id: String(it?.id ?? '').trim(), name: String(it?.name || '').trim(), rowId: parseRowId(it?.row_id) }))
    .filter(it => it.id && it.name)
    .slice(0, MAX_ITEMS);
  if (!asked.length) return res.status(400).json({ error_code: 'ITEMS_REQUIRED' });
  if (asked.some(it => Number.isNaN(it.rowId))) return res.status(400).json({ error_code: 'INVALID_VALUE', params: { field: 'row_id' } });
  if (!guardBook(req, res, book_id, 'lektor')) return;
  const userEmail = sessionEmail(req);
  // Jetzt auflösen, nicht erst im Job: der kann hinter einer Analyse in der Queue warten.
  const items = _resolveRows(asked, book_id, userEmail);
  if (!items.length) return res.status(404).json({ error_code: 'NOT_FOUND' });
  const entityKey = `${book_id}|${items.map(i => i.row).sort((a, b) => a - b).join(',')}`;
  const existing = findActiveJobId('geocode-resolve', entityKey, userEmail);
  if (existing) return res.json({ jobId: existing, existing: true });
  const jobId = createJob('geocode-resolve', book_id, userEmail,
    'job.label.geocodeResolve', { count: items.length }, entityKey);
  enqueueJob(jobId, () => runGeocodeResolveJob(jobId, items, book_id, userEmail));
  res.json({ jobId });
});

module.exports = { geocodeRouter, runGeocodeResolveJob, _persistCoords };
