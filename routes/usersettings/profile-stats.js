'use strict';
// „Meine Statistik" (Karte myStatsCard): aggregierte Kennzahlen ueber alle
// eigenen Buecher. Submodul von routes/usersettings.js (Mount `/me`).
// Kennzahl-Definitionen + Datenquellen: docs/my-stats.md.

const appUsers = require('../../db/app-users');
const { db } = require('../../db/schema');
const { listBookIdsForUser } = require('../../db/book-access');
const bookCategories = require('../../db/book-categories');
const { localIsoDate, localIsoDaysAgo, dayStartIsoOf } = require('../../lib/local-date');
const { NORMSEITE_CHARS } = require('../../lib/normseite');
const { styleLanguage } = require('../../lib/style-lang');
const logger = require('../../logger');
const { sessionEmail } = require('../../lib/acl');
const contentStore = require('../../lib/content-store');
const { listSprints } = require('../../db/writing-sprints');

/** Eigene Buecher des Users (role=owner), bereinigt um Buecher mit
 *  book_settings.exclude_from_stats=1 (z.B. Testbuecher). Basis fuer beide
 *  Profile-Stats-Routen. */
function ownedBooksForStats(email) {
  return _withoutExcluded(listBookIdsForUser(email)
    .filter(r => r.role === 'owner')
    .map(r => r.book_id));
}

/** Alle Bücher, auf die das Konto Zugriff hat (jede Rolle), ohne
 *  exclude_from_stats. Für Daten, die ohnehin pro Konto gefiltert sind
 *  (Schreibsprints): eine Mitautorin sprintet auch in fremden Büchern. */
function accessibleBooksForStats(email) {
  return _withoutExcluded(listBookIdsForUser(email).map(r => r.book_id));
}

function _withoutExcluded(ids) {
  if (!ids.length) return ids;
  const ph = ids.map(() => '?').join(',');
  const excluded = new Set(
    db.prepare(`SELECT book_id FROM book_settings WHERE exclude_from_stats = 1 AND book_id IN (${ph})`)
      .all(...ids).map(r => r.book_id)
  );
  return ids.filter(id => !excluded.has(id));
}

