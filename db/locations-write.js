'use strict';
// Orte: Match-Planung, Schreibpfad (`locations` + Bruecke
// `location_chapters`), Koordinaten-Patch und der Kapitel-Lesepfad.
//
// `planOrteMatch` ist bewusst NUR LESEND und die SSoT beider Seiten:
// `saveOrteToDb` ruft sie selbst, und der Job ruft sie VOR dem Speichern, um die
// unsicheren Paare vom KI-Judge beurteilen zu lassen — eine DB-Schreibfunktion
// darf keinen KI-Call machen. Ohne diese gemeinsame Funktion gaebe es zwei
// Matcher, die auseinanderdriften.

const { db } = require('./connection');
// Prepared Statements dieses Moduls sitzen auf migrierten Spalten — die
// Migrationen muessen vor dem Anlegen gelaufen sein.
require('./migrations');
// TEXT-fig_id → INTEGER figures.id: der Lookup liegt bei den Figuren
// (db/figures/refs.js), nicht als eigene Kopie hier.
const { figIdMaps } = require('./figures/refs');
const { NOW_ISO_SQL } = require('./now');
const { toRefString: _toRefString, chapterNameMap, onlyInChapters, resolveFirstMentionPageId, chapterIdByName } = require('./write-helpers');
const logger = require('../logger');
const { matchLocations, normLocName, locationHintKey } = require('../lib/entity-match');
const { manualFieldSet } = require('./location-fields');
const { listLocationAliasesByLocation, foldIncomingAliases } = require('./location-aliases');
const { numOrNull, landCode } = require('../lib/coerce');
const { nameKey } = require('../public/js/shared/fold-sharp-s.js');

// Geo-Koordinate als Number normalisieren. Fremd-Input (Nominatim / Marker-Drag)
// → null bei NaN/leer. Breite wird geklemmt, Länge auf [-180, 180) umgerechnet:
// Leaflet liefert auf den Welt-Kopien jenseits der Datumsgrenze Werte wie 190,
// die denselben Punkt meinen wie -170 — Klemmen setzte ihn auf 180.
function _lat(v) {
  const n = numOrNull(v);
  return n == null ? null : Math.max(-90, Math.min(90, n));
}
function _lng(v) {
  const n = numOrNull(v);
  if (n == null) return null;
  if (n >= -180 && n < 180) return n;
  return ((n + 180) % 360 + 360) % 360 - 180;
}

const _insLocation = db.prepare(`
  INSERT INTO locations (book_id, loc_id, name, typ, beschreibung, erste_erwaehnung, erste_erwaehnung_page_id, stimmung,
    land, lat, lng, sort_order, user_email, ki_name, stale, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ${NOW_ISO_SQL})`);
const _setKi = db.prepare('UPDATE locations SET ki_typ = ?, ki_beschreibung = ?, ki_stimmung = ?, ki_land = ? WHERE id = ?');
// Upsert statt INSERT: dasselbe Kapitel kann im kapitel-Array doppelt stehen (KI-
// Konsolidierung, Namensvariante desselben Kapitels mit ##-Präfix) — ein zweiter
// INSERT liefe in PRIMARY KEY (location_id, chapter_id) und bräche die ganze
// Orte-Transaktion samt Job ab. Die höhere Häufigkeit gewinnt.
const _insLocationChapter = db.prepare(`INSERT INTO location_chapters (location_id, chapter_id, haeufigkeit) VALUES (?, ?, ?)
  ON CONFLICT(location_id, chapter_id) DO UPDATE SET haeufigkeit = MAX(COALESCE(haeufigkeit, 0), excluded.haeufigkeit)`);

/** Ort anlegen → locations.id. Gemeinsam für Katalog-Speichern und Delta-Lauf; die
 *  Transaktion öffnet der Aufrufer. `kiName`: Name laut Analyse (planOrteMatch). */
function insertLocation(bookId, userEmail, o, { locId, land, lat = null, lng = null, erstePageId, sortOrder, kiName = null }) {
  return Number(_insLocation.run(bookId, locId, o.name, o.typ || null, o.beschreibung || null, o.erste_erwaehnung || null,
    erstePageId, o.stimmung || null, land, lat, lng, sortOrder, userEmail || null, kiName).lastInsertRowid);
}

