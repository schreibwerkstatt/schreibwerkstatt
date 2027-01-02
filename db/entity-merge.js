'use strict';
// Manuelles Zusammenfuehren zweier Katalog-Eintraege (Figur / Schauplatz / Szene).
//
// Anlass: der Reconcile der Komplettanalyse (db/figures.js#saveFigurenToDb,
// db/schema.js#saveOrteToDb, lib/entity-match.js) loescht nicht mehr gefundene
// Eintraege NICHT, sondern markiert sie `stale = 1`. Fuer die gab es bisher nur
// «loeschen» — und damit den Verlust aller Verknuepfungen, die am verwaisten
// Eintrag hingen (Plot-Beats, Recherche-Links, manuell editierte Ereignisse).
// Hier ist der Gegenpart: Referenzen auf einen bestehenden Eintrag umhaengen,
// dann die Quelle loeschen.
//
// SSoT-Anspruch: das ist die EINZIGE Stelle, die zwei Katalog-Zeilen verschmilzt.
// Die Tabellenliste kommt aus `REFERENCES figures|locations|figure_scenes` im
// Schema; wer eine neue Bruecke auf eine dieser drei PKs anlegt, ergaenzt sie hier
// (sonst faellt sie beim Merge still per CASCADE weg).
//
// Drei Konfliktmuster, je nach Constraint der Bruecke:
//   Composite-PK       → INSERT OR IGNORE … SELECT + DELETE der Quell-Zeilen
//   Zaehl-Bruecke      → ON CONFLICT DO UPDATE SET haeufigkeit/count = Summe
//   UNIQUE-Index/Tupel → UPDATE OR IGNORE + DELETE der uebrig gebliebenen Reste
//
// BEWUSST NICHT umgehaengt, sondern fallen gelassen — abgeleitete Indexe, die ihr
// eigener Job per Full-Replace neu aufbaut; ein Remap erzeugte dort nur einen
// falschen Zwischenstand:
//   semantic_chunks        → CASCADE beim Loeschen der Quelle (FK figure_id/location_id/…;
//                            embed-index baut neu)
//   motif_occurrences      → CASCADE beim Loeschen der Quelle (motif-scan baut neu)
//   plot_beat_occurrences  → CASCADE beim Loeschen der Quelle (beat-anchor baut neu)
//   draft_figure_occurrences → CASCADE beim Loeschen einer Quell-SZENE (FK scene_id;
//                            figur-anchor baut neu)
// `page_figure_mentions` wird trotzdem summiert umgehaengt (statt nur geloescht),
// damit der Stand auch ohne anschliessendes refreshFigureMentions nie
// schlechter ist als vorher.
//
// Der FTS-Index bleibt Sache des Callers (searchIndex.remove/upsert) — genau wie
// bei den bestehenden Einzel-Delete-Handlern in routes/figures.js. Ebenso der
// Embedding-Index: die Zeilen der Quelle fallen per FK-CASCADE, der Chunk des Ziels
// ist nach dem Feld-Backfill aber veraltet — die Merge-Routen stossen darum einen
// Delta-Lauf an (routes/jobs/embed-index.js#enqueueEmbedIndexJob). Dieses Modul
// haelt sich frei von lib-/Job-Abhaengigkeiten.
//
// Figuren tragen einen persistenten Alias: Name und Kurzname der Quelle (samt deren
// eigenen Aliassen) landen in `figure_aliases` des Ziels (db/figures/aliases.js).
// Der Cross-Run-Abgleich der Komplettanalyse (planFigurenMatch) und die Namens-
// Aufloesung der Szenen/Ereignisse (buildFigNameLookup) lesen sie — steht der Name
// der Quelle noch im Buchtext, landet er beim naechsten Lauf auf dem Ziel statt als
// neuer Eintrag. Zusaetzlich wandert der Quell-Name als `kurzname` ans Ziel (falls
// dort leer), damit der Erwaehnungs-Scan (lib/page-index.js) ihn mitzaehlt.
// Schauplaetze ebenso (`location_aliases`, db/location-aliases.js).
// GRENZE: Szenen haben keinen Alias — dort kann ein Eintrag mit dem Namen der Quelle
// beim naechsten Lauf neu entstehen.

const { db } = require('./connection');
const { mergeFigureInner } = require('./figure-inner');
const { NOW_ISO_SQL } = require('./now');
const { normName } = require('../lib/name-normalize');
const { parseJsonArray } = require('../lib/json-col');
const { relationKey } = require('./figures/refs');
const { addFigureAliases } = require('./figures/aliases');
const { addLocationAliases } = require('./location-aliases');
const { suppressRelation } = require('./figures/relation-edits');
const { manualFieldSet, parseKiWerte, protectionColumns } = require('./figures/fields');
const locFields = require('./location-fields');
const { RELATION } = require('./manual-fields');
const { isDescribedFigure, isRoleName, isRealRufname } = require('../public/js/shared/figure-described.js');

