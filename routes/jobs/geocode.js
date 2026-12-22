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
const express = require('express');
const { db, getBookSettings } = require('../../db/schema');
const {
  makeJobLogger, updateJob, completeJob, failJob, i18nError,
  aiCall, getPrompts, tps,
  createJob, enqueueJob, findActiveJobId, jsonBody,
  jobAbortControllers,
  applyTierAiOverrides,
} = require('./shared');
const { resolveProvider } = require('../../lib/ai');
const { geocodeAnchored } = require('../../lib/geocode');
const { NOW_ISO_SQL } = require('../../db/now');
const { toIntId } = require('../../lib/validate');
const { guardBook, sessionEmail } = require('../../lib/acl');
const { throwIfAborted } = require('../../lib/abort.js');
const { emitBookMeta } = require('../../lib/book-events');

const geocodeRouter = express.Router();
const MAX_ITEMS = 200;
const BOOK_CONTEXT_MAX = 400;
const MAX_HINTS_PER_ITEM = 3;

// KI-Resultat → Map(idStr → { ort, land }). `ort` leer = kein realer Anker (rein
// fiktiv) — bewusst BEHALTEN, damit der Cache (geo_query='') die KI bei einem
// Re-Run nicht erneut nach demselben fiktiven Label fragt; der Geocode-Schritt
// ueberspringt leere Anker. land nur als gueltiger ISO-2-Code.
function _parseResolved(result) {
  const map = new Map();
  const arr = Array.isArray(result?.orte) ? result.orte : [];
  for (const r of arr) {
    if (!r || r.id == null) continue;
    const ort = String(r.ort || '').trim();
    const land = /^[A-Za-z]{2}$/.test(String(r.land || '').trim()) ? String(r.land).trim().toLowerCase() : null;
    map.set(String(r.id), { ort, land });
  }
  return map;
}

// Persistierte Aufloesungen (geo_query/geo_land) der angefragten Orte laden →
// Map(loc_idStr → { ort, land }). Nur Rows mit gesetztem geo_query (NULL = nie
// aufgeloest). `ort` kann '' sein (fiktiv, kein Anker). Per Umbenennung wird der
// Cache im Schreibpfad genullt, daher ist ein Treffer hier fuer das aktuelle
// Label gueltig.
function _loadResolved(locIds, bookId, userEmail) {
  const map = new Map();
  if (!locIds.length || !bookId) return map;
  const emailCond = userEmail ? 'user_email = ?' : 'user_email IS NULL';
  const emailVal = userEmail ? [userEmail] : [];
  const ph = locIds.map(() => '?').join(',');
  const rows = db.prepare(
    `SELECT loc_id, geo_query, geo_land FROM locations
      WHERE book_id = ? AND ${emailCond} AND loc_id IN (${ph}) AND geo_query IS NOT NULL`
  ).all(bookId, ...emailVal, ...locIds);
  for (const r of rows) {
    const land = /^[A-Za-z]{2}$/.test(String(r.geo_land || '').trim()) ? String(r.geo_land).trim().toLowerCase() : null;
    map.set(String(r.loc_id), { ort: String(r.geo_query || ''), land });
  }
  return map;
}

// Frisch aufgeloeste Toponyme zuruckschreiben (Cache fuer den naechsten Lauf).
function _persistResolved(entries, bookId, userEmail) {
  if (!entries.length || !bookId) return;
  const emailCond = userEmail ? 'user_email = ?' : 'user_email IS NULL';
  const emailVal = userEmail ? [userEmail] : [];
  const stmt = db.prepare(
    `UPDATE locations SET geo_query = ?, geo_land = ?
      WHERE book_id = ? AND ${emailCond} AND loc_id = ?`
  );
  db.transaction(() => {
    for (const { id, ort, land } of entries) stmt.run(ort, land || null, bookId, ...emailVal, String(id));
  })();
}