/** Letzter Analysewert je Stammdatenfeld (Quelle für «Analyse-Werte übernehmen»). */
function setLocationKi(id, o, land) {
  _setKi.run(o.typ || null, o.beschreibung || null, o.stimmung || null, land, id);
}

function linkLocationChapter(id, chapterId, haeufigkeit = 1) {
  _insLocationChapter.run(id, chapterId, haeufigkeit);
}

// Match-Planung Orte (NUR LESEND) — SSoT fuer beide Seiten: `saveOrteToDb` ruft sie
// selbst, und der Job ruft sie VOR dem Speichern, um die unsicheren Paare vom
// KI-Judge beurteilen zu lassen (eine DB-Schreibfunktion darf keinen KI-Call machen).
// Ohne diese gemeinsame Funktion gaebe es zwei Matcher, die auseinanderdriften.
// Gibt { matchOf: Map(incomingIndex → locations.id), unsure: [...], existing: [...] }.
function planOrteMatch(bookId, orte, userEmail, chNameToId = null, hint = null) {
  const emailCond = userEmail ? 'user_email = ?' : 'user_email IS NULL';
  const emailVal = userEmail ? [userEmail] : [];
  if (chNameToId == null) {
    const rows = db.prepare('SELECT chapter_id, chapter_name FROM chapters WHERE book_id = ?').all(bookId);
    chNameToId = chapterNameMap(rows);
  }
  // Gematcht wird gegen den Namen, den die Analyse zuletzt geliefert hat (`ki_name`):
  // hat der Autor einen Ort umbenannt, liefert der naechste Lauf weiter den Textnamen,
  // und der Ort soll gefunden statt als verschwunden markiert werden. Manuell
  // angelegte Orte haben keinen ki_name und matchen ueber ihren eigenen Namen.
  const existing = db.prepare(
    `SELECT id, loc_id, COALESCE(ki_name, name) AS name, typ, lat, lng, land FROM locations WHERE book_id = ? AND ${emailCond}`
  ).all(bookId, ...emailVal);
  // Indizien (lib/entity-match.js#locationEvidence): gemeinsames Kapitel und gemeinsame
  // Figur unterscheiden zwei aehnlich benannte Orte deutlich besser als der Name allein.
  const chapRows = db.prepare(`
    SELECT lc.location_id AS lid, lc.chapter_id AS cid
    FROM location_chapters lc JOIN locations l ON l.id = lc.location_id
    WHERE l.book_id = ? AND l.${emailCond}`).all(bookId, ...emailVal);
  const figRows = db.prepare(`
    SELECT lf.location_id AS lid, lf.figure_id AS fid
    FROM location_figures lf JOIN locations l ON l.id = lf.location_id
    WHERE l.book_id = ? AND l.${emailCond}`).all(bookId, ...emailVal);
  const byLoc = new Map();
  const bucket = (lid) => {
    if (!byLoc.has(lid)) byLoc.set(lid, { chapters: [], figures: [] });
    return byLoc.get(lid);
  };
  for (const r of chapRows) bucket(r.lid).chapters.push(r.cid);
  for (const r of figRows) bucket(r.lid).figures.push(r.fid);
  // Beide Seiten auf IDs vergleichen (nicht auf Namen): Kapitel-/Figurennamen
  // kollidieren, IDs nicht. Die neuen Orte tragen Kapitel als NAMEN und Figuren als
  // TEXT-fig_id des Laufs — beides uebersetzen, sonst findet der Score nie eine
  // Ueberschneidung.
  const exCands = existing.map(ex => {
    const e = byLoc.get(ex.id) || { chapters: [], figures: [] };
    return { ...ex, chapters: e.chapters, figures: e.figures };
  });
  const { byFigId } = figIdMaps(bookId, userEmail);
  const incoming = orte.map(o => ({
    id: o.id, name: o.name, typ: o.typ, land: o.land, lat: o.lat, lng: o.lng,
    chapters: (o.kapitel || [])
      .map(k => chapterIdByName(chNameToId, typeof k === 'object' && k ? (k.name ?? k) : k))
      .filter(v => v != null),
    figures: (o.figuren || []).map(fid => byFigId[fid]).filter(v => v != null),
  }));
  const plan = matchLocations(exCands, incoming, { hint: _withAliasHints(bookId, userEmail, existing, incoming, hint) });
  return { ...plan, existing };
}