// Skalar-Felder, die aus der Quelle nachgefuellt werden — aber NUR, wenn sie beim
// Ziel leer sind. Bestandswerte des Ziels werden nie ueberschrieben (Muster
// `if (!canon[field] && other[field])` aus routes/jobs/komplett/figuren-merge.js).
const FIG_FILL = ['kurzname', 'typ', 'geburtstag', 'geschlecht', 'beruf', 'beschreibung',
  'sozialschicht', 'praesenz', 'rolle', 'motivation', 'konflikt', 'entwicklung',
  'erste_erwaehnung', 'erste_erwaehnung_page_id', 'schluesselzitate', 'wohnadresse',
  'aeusseres', 'stimme', 'hintergrund', 'arc', 'todestag', 'origin_figure_id'];
// Merge-Regel je figures-Spalte — vollständig, gegated durch
// tests/unit/entity-merge.test.js («jede figures-Spalte hat genau eine Merge-Regel»):
//   fill    — aus der Quelle nachgefüllt, wenn beim Ziel leer (FIG_FILL)
//   union   — beide Werte vereinigt (weitere_namen: Rufnamen; ist_erzaehler,
//             verstorben: gesetzt, wenn eine Seite es trägt; manual_fields/manually_edited:
//             Schutz des Ziels plus der nachgefüllten, in der Quelle geschützten Felder)
//             namenlos: aufgehoben, wenn die Quelle einen Eigennamen trägt
//   target  — Identität/Laufstand des Ziels, bleibt (Name, fig_id, ki_*, stale …)
const FIG_MERGE_RULES = {
  fill: FIG_FILL,
  union: ['weitere_namen', 'ist_erzaehler', 'verstorben', 'manually_edited', 'manual_fields', 'namenlos'],
  target: ['id', 'book_id', 'fig_id', 'name', 'user_email', 'sort_order', 'updated_at', 'stale',
    'ki_name', 'ki_geschlecht', 'ki_geburtstag', 'ki_werte', 'meta'],
};
// `figures.meta` fehlt hier bewusst: die Spalte wird nirgends gelesen oder
// geschrieben (Altlast) — ein unbekannter Blob soll nicht mitwandern.
const LOC_FILL = ['typ', 'beschreibung', 'erste_erwaehnung', 'erste_erwaehnung_page_id',
  'stimmung', 'lat', 'lng', 'land', 'geo_query', 'geo_land', 'parent_id', 'origin_location_id'];

// true, wenn `ancestorId` der Ort `id` selbst oder einer seiner Vorfahren ist —
// entlang locations.parent_id, mit Deckel gegen Altlast-Zyklen.
function _isAncestorOrSelf(ancestorId, id) {
  const up = db.prepare('SELECT parent_id FROM locations WHERE id = ?');
  for (let cur = id, i = 0; cur != null && i < 64; i++) {
    if (cur === ancestorId) return true;
    cur = up.get(cur)?.parent_id ?? null;
  }
  return false;
}
const SCENE_FILL = ['wertung', 'kommentar', 'chapter_id', 'page_id'];

// Laedt Quelle + Ziel und stellt sicher, dass beide zu (bookId, userEmail) gehoeren.
// Wirft bei Verstoss — die user-sichtbare Validierung (404/409) macht die Route,
// dieser Guard faengt Programmierfehler und Cross-Book-Zugriffe ab.
function _loadPair(table, bookId, userEmail, sourceId, targetId) {
  if (!Number.isInteger(sourceId) || !Number.isInteger(targetId)) {
    throw new Error(`${table}-Merge: ungueltige ids (${sourceId} → ${targetId}).`);
  }
  if (sourceId === targetId) throw new Error(`${table}-Merge: Quelle und Ziel sind identisch (${sourceId}).`);
  const rows = db.prepare(
    `SELECT * FROM ${table} WHERE id IN (?, ?) AND book_id = ? AND user_email IS ?`
  ).all(sourceId, targetId, bookId, userEmail || null);
  const source = rows.find(r => r.id === sourceId);
  const target = rows.find(r => r.id === targetId);
  if (!source || !target) {
    throw new Error(`${table}-Merge: Quelle oder Ziel nicht in Buch ${bookId} des Users gefunden.`);
  }
  return { source, target };
}

// Fuellt leere Ziel-Spalten aus der Quelle. `extra` erlaubt zusaetzliche, vom
// Aufrufer berechnete Werte (z.B. den Quell-Namen als kurzname).
// Gibt die Liste der tatsaechlich gefuellten Spalten zurueck.
function _fillEmpty(table, fields, source, target, extra = {}) {
  const sets = [];
  const vals = [];
  const filled = [];
  for (const f of fields) {
    const cur = target[f];
    const next = Object.prototype.hasOwnProperty.call(extra, f) ? extra[f] : source[f];
    const curEmpty = cur === null || cur === undefined || cur === '';
    const nextHas = next !== null && next !== undefined && next !== '';
    if (curEmpty && nextHas) { sets.push(`${f} = ?`); vals.push(next); filled.push(f); }
  }
  if (!sets.length) {
    db.prepare(`UPDATE ${table} SET updated_at = ${NOW_ISO_SQL} WHERE id = ?`).run(target.id);
    return filled;
  }
  db.prepare(`UPDATE ${table} SET ${sets.join(', ')}, updated_at = ${NOW_ISO_SQL} WHERE id = ?`)
    .run(...vals, target.id);
  return filled;
}

