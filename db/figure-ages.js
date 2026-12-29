'use strict';
// Persistenz der Alters-Analyse (Job `figur-alter`).
//
// ALLE DREI TABELLEN SIND ABGELEITETE INDEXE: `replaceFigureAges` ersetzt den
// Stand eines Buchs fuer einen User als Ganzes (eine Transaktion). Kein Delta — eine Figur, die
// im neuen Lauf keine Altersangabe mehr hat (Satz umgeschrieben, Angabe
// gestrichen), muesste sonst aktiv geloescht werden, und genau das vergisst man.
//
// `figures` bleibt unberuehrt: `figures.geburtstag` gehoert dem Autor. Das
// Analyse-Ergebnis steht daneben, damit ein Widerspruch sichtbar bleibt statt
// stillschweigend gewinnen zu koennen.

const { db } = require('./connection');
const { NOW_ISO_SQL } = require('./now');
const { parseJsonCol } = require('../lib/json-col');
const { intOrNull } = require('../lib/coerce');

// Figuren gehoeren einem User (`figures.user_email`), der Lauf-Kopf ist pro
// (Buch, User) gespeichert — also ersetzt ein Lauf nur die Zeilen der eigenen
// Figuren. Ein buchweites Loeschen raeumte bei einem geteilten Buch die Alters-
// tabelle der anderen Mitarbeitenden ab, deren Kopf aber weiter „aktuell" meldet.
const _OWN_FIGS = 'figure_id IN (SELECT id FROM figures WHERE book_id = ? AND user_email IS ?)';
const _stmtDelAges = db.prepare(`DELETE FROM figure_ages WHERE book_id = ? AND ${_OWN_FIGS}`);
const _stmtDelBelege = db.prepare(`DELETE FROM figure_age_belege WHERE book_id = ? AND ${_OWN_FIGS}`);

const _stmtInsAge = db.prepare(`
  INSERT INTO figure_ages (
    figure_id, book_id, alter_von, alter_bis, bezugsjahr_von, bezugsjahr_bis,
    geburtsjahr, gerechnet, geburtsjahr_quelle, quelle, konfidenz, widerspruch_json,
    begruendung, scanned_at
  ) VALUES (
    @figure_id, @book_id, @alter_von, @alter_bis, @bezugsjahr_von, @bezugsjahr_bis,
    @geburtsjahr, @gerechnet, @geburtsjahr_quelle, @quelle, @konfidenz, @widerspruch_json,
    @begruendung, ${NOW_ISO_SQL}
  )
`);

const _stmtInsBeleg = db.prepare(`
  INSERT INTO figure_age_belege (
    figure_id, book_id, art, wert, bezugsjahr, zitat, page_id, chapter_id,
    unsicher, begruendung, sort_order
  ) VALUES (
    @figure_id, @book_id, @art, @wert, @bezugsjahr, @zitat, @page_id, @chapter_id,
    @unsicher, @begruendung, @sort_order
  )
`);

const _stmtUpsertScan = db.prepare(`
  INSERT INTO figure_age_scans (
    book_id, user_email, scanned_at, content_sig, age_version, model,
    figuren_total, mit_alter, belege_total, embed_used
  ) VALUES (
    @book_id, @user_email, COALESCE(@scanned_at, ${NOW_ISO_SQL}), @content_sig, @age_version, @model,
    @figuren_total, @mit_alter, @belege_total, @embed_used
  )
  ON CONFLICT(book_id, user_email) DO UPDATE SET
    scanned_at    = excluded.scanned_at,
    content_sig   = excluded.content_sig,
    age_version   = excluded.age_version,
    model         = excluded.model,
    figuren_total = excluded.figuren_total,
    mit_alter     = excluded.mit_alter,
    belege_total  = excluded.belege_total,
    embed_used    = excluded.embed_used
`);

// Ein Beleg zeigt auf eine Seite, und der Scan laeuft ueber Minuten — die Seite
// kann in der Zwischenzeit geloescht worden sein. Ein FK-Verstoss wuerde die
// ganze Transaktion und damit die komplette Analyse verwerfen; ein fehlendes
// Sprungziel kostet nur den Klick. Gleiche Haltung wie db/lexicon.js.
const _stmtPageExists = db.prepare('SELECT 1 FROM pages WHERE page_id = ?');
const _stmtChapterExists = db.prepare('SELECT 1 FROM chapters WHERE chapter_id = ?');
function _safePageId(id) { return id != null && _stmtPageExists.get(id) ? id : null; }
function _safeChapterId(id) { return id != null && _stmtChapterExists.get(id) ? id : null; }
// Dieselbe Ursache eine Ebene hoeher: eine Figur, die waehrend des Laufs
// verschwindet (Komplettanalyse-Reconcile, manuelles Loeschen), darf den Lauf
// nicht verwerfen — ihre Zeile faellt einfach weg.
const _stmtFigureExists = db.prepare('SELECT 1 FROM figures WHERE id = ? AND book_id = ? AND user_email IS ?');