function register(router) {
  /**
   * Aggregierte Schreib-Statistik ueber ALLE eigenen Buecher (role='owner').
   * Inhalts-Kennzahlen (chars/words/tok/pages) live aus `page_stats` — gleiche
   * Quelle wie admin-books, frischer als der Tages-Snapshot. Kapitel-Anzahl live
   * ueber den Content-Store, Wortformen aus dem letzten `book_stats_history`-Snapshot.
   * Schreibzeit aus `writing_time` (per-User). `page_stats`/`book_stats_history`/
   * `writing_time` sind Cache-/Aggregat-Tabellen (kein Content-Store-Verstoss).
   */
  router.get('/profile-stats', async (req, res) => {
    const email = sessionEmail(req);
    const owned = ownedBooksForStats(email);
    const goalMin = appUsers.getUser(email)?.daily_goal_minutes ?? null;
    const empty = { books: 0, chapters: 0, pages: 0, chars: 0, words: 0, unique_words: 0, tok: 0, writing_seconds: 0, lektorat_seconds: 0, today_writing_seconds: 0, daily_goal_minutes: goalMin, by_hour: [], books_detail: [], lektorat: null };
    if (!owned.length) return res.json(empty);
    try {
      const ph = owned.map(() => '?').join(',');
      const content = db.prepare(`
        SELECT COALESCE(SUM(chars), 0) AS chars,
               COALESCE(SUM(words), 0) AS words,
               COALESCE(SUM(tok),   0) AS tok,
               COUNT(*)                AS pages
        FROM page_stats WHERE book_id IN (${ph})
      `).get(...owned);
      // Letzter Snapshot pro Buch (MAX(recorded_at)) — daraus unique_words
      // summieren (Wortformen; ueber Buecher summiert = Naeherung, gleiche
      // Konvention wie chars). Die Kapitelzahl zaehlt live (unten).
      const snap = db.prepare(`
        SELECT COALESCE(SUM(bsh.unique_words), 0)  AS unique_words
        FROM book_stats_history bsh
        JOIN (
          SELECT book_id, MAX(recorded_at) AS mx
          FROM book_stats_history WHERE book_id IN (${ph}) GROUP BY book_id
        ) m ON m.book_id = bsh.book_id AND m.mx = bsh.recorded_at
      `).get(...owned);
      const wt = db.prepare(`
        SELECT COALESCE(SUM(seconds), 0) AS writing_seconds
        FROM writing_time WHERE user_email = ? AND book_id IN (${ph})
      `).get(email, ...owned);
      // Lektoratszeit (Ueberarbeiten) pro User — Gegenstueck zur Schreibzeit.
      const lt = db.prepare(`
        SELECT COALESCE(SUM(seconds), 0) AS lektorat_seconds
        FROM lektorat_time WHERE user_email = ? AND book_id IN (${ph})
      `).get(email, ...owned);
      // Heute geschriebene Sekunden (live) — Basis fuer den Tagesziel-Fortschritt.
      const todayWt = db.prepare(`
        SELECT COALESCE(SUM(seconds), 0) AS s
        FROM writing_time WHERE user_email = ? AND book_id IN (${ph}) AND date = ?
      `).get(email, ...owned, localIsoDate());
      // Tageszeit-Histogramm (Sekunden je Stunde 0-23, lebenslang ueber alle Buecher).
      const byHour = db.prepare(`
        SELECT hour, COALESCE(SUM(seconds), 0) AS seconds
        FROM writing_hour WHERE user_email = ? AND book_id IN (${ph})
        GROUP BY hour ORDER BY hour ASC
      `).all(email, ...owned);
      // Pro-Buch-Detail fuer die Ziel-Uebersicht: live geschriebener Umfang aus
      // page_stats (Cache-Tabelle, kein Content-Store-Verstoss) + die drei
      // Ziel-Felder aus book_settings (Settings, kein Buchinhalt). Buchnamen kommen
      // im Frontend aus der Root-Buchliste (Content-Store-Regel). Es erscheinen
      // ALLE eigenen Buecher (auch ohne Ziel / ohne Inhalt) — Left-Join-Semantik
      // ueber `owned`, damit der Ueberblick vollstaendig ist.
      const perBookRows = db.prepare(`
        SELECT book_id,
               COALESCE(SUM(chars), 0) AS chars,
               COALESCE(SUM(words), 0) AS words,
               COUNT(*)                AS pages
        FROM page_stats WHERE book_id IN (${ph}) GROUP BY book_id
      `).all(...owned);
      const goalRows = db.prepare(`
        SELECT book_id, daily_goal_chars, goal_target_chars, goal_deadline, is_finished
        FROM book_settings WHERE book_id IN (${ph})
      `).all(...owned);
      // Lektorat-Qualitaet: Fundstellen aus dem JEWEILS juengsten page_checks-Eintrag
      // je Seite (= aktueller Befund des Manuskripts) ueber alle eigenen Buecher.
      // Trend = Vergleich des Schnitts pro gepruefter Seite gegen den Stand vor 30
      // Tagen (richtungsneutral, analog Lesbarkeit) — nur ueber die Abschnitte,
      // die zu beiden Zeitpunkten geprueft waren (ein neu gepruefter Abschnitt
      // verschoebe sonst den Schnitt, ohne dass sich etwas verbessert hat).
      // `perNormpage` nutzt den aktuellen Zeichenstand (page_stats) als Naeherung.
      // `checked_at` ist ein UTC-Zeitstempel; der Stichtag ist ein App-Tag. Der
      // Vergleich laeuft darum gegen dessen Beginn als UTC-Instant (dayStartIsoOf)
      // — ein Datumsstring liesse die Zeitzonen-Verschiebung durch.
      // Je Seite genau EINE Zeile (juengster Lauf, bei gleichem Zeitstempel die
      // hoehere id) — ein Join auf MAX(checked_at) zaehlte Gleichstaende doppelt.
      const lektoratRows = (beforeIso) => {
        const cond = beforeIso ? 'AND checked_at < ?' : '';
        const args = beforeIso ? [...owned, beforeIso] : [...owned];
        return db.prepare(`
          SELECT lc.page_id, lc.error_count, COALESCE(ps.chars, 0) AS chars
          FROM (
            SELECT page_id, error_count,
                   ROW_NUMBER() OVER (PARTITION BY page_id ORDER BY checked_at DESC, id DESC) AS rn
            FROM page_checks WHERE book_id IN (${ph}) ${cond}
          ) lc
          LEFT JOIN page_stats ps ON ps.page_id = lc.page_id
          WHERE lc.rn = 1
        `).all(...args);
      };
      const sumFindings = (rows) => rows.reduce((s, r) => s + (Number(r.error_count) || 0), 0);
      const nowRows = lektoratRows(null);
      let lektorat = null;
      if (nowRows.length > 0) {
        const findings = sumFindings(nowRows);
        const chars = nowRows.reduce((s, r) => s + (Number(r.chars) || 0), 0);
        const avgPerPage = findings / nowRows.length;
        const perNormpage = chars > 0 ? findings / (chars / NORMSEITE_CHARS) : null;
        // Stand bis einschliesslich heute − 30 = vor Beginn des Tages heute − 29.
        const pastRows = lektoratRows(dayStartIsoOf(localIsoDaysAgo(29)));
        const pastIds = new Set(pastRows.map(r => r.page_id));
        const commonNow = nowRows.filter(r => pastIds.has(r.page_id));
        const commonIds = new Set(commonNow.map(r => r.page_id));
        const commonPast = pastRows.filter(r => commonIds.has(r.page_id));
        let trend = 0;
        if (commonNow.length > 0) {
          const d = sumFindings(commonNow) / commonNow.length - sumFindings(commonPast) / commonPast.length;
          trend = d > 0.2 ? 1 : d < -0.2 ? -1 : 0;
        }
        lektorat = {
          pagesChecked: nowRows.length,
          totalFindings: findings,
          avgPerPage,
          perNormpage,
          trend,
          trendPages: commonNow.length,
        };
      }

      const perBookMap = new Map(perBookRows.map(r => [r.book_id, r]));
      const goalMap = new Map(goalRows.map(r => [r.book_id, r]));
      // Kategorie je Buch (book_categories-Pool, optional via books.category_id).
      const catMap = bookCategories.getForBooks(owned);
      // Anlagedatum je Buch (Content-Store) als App-Datum: das Frontend erkennt
      // daran, ob ein Buch vor einem Zeitraum schon existierte, auch wenn die
      // Snapshot-Historie nicht so weit zurueckreicht (docs/my-stats.md). Der
      // Zeitstempel ist UTC — sein Datums-Praefix laege nachts einen Tag daneben.
      // Kapitelzahl live (wie Zeichen/Abschnitte), nicht aus dem Vortags-Snapshot.
      const createdMap = new Map();
      let chapters = 0;
      await Promise.all(owned.map(async (bid) => {
        const [book, chs] = await Promise.all([
          contentStore.loadBook(bid).catch(() => null),
          contentStore.listChapters(bid).catch(() => []),
        ]);
        const ts = book?.created_at ? new Date(book.created_at) : null;
        createdMap.set(bid, ts && !isNaN(ts) ? localIsoDate(ts) : null);
        chapters += chs.length;
      }));
      const booksDetail = owned.map((bid) => {
        const c = perBookMap.get(bid) || {};
        const g = goalMap.get(bid) || {};
        const cat = catMap.get(bid) || null;
        return {
          book_id: bid,
          chars: c.chars || 0,
          words: c.words || 0,
          pages: c.pages || 0,
          daily_goal_chars: g.daily_goal_chars ?? null,
          goal_target_chars: g.goal_target_chars ?? null,
          goal_deadline: g.goal_deadline ?? null,
          is_finished: !!g.is_finished,
          created_at: createdMap.get(bid) || null,
          category: cat ? { id: cat.id, name: cat.name, color: cat.color || null } : null,
        };
      });
      res.json({
        books:            owned.length,
        chapters,
        pages:            content?.pages || 0,
        chars:            content?.chars || 0,
        words:            content?.words || 0,
        unique_words:     snap?.unique_words || 0,
        tok:              content?.tok || 0,
        writing_seconds:  wt?.writing_seconds || 0,
        lektorat_seconds: lt?.lektorat_seconds || 0,
        today_writing_seconds: todayWt?.s || 0,
        daily_goal_minutes: goalMin,
        by_hour:          byHour,
        books_detail:     booksDetail,
        lektorat,
      });
    } catch (e) {
      logger.error('[me/profile-stats] DB-Fehler: ' + e.message, { user: email });
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  });

  /**
   * Tages-Zeitreihe fuer den Entwicklungs-Chart — pro Buch aufgeschluesselt.
   * `history`: book_stats_history-Rows aller eigenen Buecher (eine pro (book_id,
   * Tag)). Das Frontend baut daraus sowohl die Gesamt-Kurve (Summe pro Tag) als
   * auch die Pro-Buch-Linien; Buchnamen kommen aus der bereits geladenen
   * Root-Buchliste (kein books-Query hier → Content-Store-Regel).
   * `writing`: Schreib-Sekunden pro (book_id, Tag) (nur aktive Tage).
   * `lektorat`: Lektorats-Sekunden pro (book_id, Tag) (Tagesaggregat aus dem
   * seiten-granularen `lektorat_time`) — fuer den zeitraum-gefilterten Aufwands-Split.
   */
  router.get('/profile-stats-history', (req, res) => {
    const email = sessionEmail(req);
    const owned = ownedBooksForStats(email);
    let sprints;
    try {
      // Schreibsprints aus dem Header (db/writing-sprints.js): Kachel «Sprints».
      // Über alle Bücher des Kontos, nicht nur die eigenen — die Zeilen sind
      // per user_email ohnehin nur die eigenen Sprints.
      sprints = listSprints(email, accessibleBooksForStats(email));
    } catch (e) {
      logger.error('[me/profile-stats-history] DB-Fehler (Sprints): ' + e.message, { user: email });
      return res.status(500).json({ error_code: 'DB_ERROR' });
    }
    if (!owned.length) return res.json({ history: [], writing: [], lektorat: [], sessions: [], hours: [], sprints, languages: {} });
    try {
      const ph = owned.map(() => '?').join(',');
      const history = db.prepare(`
        SELECT book_id, recorded_at, chars, words, tok, page_count, chapter_count, unique_words,
               avg_sentence_len, avg_lix, avg_flesch_de, imported_chars, imported_words, imported_pages
        FROM book_stats_history WHERE book_id IN (${ph})
        ORDER BY recorded_at ASC
      `).all(...owned);
      const writing = db.prepare(`
        SELECT book_id, date, seconds
        FROM writing_time WHERE user_email = ? AND book_id IN (${ph}) AND seconds > 0
        ORDER BY date ASC
      `).all(email, ...owned);
      // Lektorats-Sekunden pro (book_id, Tag) — lektorat_time ist seiten-granular,
      // hier auf Tagesebene aggregiert. Basis fuer den zeitraum-gefilterten
      // Aufwands-Split (Schreiben vs. Ueberarbeiten) im Frontend.
      const lektorat = db.prepare(`
        SELECT book_id, date, SUM(seconds) AS seconds
        FROM lektorat_time WHERE user_email = ? AND book_id IN (${ph}) AND seconds > 0
        GROUP BY book_id, date
        ORDER BY date ASC
      `).all(email, ...owned);
      // Schreib-Sessions (aus writing_session, aus dem Heartbeat abgeleitet): eine
      // Zeile je zusammenhaengendem Schreibabschnitt. `date` = lokales ISO-Datum des
      // Session-Starts → Zeitraum-Filter im Frontend. Basis fuer Session-Kennzahlen.
      // Gespeichert ist je Buch; `started_at`/`ended_at` lassen das Frontend
      // Buchwechsel in einer Sitzung zusammenfassen (computeSessionStats).
      const sessions = db.prepare(`
        SELECT book_id, date, seconds, started_at, ended_at
        FROM writing_session WHERE user_email = ? AND book_id IN (${ph}) AND seconds > 0
        ORDER BY started_at ASC
      `).all(email, ...owned);
      // Tageszeit-Muster je App-Tag (writing_hour.date), ueber Buecher summiert:
      // der Zeitraum-Filter im Frontend. Zeilen ohne Tag (vor Migration 415)
      // zaehlen nur im Gesamtbild `by_hour` von /me/profile-stats.
      const hours = db.prepare(`
        SELECT date, hour, SUM(seconds) AS seconds
        FROM writing_hour WHERE user_email = ? AND book_id IN (${ph}) AND date IS NOT NULL AND seconds > 0
        GROUP BY date, hour
        ORDER BY date ASC, hour ASC
      `).all(email, ...owned);
      // Messsprache je Buch (lib/style-lang.js#styleLanguage): die Lesbarkeit wird
      // je Sprache gemittelt — Flesch nach Amstad und nach Flesch sind zwei Formeln,
      // ein gemischter Schnitt waere keine der beiden Skalen.
      const languages = {};
      for (const r of db.prepare(`SELECT book_id, language FROM book_settings WHERE book_id IN (${ph})`).all(...owned)) {
        languages[r.book_id] = styleLanguage(r.language);
      }
      for (const id of owned) if (!languages[id]) languages[id] = styleLanguage(null);
      res.json({ history, writing, lektorat, sessions, hours, sprints, languages });
    } catch (e) {
      logger.error('[me/profile-stats-history] DB-Fehler: ' + e.message, { user: email });
      res.status(500).json({ error_code: 'DB_ERROR' });
    }
  });
}

module.exports = { register, ownedBooksForStats };