// Gefundene Koordinaten direkt persistieren — der Job ist die SSoT der Verortung,
// NICHT der Client. Analog _persistResolved (gleiches user_email/loc_id-Scope).
// Why: lat/lng nur als Job-Result zurueckzugeben und auf einen Client-Save zu
// vertrauen ist fragil — ein fehlender/fehlgeschlagener Save (ACL: Geocoden
// braucht 'lektor', der Koordinaten-Patch 'editor'; Wegnavigieren bei langem
// Batch) liesse die gefundene Verortung verschwinden, obwohl der teure KI- +
// Geocoder-Lauf schon gelaufen ist. Das Frontend spiegelt die Werte nur.
// Nur auf noch leere Koordinaten: setzt der User waehrend des Laufs einen Pin von
// Hand (Ziehen, Platzieren), gewinnt seine Position. Liefert das Set der loc_ids,
// die tatsaechlich geschrieben wurden.
function _persistCoords(entries, bookId, userEmail) {
  const written = new Set();
  if (!entries.length || !bookId) return written;
  const emailCond = userEmail ? 'user_email = ?' : 'user_email IS NULL';
  const emailVal = userEmail ? [userEmail] : [];
  const stmt = db.prepare(
    `UPDATE locations SET lat = ?, lng = ?, geo_fallback = ?, updated_at = ${NOW_ISO_SQL}
      WHERE book_id = ? AND ${emailCond} AND loc_id = ? AND lat IS NULL AND lng IS NULL`
  );
  db.transaction(() => {
    for (const { id, lat, lng, fallback } of entries) {
      if (stmt.run(lat, lng, fallback || null, bookId, ...emailVal, String(id)).changes) written.add(String(id));
    }
  })();
  return written;
}

// Wohnadressen der mit den Orten verknuepften Figuren → Map(loc_id → [adr]).
// Soft-Hinweis fuers Disambiguieren (z.B. gleichnamige Orte); die KI gewichtet,
// der geografische Anker des Labels selbst hat im Prompt Vorrang.
// Das Frontend identifiziert Orte ueber loc_id (TEXT); location_figures.location_id
// referenziert aber den Integer-PK locations.id → erst loc_id → id mappen.
function _figureHints(locIds, bookId, userEmail) {
  const byLoc = new Map();
  if (!locIds.length || !bookId) return byLoc;
  const emailCond = userEmail ? 'user_email = ?' : 'user_email IS NULL';
  const emailVal = userEmail ? [userEmail] : [];
  const locPlaceholders = locIds.map(() => '?').join(',');
  const locRows = db.prepare(
    `SELECT id, loc_id FROM locations
      WHERE book_id = ? AND ${emailCond} AND loc_id IN (${locPlaceholders})`
  ).all(bookId, ...emailVal, ...locIds);
  if (!locRows.length) return byLoc;
  const pkToLocId = new Map(locRows.map(r => [r.id, r.loc_id]));
  const pks = locRows.map(r => r.id);
  const placeholders = pks.map(() => '?').join(',');
  const rows = db.prepare(
    `SELECT lf.location_id AS lid, f.wohnadresse AS wohn
       FROM location_figures lf JOIN figures f ON f.id = lf.figure_id
      WHERE lf.location_id IN (${placeholders})
        AND f.wohnadresse IS NOT NULL AND TRIM(f.wohnadresse) != ''`
  ).all(...pks);
  for (const r of rows) {
    const locId = pkToLocId.get(r.lid);
    if (!locId) continue;
    if (!byLoc.has(locId)) byLoc.set(locId, []);
    const list = byLoc.get(locId);
    const v = String(r.wohn).trim();
    if (list.length < MAX_HINTS_PER_ITEM && !list.includes(v)) list.push(v);
  }
  return byLoc;
}

