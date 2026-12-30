const { escapeRegex } = require('./regex-escape.js');
// Datums-Parser für Zeitstrahl-Events. Fallback wenn KI / Legacy-Daten keine
// strukturierten Felder liefern. Zerlegt Freitext wie "Mai 1850", "1849-12-03",
// "12.03.1850", "Tag 3", "500 v. Chr." in { year, month, day, story_tag, label }.
//
// Rückgabe: Objekt mit optionalen Feldern. `label` ist immer der getrimmte
// Original-String. Nicht erkannte Inputs liefern `{ label }` ohne weitere Felder.

const DE_MONTHS = {
  jan: 1, januar: 1, jän: 1, jaenner: 1, 'jänner': 1,
  feb: 2, februar: 2,
  mar: 3, 'mär': 3, 'märz': 3, maerz: 3, 'maer': 3,
  apr: 4, april: 4,
  mai: 5,
  jun: 6, juni: 6,
  jul: 7, juli: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  okt: 10, oktober: 10,
  nov: 11, november: 11,
  dez: 12, dezember: 12,
};
const EN_MONTHS = {
  january: 1, february: 2, march: 3, april: 4, june: 6, july: 7,
  august: 8, september: 9, october: 10, oct: 10, november: 11, december: 12, dec: 12,
  may: 5,
};
const MONTHS = { ...DE_MONTHS, ...EN_MONTHS };

// Liefert den Monatsindex (1–12) für einen rohen Token oder null.
function _matchMonth(token) {
  if (!token) return null;
  const t = String(token).toLowerCase().replace(/\.$/, '').trim();
  return MONTHS[t] || null;
}

function _clampMonth(m)  { return Number.isInteger(m) && m >= 1 && m <= 12 ? m : null; }
function _clampDay(d)    { return Number.isInteger(d) && d >= 1 && d <= 31 ? d : null; }

/**
 * Zerlegt einen Freitext in Datumsfelder. Neben dem Startpunkt (year/month/day
 * bzw. story_tag) liefert er — nur wenn erkannt — beschreibende Zusätze:
 *   · ende_year/ende_month/ende_day bzw. story_tag_ende: Spannen-Ende
 *     („1987–1989", „März–Mai 1987", „Winter 1944/45", „1980er", „Tag 3–5")
 *   · season ∈ fruehling|sommer|herbst|winter, part ∈ anfang|mitte|ende
 *     („Sommer 1987", „Spätherbst 1850", „Anfang März 1987")
 *   · unsicher: true („um 1900", „ca. 1850")
 * Die Zusätze verschieben den Startpunkt nie: „Sommer 1987" bleibt year 1987
 * ohne Monat. Wer ein Zeitfenster braucht, rechnet es über lib/time-key.js aus.
 *
 * @param {*} input  Freitext (string oder convertibles).
 * @returns {{ year?: number, month?: number, day?: number, story_tag?: number,
 *             ende_year?: number, ende_month?: number, ende_day?: number,
 *             story_tag_ende?: number, season?: string, part?: string,
 *             unsicher?: boolean, label: string }}
 */
function parseDatum(input) {
  if (input == null) return { label: '' };
  const raw = String(input).trim();
  if (!raw) return { label: '' };
  const out = _parseRange(raw) || _parseSingle(raw);
  if (out.year != null) _qualifiers(raw.toLowerCase(), out);
  return out;
}

