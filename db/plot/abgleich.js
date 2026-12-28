'use strict';
// «Plan gegen Text»: Ergebnis der KI-Prüfung je Beat (Facade: db/plot.js, Job:
// routes/jobs/plot-abgleich.js). Ein geprüfter Beleg geht dem Ähnlichkeits-Index vor;
// eingemischt wird er an der einen Lesestelle der Fundstellen (anchor.js).

const crypto = require('crypto');
const { db } = require('../connection');

const ERGEBNISSE = Object.freeze(['passt', 'abweichung', 'angedeutet', 'nicht_gefunden']);

/** Signatur des geplanten Inhalts: nur Titel und Beschreibung, sie sind das, was geprüft wird. */
function beatSig(beat) {
  const text = `${String(beat?.titel || '').trim()}\n${String(beat?.beschreibung || '').trim()}`;
  return crypto.createHash('sha1').update(text, 'utf8').digest('hex');
}

// Verworfene Beats zählen nirgends (die Zeile bleibt für den Fall der Rückkehr).
// «Nicht gefunden» hängt an keinem Abschnitt und veraltet, sobald im Buch
// irgendetwas gespeichert wurde. Ein Ergebnis über mehrere Abschnitte hängt an jedem
// davon (`plot_beat_abgleich_stellen`), nicht nur am gezeigten.
const _SELECT = `
  SELECT a.beat_id, a.book_id, a.page_id, a.ergebnis, a.satz, a.zitat, a.gewollt, a.beat_sig, a.page_sig, a.geprueft_at,
         p.page_name, b.titel, b.beschreibung, b.status,
         CASE WHEN a.page_id IS NOT NULL
              THEN julianday(p.updated_at) > julianday(a.geprueft_at)
                OR EXISTS (SELECT 1 FROM plot_beat_abgleich_stellen s JOIN pages x ON x.page_id = s.page_id
                            WHERE s.beat_id = a.beat_id AND julianday(x.updated_at) > julianday(a.geprueft_at))
              ELSE EXISTS (SELECT 1 FROM pages x WHERE x.book_id = a.book_id AND julianday(x.updated_at) > julianday(a.geprueft_at))
         END AS text_neu,
         (SELECT json_group_array(json_object('page_id', s.page_id, 'page_sig', s.page_sig))
            FROM plot_beat_abgleich_stellen s WHERE s.beat_id = a.beat_id) AS weitere
    FROM plot_beat_abgleich a
    JOIN plot_beats b ON b.id = a.beat_id
    LEFT JOIN pages p ON p.page_id = a.page_id
   WHERE b.verworfen = 0
     AND (a.page_id IS NOT NULL OR a.ergebnis = 'nicht_gefunden')
`;
const _forBook = db.prepare(`${_SELECT} AND b.book_id = ? AND b.user_email = ?`);
const _forBeat = db.prepare(`${_SELECT} AND a.beat_id = ?`);

function _row(r) {
  return {
    beat_id: r.beat_id, page_id: r.page_id, page_name: r.page_name || null, ergebnis: r.ergebnis,
    satz: r.satz || null, zitat: r.zitat || null, gewollt: !!r.gewollt, geprueft_at: r.geprueft_at,
    text_neu: !!r.text_neu, beat_neu: r.beat_sig !== beatSig(r),
    // Alle Abschnitte, an denen das Ergebnis hängt, mit ihrem Text-Stand beim Prüfen.
    stellen: r.page_id == null ? [] : [{ page_id: r.page_id, page_sig: r.page_sig }, ...JSON.parse(r.weitere)],
    geplant: r.status === 'geplant',
  };
}

/** Map beat_id → Prüfung (roh, für den Job: mit `stellen` und getrennten Veraltet-Gründen). */
function abgleichRows(bookId, userEmail) {
  return new Map(_forBook.all(parseInt(bookId), userEmail).map(r => [r.beat_id, _row(r)]));
}

// Form für Board und Leser: ein Flag `veraltet`, keine Signaturen.
function _public({ stellen, text_neu, beat_neu, beat_id, geplant, ...r }) {
  return { ...r, veraltet: text_neu || beat_neu };
}

/** Prüfungen in die Fundstellen-Map (beat_id → { count, top, … }) einmischen: der
 *  geprüfte Abschnitt steht zuoberst und zählt als Beleg, `geprueft` trägt das
 *  Ergebnis. Eine veraltete Prüfung hängt nur als `abgleich` daran. Bei einem geplanten
 *  Beat zählt nur ein erzähltes Ereignis als Beleg («steht schon im Text»): dass es
 *  fehlt oder nur angedeutet ist, ist dort der Normalfall. */
