'use strict';
// Kapitel-Erzaehlprofil (Komplettanalyse-Phase). Full-Replace pro (Buch,
// User): die Phase regeneriert das gesamte Profil bei jedem Lauf (nur wenn der
// Konsolidierungs-Checkpoint nicht greift). Themen als CASCADE-Kind.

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

// Full-Replace pro (Buch, User): die Phase regeneriert das gesamte Profil bei jedem
// Lauf (nur wenn der Konsolidierungs-Checkpoint nicht greift). Themen als CASCADE-Kind.
// Ausnahme `opts.keepChapterIds`: Kapitel, deren Profil-Call im Multi-Pass scheiterte —
// ihre bisherige Zeile bleibt stehen, statt mit dem Full-Replace zu verschwinden.
//
// sort_order = Position des Kapitels in der Buchreihenfolge (`opts.chapterOrder`, Liste
// der chapter_ids wie der Job sie liest; ohne sie die Kapitel-`position`), NICHT die
// Array-Position der Modell-Antwort: der Buch-Befund liest daraus seine Kapitel-Achse,
// und ein vertauschtes Antwort-Array verschöbe jede Lücken- und Spannen-Messung.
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
    const insT = db.prepare(
      'INSERT INTO chapter_narrative_themes (profile_id, thema, typ, belege, sort_order) VALUES (?, ?, ?, ?, ?)'
    );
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
      const { lastInsertRowid: pid } = insP.run(
        bookIdInt, email, chId, p.perspektive || null, p.erzaehlzeit || null,
        figRowId, figRowId ? null : (figName || null),
        konf, p.pov_beleg || null, inten, p.intensitaet_begruendung || null, p.zusammenfassung || null, rankOf(chId),
      );
      const themen = Array.isArray(p.themen) ? p.themen : [];
      themen.forEach((t, j) => {
        const thema = (t && typeof t === 'object') ? (t.thema || '') : String(t || '');
        const trimmed = String(thema).trim();
        if (!trimmed) return;
        // belege: Array wörtlicher Zitate → JSON. Legacy-Einzelstring (t.beleg)
        // wird tolerant ins Array gehoben. Leeres/kein Beleg → NULL.
        const rawBelege = (t && typeof t === 'object')
          ? (Array.isArray(t.belege) ? t.belege : (t.beleg != null ? [t.beleg] : []))
          : [];
        const belegeArr = rawBelege.map(b => String(b || '').trim()).filter(Boolean);
        const belege = belegeArr.length ? JSON.stringify(belegeArr) : null;
        insT.run(pid, trimmed, (t && typeof t === 'object' && t.typ) || null, belege, j);
      });
      saved++;
    }
  })();
  return saved;
}

/** Liest das aktuelle Kapitel-Erzählprofil eines Buchs (inkl. Themen + deklarierter
 *  Soll-Erzählform für den Abweichungs-Abgleich in der Karte). */