// Aliasse (location_aliases, beim manuellen Zusammenführen entstanden) als bestätigte
// Paare: liefert die Analyse den Namen der weggemergten Quelle, landet er beim Ziel
// statt als neue Zeile. Ein echter Name eines anderen Bestandsorts schlägt den Alias
// (dann kein Hint), und explizite Hints (Katalog-Anker, Judge) schlagen beide.
function _withAliasHints(bookId, userEmail, existing, incoming, hint) {
  const aliasMap = listLocationAliasesByLocation(bookId, userEmail);
  if (!aliasMap.size) return hint;
  const names = new Set(existing.map(ex => normLocName(ex.name)).filter(Boolean));
  const aliasTo = new Map();
  for (const [locId, aliases] of aliasMap) {
    for (const a of aliases) {
      const k = normLocName(a);
      if (k && !names.has(k) && !aliasTo.has(k)) aliasTo.set(k, locId);
    }
  }
  const out = new Map();
  for (const o of incoming) {
    const exId = aliasTo.get(normLocName(o.name));
    if (exId != null) out.set(locationHintKey(o), exId);
  }
  if (!out.size) return hint;
  for (const [k, v] of (hint || [])) out.set(k, v);
  return out;
}

// Orte eines Analyse-Laufs speichern. Abgleich statt Delete+Re-Insert, damit locations.id
// (und FK-Refs darauf: research_item_links.location_id, scene_locations …) über
// Re-Analysen stabil bleibt: gematcht wird über den Namen (planOrteMatch), weil die loc_id
// pro Lauf frisch vergeben wird (ort_N, NICHT identitätsstabil). Wiedergefunden → stale=0,
// verschwunden → stale=1 statt Löschen. Ortsänderungen des Autors laufen ort-granular
// (db/locations-edit.js), nie über diese Funktion.
// chNameToId / pageNameToIdByChapter: Name → ID; fehlen sie, werden sie aus der DB aufgebaut
// (Seiten kapitel-scoped gegen Namenskollisionen zwischen Kapiteln).
// opts.keepChapterIds (Set): Kapitel, deren Extraktion ausfiel — nur dort belegte Orte
//   bleiben aktiv.
// opts.matchHint (Map loc_id → locations.id): vom KI-Judge bestätigte Paare, die die Regel
//   allein nicht entscheiden konnte. Kommt aus dem Job (routes/jobs/komplett/
//   entity-reconcile.js), weil eine DB-Schreibfunktion keinen KI-Call machen darf (harte
//   Regel „KI-Calls nur via Job-Queue").
function saveOrteToDb(bookId, orte, userEmail, chNameToId = null, pageNameToIdByChapter = null, opts = {}) {
  if (chNameToId == null) {
    const rows = db.prepare('SELECT chapter_id, chapter_name FROM chapters WHERE book_id = ?').all(bookId);
    chNameToId = chapterNameMap(rows);
  }
  if (pageNameToIdByChapter == null) {
    const rows = db.prepare('SELECT page_id, page_name, chapter_id FROM pages WHERE book_id = ?').all(bookId);
    pageNameToIdByChapter = {};
    for (const r of rows) {
      const k = r.chapter_id ?? 0;
      (pageNameToIdByChapter[k] ??= {})[r.page_name] = r.page_id;
    }
  }
  // Löst erste_erwaehnung einer Location auf eine konkrete page_id auf.
  // Scope: Kapitel aus location_chapters (o.kapitel). Fallback: Unambiguous-Match.
  const resolveErstePageIdForOrt = (ersteErwaehnung, kapitel) =>
    resolveFirstMentionPageId(ersteErwaehnung, kapitel, chNameToId, pageNameToIdByChapter);
  const emailCond = userEmail ? 'user_email = ?' : 'user_email IS NULL';
  const emailVal  = userEmail ? [userEmail] : [];
  // Name und Alias desselben Bestandsorts im selben Lauf → ein Eintrag (der Job faltet
  // schon vorher, damit seine Szenen-Auflösung die Namen kennt; hier für alle anderen
  // Aufrufer — ein zweites Falten findet nichts mehr).
  orte = foldIncomingAliases(bookId, userEmail, orte).orte;
  let droppedFigRefs = 0;

  db.transaction(() => {
    const existing = db.prepare(
      `SELECT id, loc_id, name, typ, beschreibung, stimmung, lat, lng, land,
              manually_edited, manually_created, manual_fields
       FROM locations WHERE book_id = ? AND ${emailCond}`
    ).all(bookId, ...emailVal);
    const prevById = Object.fromEntries(existing.map(r => [r.id, r]));

    // Die Analyse liefert keine Geo-Daten und würde gepinnte oder verortete Koordinaten mit
    // NULL überschreiben → Bestandskoordinaten per normalisiertem Namen übernehmen.
    const firstByName = (rows) => {
      const map = new Map();
      for (const r of rows) {
        const key = nameKey(r.name);
        if (key && !map.has(key)) map.set(key, r);
      }
      return map;
    };
    const coordByName = firstByName(db.prepare(
      `SELECT name, lat, lng, land, geo_fallback FROM locations WHERE book_id = ? AND ${emailCond} AND lat IS NOT NULL AND lng IS NOT NULL`
    ).all(bookId, ...emailVal));
    // Geocode-Resolve-Cache (geo_query/geo_land) ebenso: für eine neu angelegte Zeile ginge
    // er sonst verloren, und der nächste «Alle verorten»-Lauf riefe die KI erneut.
    // Unabhängig von Koordinaten (auch rein fiktive Orte mit geo_query='' behalten ihn).
    const geoByName = firstByName(db.prepare(
      `SELECT name, geo_query, geo_land FROM locations WHERE book_id = ? AND ${emailCond} AND geo_query IS NOT NULL`
    ).all(bookId, ...emailVal));

    // Neue Orte → bestehende, jede Bestands-Row höchstens einmal. Geplant wird in
    // planOrteMatch (dieselbe Funktion, die der Job vor dem Judge ruft): exakter Name →
    // Token-Teilmenge/-Overlap + Indizien, Unsicheres bleibt getrennt. Auch stale-Orte sind
    // Kandidaten — ein wiederaufgetauchter Ort wird wieder aktiv.
    const { matchOf } = planOrteMatch(bookId, orte, userEmail, chNameToId, opts.matchHint || null);
    const usedExisting = new Set(matchOf.values());

    // Verschwundene (nicht wiedergefundene) Bestands-Orte behandeln.
    const missing = existing.filter(ex => !usedExisting.has(ex.id));
    // stale=1 statt Loeschen → FK-Refs (research_item_links.location_id, scene_locations)
    // ueberleben. loc_id auf 'orphan_<id>' ziehen, damit der 'ort_N'-Namespace fuer den
    // naechsten Lauf kollisionsfrei (UNIQUE(book_id, loc_id, user_email)) bleibt.
    // Vom Autor angelegte Orte hat die Analyse nie gefunden — «nicht mehr im Text»
    // waere fuer sie falsch. Sie bleiben aktiv und raeumen nur den Namespace.
    const markStale = db.prepare("UPDATE locations SET stale = 1, loc_id = 'orphan_' || id WHERE id = ?");
    // Selbst angelegte Orte reihen sich hinter die Analyse-Orte (die bekommen 0…n-1).
    const parkManual = db.prepare("UPDATE locations SET loc_id = 'man_' || id, sort_order = ? WHERE id = ?");
    let manualSort = orte.length;
    // Nur in Kapiteln belegt, deren Extraktion ausgefallen ist (`opts.keepChapterIds`):
    // das Fehlen sagt nichts, der Ort bleibt aktiv (Muster figures/save.js).
    const parkKept = db.prepare("UPDATE locations SET loc_id = 'kept_' || id WHERE id = ?");
    const onlyInSkipped = onlyInChapters(opts.keepChapterIds?.size ? db.prepare(`
      SELECT lc.location_id AS id, lc.chapter_id FROM location_chapters lc
      JOIN locations l ON l.id = lc.location_id WHERE l.book_id = ? AND l.user_email IS ?`).all(bookId, userEmail || null) : [],
      opts.keepChapterIds);
    for (const ex of missing) {
      if (ex.manually_created) parkManual.run(manualSort++, ex.id);
      else if (onlyInSkipped(ex.id)) parkKept.run(ex.id);
      else markStale.run(ex.id);
    }

    // Die loc_ids werden auf die frischen Lauf-Werte umgebogen — matched
    // Rows zuerst transient auf 'tmp_<id>' setzen, sonst kollidieren zwei Orte, die ihre
    // loc_ids tauschen, in UNIQUE(book_id, loc_id, user_email).
    const tmpRename = db.prepare("UPDATE locations SET loc_id = 'tmp_' || id WHERE id = ?");
    for (const exId of usedExisting) tmpRename.run(exId);

    const upd = db.prepare(`
      UPDATE locations SET loc_id=?, name=?, typ=?, beschreibung=?, erste_erwaehnung=?, erste_erwaehnung_page_id=?, stimmung=?,
        land=?, lat=?, lng=?, sort_order=?, ki_name=COALESCE(?, ki_name), stale=0, manually_created=0, updated_at=${NOW_ISO_SQL}
      WHERE id=?`);
    const delLf = db.prepare('DELETE FROM location_figures WHERE location_id = ?');
    const delLc = db.prepare('DELETE FROM location_chapters WHERE location_id = ?');
    const setGeo = db.prepare('UPDATE locations SET geo_query = ?, geo_land = ? WHERE id = ?');
    const setFallback = db.prepare('UPDATE locations SET geo_fallback = ? WHERE id = ?');
    // location_figures.figure_id ist INTEGER (figures.id) seit Mig 73 — Lookup TEXT → INT.
    const { byFigId: figIdToRowId } = figIdMaps(bookId, userEmail);
    const insLf = db.prepare('INSERT OR IGNORE INTO location_figures (location_id, figure_id) VALUES (?, ?)');

    for (let i = 0; i < orte.length; i++) {
      const o = orte[i];
      const erstPageId = resolveErstePageIdForOrt(o.erste_erwaehnung, o.kapitel);
      const existingId = matchOf.get(i);
      const prev = existingId != null ? prevById[existingId] : null;
      // Koordinaten/Land bei der Komplett-Reextraktion erhalten (die KI liefert kein
      // lat/lng). Zuerst vom ZUGEORDNETEN Bestands-Eintrag: der Abgleich verbindet auch
      // Namensvarianten («Schulhaus Frohheim» ↔ «Frohheim-Schule Olten»), und eine Suche
      // ueber den neuen Namen faende dort nichts — die Pins gingen still verloren.
      // Der Namens-Lookup bleibt fuer neu angelegte Zeilen (Pfad ohne Zuordnung).
      if (o.lat == null || o.lng == null) {
        const m = (prev && prev.lat != null && prev.lng != null)
          ? prev
          : coordByName.get(nameKey(o.name));
        if (m) { o.lat = m.lat; o.lng = m.lng; if (m !== prev) o._geoFallback = m.geo_fallback || null; }
        if (!o.land && (prev?.land || m?.land)) o.land = prev?.land || m.land;
      }
      const lat = _lat(o.lat);
      const lng = _lng(o.lng);
      let land = landCode(o.land);
      // Der Name, den die Analyse liefert: ein spaeter umbenannter Ort wird weiter ueber
      // seinen Textnamen gefunden (planOrteMatch).
      const kiName = o.name || null;
      const kiLand = land;
      let locDbId = existingId;
      if (existingId != null) {
        // Vom Autor korrigierte Stammdaten gewinnen gegen die Analyse; sie liefert dann
        // nur noch die abgeleiteten Felder (Kapitel, Figuren, erste Erwaehnung).
        // Pro Feld: nur die vom Autor korrigierten Felder (manual_fields) bleiben stehen.
        const vals = { name: o.name, typ: o.typ, beschreibung: o.beschreibung, stimmung: o.stimmung, land };
        for (const f of manualFieldSet(prev)) vals[f] = prev[f];
        const { name, typ, beschreibung, stimmung } = vals;
        land = vals.land;
        // integer id (und scene_locations) bleibt erhalten; loc_id wird auf den
        // frischen Lauf-Wert gesetzt (matched-Rows wurden vorab auf 'tmp_<id>' geparkt).
        upd.run(o.id, name, typ || null, beschreibung || null,
          o.erste_erwaehnung || null, erstPageId, stimmung || null,
          land, lat, lng, i, kiName, locDbId);
        if (o._geoFallback && lat != null) setFallback.run(o._geoFallback, locDbId);
        delLf.run(locDbId);
        delLc.run(locDbId);
        // Der Geocode-Resolve-Cache der Zeile bleibt: der Abgleich hat entschieden, dass es
        // derselbe Ort ist, eine Schreibvariante ist kein neues Toponym.
      } else {
        locDbId = insertLocation(bookId, userEmail, o, { locId: o.id, land, lat, lng, erstePageId: erstPageId, sortOrder: i, kiName });
        // Geocode-Resolve-Cache der namensgleichen Vorgänger-Zeile übernehmen.
        const g = geoByName.get(nameKey(o.name));
        if (g) setGeo.run(g.geo_query, g.geo_land || null, locDbId);
        // Genauigkeit gehört zu den übernommenen Koordinaten (coordByName).
        if (o._geoFallback && lat != null) setFallback.run(o._geoFallback, locDbId);
      }
      setLocationKi(locDbId, o, kiLand);
      for (const fid of (o.figuren || [])) {
        const ref = _toRefString(fid);
        const rowId = ref ? figIdToRowId[ref] : null;
        if (rowId != null) insLf.run(locDbId, rowId);
        else if (ref) droppedFigRefs++;
      }
      for (const k of (o.kapitel || [])) {
        const chapId = chapterIdByName(chNameToId, typeof k === 'object' && k ? (k.name ?? k) : k);
        const haeufigkeit = (k && typeof k === 'object' && k.haeufigkeit) || 1;
        if (chapId != null) linkLocationChapter(locDbId, chapId, haeufigkeit);
      }
    }
  })();
  if (droppedFigRefs > 0) {
    logger.warn(`saveOrteToDb: ${droppedFigRefs} Ort→Figur-Referenzen verworfen (Figur nicht in figures-Tabelle).`);
  }
}