// weitere_namen (JSON-Array) von Ziel und Quelle vereinigen, case-insensitiv
// dedupliziert, Schreibweise des Ziels zuerst; Name/Kurzname des Ziels zählen nicht
// als Rufname (wie db/figures/save.js#normWeitereNamen). Liefert den neuen JSON-Wert
// oder null, wenn sich nichts ändert.
function _parseNamen(raw) {
  return parseJsonArray(raw).filter(n => typeof n === 'string' && n.trim());
}
function _unionWeitereNamen(target, source, neuerKurzname) {
  const eigen = _parseNamen(target.weitere_namen);
  const fremd = _parseNamen(source.weitere_namen);
  if (!fremd.length) return null;
  const skip = new Set([target.name, target.kurzname, neuerKurzname].filter(Boolean).map(n => normName(n)));
  const out = new Map();
  for (const n of [...eigen, ...fremd]) {
    const k = normName(n.trim());
    if (!k || skip.has(k) || out.has(k)) continue;
    out.set(k, n.trim());
  }
  const merged = [...out.values()];
  // Inhalt statt Anzahl vergleichen: faellt ein eigener Name weg (wird Kurzname) und
  // kommt ein fremder dazu, bleibt die Laenge gleich.
  return merged.length === eigen.length && merged.every((n, i) => n === eigen[i].trim()) ? null : JSON.stringify(merged);
}

