// Datums-Schicht der Ereignisse-Karte: Gültigkeitsprüfung, Date-Bau und
// Anzeige-Formatierung. Reine Funktionen ohne Alpine — direkt testbar
// (tests/unit/event-datum-zero.test.mjs). Die Karte (../ereignisse-card.js)
// importiert und re-exportiert sie.

// ── Gültigkeit der strukturierten Datumsfelder ───────────────────────────────
// Anzeige-seitiges Gegenstück zu lib/datum-parse#normalizeDatumFields. Der
// Server normalisiert am Schreibpfad, aber die Karte darf sich nicht darauf
// verlassen: ein einzelner 0-Platzhalter aus einem Alt-Bestand oder einem noch
// nicht migrierten Backup rendert sonst wieder «00.00.0» und zieht das
// Jahres-Band bis Jahr 0 auf. `== null` allein reicht dafür nicht.
// Jahr 0 gibt es in der Jahreszählung nicht; v. Chr. steht negativ im Feld.
export function validYear(v)  { return Number.isFinite(v) && v !== 0 ? Math.trunc(v) : null; }
export function validMonth(v) { return Number.isFinite(v) && v >= 1 && v <= 12 ? Math.trunc(v) : null; }
export function validDay(v)   { return Number.isFinite(v) && v >= 1 && v <= 31 ? Math.trunc(v) : null; }

// Hat das Event ein verwertbares Kalenderjahr? SSoT für alle Stellen, die
// zwischen „auf der Achse" und „nur in der Liste" unterscheiden — Karte wie
// Template (eventHasYear).
export function hasEventYear(ev) {
  return validYear(ev?.datum_year) !== null;
}

// Platzhalter der KI statt eines Datums («unbekannt», «unknown», «?»): kein
// Label, das angezeigt werden darf — sonst stünde «unbekannt» auch im englischen
// UI. Die Anzeige nimmt dafür den Unbekannt-Text der UI-Sprache.
const PLACEHOLDER_LABELS = new Set([
  'unbekannt', 'unklar', 'unbestimmt', 'ohne datum', 'kein datum', 'keine angabe', 'k. a.', 'k.a.',
  'unknown', 'unclear', 'no date', 'n/a', 'none', '?', '??', '-', '–', '—',
]);
export function isPlaceholderLabel(label) {
  return PLACEHOLDER_LABELS.has(String(label ?? '').trim().toLowerCase().replace(/\s+/g, ' '));
}

// Baut ein Date aus den strukturierten Jahr/Monat/Tag-Feldern. setFullYear
// (statt new Date(year,…)) vermeidet das 0–99-Jahr-Mapping auf 1900+year und
// trägt damit auch historische/frühe Jahre korrekt.
export function eventDate(year, month, day) {
  const d = new Date(0);
  d.setFullYear(year, month ? month - 1 : 0, day || 1);
  d.setHours(0, 0, 0, 0);
  return d;
}

const p2 = (n) => String(n).padStart(2, '0');

// Ein Datumsteil («17.10.1987», «10.1987», «1987», «17.10.») oder null.
function _part(y, m, d) {
  const yy = validYear(y);
  const mm = validMonth(m);
  // Ein Tag ohne Monat ist nicht darstellbar und trägt keine Aussage.
  const dd = mm === null ? null : validDay(d);
  if (yy === null && mm === null) return null;
  if (yy === null) return dd !== null ? `${p2(dd)}.${p2(mm)}.` : `${p2(mm)}.`;
  if (mm === null) return String(yy);
  return dd !== null ? `${p2(dd)}.${p2(mm)}.${yy}` : `${p2(mm)}.${yy}`;
}

// Start- und Endteil. Spannen-Ende nur mit eigenem Jahr — sonst ist es kein
// darstellbares Ende.
function _startEnde(ev) {
  return {
    start: _part(ev.datum_year, ev.datum_month, ev.datum_day),
    ende: validYear(ev.datum_ende_year) === null
      ? null : _part(ev.datum_ende_year, ev.datum_ende_month, ev.datum_ende_day),
  };
}