// ── Spannen ──────────────────────────────────────────────────────────────────
// Trennt „A bis B" / „A–B" / „1944/45" / „1987-89" in zwei Hälften, parst beide
// einzeln und lässt die linke fehlende Teile von der rechten erben („März–Mai
// 1987": März erbt 1987; „12.–15. März 1987": der 12. erbt März 1987). Liefert
// null, wenn keine Spanne erkennbar ist — dann gilt der Einzel-Parser für den
// ganzen Text, und das Ergebnis ist genau das bisherige.
function _parseRange(raw) {
  let s = raw.trim();
  const lead = s.match(/^(von|vom|from|zwischen|between)\s+/i);
  if (lead) s = s.slice(lead[0].length);
  const zwischen = !!lead && /^(zwischen|between)$/i.test(lead[1]);

  let left = null, right = null;
  // „1987-89" ohne Leerzeichen: nur wenn die rechte Zahl kein Monat sein kann,
  // sonst ist es ISO „YYYY-MM".
  const hy = s.match(/^(\d{3,5})-(\d{2,5})$/);
  if (hy && parseInt(hy[2], 10) > 12) { left = hy[1]; right = hy[2]; }
  if (left == null) {
    const words = zwischen ? 'bis|to|until|und|and' : 'bis|to|until';
    const sep = s.match(new RegExp(`(?<!\\s)(?:\\s+(?:${words})\\s+|\\s*[–—]\\s*|\\s+-\\s+)|(?<=\\d)\\s*\\/\\s*(?=\\d)`, 'i'));
    if (!sep) return null;
    left = s.slice(0, sep.index).trim();
    right = s.slice(sep.index + sep[0].length).trim();
  }
  if (!left || !right) return null;

  const L = _parseSingle(left);
  let R = _parseSingle(right);
  // Rechte Hälfte als nackte Zahl: Story-Tag-Ende, zweistelliges Jahr („1944/45")
  // oder volles Jahr.
  if (/^\d{1,5}$/.test(right)) {
    const n = parseInt(right, 10);
    if (L.story_tag != null) {
      return n > L.story_tag ? { label: raw, story_tag: L.story_tag, story_tag_ende: n } : null;
    }
    if (L.year == null && !/^\d{3,5}$/.test(left)) return null;
    const ly = L.year;
    if (right.length === 2 && ly != null && ly > 0) {
      let y = Math.floor(ly / 100) * 100 + n;
      if (y < ly) y += 100;
      R = { year: y };
    } else if (right.length >= 3) {
      R = { year: n };
    } else {
      return null;
    }
  }
  if (R.year == null) return null;

  const out = { label: raw };
  if (/^\d{1,2}\.?$/.test(left) && R.month != null) {
    out.day = _clampDay(parseInt(left, 10)) || undefined;
    out.month = R.month;
  } else {
    if (L.month != null) out.month = L.month;
    if (L.day != null) out.day = L.day;
  }
  out.year = L.year ?? R.year;
  if (out.day == null) delete out.day;
  if (out.month == null) delete out.month;
  out.ende_year = R.year;
  if (R.month != null) out.ende_month = R.month;
  if (R.month != null && R.day != null) out.ende_day = R.day;

  // Rückwärts laufende Spanne ist keine Spanne — dann gilt der Einzel-Parser.
  const startKey = out.year * 10000 + (out.month || 0) * 100 + (out.day || 0);
  const endKey = out.ende_year * 10000 + (out.ende_month || 99) * 100 + (out.ende_day || 99);
  if (endKey < startKey) return null;
  // Einjahres-„Spanne" ohne feinere Angabe rechts trägt keine Aussage.
  if (out.ende_year === out.year && out.ende_month == null) {
    delete out.ende_year;
  }
  return out;
}

// ── Beschreibende Zusätze ───────────────────────────────────────────────────
// Wortgrenze wie in _findMonthName: Umlaute zählen als Buchstaben.
const _B = '(?:^|[^a-zäöü])';
const _E = '(?=$|[^a-zäöü])';
const _RE_SPRING = new RegExp(`${_B}(?:frühling|fruehling|frühjahr|fruehjahr|lenz|spring)${_E}`);
const _RE_SEASON = new RegExp(`${_B}(früh|frueh|spät|spaet|hoch)?(sommer|herbst|winter|summer|autumn|fall)${_E}`);
const _RE_PART_ANFANG = new RegExp(`${_B}(?:anfang|beginn|early|start)${_E}`);
const _RE_PART_MITTE = new RegExp(`${_B}(?:mitte|mid|middle)${_E}`);
const _RE_PART_ENDE = new RegExp(`${_B}(?:ende|end|late)${_E}`);
const _RE_UNSICHER = new RegExp(`${_B}(?:um|ca\\.?|circa|etwa|ungefähr|ungefaehr|gegen|approx\\.?|about|around)${_E}|~`);
const _SEASON_NORM = { sommer: 'sommer', summer: 'sommer', herbst: 'herbst', autumn: 'herbst', fall: 'herbst', winter: 'winter' };
const _PREFIX_PART = { früh: 'anfang', frueh: 'anfang', hoch: 'mitte', spät: 'ende', spaet: 'ende' };

function _qualifiers(s, out) {
  if (_RE_SPRING.test(s)) {
    out.season = 'fruehling';
  } else {
    const m = s.match(_RE_SEASON);
    if (m) {
      out.season = _SEASON_NORM[m[2]];
      if (m[1]) out.part = _PREFIX_PART[m[1]];
    }
  }
  if (!out.part) {
    if (_RE_PART_ANFANG.test(s)) out.part = 'anfang';
    else if (_RE_PART_MITTE.test(s)) out.part = 'mitte';
    else if (_RE_PART_ENDE.test(s)) out.part = 'ende';
  }
  if (_RE_UNSICHER.test(s)) out.unsicher = true;
}

