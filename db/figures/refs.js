const { db } = require('../connection');
require('../migrations');
const { usablePageRef } = require('../../lib/ungrouped-chapter');
const { resolveFirstMentionPageId, pageIdInChapter, chapterIdByName } = require('../write-helpers');

// Gerichtete Beziehungstypen und ihre Inverse. A→B elternteil ≡ B→A kind,
// A→B mentor ≡ B→A schuetzling. Für Dedup-Zwecke als identisch betrachtet.
// Synchroner Spiegel von `RELATION_INVERSES` in public/js/book/beziehung-typen.js
// (die esm-bridge ist async, relationKey läuft im synchronen Write-Pfad); Gleichheit
// gegated in tests/unit/beziehung-typen.test.mjs.
const RELATION_INVERSES = { elternteil: 'kind', kind: 'elternteil', mentor: 'schuetzling', schuetzling: 'mentor', vorgesetzter: 'untergebener', untergebener: 'vorgesetzter' };

/** Richtungsfreier Schlüssel einer Beziehung: ungeordnetes Paar + Typ, wobei ein
 *  gerichteter Typ beim Umdrehen auf sein Inverses fällt (A elternteil B ≡ B kind A).
 *  Taugt für fig_ids (TEXT) wie für figures.id (INTEGER). */
function relationKey(from, to, typ) {
  if (from < to) return `${from}|${to}|${typ}`;
  return `${to}|${from}|${RELATION_INVERSES[typ] || typ}`;
}

/** Dedupliziert Relations pro ungeordnetem Paar (A,B). Erste gewinnt.
 *  Eliminiert damit auch widersprüchliche typs (z.B. elternteil + kind auf dem
 *  gleichen Paar) sowie inverse Dubletten (A elternteil B + B kind A).
 *  `opts.byTyp`: nur Dubletten gleichen (bzw. inversen) Typs fallen — der Katalog-PUT
 *  darf mehrere Beziehungen verschiedenen Typs auf einem Paar führen (eine vom Autor
 *  angelegte neben der der Analyse).
 *  `opts.onDrop(r, grund)`: was dabei verloren geht. Dieselbe Aussage nochmals (jede
 *  Seite nennt ihre Beziehung selbst) zählt nicht dazu. */
function dedupRelations(relations, validIds, opts = {}) {
  const seen = new Map(); // Schlüssel → behaltene Beziehung
  const result = [];
  for (const r of relations) {
    if (!r.from || !r.to || r.from === r.to) { opts.onDrop?.(r, r.from && r.to ? 'dieselbe Figur' : 'Figur fehlt'); continue; }
    if (validIds && (!validIds.has(r.from) || !validIds.has(r.to))) { opts.onDrop?.(r, 'Figur unbekannt'); continue; }
    const [a, b] = r.from < r.to ? [r.from, r.to] : [r.to, r.from];
    const key = opts.byTyp ? relationKey(r.from, r.to, r.typ) : `${a}|${b}`;
    const da = seen.get(key);
    if (da) {
      if (relationKey(da.from, da.to, da.typ) !== relationKey(r.from, r.to, r.typ)) opts.onDrop?.(r, `Paar schon verbunden: ${da.typ}`);
      continue;
    }
    seen.set(key, r);
    result.push(r);
  }
  return result;
}

/** SSoT für die fig_id→id-Übersetzung im Write-Path. `figures.fig_id` (TEXT,
 *  KI-stabil) ist nur pro (book_id, user_email) eindeutig; die FK-Targets in
 *  figure_relations/figure_events/location_figures/zeitstrahl_event_figures sind
 *  INTEGER `figures.id`. Jede Stelle, die fig_id-basierten KI-Output in diese
 *  INTEGER-FKs schreibt, MUSS diesen Helper nutzen statt selbst
 *  `SELECT id, fig_id … + Object.fromEntries` zu wiederholen — sonst landet bei
 *  einer neuen Write-Stelle still eine TEXT-fig_id in einer INTEGER-Spalte.
 *  Liefert `rows` (inkl. name/kurzname für Namens-Lookups) + `byFigId`.
 *  Ausnahme: saveFigurenToDb baut die Map beim INSERT aus lastInsertRowid, weil
 *  die Figuren dort noch nicht in der DB stehen. */
function figIdMaps(bookId, userEmail) {
  const rows = db.prepare(
    'SELECT id, fig_id, name, kurzname FROM figures WHERE book_id = ? AND user_email IS ?'
  ).all(bookId, userEmail || null);
  const byFigId = Object.fromEntries(rows.map(r => [r.fig_id, r.id]));
  return { rows, byFigId };
}