// Elternkette je Ort (nächster Elternort zuerst, max. 3 Ebenen) als Kontext fürs
// Disambiguieren — die Hierarchie pflegt der Autor (locations.parent_id).
const MAX_PARENT_DEPTH = 3;
function _parentChains(locIds, bookId, userEmail) {
  const out = new Map();
  if (!locIds.length) return out;
  const get = db.prepare(
    `SELECT p.id, p.name, p.parent_id FROM locations c JOIN locations p ON p.id = c.parent_id
      WHERE c.book_id = ? AND c.user_email IS ? AND c.loc_id = ?`
  );
  const up = db.prepare('SELECT id, name, parent_id FROM locations WHERE id = ?');
  for (const locId of locIds) {
    const chain = [];
    const seen = new Set();
    for (let p = get.get(bookId, userEmail || null, String(locId)); p && chain.length < MAX_PARENT_DEPTH && !seen.has(p.id);
      p = p.parent_id ? up.get(p.parent_id) : null) {
      seen.add(p.id);
      chain.push(p.name);
    }
    if (chain.length) out.set(locId, chain);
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
    const resolved = _loadResolved(items.map(it => it.id), bookId, userEmail);
    const toResolve = items.filter(it => !resolved.has(String(it.id)));

    const tok = { in: 0, out: 0, ms: 0 };
    if (toResolve.length) {
      const hintsByLoc = _figureHints(toResolve.map(it => it.id), bookId, userEmail);
      const parentsByLoc = _parentChains(toResolve.map(it => it.id), bookId, userEmail);
      const { buildSystemGeocodeResolve, buildGeocodeResolvePrompt, SCHEMA_GEOCODE_RESOLVE } = await getPrompts();
      const promptItems = toResolve.map(it => ({
        id: String(it.id),
        name: it.name,
        hints: hintsByLoc.get(it.id) || [],
        within: parentsByLoc.get(it.id) || [],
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
      const fresh = _parseResolved(result);
      const toPersist = [];
      for (const [id, v] of fresh) { resolved.set(id, v); toPersist.push({ id, ort: v.ort, land: v.land }); }
      _persistResolved(toPersist, bookId, userEmail);
    } else {
      logger.info('Alle Labels aus Cache aufgeloest — KI uebersprungen.');
    }

    updateJob(jobId, { statusText: 'job.phase.geocodeLookup', progress: 65 });
    const signal = jobAbortControllers.get(jobId)?.signal;
    // Identische (Toponym + effektive Region) nur EINMAL geocodieren — viele Szenen
    // teilen sich denselben realen Ort. Spart externe Calls (auf Public-Nominatim
    // je ≥1.1 s serialisiert).
    const lookupCache = new Map();
    const center = _regionCenter(bookId, userEmail, region);
    const results = [];
    for (const it of items) {
      const r = resolved.get(String(it.id));
      // Kein Eintrag oder leerer Anker (rein fiktiv) → unverortet, kein Geocoder-Call.
      if (!r || !r.ort) { results.push({ id: it.id, lat: null, lng: null }); continue; }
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
        ? { id: it.id, lat: c.lat, lng: c.lng, displayName: c.displayName, ort: r.ort, land: r.land || null, fallback: c.fallback }
        : { id: it.id, lat: null, lng: null, ort: r.ort, land: r.land || null });
    }

    // Treffer serverseitig persistieren (SSoT) — Frontend spiegelt nur noch. Ein
    // inzwischen von Hand gesetzter Ort bleibt unangetastet; sein Treffer geht als
    // `skipped` zurück, damit der Browser ihn nicht über die Hand-Position legt.
    const written = _persistCoords(
      results.filter(r => r.lat != null && r.lng != null),
      bookId, userEmail,
    );
    for (const r of results) {
      if (r.lat != null && !written.has(String(r.id))) r.skipped = true;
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
  // id ist die loc_id (TEXT, vom Frontend als o.id geliefert), KEIN Integer-PK.
  const items = (Array.isArray(req.body?.items) ? req.body.items : [])
    .map(it => ({ id: String(it?.id ?? '').trim(), name: String(it?.name || '').trim() }))
    .filter(it => it.id && it.name)
    .slice(0, MAX_ITEMS);
  if (!items.length) return res.status(400).json({ error_code: 'ITEMS_REQUIRED' });
  if (!guardBook(req, res, book_id, 'lektor')) return;
  const userEmail = sessionEmail(req);
  const entityKey = `${book_id}|${items.map(i => i.id).sort().join(',')}`;
  const existing = findActiveJobId('geocode-resolve', entityKey, userEmail);
  if (existing) return res.json({ jobId: existing, existing: true });
  const jobId = createJob('geocode-resolve', book_id, userEmail,
    'job.label.geocodeResolve', { count: items.length }, entityKey);
  enqueueJob(jobId, () => runGeocodeResolveJob(jobId, items, book_id, userEmail));
  res.json({ jobId });
});

module.exports = { geocodeRouter, runGeocodeResolveJob, _persistCoords };
