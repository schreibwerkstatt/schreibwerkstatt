'use strict';
// Kapitel-Erzaehlprofil (Komplettanalyse-Phase). Full-Replace pro (Buch,
// User): die Phase regeneriert das gesamte Profil bei jedem Lauf (nur wenn der
// Konsolidierungs-Checkpoint nicht greift).

const { db } = require('./connection');
// Prepared Statements dieses Moduls sitzen auf migrierten Spalten — die
// Migrationen muessen vor dem Anlegen gelaufen sein.
require('./migrations');
// Die deklarierte Erzaehlform des Buchs ist der Soll-Wert, gegen den das
// gemessene Profil abweicht — sie kommt aus den Buch-Einstellungen.
const { getBookSettings } = require('./book-settings');
const { NOW_ISO_SQL } = require('./now');
const { chapterIdByName } = require('./write-helpers');
const { qMarks } = require('../lib/validate');
const { compareErzaehlform } = require('../lib/narrative-report');

// Full-Replace pro (Buch, User): die Phase regeneriert das gesamte Profil bei jedem
// Lauf (nur wenn der Konsolidierungs-Checkpoint nicht greift).
// Ausnahme `opts.keepChapterIds`: Kapitel, deren Profil-Call im Multi-Pass scheiterte —
// ihre bisherige Zeile bleibt stehen, statt mit dem Full-Replace zu verschwinden.
//
// sort_order = Position des Kapitels in der Buchreihenfolge (`opts.chapterOrder`, Liste
// der chapter_ids wie der Job sie liest; ohne sie die Kapitel-`position`), NICHT die
// Array-Position der Modell-Antwort. Gelesen wird in der heutigen Kapitelfolge
// (listLiveChapters); sort_order hält nur den Stand des Laufs fest.
//
// Nur Einträge, die sich einem echten Kapitel zuordnen lassen, werden gespeichert:
// Abschnitte ohne Kapitel (Vorwort o. ä., Gruppe «Sonstige Abschnitte») und vom Modell
// verschriebene Kapitelnamen hätten sonst eine Zeile ohne chapter_id — die zählt in
// der Kapitel-Achse des Buch-Befunds als zusätzliches Kapitel und verschiebt dessen
// Schwellen. `p.chapter_id` (Multi-Pass kennt die ID) hat Vorrang vor dem Namens-Lookup.
// Die Abweichung von der Soll-Erzählform wird zur Lesezeit berechnet, nicht hier.
function saveChapterNarrativeProfiles(bookId, userEmail, profiles, chNameToId, figNameToId, opts = {}) {
  const bookIdInt = parseInt(bookId);
  const email = userEmail || null;
  const list = Array.isArray(profiles) ? profiles : [];
  const keep = new Set((opts.keepChapterIds || []).map(Number).filter(Number.isFinite));
  const order = Array.isArray(opts.chapterOrder) && opts.chapterOrder.length
    ? opts.chapterOrder.map(Number)
    : db.prepare('SELECT chapter_id FROM chapters WHERE book_id = ? ORDER BY position, chapter_id').all(bookIdInt).map(r => r.chapter_id);
  const rank = new Map(order.map((id, i) => [id, i]));
  const rankOf = (chId) => (rank.has(Number(chId)) ? rank.get(Number(chId)) : order.length);
  // TEXT-fig_id (KI/Katalog) → INTEGER figures.id (FK-Target).
  const figRows = db.prepare(
    'SELECT id, fig_id FROM figures WHERE book_id = ? AND user_email IS ?'
  ).all(bookIdInt, email);
  const figIdToRowId = Object.fromEntries(figRows.map(r => [r.fig_id, r.id]));
  let saved = 0;
  db.transaction(() => {
    const keepRows = keep.size
      ? db.prepare('SELECT id, chapter_id FROM chapter_narrative_profile WHERE book_id = ? AND user_email IS ? AND chapter_id IS NOT NULL')
        .all(bookIdInt, email).filter(r => keep.has(Number(r.chapter_id)))
      : [];
    const keepIds = keepRows.map(r => r.id);
    db.prepare(`DELETE FROM chapter_narrative_profile WHERE book_id = ? AND user_email IS ?
      ${keepIds.length ? `AND id NOT IN (${qMarks(keepIds)})` : ''}`).run(bookIdInt, email, ...keepIds);
    const updSort = db.prepare('UPDATE chapter_narrative_profile SET sort_order = ? WHERE id = ?');
    for (const r of keepRows) updSort.run(rankOf(r.chapter_id), r.id);
    const insP = db.prepare(`INSERT INTO chapter_narrative_profile
      (book_id, user_email, chapter_id, perspektive, erzaehlzeit, erzaehler_figur_id, erzaehler_figur,
       pov_konfidenz, pov_beleg, intensitaet, intensitaet_begruendung, zusammenfassung, sort_order, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${NOW_ISO_SQL})`);
    const seen = new Set(keepRows.map(r => Number(r.chapter_id)));
    for (const p of list) {
      const chId = p?.chapter_id != null
        ? p.chapter_id
        : chapterIdByName(chNameToId, p?.kapitel);
      if (chId == null || seen.has(Number(chId))) continue;
      seen.add(Number(chId));
      const figName = p.erzaehler_figur ? String(p.erzaehler_figur).trim() : '';
      const figTextId = figName ? (figNameToId?.[figName] || null) : null;
      const figRowId = figTextId ? (figIdToRowId[figTextId] ?? null) : null;
      const konf  = (typeof p.pov_konfidenz === 'number' && isFinite(p.pov_konfidenz))
        ? Math.max(0, Math.min(1, p.pov_konfidenz)) : null;
      const inten = Number.isFinite(p.intensitaet)
        ? Math.max(1, Math.min(5, Math.round(p.intensitaet))) : null;
      // Klarnamen-Fallback nur speichern, wenn keine FK aufgelöst werden konnte
      // (Snapshot-Vermeidung – aufgelöste Namen kommen zur Lesezeit per JOIN).
      insP.run(
        bookIdInt, email, chId, p.perspektive || null, p.erzaehlzeit || null,
        figRowId, figRowId ? null : (figName || null),
        konf, p.pov_beleg || null, inten, p.intensitaet_begruendung || null, p.zusammenfassung || null, rankOf(chId),
      );
      saved++;
    }
  })();
  return saved;
}