/**
 * Full-Replace des Alters-Index eines Buchs fuer die Figuren eines Users.
 * @param {number} bookId
 * @param {string} userEmail
 * @param {object} payload  { rows: [{ figure_id, …, belege: [] }], scan: {…} };
 *   `scan.scanned_at` = Zeitpunkt, zu dem der Lauf das Buch GELESEN hat (ISO) — was
 *   danach geaendert wurde, macht den Stand veraltet. Ohne Angabe gilt jetzt.
 */
const replaceFigureAges = db.transaction((bookId, userEmail, { rows = [], scan = {} } = {}) => {
  const em = userEmail || null;
  _stmtDelBelege.run(bookId, bookId, em);
  _stmtDelAges.run(bookId, bookId, em);

  let belegeTotal = 0, mitAlter = 0;
  for (const r of rows) {
    const figureId = intOrNull(r.figure_id);
    if (figureId == null || !_stmtFigureExists.get(figureId, bookId, em)) continue;
    _stmtInsAge.run({
      figure_id: figureId,
      book_id: bookId,
      alter_von: intOrNull(r.alter_von),
      alter_bis: intOrNull(r.alter_bis),
      bezugsjahr_von: intOrNull(r.bezugsjahr_von),
      bezugsjahr_bis: intOrNull(r.bezugsjahr_bis),
      geburtsjahr: intOrNull(r.geburtsjahr),
      gerechnet: intOrNull(r.gerechnet),
      geburtsjahr_quelle: r.geburtsjahr_quelle || null,
      quelle: r.quelle || null,
      konfidenz: Number.isFinite(Number(r.konfidenz)) ? Number(r.konfidenz) : 0,
      widerspruch_json: r.widerspruch ? JSON.stringify(r.widerspruch) : null,
      begruendung: r.begruendung || null,
    });
    if (intOrNull(r.alter_von) != null) mitAlter++;
    let i = 0;
    for (const b of (r.belege || [])) {
      const wert = intOrNull(b.wert);
      const zitat = typeof b.zitat === 'string' ? b.zitat.trim() : '';
      if (wert == null || !zitat) continue;
      if (!['alter', 'geburtsjahr', 'todesjahr'].includes(b.art)) continue;
      _stmtInsBeleg.run({
        figure_id: figureId,
        book_id: bookId,
        art: b.art,
        wert,
        bezugsjahr: intOrNull(b.bezugsjahr),
        zitat: zitat.slice(0, 400),
        page_id: _safePageId(intOrNull(b.page_id)),
        chapter_id: _safeChapterId(intOrNull(b.chapter_id)),
        unsicher: b.unsicher ? 1 : 0,
        begruendung: b.begruendung ? String(b.begruendung).slice(0, 400) : null,
        sort_order: i++,
      });
      belegeTotal++;
    }
  }

  _stmtUpsertScan.run({
    book_id: bookId,
    user_email: userEmail || '',
    scanned_at: scan.scanned_at || null,
    content_sig: scan.content_sig || null,
    age_version: intOrNull(scan.age_version) ?? 0,
    model: scan.model || null,
    figuren_total: intOrNull(scan.figuren_total) ?? 0,
    mit_alter: mitAlter,
    belege_total: belegeTotal,
    embed_used: scan.embed_used ? 1 : 0,
  });
  return { rows: rows.length, mitAlter, belegeTotal };
});

const _stmtTouchScan = db.prepare('UPDATE figure_age_scans SET scanned_at = ? WHERE book_id = ? AND user_email = ?');
/** Uebersprungener Lauf: Text und Figurenstamm sind geprueft unveraendert, der Stand
 *  gilt also ab `scannedAt`. Ohne Nachziehen meldete die Karte weiter „veraltet",
 *  sobald irgendetwas `figures.updated_at` hebt (jede Komplettanalyse). */
function touchFigureAgeScan(bookId, userEmail, scannedAt) {
  _stmtTouchScan.run(scannedAt, bookId, userEmail || '');
}

/** Der Lauf-Kopf („Stand vom", Delta-Skip-Signatur). null, wenn noch nie gescannt. */
function getFigureAgeScan(bookId, userEmail) {
  return db.prepare(
    'SELECT * FROM figure_age_scans WHERE book_id = ? AND user_email = ?'
  ).get(bookId, userEmail || '') || null;
}

/** Juengster Stand des Figurenstamms (ohne verworfene Figuren) — gegen `scanned_at`
 *  verglichen zeigt er, ob die Komplettanalyse oder ein Steckbrief-Edit nach dem
 *  Lauf kam. Bewusst grob (jedes Figurenfeld zaehlt): die Karte meldet „veraltet",
 *  der Delta-Skip des Jobs bleibt die genaue Pruefung. */
