'use strict';
// Geburt einer Figur aus den vorhandenen Daten — Steckbrief-Feld `geburtstag`,
// sicher datiertes Geburts-Ereignis (Zeitstrahl bzw. figure_events), Alters-Index
// (figure_ages.geburtsjahr). Kein KI-Call, keine Schätzung.
//
// EIGENES MODUL, weil zwei Konsumenten dieselbe Vorrangregel brauchen: das
// Buch-Chat-Werkzeug `get_figure_age` und der Figuren-Block der Chats
// (routes/jobs/shared/queries.js#getFiguren). Liefen sie auseinander, nennte der
// Abschnitts-Chat ein anderes Geburtsjahr als der Buch-Chat.

const { birthEventsForBook } = require('./figure-years');
const { steckbriefGeburt } = require('./datum-parse');
const { listFigureAges } = require('../db/figure-ages');

/** Kandidaten in Vorrang-Reihenfolge: Steckbrief (gehört dem Autor) › Geburts-Ereignis
 *  › Alters-Index. `fig` = { id (figures.id), geburtstag }, `indexRow` = Zeile des
 *  Alters-Index (`geburtsjahr`, `geburtsjahr_quelle`) oder null. Je Kandidat { quelle, y, m, d[, label] }.
 *  Das Geburts-Ereignis zählt nur, wenn es der Figur gehört (lib/figure-years.js#
 *  birthEventsFromRows: «Geburt von Manuel» ist nicht die Geburt der Mutter).
 *  `births` = birthEventsForBook(…), einmal je Buch gelesen, wenn mehrere Figuren
 *  hintereinander aufgelöst werden. */
function birthCandidates(bookId, userEmail, fig, indexRow = null, births = null) {
  const out = [];
  if (fig?.geburtstag) {
    const p = steckbriefGeburt(fig.geburtstag);
    if (Number.isInteger(p.year)) out.push({ quelle: 'steckbrief', y: p.year, m: p.month || null, d: p.day || null, label: fig.geburtstag });
  }
  const evt = fig?.id != null ? (births || birthEventsForBook(bookId, userEmail)).get(fig.id) : null;
  if (evt?.y != null) out.push({ quelle: 'geburts_ereignis', y: evt.y, m: evt.m || null, d: evt.d || null });
  // Ein Indexjahr aus dem Steckbrief oder dem Zeitstrahl ist die Kopie vom letzten
  // Lauf, keine eigene Quelle: neben dem heutigen Wert meldete es einen Widerspruch
  // gegen den Stand, den der Autor gerade korrigiert hat. Allein trägt es weiter.
  const kopie = ['kuratiert', 'zeitstrahl'].includes(indexRow?.geburtsjahr_quelle);
  if (indexRow?.geburtsjahr != null && !(kopie && out.length)) {
    out.push({ quelle: 'alters_index', y: indexRow.geburtsjahr, m: null, d: null });
  }
  return out;
}

/** Erster Kandidat als massgebliche Geburt; `widerspruch` listet alle Quellen, sobald
 *  sie verschiedene Jahre nennen — ein Befund, kein Rauschen. */
function resolveBirth(candidates) {
  const birth = candidates[0] || null;
  const years = new Set(candidates.map(c => c.y));
  return {
    birth,
    widerspruch: years.size > 1 ? candidates.map(c => ({ quelle: c.quelle, jahr: c.y })) : null,
  };
}

/** Massgebliche Geburt je Figur einer Liste (`[{ id, fig_id, geburtstag }]`) als
 *  Map figures.id → { y, m, d, quelle, widerspruch? } — Alters-Index einmal gelesen statt je
 *  Figur. Konsumenten: Schulweg-Route (liefert sie dem Browser, damit Lebenslauf
 *  und Steckbrief mit derselben Geburt rechnen wie `get_figure_age`) und Job
 *  `schulweg-vorschlag`. */
function resolveBirthsForFigures(bookId, userEmail, figs) {
  const ages = new Map(listFigureAges(bookId, userEmail || '').map(a => [a.fig_id, a]));
  const births = birthEventsForBook(bookId, userEmail);
  const out = new Map();
  for (const f of figs || []) {
    const { birth, widerspruch } = resolveBirth(birthCandidates(bookId, userEmail || '', { id: f.id, geburtstag: f.geburtstag }, ages.get(f.fig_id) ?? null, births));
    if (birth) out.set(f.id, { y: birth.y, m: birth.m || null, d: birth.d || null, quelle: birth.quelle, ...(widerspruch ? { widerspruch } : {}) });
  }
  return out;
}

module.exports = { birthCandidates, resolveBirth, resolveBirthsForFigures };