function _parseSingle(raw) {
  const out = { label: raw };
  const s = raw.toLowerCase();

  // 1) Story-Tag: "Tag 3", "Day 12"
  const tag = s.match(/^(?:tag|day)\s+(\d{1,4})\b/);
  if (tag) {
    out.story_tag = parseInt(tag[1], 10);
    return out;
  }

  // 2) ISO: YYYY-MM-DD oder YYYY-MM (führendes Minus optional für BCE)
  const iso = s.match(/^(-?\d{1,5})-(\d{1,2})(?:-(\d{1,2}))?$/);
  if (iso) {
    out.year  = parseInt(iso[1], 10);
    const m   = _clampMonth(parseInt(iso[2], 10));
    if (m) out.month = m;
    if (iso[3]) {
      const d = _clampDay(parseInt(iso[3], 10));
      if (d) out.day = d;
    }
    return out;
  }

  // 3) DD.MM.YYYY / DD.MM.YY / DD.MM.
  const dmy = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2,4})$/);
  if (dmy) {
    out.day   = _clampDay(parseInt(dmy[1], 10))   || undefined;
    out.month = _clampMonth(parseInt(dmy[2], 10)) || undefined;
    let y = parseInt(dmy[3], 10);
    if (y < 100) y += 2000;
    out.year = y;
    if (out.day == null) delete out.day;
    if (out.month == null) delete out.month;
    return out;
  }
  const dm = s.match(/^(\d{1,2})\.(\d{1,2})\.?$/);
  if (dm) {
    const d = _clampDay(parseInt(dm[1], 10));
    const m = _clampMonth(parseInt(dm[2], 10));
    if (d) out.day = d;
    if (m) out.month = m;
    return out;
  }

  // 4) Vor-Christus: "500 v. Chr.", "500 v.Chr", "300 BCE", "200 BC"
  const bce = s.match(/(\d{1,5})\s*(?:v\.?\s*chr\.?|bce\b|bc\b)/);
  if (bce) {
    out.year = -parseInt(bce[1], 10);
    // Monat/Tag aus Resttext extrahieren (selten, aber möglich)
    const m = _findMonthName(s);
    if (m) out.month = m;
    return out;
  }

  // 5) Monatsname-Heuristik: "Mai 1850", "12. März 1850", "May 5, 1850"
  const m = _findMonthName(s);
  if (m) {
    out.month = m;
    // Jahr suchen (3–5 Stellen Zahl ist Jahr; bevorzugt 4-stellig)
    const yr4 = s.match(/\b(\d{4,5})\b/);
    if (yr4) out.year = parseInt(yr4[1], 10);
    // Tag: erste 1–2-stellige Zahl die nicht das Jahr ist und <=31
    const nums = s.match(/\b\d{1,4}\b/g) || [];
    for (const n of nums) {
      if (n.length > 2) continue;
      const v = parseInt(n, 10);
      if (v >= 1 && v <= 31 && v !== out.year) {
        out.day = v;
        break;
      }
    }
    return out;
  }

  // 6) Reines Jahr: "1850", "ca. 1850", "anno 1850", "312 n. Chr."; Jahrzehnt
  //    "1850er" / "1850s" als Spanne 1850–1859.
  const yr = s.match(/\b(\d{3,5})(er|s)?\b/);
  if (yr) {
    out.year = parseInt(yr[1], 10);
    if (yr[2] && out.year % 10 === 0) out.ende_year = out.year + 9;
    return out;
  }

  // 7) Nichts erkannt → nur Label
  return out;
}

function _findMonthName(s) {
  // Tokens mit Wortgrenze; greift auch abgekürzte Formen mit Punkt.
  // Reihenfolge wichtig: längere Varianten zuerst probieren.
  const tokens = Object.keys(MONTHS).sort((a, b) => b.length - a.length);
  for (const tok of tokens) {
    // Boundary: vorne Wortgrenze, hinten optionaler Punkt + Wortgrenze
    const re = new RegExp(`(?:^|[^a-zäöü])${_escape(tok)}\\.?(?:$|[^a-zäöü])`, 'i');
    if (re.test(s)) return MONTHS[tok];
  }
  return null;
}

const _escape = escapeRegex;

