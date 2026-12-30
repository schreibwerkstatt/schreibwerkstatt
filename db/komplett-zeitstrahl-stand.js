'use strict';
// Passt der Buch-Zeitstrahl zu den gespeicherten Ereignissen? Der Stand hält fest, aus
// welchen `figure_events` er zuletzt gebaut wurde, dazu die KI-Antwort dieses Aufbaus.
// So kostet ein Lauf ohne neue Ereignisse keinen Call, und ein Abbruch vor dem Aufbau
// bleibt sichtbar, bis ihn ein Lauf nachholt (docs/komplett.md «Zeitstrahl-Stand»).
//
// Checkpoint-Daten: `eingabe` Hash der Ereignisse (null = geleert, Aufbau steht aus),
// `roh` = ohne KI-Konsolidierung gespeichert, weil der Call scheiterte, `call` + `antwort`
// = Signatur und Gruppen der letzten KI-Antwort.
const crypto = require('crypto');
const { db } = require('./connection');
require('./migrations');
const { saveCheckpoint, loadCheckpoint } = require('./job-checkpoints');
const { CONSOLIDATION_CP_TYPE } = require('./komplett-page-state');
const { listFigureEventsForTimeline, saveZeitstrahlEvents } = require('./zeitstrahl');

const TIMELINE_CP_TYPE = 'komplett-zeitstrahl';

// Ohne Namen: der Zeitstrahl verweist auf ids und liest sie erst bei der Anzeige.
const _FELDER = ['fig_id', 'datum', 'datum_label', 'datum_year', 'datum_month', 'datum_day', 'datum_ende_year',
  'datum_ende_month', 'datum_ende_day', 'story_tag', 'datum_unsicher', 'subtyp', 'ereignis', 'evt_typ', 'bedeutung', 'page_id', 'chapter_id'];

/** Fingerabdruck der Ereignisse, unabhängig von ihrer Reihenfolge.
 *  @param {Array} rows  zeitstrahl.js#listFigureEventsForTimeline */
function timelineInput(rows) {
  const lines = rows.map(r => JSON.stringify(_FELDER.map(f => r[f] ?? null))).sort();
  return crypto.createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 16);
}

const _load = (bookId, email) => loadCheckpoint(TIMELINE_CP_TYPE, bookId, email);
const _patch = (bookId, email, patch) => saveCheckpoint(TIMELINE_CP_TYPE, bookId, email, { ..._load(bookId, email), ...patch });
const _current = (bookId, email) => timelineInput(listFigureEventsForTimeline(parseInt(bookId), email));

/** Fehlt der Aufbau zu den heutigen Ereignissen? Ohne Stand ist nichts bekannt: false. */
function timelineOpen(bookId, email) {
  const s = _load(bookId, email);
  return !!s && s.eingabe !== _current(bookId, email);
}

/** Soll ein Lauf, der ohnehin arbeitet, den Zeitstrahl bauen? Auch dann, wenn der letzte
 *  Aufbau nur der Ersatz für einen gescheiterten KI-Call war. */
function timelineDue(bookId, email) {
  return !!_load(bookId, email)?.roh || timelineOpen(bookId, email);
}

/** Warnungs-Keys der Katalog-Schritte, die seit einem Volllauf offen sind (`offen` im
 *  Konsolidierungs-Checkpoint). Den Zeitstrahl kann ein Delta-Lauf nachgeholt haben:
 *  massgeblich ist sein eigener Stand. */
function openCatalogSteps(bookId, email) {
  const offen = loadCheckpoint(CONSOLIDATION_CP_TYPE, bookId, email)?.offen || [];
  return offen.filter(k => k !== 'job.warn.timelineFailed' || timelineDue(bookId, email));
}

/** Vor dem ersten Block eines Delta-Laufs: ohne Stand gilt der heutige Zeitstrahl als
 *  passend, sonst fiele eine Änderung dieses Laufs nicht auf. */
function seedTimelineState(bookId, email) {
  if (!_load(bookId, email)) saveCheckpoint(TIMELINE_CP_TYPE, bookId, email, { eingabe: _current(bookId, email) });
}

/** Zeitstrahl leeren, weil neue Ereignisse folgen; offen, bis ein Aufbau gelingt. */
function openTimeline(bookId, email) {
  db.transaction(() => {
    saveZeitstrahlEvents(parseInt(bookId), email, []);
    _patch(bookId, email, { eingabe: null, roh: false });
  })();
}

/** Aufbau gespeichert. `eingabe`: Fingerabdruck der gelesenen Zeilen, nicht der heutigen —
 *  der Autor kann während des KI-Calls Ereignisse ändern. */
function closeTimeline(bookId, email, { eingabe, roh = false, call, antwort }) {
  _patch(bookId, email, { eingabe, roh, ...(call ? { call, antwort } : {}) });
}

/** `run` ändert nur Kapitelbezüge (page-chapter-follow.js): der Zeitstrahl zieht mit, ein
 *  passender Stand bleibt darum passend und der nächste Lauf baut nicht neu. */
function keepTimelineState(bookId, emails, run) {
  const passend = emails.filter(e => e && _load(bookId, e) && !timelineOpen(bookId, e));
  run();
  for (const e of passend) _patch(bookId, e, { eingabe: _current(bookId, e) });
}

/** Antwort des letzten Aufbaus, wenn derselbe Call sie erzeugt hätte; sonst null. */
function timelineAnswer(bookId, email, call) {
  const s = _load(bookId, email);
  return s?.call === call && Array.isArray(s.antwort) ? s.antwort : null;
}

/** «Neu erstellen» und «Cache leeren»: die nächste Konsolidierung fragt wieder das Modell. */
function forgetTimelineAnswer(bookId, email) {
  if (_load(bookId, email)) _patch(bookId, email, { call: null, antwort: null });
}

module.exports = {
  timelineInput, timelineOpen, timelineDue, openCatalogSteps, seedTimelineState, openTimeline, closeTimeline, keepTimelineState,
  timelineAnswer, forgetTimelineAnswer,
};