// ── Figuren ───────────────────────────────────────────────────────────────────
// Verschmilzt `sourceId` in `targetId` und loescht die Quelle. Eine Transaktion.
// Gibt { moved, filled, eventsDeduped, relationsDropped, draftsUnlinked,
// aliasesAdded } zurueck.
function mergeFigures(bookId, userEmail, sourceId, targetId) {
  const em = userEmail || null;
  return db.transaction(() => {
    const { source, target } = _loadPair('figures', bookId, em, sourceId, targetId);
    const moved = {};

    // Eigenschaften-Tags (PK figure_id+tag).
    moved.tags = db.prepare(
      'INSERT OR IGNORE INTO figure_tags (figure_id, tag) SELECT ?, tag FROM figure_tags WHERE figure_id = ?'
    ).run(targetId, sourceId).changes;
    db.prepare('DELETE FROM figure_tags WHERE figure_id = ?').run(sourceId);

    // Kapitel-Vorkommen: Haeufigkeiten addieren (beide Figuren koennen im selben
    // Kapitel auftreten). WHERE im SELECT ist bei INSERT..SELECT..ON CONFLICT
    // Pflicht, sonst ist `ON` fuer den Parser ein Join.
    moved.appearances = db.prepare(`
      INSERT INTO figure_appearances (figure_id, chapter_id, haeufigkeit)
        SELECT ?, chapter_id, haeufigkeit FROM figure_appearances WHERE figure_id = ?
      ON CONFLICT(figure_id, chapter_id) DO UPDATE SET haeufigkeit = haeufigkeit + excluded.haeufigkeit
    `).run(targetId, sourceId).changes;
    db.prepare('DELETE FROM figure_appearances WHERE figure_id = ?').run(sourceId);

    // Seiten-Nennungen (abgeleitet, Caller rechnet idealerweise neu — Summe haelt
    // den Stand bis dahin brauchbar).
    moved.mentions = db.prepare(`
      INSERT INTO page_figure_mentions (page_id, figure_id, count, first_offset)
        SELECT page_id, ?, count, first_offset FROM page_figure_mentions WHERE figure_id = ?
      ON CONFLICT(page_id, figure_id) DO UPDATE SET
        count = page_figure_mentions.count + excluded.count,
        first_offset = MIN(COALESCE(page_figure_mentions.first_offset, excluded.first_offset),
                           COALESCE(excluded.first_offset, page_figure_mentions.first_offset))
    `).run(targetId, sourceId).changes;
    db.prepare('DELETE FROM page_figure_mentions WHERE figure_id = ?').run(sourceId);
    // Abschnitte, in denen die Analyse die Quelle nennt; Vermutungen rechnet der Index-Lauf neu.
    moved.pageBelege = db.prepare(`INSERT INTO figure_page_belege (figure_id, page_id, quelle)
      SELECT ?, page_id, quelle FROM figure_page_belege WHERE figure_id = ? AND quelle = 'analyse'
      ON CONFLICT(figure_id, page_id) DO UPDATE SET quelle = excluded.quelle`).run(targetId, sourceId).changes;

    // Lebensereignisse: alle umhaengen, danach Dubletten entfernen. Dedup-Schluessel
    // wie in routes/jobs/komplett/remap.js (Datum + Ereignis-Text); bei Gleichstand
    // gewinnt die manuell editierte Zeile — sie traegt die Arbeit des Autors.
    moved.events = db.prepare('UPDATE figure_events SET figure_id = ? WHERE figure_id = ?')
      .run(targetId, sourceId).changes;
    const evRows = db.prepare(
      'SELECT id, datum_year, datum_month, datum_day, ereignis, manually_edited FROM figure_events WHERE figure_id = ?'
    ).all(targetId);
    const evSeen = new Map();
    const evDrop = [];
    for (const ev of evRows.slice().sort((a, b) =>
      (b.manually_edited - a.manually_edited) || (a.id - b.id))) {
      const key = [ev.datum_year ?? '', ev.datum_month ?? '', ev.datum_day ?? '',
        String(ev.ereignis || '').trim().toLowerCase()].join('|');
      if (evSeen.has(key)) evDrop.push(ev.id);
      else evSeen.set(key, ev.id);
    }
    if (evDrop.length) {
      const delEv = db.prepare('DELETE FROM figure_events WHERE id = ?');
      for (const id of evDrop) delEv.run(id);
    }

    // Beziehungen: beide Richtungen umbiegen. `OR IGNORE` laesst Zeilen stehen, die
    // in UNIQUE(book_id, from, to, typ, user_email) laufen wuerden — die sind echte
    // Dubletten und werden danach geloescht. Selbstbezug (Quelle war mit dem Ziel
    // verbunden) entsteht erst durch das Remap und muss weg.
    const relFrom = db.prepare(
      'UPDATE OR IGNORE figure_relations SET from_fig_id = ? WHERE book_id = ? AND user_email IS ? AND from_fig_id = ?'
    ).run(targetId, bookId, em, sourceId).changes;
    const relTo = db.prepare(
      'UPDATE OR IGNORE figure_relations SET to_fig_id = ? WHERE book_id = ? AND user_email IS ? AND to_fig_id = ?'
    ).run(targetId, bookId, em, sourceId).changes;
    moved.relations = relFrom + relTo;
    // Eine vom Autor angelegte Beziehung der Quelle, die am Ziel auf eine gleiche
    // laeuft (Rest des OR IGNORE), vererbt ihre Herkunft: sonst baute die naechste
    // Komplettanalyse die ueberlebende 'ki'-Zeile neu auf und die Autorenarbeit fehlte.
    // Geschuetzt ist dort nur das Paar: die uebrigen Werte der Zeile stammen von der Analyse.
    const promote = db.prepare(
      "UPDATE figure_relations SET origin = 'manual', manual_fields = ? WHERE origin = 'ki' AND book_id = ? AND user_email IS ? AND from_fig_id = ? AND to_fig_id = ? AND typ = ?"
    );
    for (const r of db.prepare(
      "SELECT from_fig_id, to_fig_id, typ FROM figure_relations WHERE origin = 'manual' AND (from_fig_id = ? OR to_fig_id = ?)"
    ).all(sourceId, sourceId)) {
      const from = r.from_fig_id === sourceId ? targetId : r.from_fig_id;
      const to   = r.to_fig_id   === sourceId ? targetId : r.to_fig_id;
      if (from !== to) promote.run(RELATION.serialize(['paar']), bookId, em, from, to, r.typ);
    }
    let relationsDropped = db.prepare(
      'DELETE FROM figure_relations WHERE from_fig_id = ? OR to_fig_id = ?'
    ).run(sourceId, sourceId).changes;
    relationsDropped += db.prepare(
      'DELETE FROM figure_relations WHERE from_fig_id = to_fig_id AND from_fig_id = ?'
    ).run(targetId).changes;
    // Paar-Dubletten, die nach dem Remap doppelt am Ziel haengen: gleicher Typ in
    // beiden Richtungen (A→B, B→A freund) ODER das inverse Paar eines gerichteten
    // Typs (A→B elternteil ≡ B→A kind). Schluessel ist derselbe `relationKey`, mit dem
    // der Analyse-Schreibpfad manuelle gegen KI-Beziehungen abgleicht — verschiedene
    // Typen auf einem Paar bleiben stehen. Die vom Autor angelegte Zeile
    // (origin='manual') gewinnt vor der der Analyse.
    const relRows = db.prepare(
      "SELECT id, from_fig_id, to_fig_id, typ, beschreibung FROM figure_relations WHERE book_id = ? AND user_email IS ? AND (from_fig_id = ? OR to_fig_id = ?) ORDER BY (origin = 'manual') DESC, id"
    ).all(bookId, em, targetId, targetId);
    const relSeen = new Set();
    for (const r of relRows) {
      const key = relationKey(r.from_fig_id, r.to_fig_id, r.typ);
      if (relSeen.has(key)) {
        db.prepare('DELETE FROM figure_relations WHERE id = ?').run(r.id);
        relationsDropped++;
      } else relSeen.add(key);
    }

    // Löschmarken verworfener KI-Kanten (Migration 0358) wandern mit der Figur, sonst
    // nähme sie die CASCADE beim Löschen der Quelle mit und die Komplettanalyse legte
    // die verworfene Kante am Ziel wieder an. Kanonische Form (kleinere id vorn) neu
    // bilden; Kollisionen am UNIQUE sind dieselbe Marke.
    for (const m of db.prepare(
      'SELECT from_fig_id, to_fig_id, typ FROM figure_relation_suppressions WHERE book_id = ? AND user_email IS ? AND (from_fig_id = ? OR to_fig_id = ?)'
    ).all(bookId, em, sourceId, sourceId)) {
      const from = m.from_fig_id === sourceId ? targetId : m.from_fig_id;
      const to   = m.to_fig_id   === sourceId ? targetId : m.to_fig_id;
      if (from !== to) suppressRelation(bookId, em, from, to, m.typ);
    }

    // Composite-PK-Bruecken. Kein Buch-Scope-Subselect noetig: die Quell-Figur ist
    // oben als zu diesem Buch gehoerend verifiziert, und die Bruecken haengen an ihr.
    moved.scenes = db.prepare(
      'INSERT OR IGNORE INTO scene_figures (scene_id, figure_id) SELECT scene_id, ? FROM scene_figures WHERE figure_id = ?'
    ).run(targetId, sourceId).changes;
    db.prepare('DELETE FROM scene_figures WHERE figure_id = ?').run(sourceId);

    moved.locations = db.prepare(
      'INSERT OR IGNORE INTO location_figures (location_id, figure_id) SELECT location_id, ? FROM location_figures WHERE figure_id = ?'
    ).run(targetId, sourceId).changes;
    db.prepare('DELETE FROM location_figures WHERE figure_id = ?').run(sourceId);

    moved.songs = db.prepare(
      'INSERT OR IGNORE INTO song_figures (song_id, figure_id, kontext_typ) SELECT song_id, ?, kontext_typ FROM song_figures WHERE figure_id = ?'
    ).run(targetId, sourceId).changes;
    db.prepare('DELETE FROM song_figures WHERE figure_id = ?').run(sourceId);

    moved.motifs = db.prepare(
      'INSERT OR IGNORE INTO motif_figures (motif_id, figure_id) SELECT motif_id, ? FROM motif_figures WHERE figure_id = ?'
    ).run(targetId, sourceId).changes;
    db.prepare('DELETE FROM motif_figures WHERE figure_id = ?').run(sourceId);

    moved.beats = db.prepare(
      'INSERT OR IGNORE INTO plot_beat_figures (beat_id, figure_id) SELECT beat_id, ? FROM plot_beat_figures WHERE figure_id = ?'
    ).run(targetId, sourceId).changes;
    db.prepare('DELETE FROM plot_beat_figures WHERE figure_id = ?').run(sourceId);

    // Recherche-Links: UNIQUE-Index ueber das COALESCE-Tupel → OR IGNORE + Reste weg.
    moved.research = db.prepare(
      'UPDATE OR IGNORE research_item_links SET figure_id = ? WHERE figure_id = ?'
    ).run(targetId, sourceId).changes;
    db.prepare('DELETE FROM research_item_links WHERE figure_id = ?').run(sourceId);

    // Figuren-Listen eines Zeitstrahl-Ereignisses bzw. Kontinuitaets-Befunds (eigene
    // id, kein UNIQUE): stehen Quelle UND Ziel am selben Ereignis/Befund, faellt die
    // Quell-Zeile weg — ein Umhaengen ergaebe dieselbe Figur zweimal in der Liste.
    db.prepare(`DELETE FROM zeitstrahl_event_figures WHERE figure_id = ?
      AND event_id IN (SELECT event_id FROM zeitstrahl_event_figures WHERE figure_id = ?)`).run(sourceId, targetId);
    moved.timeline = db.prepare('UPDATE zeitstrahl_event_figures SET figure_id = ? WHERE figure_id = ?')
      .run(targetId, sourceId).changes;
    db.prepare(`DELETE FROM continuity_issue_figures WHERE figure_id = ?
      AND issue_id IN (SELECT issue_id FROM continuity_issue_figures WHERE figure_id = ?)`).run(sourceId, targetId);
    moved.continuity = db.prepare('UPDATE continuity_issue_figures SET figure_id = ? WHERE figure_id = ?')
      .run(targetId, sourceId).changes;
    // Nullable Einzel-Referenzen (ON DELETE SET NULL) — schlichtes UPDATE.
    moved.profiles = db.prepare('UPDATE chapter_narrative_profile SET erzaehler_figur_id = ? WHERE erzaehler_figur_id = ?')
      .run(targetId, sourceId).changes;
    // Werkstatt-Figuren: hat derselbe User schon eine Werkstatt-Figur auf dem Ziel,
    // verliert die der Quelle ihre Import-Referenz (NULL) statt eine zweite
    // Werkstatt-Figur auf dieselbe Katalogfigur zu stellen (der Import verbietet
    // genau das, 409 ALREADY_IMPORTED). Die Mindmap bleibt; das Ergebnis nennt sie.
    const draftsUnlinked = [];
    moved.drafts = 0;
    const hasTargetDraft = db.prepare('SELECT 1 FROM draft_figures WHERE source_figure_id = ? AND user_email = ?');
    for (const d of db.prepare('SELECT id, name, user_email FROM draft_figures WHERE source_figure_id = ?').all(sourceId)) {
      if (hasTargetDraft.get(targetId, d.user_email)) {
        db.prepare('UPDATE draft_figures SET source_figure_id = NULL WHERE id = ?').run(d.id);
        draftsUnlinked.push({ id: d.id, name: d.name });
      } else {
        moved.drafts += db.prepare('UPDATE draft_figures SET source_figure_id = ? WHERE id = ?').run(targetId, d.id).changes;
      }
    }
    moved.threads = db.prepare('UPDATE plot_threads SET figure_id = ? WHERE figure_id = ?')
      .run(targetId, sourceId).changes;

    // Ignorierte Redundanz-Paare (kind='figure', normiert a < b): auf das Ziel
    // umschreiben. Ein Paar Quelle↔Ziel faellt weg (es gibt nur noch eine Figur),
    // ein Paar, das das Ziel schon hat, ebenfalls (OR IGNORE am partiellen UNIQUE).
    moved.dismissals = 0;
    const insDis = db.prepare(`INSERT OR IGNORE INTO redundancy_dismissals
      (book_id, user_email, kind, figure_a_id, figure_b_id, created_at) VALUES (?, ?, 'figure', ?, ?, ?)`);
    for (const r of db.prepare(`SELECT id, book_id, user_email, figure_a_id, figure_b_id, created_at
        FROM redundancy_dismissals WHERE kind = 'figure' AND (figure_a_id = ? OR figure_b_id = ?)`).all(sourceId, sourceId)) {
      const other = r.figure_a_id === sourceId ? r.figure_b_id : r.figure_a_id;
      db.prepare('DELETE FROM redundancy_dismissals WHERE id = ?').run(r.id);
      if (other === targetId) continue;
      moved.dismissals += insDis.run(r.book_id, r.user_email, Math.min(other, targetId), Math.max(other, targetId), r.created_at).changes;
    }

    // Abgeleitete 1:1-Zeilen aus Scans (Alters-Index samt Belegen, Idiolekt): das
    // Ziel hat Vorrang. Fehlt ihm die Zeile, uebernimmt es die der Quelle (sonst
    // stuende es bis zum naechsten Scan ohne Alter/Idiolekt da); hat es eine, faellt
    // die der Quelle per CASCADE.
    if (!db.prepare('SELECT 1 FROM figure_ages WHERE figure_id = ?').get(targetId)) {
      moved.ages = db.prepare('UPDATE figure_ages SET figure_id = ? WHERE figure_id = ?').run(targetId, sourceId).changes;
      if (moved.ages) {
        moved.ageBelege = db.prepare('UPDATE figure_age_belege SET figure_id = ? WHERE figure_id = ?')
          .run(targetId, sourceId).changes;
      }
    }
    Object.assign(moved, mergeFigureInner(sourceId, targetId));
    // Schulweg (Autor-Daten, figure_school_paths): das Ziel hat Vorrang, aber nur
    // mit eigenem Schulweg (source gesetzt). Eine Zeile, die bloss einen KI-Lauf
    // trägt, ist keiner — dann ersetzt die Zeile der Quelle sie, sofern die einen
    // Schulweg hat. Sonst fällt die der Quelle per CASCADE.
    const zielHatWeg = db.prepare('SELECT 1 FROM figure_school_paths WHERE figure_id = ? AND source IS NOT NULL').get(targetId);
    const quelleHatWeg = db.prepare('SELECT 1 FROM figure_school_paths WHERE figure_id = ? AND source IS NOT NULL').get(sourceId);
    if (!zielHatWeg && quelleHatWeg) {
      db.prepare('DELETE FROM figure_school_paths WHERE figure_id = ?').run(targetId);
      moved.schoolPath = db.prepare('UPDATE figure_school_paths SET figure_id = ? WHERE figure_id = ?').run(targetId, sourceId).changes;
    }
    // Berufsweg und Hobbys (Listen, keine Einzelzeile): alle Zeilen der Quelle
    // kommen zum Ziel — eine Station ist kein Widerspruch zur anderen.
    moved.jobs = db.prepare('UPDATE figure_jobs SET figure_id = ? WHERE figure_id = ?').run(targetId, sourceId).changes;
    moved.hobbies = db.prepare('UPDATE figure_hobbies SET figure_id = ? WHERE figure_id = ?').run(targetId, sourceId).changes;
    if (!db.prepare('SELECT 1 FROM figure_idiolect WHERE figure_id = ?').get(targetId)) {
      moved.idiolect = db.prepare('UPDATE figure_idiolect SET figure_id = ? WHERE figure_id = ?').run(targetId, sourceId).changes;
    }

    // Persistente Aliasse: Name + Kurzname der Quelle und ihre eigenen Aliasse. VOR
    // dem Feld-Backfill, der den Quell-Namen sonst als kurzname des Ziels eintraegt
    // und ihn damit aus der Alias-Liste dedupliziert (ein Kurzname zaehlt im
    // Abgleich nur als Token, ein Alias als Name).
    const sourceAliases = db.prepare('SELECT alias FROM figure_aliases WHERE figure_id = ? ORDER BY id')
      .all(sourceId).map(r => r.alias);
    const aliasesAdded = addFigureAliases(targetId, bookId, [source.name, source.kurzname, ...sourceAliases]);

    // Quell-Name als kurzname des Ziels sichern (nur wenn dort leer UND der Name
    // sich wirklich unterscheidet — bei gleichnamigen Dubletten waere kurzname ==
    // name, und buildFigNameLookup ueberspringt diesen Fall ohnehin).
    // Bei gleichem Namen bleibt es beim Normalfall (source.kurzname), sonst hat der
    // Quell-Name Vorrang — er ist die Variante, die im Text steht.
    const aliasName = normName(source.name) === normName(target.name) ? null : source.name;
    const filled = _fillEmpty('figures', FIG_FILL, source, target,
      aliasName ? { kurzname: aliasName } : {});
    // Erzählstimme: trägt die Quelle sie, ist das Ziel nach dem Merge der Ich-Erzähler
    // (wie der Varianten-Merge der Komplettanalyse, figuren-merge/dedup.js).
    if (source.ist_erzaehler && !target.ist_erzaehler) {
      db.prepare('UPDATE figures SET ist_erzaehler = 1 WHERE id = ?').run(targetId);
      filled.push('ist_erzaehler');
    }
    // Eigenname der Quelle: ihr Name, oder ein Rufname/Alias an einer Umschreibung, die nicht
    // die Analyse selbst «ohne Eigennamen» nennt.
    const quelleBenannt = (!isDescribedFigure(source) && !isRoleName(source.name))
      || (source.namenlos !== 1 && [source.kurzname, ...sourceAliases].some(a => isRealRufname(a, null)));
    if (target.namenlos && quelleBenannt) {
      db.prepare('UPDATE figures SET namenlos = NULL WHERE id = ?').run(targetId);
    }
    if (source.verstorben && !target.verstorben) {
      db.prepare('UPDATE figures SET verstorben = 1 WHERE id = ?').run(targetId);
      filled.push('verstorben');
    }
    // Nachgefüllte Werte, die der Autor an der Quelle gesetzt hatte, bleiben vor der
    // Komplettanalyse geschützt. Der Quell-Name kann als Kurzname ankommen.
    const quellSchutz = manualFieldSet(source);
    const geerbt = filled.filter(f => quellSchutz.has(f === 'kurzname' && aliasName ? 'name' : f));
    if (moved.tags && quellSchutz.has('eigenschaften')) geerbt.push('eigenschaften');
    if (geerbt.length) {
      const s = protectionColumns(new Set([...manualFieldSet(target), ...geerbt]), parseKiWerte(target));
      db.prepare('UPDATE figures SET manual_fields = ?, manually_edited = ?, ki_werte = ? WHERE id = ?')
        .run(s.manual_fields, s.manually_edited, s.ki_werte, targetId);
    }
    // Rufnamen beider Seiten — sie speisen Erwähnungs-Scan und Altersanalyse.
    const rufnamen = _unionWeitereNamen(target, source, filled.includes('kurzname') ? aliasName || source.kurzname : null);
    if (rufnamen) {
      db.prepare('UPDATE figures SET weitere_namen = ? WHERE id = ?').run(rufnamen, targetId);
      filled.push('weitere_namen');
    }
    // Folgebaende einer Reihe zeigen auf die Quelle («Aus Vorband uebernehmen»).
    db.prepare('UPDATE figures SET origin_figure_id = ? WHERE origin_figure_id = ? AND id <> ?').run(targetId, sourceId, targetId);
    db.prepare('DELETE FROM figures WHERE id = ?').run(sourceId);

    return {
      kind: 'figure', sourceId, targetId,
      sourceName: source.name, targetName: target.name,
      moved, filled, eventsDeduped: evDrop.length, relationsDropped,
      draftsUnlinked, aliasesAdded,
    };
  })();
}