// ── Normalisierung der strukturierten Datumsfelder ───────────────────────────
// SSoT für „welcher Zahlenwert bedeutet *unbekannt*". Zwingend, weil die
// Sprachmodelle für ein unbekanntes Feld nicht `null`, sondern `0` liefern —
// Opus tut das durchgängig, und bei lokalen Providern erzwingt das
// Constrained Decoding (`type: 'number'` + required) es strukturell. Die
// gesamte Auswertungskette prüft dagegen auf `== null` bzw. `IS NOT NULL`,
// sodass eine 0 als echtes Datum durchrutscht: Anzeige „00.00.0", Jahres-Band
// ab Jahr 0, nie gefüllter „ohne Datum"-Bucket und eine Buch-Epoche, die als
// „Jahr 0 bis …" in die nachgelagerten Prompts geht.
//
// Reine Funktion, an jedem Schreib- und Lesepfad für Events aufgerufen.

function _int(v) {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).trim());
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

// Jahr: 0 existiert in der Jahreszählung nicht (auf 1 v. Chr. folgt 1 n. Chr.),
// v.-Chr.-Jahre liefert parseDatum negativ. 0 ist also immer „unbekannt".
function _year(v) {
  const n = _int(v);
  return n === null || n === 0 ? null : n;
}
function _month(v) {
  const n = _int(v);
  return n !== null && n >= 1 && n <= 12 ? n : null;
}
function _day(v) {
  const n = _int(v);
  return n !== null && n >= 1 && n <= 31 ? n : null;
}

/**
 * Normalisiert die strukturierten Datumsfelder eines Events. Ungültige und
 * „unbekannt"-Platzhalter (0, negative Monate/Tage, Nicht-Zahlen) werden zu
 * null; zusätzlich fallen Kombinationen weg, die keine Aussage tragen:
 *   · Tag ohne Monat        → Tag verworfen (nicht darstellbar)
 *   · Spannen-Ende ohne Jahr → ganzes Ende verworfen
 *   · Spannen-Ende vor Start → ganzes Ende verworfen (keine rückwärts laufende Spanne)
 * story_tag ist die relative Story-Zeit und beginnt bei Tag 1; 0 ist dort
 * ebenfalls der Unbekannt-Platzhalter des Modells.
 *
 * @param {object} ev  Rohfelder (AI-Output, DB-Zeile oder parseDatum-Ergebnis).
 * @returns {{datum_year:?number, datum_month:?number, datum_day:?number,
 *            datum_ende_year:?number, datum_ende_month:?number,
 *            datum_ende_day:?number, story_tag:?number}}
 */
function normalizeDatumFields(ev = {}) {
  const year  = _year(ev.datum_year);
  const month = _month(ev.datum_month);
  const day   = month === null ? null : _day(ev.datum_day);

  let endYear  = _year(ev.datum_ende_year);
  if (endYear !== null && year !== null && endYear < year) endYear = null;
  const endMonth = endYear === null ? null : _month(ev.datum_ende_month);
  const endDay   = endMonth === null ? null : _day(ev.datum_ende_day);

  const tag = _int(ev.story_tag);

  return {
    datum_year:       year,
    datum_month:      month,
    datum_day:        day,
    datum_ende_year:  endYear,
    datum_ende_month: endMonth,
    datum_ende_day:   endDay,
    story_tag:        tag !== null && tag >= 1 ? tag : null,
  };
}

// ── Steckbrief-Geburtstag ────────────────────────────────────────────────────
// Lesart des Autor-Felds `figures.geburtstag` für jeden Konsumenten (Geburt im
// Chat, Jahr/Alter am Katalog, Alters-Analyse) — zwei Lesarten liessen dieselbe
// Figur je nach Ansicht verschieden alt sein. parseDatum plus eine Regel, die nur
// für Geburten gilt: ein zweistelliges Jahr («1.1.50») liegt nicht in der
// Zukunft, sondern im vorigen Jahrhundert. Für Zeitstrahl-Daten bleibt parseDatum
// unverändert: ein Roman darf 2050 spielen.
function steckbriefGeburt(input) {
  const out = parseDatum(input);
  if (out.year != null && /^\d{1,2}\.\d{1,2}\.\d{2}$/.test(out.label)
      && out.year > new Date().getFullYear()) {
    out.year -= 100;
  }
  return out;
}

/** Geburtsjahr aus dem Steckbrief-Feld oder null. */
function steckbriefGeburtsjahr(input) {
  const y = steckbriefGeburt(input).year;
  return Number.isInteger(y) ? y : null;
}

module.exports = { parseDatum, normalizeDatumFields, steckbriefGeburt, steckbriefGeburtsjahr };
