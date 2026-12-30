'use strict';
// Datumsfeld des Ereignis-Formulars → Datums-Spalten. Gegenstueck zur Vorbelegung
// im Browser (public/js/cards/ereignisse/date.js#eventDateInput): was die Karte
// anzeigt («ca. 07.2023», «09.1939 – 05.1945», «17.10.»), liest dieser Parser
// verlustfrei zurueck; jede andere Schreibweise («Mai 1985», «1939-1945») geht an
// lib/datum-parse.js. Nicht dort, weil dessen Regeln auch die Labels der
// Komplettanalyse zerlegen.
// Umkehrbarkeit gegated: tests/unit/ereignisse-datum-wortlaut.test.mjs.

const { parseDatum, normalizeDatumFields } = require('./datum-parse');

const CIRCA_RE = /^(?:(?:ca|approx|c)\.|(?:ca|circa|approx|etwa|ungefähr|about|around|um)\s|~)\s*/i;

// «17.10.1987» · «10.1987» · «1987» · «17.10.» · «10.» — null, wenn der Text
// anders gebaut ist; false, wenn er so gebaut ist, aber kein Datum ergibt.
function _numeric(s) {
  const m = s.match(/^(?:(?:(\d{1,2})\.)?(\d{1,2})\.)?(-\d{1,5}|\d{3,5})$/) || s.match(/^(?:(\d{1,2})\.)?(\d{1,2})\.$/);
  if (!m) return null;
  const out = {};
  if (m[3] != null) out.year = Number(m[3]);
  if (m[2] != null) out.month = Number(m[2]);
  if (m[1] != null) out.day = Number(m[1]);
  if (out.month != null && (out.month < 1 || out.month > 12)) return false;
  if (out.day != null && (out.day < 1 || out.day > 31)) return false;
  return out.year === 0 ? false : out;
}

/** Text → `{ datum_year, …, story_tag, datum_unsicher }` oder null, wenn kein
 *  Datum erkennbar ist. */
function parseEventDateInput(input) {
  const raw = String(input ?? '').trim();
  if (!raw) return null;
  const text = raw.replace(CIRCA_RE, '');
  let p = null;
  const parts = text.split(/\s*[–—]\s*|\s+-\s+/);
  if (parts.length === 1) p = _numeric(text);
  else if (parts.length === 2) {
    const a = _numeric(parts[0]), b = _numeric(parts[1]);
    if (a?.year != null && b?.year != null) p = { ...a, ende_year: b.year, ende_month: b.month, ende_day: b.day };
  }
  if (p === false) return null;
  if (!p) p = parseDatum(text);
  const d = normalizeDatumFields({
    datum_year: p.year, datum_month: p.month, datum_day: p.day,
    datum_ende_year: p.ende_year, datum_ende_month: p.ende_month, datum_ende_day: p.ende_day,
    story_tag: p.story_tag,
  });
  if (d.datum_year == null && d.datum_month == null && d.story_tag == null) return null;
  const unsicher = text !== raw || !!p.unsicher;
  return { ...d, datum_unsicher: unsicher && d.datum_year != null ? 1 : 0 };
}

module.exports = { parseEventDateInput };