// ── Schauplaetze ──────────────────────────────────────────────────────────────
function mergeLocations(bookId, userEmail, sourceId, targetId) {
  const em = userEmail || null;
  return db.transaction(() => {
    const { source, target } = _loadPair('locations', bookId, em, sourceId, targetId);
    const moved = {};

    // Kapitel-Vorkommen mit Haeufigkeits-Summe (PK location_id+chapter_id).
    moved.chapters = db.prepare(`
      INSERT INTO location_chapters (location_id, chapter_id, haeufigkeit)
        SELECT ?, chapter_id, haeufigkeit FROM location_chapters WHERE location_id = ?
      ON CONFLICT(location_id, chapter_id) DO UPDATE SET haeufigkeit = haeufigkeit + excluded.haeufigkeit
    `).run(targetId, sourceId).changes;
    db.prepare('DELETE FROM location_chapters WHERE location_id = ?').run(sourceId);

    moved.figures = db.prepare(
      'INSERT OR IGNORE INTO location_figures (location_id, figure_id) SELECT ?, figure_id FROM location_figures WHERE location_id = ?'
    ).run(targetId, sourceId).changes;
    db.prepare('DELETE FROM location_figures WHERE location_id = ?').run(sourceId);

    moved.scenes = db.prepare(
      'INSERT OR IGNORE INTO scene_locations (scene_id, location_id) SELECT scene_id, ? FROM scene_locations WHERE location_id = ?'
    ).run(targetId, sourceId).changes;
    db.prepare('DELETE FROM scene_locations WHERE location_id = ?').run(sourceId);

    moved.research = db.prepare(
      'UPDATE OR IGNORE research_item_links SET location_id = ? WHERE location_id = ?'
    ).run(targetId, sourceId).changes;
    db.prepare('DELETE FROM research_item_links WHERE location_id = ?').run(sourceId);

    moved.beats = db.prepare(
      'INSERT OR IGNORE INTO plot_beat_locations (beat_id, location_id) SELECT beat_id, ? FROM plot_beat_locations WHERE location_id = ?'
    ).run(targetId, sourceId).changes;
    db.prepare('DELETE FROM plot_beat_locations WHERE location_id = ?').run(sourceId);

    // Hierarchie (locations.parent_id): Kinder der Quelle wandern ans Ziel; hing das
    // Ziel selbst unter der Quelle, rückt es an deren Platz. Ohne das fielen die
    // Kinder per SET NULL auf die Wurzel zurück.
    moved.children = db.prepare('UPDATE locations SET parent_id = ? WHERE parent_id = ? AND id <> ?')
      .run(targetId, sourceId, targetId).changes;
    const parentExtra = {};
    if (target.parent_id === sourceId) {
      target.parent_id = null;
      db.prepare('UPDATE locations SET parent_id = NULL WHERE id = ?').run(targetId);
    }
    // Elternort der Quelle nur übernehmen, wenn er keinen Zyklus schliesst (er darf
    // weder das Ziel noch einer seiner Nachfahren sein).
    if (source.parent_id != null && _isAncestorOrSelf(targetId, source.parent_id)) parentExtra.parent_id = null;

    // KI-Herkunft und Genauigkeit gehören zur Position: mit den Koordinaten der Quelle
    // kommen ihre, ein Ziel mit eigenem Pin behält seinen Stand (auch «von Hand», NULL).
    const geoExtra = target.lat != null ? { geo_query: null, geo_land: null } : {};
    const filled = _fillEmpty('locations', LOC_FILL, source, target, { ...parentExtra, ...geoExtra });
    if (filled.includes('lat')) {
      db.prepare('UPDATE locations SET geo_query = ?, geo_land = ?, geo_fallback = ? WHERE id = ?')
        .run(source.geo_query, source.geo_land, source.geo_fallback, targetId);
    }
    // Nachgefüllte Werte, die der Autor an der Quelle gesetzt hatte, bleiben geschützt.
    const quellSchutz = locFields.manualFieldSet(source);
    const geerbt = [...quellSchutz].filter(f => filled.includes(locFields.FIELD_COL[f]));
    if (geerbt.length) {
      db.prepare('UPDATE locations SET manual_fields = ?, manually_edited = 1 WHERE id = ?')
        .run(locFields.serializeManualFields(new Set([...locFields.manualFieldSet(target), ...geerbt])), targetId);
    }
    // Dauerhafter Alias: Name, letzter Analysename und Aliasse der Quelle — sonst legt
    // die nächste Komplettanalyse die Quelle unter ihrem Textnamen wieder an.
    const sourceAliases = db.prepare('SELECT alias FROM location_aliases WHERE location_id = ?').all(sourceId).map(r => r.alias);
    const aliasesAdded = addLocationAliases(targetId, bookId, [source.name, source.ki_name, ...sourceAliases]);
    db.prepare('UPDATE locations SET origin_location_id = ? WHERE origin_location_id = ? AND id <> ?').run(targetId, sourceId, targetId);
    db.prepare('DELETE FROM locations WHERE id = ?').run(sourceId);

    return {
      kind: 'location', sourceId, targetId,
      sourceName: source.name, targetName: target.name,
      moved, filled, aliasesAdded,
    };
  })();
}