// KI liefert Kapitel-/Seitennamen gelegentlich mit Markdown-Header-Präfix
// (##/###, wörtlich aus dem Prompt-Text kopiert) oder als Schema-Platzhalter-Echo
// («## Kapitel-Header», «### Seiten-Header»). Beides strippen/nullen, damit der
// Namens-Lookup auf chNameToId/pageNameToIdByChapter trifft und die UI keinen
// rohen Header anzeigt. Synchron mit dem ^#{1,6}-Strip in komplett/remap.js.
function _cleanRefName(v) {
  if (v == null) return null;
  const s = String(v).replace(/^#{1,6}\s+/, '').trim();
  if (!s || /Kapitel-Header|Seiten-Header/i.test(s)) return null;
  return s;
}

// Auflösung der ersten Erwähnung einer Figur auf eine konkrete page_id:
// 1. Versuche die Pages innerhalb der figure_appearances-Kapitel
//    (kapitel-scoped, gegen Namenskollisionen gleichnamiger Seiten).
// 2. Fallback: Unambiguous-Match über alle Kapitel (nur wenn der Seitenname
//    genau einmal vorkommt).
// Geteilt mit Songs und Schauplätzen (db/write-helpers.js#resolveFirstMentionPageId,
// typografisch tolerant).
function resolveErstePageId(ersteErwaehnung, appearances, idMaps) {
  return resolveFirstMentionPageId(ersteErwaehnung, appearances, idMaps?.chNameToId, idMaps?.pageNameToIdByChapter);
}

// Reichert einen Beziehungs-Beleg ({kapitel, seite}) um chapter_id / page_id an,
// damit das Frontend Klick-Links ohne erneuten Namens-Match bauen kann.
// LLM-Halluzination (seite === kapitel) wird wie bei Szenen genullt.
function enrichBelegWithIds(beleg, idMaps) {
  const chMap = idMaps?.chNameToId || {};
  const a = _cleanRefName(beleg.kapitel);
  const b = _cleanRefName(beleg.seite);
  // Kapitel bestimmen: bevorzugt das kapitel-Feld; sonst das seite-Feld, falls
  // die KI dort einen echten Kapitelnamen abgelegt hat (häufige Feld-Verwechslung
  // im A2-Beziehungs-Call). So bleibt der Beleg klickbar statt als toter Name zu enden.
  // Kapitelnamen typografisch tolerant (write-helpers.js#chapterIdByName), wie alle
  // anderen Schreibpfade der Komplettanalyse.
  let kapitel = (a && chapterIdByName(chMap, a) != null) ? a : null;
  let seite = b;
  if (!kapitel && b && chapterIdByName(chMap, b) != null) {
    kapitel = b;   // «seite» war in Wahrheit der Kapitelname
    seite = null;
  } else if (!kapitel) {
    kapitel = a;   // unauflösbar – bereinigter Rohname dient nur der Anzeige
  }
  // Mitgebrachte IDs (Katalog-PUT: GET→PUT-Round-Trip) bleiben stehen, wenn der Name
  // sich nicht aufloesen laesst — aber nur, wenn sie zu DIESEM Buch gehoeren
  // (idMaps.validChapterIds/validPageIds; ohne die Sets wird nichts uebernommen).
  const keepId = (v, set) => (Number.isInteger(v) && set?.has(v) ? v : null);
  const chId = (kapitel ? chapterIdByName(chMap, kapitel) : null) ?? keepId(beleg.chapter_id, idMaps?.validChapterIds);
  const effSeite = usablePageRef(seite, kapitel, chId, idMaps?.pageNameToIdByChapter);
  const pId = effSeite
    ? (pageIdInChapter(idMaps?.pageNameToIdByChapter, chId, effSeite) ?? keepId(beleg.page_id, idMaps?.validPageIds))
    : null;
  return {
    kapitel: kapitel || null,
    seite: effSeite,
    chapter_id: chId,
    page_id: pId,
  };
}

// Flacht den strukturierten Arc ({typ, anfang, wendepunkte[], ende}) zu einem
// Anzeige-String – Fallback für Leser, die nur das alte `entwicklung`-Feld kennen
// (Figur-Werkstatt-bogen, Buch-Chat-Tool, Alt-Daten ohne arc-Spalte).
function _arcToFlat(arc) {
  if (!arc || typeof arc !== 'object') return null;
  const parts = [arc.anfang, ...(Array.isArray(arc.wendepunkte) ? arc.wendepunkte : []), arc.ende].filter(Boolean);
  if (!parts.length) return arc.typ || null;
  return parts.join(' → ');
}

module.exports = {
  RELATION_INVERSES,
  relationKey,
  dedupRelations,
  figIdMaps,
  _cleanRefName,
  resolveErstePageId,
  enrichBelegWithIds,
  _arcToFlat,
};