function latestFigureUpdate(bookId, userEmail) {
  return db.prepare(
    'SELECT MAX(updated_at) AS t FROM figures WHERE book_id = ? AND user_email IS ? AND stale = 0'
  ).get(bookId, userEmail || null)?.t || null;
}

/** Alters-Zeilen eines Buchs, nach `figures.fig_id` geschluesselt — das ist die
 *  Kennung, die GET /figures/:book_id nach vorne gibt (`id`), und damit die
 *  einzige, an der das Frontend die Tabelle an den Katalog haengen kann. */
function listFigureAges(bookId, userEmail) {
  const rows = db.prepare(`
    SELECT fa.*, f.fig_id, f.name
    FROM figure_ages fa
    JOIN figures f ON f.id = fa.figure_id
    WHERE fa.book_id = ? AND f.user_email IS ?
  `).all(bookId, userEmail || null);
  const belege = db.prepare(`
    SELECT b.figure_id, b.art, b.wert, b.bezugsjahr, b.zitat, b.page_id, b.chapter_id,
           b.unsicher, b.begruendung, p.page_name, c.chapter_name
    FROM figure_age_belege b
    JOIN figures f ON f.id = b.figure_id
    LEFT JOIN pages p    ON p.page_id = b.page_id
    LEFT JOIN chapters c ON c.chapter_id = b.chapter_id
    WHERE b.book_id = ? AND f.user_email IS ?
    ORDER BY b.figure_id, b.sort_order
  `).all(bookId, userEmail || null);
  const byFig = new Map();
  for (const b of belege) {
    if (!byFig.has(b.figure_id)) byFig.set(b.figure_id, []);
    byFig.get(b.figure_id).push({
      art: b.art, wert: b.wert, bezugsjahr: b.bezugsjahr, zitat: b.zitat,
      page_id: b.page_id, page_name: b.page_name || null,
      chapter_id: b.chapter_id, chapter_name: b.chapter_name || null,
      unsicher: !!b.unsicher, begruendung: b.begruendung || null,
    });
  }
  return rows.map(r => ({
    fig_id: r.fig_id,
    name: r.name,
    alter_von: r.alter_von,
    alter_bis: r.alter_bis,
    bezugsjahr_von: r.bezugsjahr_von,
    bezugsjahr_bis: r.bezugsjahr_bis,
    geburtsjahr: r.geburtsjahr,
    gerechnet: r.gerechnet,
    geburtsjahr_quelle: r.geburtsjahr_quelle,
    quelle: r.quelle,
    konfidenz: r.konfidenz,
    widerspruch: parseJsonCol(r.widerspruch_json),
    begruendung: r.begruendung,
    scanned_at: r.scanned_at,
    belege: byFig.get(r.figure_id) || [],
  }));
}

/** Geburtsjahre aus der Alters-Analyse, die als Ersatz für einen leeren Steckbrief
 *  taugen: aus dem damaligen Steckbrief oder aus dem Text, nicht aus dem
 *  Zeitstrahl-Geburtsereignis (das hängt oft an der falschen Figur).
 *
 *  Ein Textjahr zählt, wenn ein sicherer Beleg (`unsicher = 0`) genau dieses Jahr
 *  nennt und der Text kein zweites Geburtsjahr dagegenstellt (`geburtsjahrText`).
 *  Bewusst NICHT über `konfidenz`: die gehört zum Alter der Zeile — ohne
 *  Altersangabe und ohne Zeitlinie ist sie 0, obwohl das Geburtsjahr belegt ist.
 *  Map<figures.id, geburtsjahr>. */
function listAnalysedBirthYears(bookId, userEmail) {
  const rows = db.prepare(`
    SELECT fa.figure_id, fa.geburtsjahr, fa.widerspruch_json
    FROM figure_ages fa
    JOIN figures f ON f.id = fa.figure_id
    WHERE fa.book_id = ? AND f.user_email IS ?
      AND fa.geburtsjahr IS NOT NULL
      AND (fa.geburtsjahr_quelle = 'kuratiert'
           OR (fa.geburtsjahr_quelle = 'text' AND EXISTS (
                 SELECT 1 FROM figure_age_belege b
                 WHERE b.figure_id = fa.figure_id AND b.art = 'geburtsjahr'
                   AND b.wert = fa.geburtsjahr AND b.unsicher = 0)))
  `).all(bookId, userEmail || null);
  const out = new Map();
  for (const r of rows) {
    const w = parseJsonCol(r.widerspruch_json);
    if (Array.isArray(w) && w.some(x => x?.typ === 'geburtsjahrText')) continue;
    out.set(r.figure_id, r.geburtsjahr);
  }
  return out;
}

module.exports = { replaceFigureAges, touchFigureAgeScan, getFigureAgeScan, listFigureAges, listAnalysedBirthYears, latestFigureUpdate };