// Koordinaten einzelner Schauplätze patchen (Marker-Drag, Undo/Redo, Georeferenz
// löschen). Bewusst KEIN Full-Replace via saveOrteToDb: dort hängt der
// Abgleich (loc_id-Tausch, «nicht mehr im Text») am ganzen Array — bei
// nebenläufigen Einzel-Edits race-anfällig. Hier wird streng pro loc_id nur
// lat/lng gesetzt und die KI-Herkunft (geo_query/geo_land/geo_fallback) genullt:
// ein Patch ist eine Hand-Entscheidung des Users (Ziehen, Löschen), die Position
// stammt danach nicht mehr aus dem KI-Treffer, und ein gelöschter Ort soll wieder
// von vorn geocodierbar sein. Ausnahme Rückgängig/Wiederholen: ein Patch mit
// `geo` stellt einen früheren Stand samt KI-Herkunft wieder her — sonst löschte
// «Alle Georeferenzen löschen» + Rückgängig den ganzen Resolve-Cache.
// Andere Felder/Relationen unberührt.
// patches: [{ id (=loc_id), lat, lng, geo?: { query, land, fallback } }].
// Liefert die Zahl geänderter Rows.
function _geoText(v) {
  if (v == null) return null;
  const s = String(v).trim();
  return s.length > 200 ? s.slice(0, 200) : s;
}
function _geoRestore(geo) {
  if (!geo || typeof geo !== 'object') return null;
  const land = landCode(geo.land);
  // query '' ist gültig (fiktiv, kein Anker); fallback '' bedeutet nichts.
  return { query: _geoText(geo.query), land, fallback: _geoText(geo.fallback) || null };
}