function getChapterNarrativeProfile(bookId, userEmail) {
  const bookIdInt = parseInt(bookId);
  const email = userEmail || null;
  const rows = db.prepare(`
    SELECT p.id, p.chapter_id, c.chapter_name, p.perspektive, p.erzaehlzeit,
           p.erzaehler_figur_id, f.fig_id AS erzaehler_fig_id, f.name AS erzaehler_figur_name, p.erzaehler_figur,
           p.pov_konfidenz, p.pov_beleg, p.pov_abweichung, p.intensitaet,
           p.intensitaet_begruendung, p.zusammenfassung, p.sort_order, p.updated_at
      FROM chapter_narrative_profile p
      LEFT JOIN chapters c ON c.chapter_id = p.chapter_id
      LEFT JOIN figures  f ON f.id = p.erzaehler_figur_id
     WHERE p.book_id = ? AND p.user_email IS ? AND p.chapter_id IS NOT NULL
     ORDER BY p.sort_order, p.id
  `).all(bookIdInt, email);
  const bs = getBookSettings(bookIdInt, email);
  const declared = { erzaehlperspektive: bs?.erzaehlperspektive || null, erzaehlzeit: bs?.erzaehlzeit || null };
  if (!rows.length) return { chapters: [], declared, updated_at: null, missingChapters: [] };
  const themeRows = db.prepare(`
    SELECT profile_id, thema, typ, belege FROM chapter_narrative_themes
     WHERE profile_id IN (SELECT id FROM chapter_narrative_profile WHERE book_id = ? AND user_email IS ? AND chapter_id IS NOT NULL)
     ORDER BY profile_id, sort_order, id
  `).all(bookIdInt, email);
  const parseBelege = (raw) => {
    if (!raw) return [];
    try {
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr.map(b => String(b || '').trim()).filter(Boolean) : [];
    } catch { return String(raw).trim() ? [String(raw).trim()] : []; }
  };
  const byPid = new Map();
  for (const t of themeRows) {
    if (!byPid.has(t.profile_id)) byPid.set(t.profile_id, []);
    byPid.get(t.profile_id).push({ thema: t.thema, typ: t.typ, belege: parseBelege(t.belege) });
  }
  // Abweichung zur Lese-Zeit aus der aktuellen Soll-Erzählform berechnen (statt aus
  // dem beim Lauf gespeicherten Flag) — so bleibt die Anzeige korrekt, auch wenn der
  // Autor die Soll-Perspektive/-zeit nach dem Analyselauf ändert, und Perspektiv- vs.
  // Tempus-Abweichung sind getrennt. 'gemischt' als Soll ist tolerant (nie Abweichung).
  const deviates = (soll, ist) => !!(soll && soll !== 'gemischt' && ist && ist !== soll);
  const chapters = rows.map(r => ({
    chapter_id: r.chapter_id,
    kapitel: r.chapter_name || null,
    perspektive: r.perspektive,
    erzaehlzeit: r.erzaehlzeit,
    erzaehler_figur_id: r.erzaehler_figur_id,
    // Öffentliche Figuren-Kennung (Katalog-`id` im Frontend) für Verweise.
    erzaehler_fig_id: r.erzaehler_fig_id || null,
    erzaehler_figur: r.erzaehler_figur_name || r.erzaehler_figur || null,
    pov_konfidenz: r.pov_konfidenz,
    pov_beleg: r.pov_beleg,
    pov_abweichung: deviates(declared.erzaehlperspektive, r.perspektive),
    tempus_abweichung: deviates(declared.erzaehlzeit, r.erzaehlzeit),
    intensitaet: r.intensitaet,
    intensitaet_begruendung: r.intensitaet_begruendung,
    zusammenfassung: r.zusammenfassung,
    themen: byPid.get(r.id) || [],
  }));
  // Neuester Stand: behaltene Alt-Zeilen (keepChapterIds) können vorne stehen.
  const updatedAt = rows.reduce((m, r) => (r.updated_at && (!m || r.updated_at > m) ? r.updated_at : m), null);
  return { chapters, declared, updated_at: updatedAt, missingChapters: _missingChapters(bookIdInt, email) };
}

/** Kapitel mit eigenem Text, die (noch) kein Profil haben — typisch: nach dem letzten
 *  Lauf geschriebene Kapitel. Gleiche Auswahl wie der Loader der Analyse: ein
 *  ausgeschlossenes Kapitel nimmt seinen ganzen Teilbaum mit, Kapitel ohne Text
 *  (page_stats.chars = 0) bekommen nie ein Profil. Buchreihenfolge wie die Seitenleiste. */
function _missingChapters(bookId, email) {
  return db.prepare(`
    WITH RECURSIVE live(chapter_id) AS (
      SELECT chapter_id FROM chapters WHERE book_id = ? AND parent_chapter_id IS NULL AND COALESCE(excluded, 0) = 0
      UNION ALL
      SELECT c.chapter_id FROM chapters c JOIN live l ON c.parent_chapter_id = l.chapter_id WHERE COALESCE(c.excluded, 0) = 0
    )
    SELECT c.chapter_id, c.chapter_name AS kapitel
      FROM chapters c JOIN live l ON l.chapter_id = c.chapter_id
     WHERE EXISTS (SELECT 1 FROM pages p JOIN page_stats s ON s.page_id = p.page_id
                    WHERE p.chapter_id = c.chapter_id AND s.chars > 0)
       AND NOT EXISTS (SELECT 1 FROM chapter_narrative_profile n
                        WHERE n.book_id = ? AND n.user_email IS ? AND n.chapter_id = c.chapter_id)
     ORDER BY c.position, c.chapter_id
  `).all(bookId, bookId, email);
}

module.exports = {
  saveChapterNarrativeProfiles,
  getChapterNarrativeProfile,
};