function mergeAbgleich(map, rows, { includeHidden = false } = {}) {
  for (const [beatId, row] of rows) {
    const pub = _public(row);
    const e = map.get(beatId) || { count: 0, top: [], bestRerank: null, ...(includeHidden ? { hidden: [], hiddenCount: 0 } : {}) };
    e.abgleich = pub;
    map.set(beatId, e);
    if (pub.veraltet) continue;
    // «So gewollt»: der Autor hat die Abweichung abgenickt, sie ist kein Befund mehr.
    e.geprueft = pub.gewollt && !row.geplant ? 'passt' : pub.ergebnis;
    if (pub.page_id == null || (row.geplant && pub.ergebnis === 'angedeutet')) continue;
    const rest = e.top.filter(o => o.page_id !== pub.page_id);
    if (rest.length === e.top.length) e.count += 1;
    e.top = [{
      kind: 'page', page_id: pub.page_id, page_name: pub.page_name, scene_titel: null,
      snippet: pub.zitat, score: null, rerank: null, source: 'abgleich', geprueft: true,
    }, ...rest];
  }
  return map;
}

function abgleichRowsForBeat(beatId) {
  return new Map(_forBeat.all(parseInt(beatId)).map(r => [r.beat_id, _row(r)]));
}

// Ein Haken «so gewollt» überlebt die Neuprüfung nur für denselben Befund: Plan und
// Ergebnis gleich, dazu der Text aller Stellen oder der Satz unverändert. Sagt die Prüfung nach einer
// Textänderung etwas anderes, hat der Autor DAS noch nicht abgenickt. Der Guard im
// SELECT verwirft einen Beat, der während des Laufs gelöscht wurde, ebenso einen
// Abschnitt, der weg oder in einem anderen Buch ist.
const _upsert = db.prepare(`
  INSERT INTO plot_beat_abgleich (beat_id, book_id, page_id, ergebnis, satz, zitat, beat_sig, page_sig, model, geprueft_at)
  SELECT b.id, b.book_id, @pageId, @ergebnis, @satz, @zitat, @beatSig, @pageSig, @model, @geprueftAt
    FROM plot_beats b
   WHERE b.id = @beatId
     AND (@pageId IS NULL OR EXISTS (SELECT 1 FROM pages p WHERE p.page_id = @pageId AND p.book_id = b.book_id))
  ON CONFLICT(beat_id) DO UPDATE SET
    gewollt = CASE WHEN plot_beat_abgleich.beat_sig = excluded.beat_sig AND plot_beat_abgleich.ergebnis = excluded.ergebnis
                        AND (@textGleich = 1 OR plot_beat_abgleich.satz IS excluded.satz)
                   THEN plot_beat_abgleich.gewollt ELSE 0 END,
    page_id = excluded.page_id, ergebnis = excluded.ergebnis, satz = excluded.satz, zitat = excluded.zitat,
    beat_sig = excluded.beat_sig, page_sig = excluded.page_sig, model = excluded.model, geprueft_at = excluded.geprueft_at
`);
const _clearStellen = db.prepare('DELETE FROM plot_beat_abgleich_stellen WHERE beat_id = ?');
const _addStelle = db.prepare(`
  INSERT OR IGNORE INTO plot_beat_abgleich_stellen (beat_id, page_id, page_sig)
  SELECT b.id, p.page_id, @pageSig
    FROM plot_beats b JOIN pages p ON p.book_id = b.book_id
   WHERE b.id = @beatId AND p.page_id = @pageId
`);

/** Ergebnis speichern. `weitere` = [{ pageId, pageSig }]: die übrigen Abschnitte, an
 *  denen es hängt (ohne `pageId`). */
const saveAbgleich = db.transaction(({ beatId, pageId = null, ergebnis, satz = null, zitat = null, beatSig: sig, pageSig = null, weitere = [], model = null, geprueftAt }) => {
  const id = parseInt(beatId);
  const neu = new Map([[pageId, pageSig], ...weitere.map(w => [w.pageId, w.pageSig])]);
  const alt = abgleichRowsForBeat(id).get(id)?.stellen || [];
  const textGleich = alt.length > 0 && alt.every(s => neu.get(s.page_id) === s.page_sig);
  const saved = _upsert.run({
    beatId: id, pageId: pageId != null ? parseInt(pageId) : null, ergebnis, textGleich: textGleich ? 1 : 0,
    satz: satz || null, zitat: zitat || null, beatSig: sig, pageSig, model, geprueftAt,
  }).changes > 0;
  if (!saved) return false;
  _clearStellen.run(id);
  for (const w of weitere) _addStelle.run({ beatId: id, pageId: w.pageId, pageSig: w.pageSig });
  return true;
});

/** Text gespeichert, aber unverändert → nur den Stand nachziehen. */
const _touch = db.prepare('UPDATE plot_beat_abgleich SET geprueft_at = ? WHERE beat_id = ?');
function touchAbgleich(beatId, geprueftAt) { return _touch.run(geprueftAt, parseInt(beatId)).changes > 0; }

const _gewollt = db.prepare('UPDATE plot_beat_abgleich SET gewollt = ? WHERE beat_id = ?');
function setAbgleichGewollt(beatId, gewollt) { return _gewollt.run(gewollt ? 1 : 0, parseInt(beatId)).changes > 0; }

module.exports = {
  ERGEBNISSE, beatSig, abgleichRows, abgleichRowsForBeat, mergeAbgleich,
  saveAbgleich, touchAbgleich, setAbgleichGewollt,
};