function patchOrtCoords(bookId, patches, userEmail) {
  const emailCond = userEmail ? 'user_email = ?' : 'user_email IS NULL';
  const emailVal  = userEmail ? [userEmail] : [];
  const upd = db.prepare(
    `UPDATE locations SET lat=?, lng=?, geo_query=?, geo_land=?, geo_fallback=?, updated_at=${NOW_ISO_SQL}
      WHERE book_id=? AND loc_id=? AND ${emailCond}`
  );
  let changed = 0;
  db.transaction(() => {
    for (const p of (patches || [])) {
      if (!p || p.id == null) continue;
      const lat = _lat(p.lat);
      const lng = _lng(p.lng);
      const g = _geoRestore(p.geo);
      // Ohne Koordinaten gibt es keine Treffer-Genauigkeit.
      const fallback = g && lat != null && lng != null ? g.fallback : null;
      const info = upd.run(lat, lng, g ? g.query : null, g ? g.land : null, fallback, bookId, String(p.id), ...emailVal);
      changed += info.changes;
    }
  })();
  return changed;
}

// Kapitel-Vorkommen + Haeufigkeit aus den Szenen ableiten (scene_locations →
// figure_scenes.chapter_id). Die KI liefert pro Ort nur eine flache Kapitelliste,
// jede Zeile kommt also mit haeufigkeit=1 an. Die Zahl der Szenen, die ein Kapitel
// an diesem Ort spielen laesst, ist das belastbarere Mass: sie ergaenzt fehlende
// Kapitel und hebt die Haeufigkeit bestehender an (MAX, nie absenken — ein Ort kann
// im Text vorkommen, ohne Schauplatz einer erkannten Szene zu sein).
function backfillLocationChaptersFromScenes(bookId, userEmail) {
  const emailCond = userEmail ? 'fs.user_email = ?' : 'fs.user_email IS NULL';
  const emailVal  = userEmail ? [userEmail] : [];
  db.prepare(`
    INSERT INTO location_chapters (location_id, chapter_id, haeufigkeit)
    SELECT sl.location_id, fs.chapter_id, COUNT(*)
    FROM scene_locations sl
    JOIN figure_scenes fs ON fs.id = sl.scene_id
    WHERE fs.book_id = ? AND ${emailCond} AND fs.chapter_id IS NOT NULL AND fs.stale = 0
    GROUP BY sl.location_id, fs.chapter_id
    ON CONFLICT(location_id, chapter_id) DO UPDATE SET haeufigkeit = MAX(haeufigkeit, excluded.haeufigkeit)
  `).run(bookId, ...emailVal);
}