const _storyTag = (ev) => (Number.isFinite(ev?.story_tag) && ev.story_tag >= 1 ? Math.trunc(ev.story_tag) : null);

// Formatiert das Anzeige-Datum aus den strukturierten Feldern. Punkt-Events
// und Spannen werden unterschiedlich gerendert. Fallback auf datum_label
// (Original-String) oder die i18n-Variante für "unbekannt".
//
// Ausgabeformen: «17.10.1987» · «10.1987» · «1987» · «17.10.» (Tag/Monat ohne
// Jahr) · «Tag 3» (relative Story-Zeit) · Original-Label · «ohne Datum».
// Aus einer Altersangabe abgeleitet (`datum_aus_alter`, Server:
// lib/zeitstrahl-read.js#resolveAgeLabels): «ca. 1999 (mit 13)» — das Jahr ist
// gerechnet, die Angabe im Text bleibt sichtbar.
// Ungültige Teilfelder werden verworfen statt mitgerendert — ein unbekannter
// Monat darf nicht als «00.» erscheinen und ein unbekanntes Jahr nicht als «0».
export function formatEventDateParts(ev, t) {
  const { start, ende } = _startEnde(ev);
  // Aus dem Kontext abgeleitetes (unsicheres) Datum → «ca.»-Prefix; nur relevant
  // wenn ein Jahr vorliegt (Story-Tags/Labels bleiben unverändert).
  const circa = (d) => (ev.datum_unsicher && hasEventYear(ev)) ? t('events.circa', { date: d }) : d;
  if (ende && start) return circa(t('events.span', { start, ende }));
  if (start && ev.datum_aus_alter && ev.datum_label && !isPlaceholderLabel(ev.datum_label)) {
    return t('events.fromAge', { date: circa(start), label: ev.datum_label });
  }
  if (start) return circa(start);
  // Relative Story-Zeit beginnt bei Tag 1; alles darunter ist der
  // Unbekannt-Platzhalter der KI, kein Datum.
  const tag = _storyTag(ev);
  if (tag !== null) return t('events.storyDay', { n: tag });
  if (ev.datum_label && !isPlaceholderLabel(ev.datum_label)) return ev.datum_label;
  return t('events.unknownDate');
}

// Vorbelegung des Felds «Datum» im Formular: das gespeicherte Datum in der
// Schreibweise der Liste, '' ohne Datum. Der Server liest genau diese Formen
// zurück (lib/event-date-input.js) — «ca.» steht darum in jeder UI-Sprache gleich.
export function eventDateInput(ev, t) {
  const { start, ende } = _startEnde(ev || {});
  if (start) return (ev.datum_unsicher && hasEventYear(ev) ? 'ca. ' : '') + (ende ? `${start} – ${ende}` : start);
  const tag = _storyTag(ev);
  return tag !== null ? t('events.storyDay', { n: tag }) : '';
}

// Wörter, die nur ein Datum ausschreiben. Bleibt nach ihnen vom Label nichts übrig,
// wiederholt es das Datum und ist kein eigener Wortlaut.
const DATE_WORDS = new Set((
  'jan januar jän jänner feb februar mär märz mar maerz apr april mai jun juni jul juli aug august '
  + 'sep sept september okt oktober nov november dez dezember '
  + 'january february march may june july october december oct dec '
  + 'ca circa um etwa ungefähr approx about around c von bis im in am den dem der from to until on of the anno '
  + 'jahr jahre year und and tag day v n chr bc bce ad er s st nd rd th'
).split(' '));

// Wortlaut der Zeitangabe im Text («Cuxhaven», «zwei Monate später»), '' wenn das
// Label nur das Datum wiederholt oder ein KI-Platzhalter ist.
export function eventWording(ev) {
  const label = String(ev?.datum_label || ev?.datum || '').trim();
  if (!label || isPlaceholderLabel(label)) return '';
  const words = label.toLowerCase().match(/\p{L}+/gu) || [];
  const dated = _startEnde(ev).start !== null || _storyTag(ev) !== null;
  return dated && words.every(w => DATE_WORDS.has(w)) ? '' : label;
}