/** Liest das aktuelle Kapitel-Erzählprofil eines Buchs (inkl. deklarierter
 *  Soll-Erzählform für den Abweichungs-Abgleich in der Karte). */
function getChapterNarrativeProfile(bookId, userEmail) {
  const bookIdInt = parseInt(bookId);
  const email = userEmail || null;
  const live = listLiveChapters(bookIdInt);
  const liveById = new Map(live.map(c => [c.chapter_id, c]));
  const rows = db.prepare(`
    SELECT p.id, p.chapter_id, c.chapter_name, p.perspektive, p.erzaehlzeit,
           p.erzaehler_figur_id, f.fig_id AS erzaehler_fig_id, f.name AS erzaehler_figur_name, p.erzaehler_figur,
           p.pov_konfidenz, p.pov_beleg, p.pov_abweichung, p.intensitaet,
           p.intensitaet_begruendung, p.zusammenfassung, p.sort_order, p.updated_at
      FROM chapter_narrative_profile p
      LEFT JOIN chapters c ON c.chapter_id = p.chapter_id
      LEFT JOIN figures  f ON f.id = p.erzaehler_figur_id
     WHERE p.book_id = ? AND p.user_email IS ? AND p.chapter_id IS NOT NULL
  `).all(bookIdInt, email)
    .filter(r => liveById.has(r.chapter_id))
    .sort((a, b) => liveById.get(a.chapter_id).pos - liveById.get(b.chapter_id).pos);
  const bs = getBookSettings(bookIdInt, email);
  const declared = { erzaehlperspektive: bs?.erzaehlperspektive || null, erzaehlzeit: bs?.erzaehlzeit || null };
  if (!rows.length) return { chapters: [], declared, updated_at: null, missingChapters: [], plannedChapters: [] };
  // Abweichung zur Lese-Zeit aus der aktuellen Soll-Erzählform berechnen (statt aus
  // dem beim Lauf gespeicherten Flag) — so bleibt die Anzeige korrekt, auch wenn der
  // Autor die Soll-Perspektive/-zeit nach dem Analyselauf ändert, und Perspektiv- vs.
  // Tempus-Abweichung sind getrennt. Ein gemischtes Kapitel ist nur ein Hinweis.
  const chapters = rows.map(r => {
    const pov = compareErzaehlform(declared.erzaehlperspektive, r.perspektive);
    const tempus = compareErzaehlform(declared.erzaehlzeit, r.erzaehlzeit);
    return {
      chapter_id: r.chapter_id,
      pos: liveById.get(r.chapter_id).pos,
      kapitel: r.chapter_name || null,
      perspektive: r.perspektive,
      erzaehlzeit: r.erzaehlzeit,
      erzaehler_figur_id: r.erzaehler_figur_id,
      // Öffentliche Figuren-Kennung (Katalog-`id` im Frontend) für Verweise.
      erzaehler_fig_id: r.erzaehler_fig_id || null,
      erzaehler_figur: r.erzaehler_figur_name || r.erzaehler_figur || null,
      pov_konfidenz: r.pov_konfidenz,
      pov_beleg: r.pov_beleg,
      pov_abweichung: pov === 'abweichung',
      pov_gemischt: pov === 'gemischt',
      tempus_abweichung: tempus === 'abweichung',
      tempus_gemischt: tempus === 'gemischt',
      intensitaet: r.intensitaet,
      intensitaet_begruendung: r.intensitaet_begruendung,
      zusammenfassung: r.zusammenfassung,
    };
  });
  // Neuester Stand: behaltene Alt-Zeilen (keepChapterIds) können vorne stehen.
  const updatedAt = rows.reduce((m, r) => (r.updated_at && (!m || r.updated_at > m) ? r.updated_at : m), null);
  // Kapitel mit eigenem Text, aber ohne Profil: nach dem letzten Lauf geschrieben.
  const profiled = new Set(rows.map(r => r.chapter_id));
  const missingChapters = live.filter(c => c.written && !profiled.has(c.chapter_id))
    .map(({ chapter_id, kapitel }) => ({ chapter_id, kapitel }));
  // Angelegt, noch ohne Text: die Spannungskurve zeigt, wie viel Buch noch kommt.
  const plannedChapters = bs?.is_finished ? []
    : live.filter(c => !c.written && c.leaf && !profiled.has(c.chapter_id))
      .map(({ chapter_id, kapitel, pos }) => ({ chapter_id, kapitel, pos }));
  return { chapters, declared, updated_at: updatedAt, missingChapters, plannedChapters };
}