/** Aktive Schauplätze eines Kapitels (nicht «nicht mehr im Text»). Fallback: alle Buchorte, wenn keine Kapitelzuordnung existiert.
 *  Liefert: [{ name, typ, beschreibung, stimmung }] */
function getChapterLocations(bookId, chapterId, userEmail) {
  if (!bookId) return [];
  const em = userEmail || null;
  const cols = 'l.name, l.typ, l.beschreibung, l.stimmung';
  if (chapterId) {
    const rows = db.prepare(`
      SELECT ${cols} FROM locations l
      JOIN location_chapters lc ON lc.location_id = l.id
      WHERE l.book_id = ? AND lc.chapter_id = ? AND l.user_email IS ? AND l.stale = 0
      ORDER BY lc.haeufigkeit DESC, l.sort_order, l.id
    `).all(bookId, chapterId, em);
    if (rows.length > 0) return rows;
  }
  return db.prepare(`
    SELECT ${cols} FROM locations l
    WHERE l.book_id = ? AND l.user_email IS ? AND l.stale = 0
    ORDER BY l.sort_order, l.id
  `).all(bookId, em);
}

module.exports = {
  planOrteMatch,
  saveOrteToDb,
  insertLocation,
  setLocationKi,
  linkLocationChapter,
  patchOrtCoords,
  _lng,
  backfillLocationChaptersFromScenes,
  getChapterLocations,
};