// ── Szenen ────────────────────────────────────────────────────────────────────
function mergeScenes(bookId, userEmail, sourceId, targetId) {
  const em = userEmail || null;
  return db.transaction(() => {
    const { source, target } = _loadPair('figure_scenes', bookId, em, sourceId, targetId);
    const moved = {};

    moved.figures = db.prepare(
      'INSERT OR IGNORE INTO scene_figures (scene_id, figure_id) SELECT ?, figure_id FROM scene_figures WHERE scene_id = ?'
    ).run(targetId, sourceId).changes;
    db.prepare('DELETE FROM scene_figures WHERE scene_id = ?').run(sourceId);

    moved.locations = db.prepare(
      'INSERT OR IGNORE INTO scene_locations (scene_id, location_id) SELECT ?, location_id FROM scene_locations WHERE scene_id = ?'
    ).run(targetId, sourceId).changes;
    db.prepare('DELETE FROM scene_locations WHERE scene_id = ?').run(sourceId);

    moved.research = db.prepare(
      'UPDATE OR IGNORE research_item_links SET scene_id = ? WHERE scene_id = ?'
    ).run(targetId, sourceId).changes;
    db.prepare('DELETE FROM research_item_links WHERE scene_id = ?').run(sourceId);

    const filled = _fillEmpty('figure_scenes', SCENE_FILL, source, target);
    db.prepare('DELETE FROM figure_scenes WHERE id = ?').run(sourceId);

    return {
      kind: 'scene', sourceId, targetId,
      sourceName: source.titel, targetName: target.titel,
      moved, filled,
    };
  })();
}

module.exports = {
  FIG_MERGE_RULES, mergeFigures, mergeLocations, mergeScenes };