/** Die Kapitel des Buchs in der HEUTIGEN Reihenfolge (Position = Tiefensuche durch den
 *  Baum, wie Seitenleiste und Loader). Gleiche Auswahl wie der Loader der Analyse: ein
 *  ausgeschlossenes Kapitel nimmt seinen ganzen Teilbaum mit. SSoT der Kapitel-Achse von
 *  Karte und Buch-Befund — umsortieren und ausschliessen wirkt damit ohne neuen Lauf.
 *  `written`: eigener Text vorhanden; `leaf`: ohne Unterkapitel. */
function listLiveChapters(bookId) {
  return db.prepare(`
    WITH RECURSIVE live(chapter_id) AS (
      SELECT chapter_id FROM chapters WHERE book_id = ? AND parent_chapter_id IS NULL AND COALESCE(excluded, 0) = 0
      UNION ALL
      SELECT c.chapter_id FROM chapters c JOIN live l ON c.parent_chapter_id = l.chapter_id WHERE COALESCE(c.excluded, 0) = 0
    )
    SELECT c.chapter_id, c.chapter_name AS kapitel,
           EXISTS (SELECT 1 FROM pages p JOIN page_stats s ON s.page_id = p.page_id
                    WHERE p.chapter_id = c.chapter_id AND s.chars > 0) AS written,
           NOT EXISTS (SELECT 1 FROM chapters k WHERE k.parent_chapter_id = c.chapter_id) AS leaf
      FROM chapters c JOIN live l ON l.chapter_id = c.chapter_id
     ORDER BY c.position, c.chapter_id
  `).all(parseInt(bookId)).map((c, pos) => ({ ...c, pos, written: !!c.written, leaf: !!c.leaf }));
}

module.exports = {
  listLiveChapters,
  saveChapterNarrativeProfiles,
  getChapterNarrativeProfile,
};
