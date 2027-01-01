'use strict';
// Pure Datums-Helfer für den Tagebuch-Rückblick. Hängt nur an lib/datum-parse
// und den Facetten-Helfern (kein DB-/AI-State) — separat für Unit-Tests ohne Bootstrap.

const { parseDatum } = require('../../lib/datum-parse');
const { THEMEN_MAX, mergeNennungen, findTermDays } = require('./rueckblick-facets');
const { createPacer } = require('../../lib/yield-loop');

// Zeitraum 'YYYY' oder 'YYYY-MM' → { year, month|null }. Ungültig → null.
function parseZeitraum(z) {
  const m = /^(\d{4})(?:-(\d{2}))?$/.exec(String(z || '').trim());
  if (!m) return null;
  const year = parseInt(m[1], 10);
  const month = m[2] ? parseInt(m[2], 10) : null;
  if (month != null && (month < 1 || month > 12)) return null;
  return { year, month };
}

// ISO-Präfix eines Abschnittsnamens: «2006-12-07 positivistisches», «2006-12 revolution».
const ISO_PREFIX_RE = /^(\d{4})-(\d{2})(?:-(\d{2}))?(?![\d-])/;

// Wörter, neben denen eine nackte Jahreszahl noch die Datierung des Eintrags ist:
// Zeitangaben («Sommer 1943», «um 1900») und Rückschau-Titel («2005 Rückschau»).
// Neben jedem anderen Wort ist sie Thema («1848 Revolution») oder Menge («Notizen 1200»).
const YEAR_WORDS = new Set(('jahr jahre year years anno im in das the der von vom from bis to until um ca circa etwa ungefähr gegen zwischen und about around between and er s '
  + 'anfang mitte ende beginn early mid late end frühling frühjahr sommer herbst winter spring summer autumn fall fruehling fruehjahr lenz '
  + 'tagebuch diary journal rückblick rückschau review silvester neujahr '
  + 'weihnachten ostern pfingsten advent urlaub christmas easter holidays vacation heiligabend karfreitag '
  + 'allerheiligen fasnacht fasching karneval geburtstag eintrag nachtrag montag dienstag mittwoch donnerstag freitag samstag sonntag '
  + 'schuljahr halbjahr quartal woche kw week teil part fortsetzung forts undatiert undated').split(' '));
// Zusammensetzungen («Spätsommer», «Pfingstferien», «Tagebucheintrag»,
// «Silvesterabend») und römische Zählung («Herbst 2006 II»).
const YEAR_WORD_RE = /^(?:(?:früh|spät|hoch)(?:sommer|herbst|winter|frühling)|\p{L}*ferien|\p{L}*reise|\p{L}*tagebuch\p{L}*|(?:silvester|weihnachts|oster|pfingst|neujahrs)\p{L}+|jahres\p{L}*|[ivx]+)$/u;
// Ein Ziffern-Datum, das parseDatum nur bis zum Jahr versteht («8.12.2006 Konzert»).
const NUMERIC_DATE_RE = /(?<!\d)(?:\d{1,2}[.\/-]\s?\d{1,2}[.\/-]\s?\d{4}|\d{4}[.\/-]\d{1,2})(?!\d)/;
const _isYearLabel = (name) => NUMERIC_DATE_RE.test(name) || (String(name).toLowerCase().match(/\p{L}+/gu) || []).every(w => YEAR_WORDS.has(w) || YEAR_WORD_RE.test(w));

// Datiert eine Seite anhand ihres Namens (page_name = 'YYYY-MM-DD' bei
// Tagebüchern, parseDatum als Fallback). Liefert { iso, year, month, monthKey }
// oder null, wenn kein Jahr ableitbar. Ein Jahr ohne Monat zählt nur, wenn der
// Name sonst nichts anderes sagt (YEAR_WORDS); Jahreszahlen immer vierstellig.
// Ein ISO-Datum am Namensanfang gewinnt vor parseDatum: der verlangt das Datum
// als ganzen Namen und liesse von «2006-12-07 positivistisches» nur das Jahr
// übrig — der Eintrag fehlte dann in jedem Monatsrückblick.
function entryDate(name) {
  const pre = ISO_PREFIX_RE.exec(String(name || '').trim());
  if (pre) {
    const year = parseInt(pre[1], 10);
    const month = parseInt(pre[2], 10);
    const day = pre[3] ? parseInt(pre[3], 10) : null;
    if (month >= 1 && month <= 12 && (day == null || (day >= 1 && day <= 31))) {
      const monthKey = `${pre[1]}-${pre[2]}`;
      return { iso: day ? `${monthKey}-${pre[3]}` : monthKey, year, month, monthKey };
    }
  }
  const d = parseDatum(name);
  if (!d || d.year == null || d.year < 1 || d.year > 9999) return null;
  const year = d.year;
  const month = d.month || null;
  // «Teil 100», «Woche 120»: eine Zählung, kein Jahr.
  if (month == null && !(/(?<!\d)\d{4}(?!\d)/.test(name) && _isYearLabel(name))) return null;
  const yyyy = String(year).padStart(4, '0');
  const day = d.day || null;
  const mm = month != null ? String(month).padStart(2, '0') : null;
  const dd = day != null ? String(day).padStart(2, '0') : null;
  const iso = dd && mm ? `${yyyy}-${mm}-${dd}` : (mm ? `${yyyy}-${mm}` : yyyy);
  return { iso, year, month, monthKey: mm ? `${yyyy}-${mm}` : null };
}

// Trifft ein datierter Eintrag den Zeitraum? Bei Monats-Zeitraum muss der Monat
// passen; bei Jahres-Zeitraum genügt das Jahr.
function matchesZeitraum(ed, z) {
  if (!ed || !z) return false;
  if (ed.year !== z.year) return false;
  if (z.month != null) return ed.month === z.month;
  return true;
}

// Erster und letzter Tag eines Datums der Form 'YYYY', 'YYYY-MM' oder 'YYYY-MM-DD'
// (letzter Monatstag ohne Kalenderrechnung: '31' genügt für den Stringvergleich).
function _isoSpan(s) {
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(s);
  if (!m) return null;
  const [, y, mo, d] = m;
  if (mo && (+mo < 1 || +mo > 12)) return null;
  if (d && (+d < 1 || +d > 31)) return null;
  if (d) return [`${y}-${mo}-${d}`, `${y}-${mo}-${d}`];
  if (mo) return [`${y}-${mo}-01`, `${y}-${mo}-31`];
  return [`${y}-01-01`, `${y}-12-31`];
}

// Datumsbereich der Chat-Werkzeuge: 'YYYY', 'YYYY-MM', 'YYYY-MM-DD' oder zwei
// davon mit '..' ('2005-03..2005-06'; eine offene Seite '2005..' / '..2005-06'
// ist erlaubt). → { from, to } als ISO-Tage (inklusive) oder null bei ungültig.
function parseDateRange(input) {
  const s = String(input == null ? '' : input).trim();
  if (!s) return null;
  if (!s.includes('..')) {
    const span = _isoSpan(s);
    return span ? { from: span[0], to: span[1] } : null;
  }
  const parts = s.split('..').map(x => x.trim());
  if (parts.length !== 2) return null;
  const [a, b] = parts;
  const sa = a ? _isoSpan(a) : ['0000-01-01', '0000-01-01'];
  const sb = b ? _isoSpan(b) : ['9999-12-31', '9999-12-31'];
  if (!sa || !sb || (!a && !b)) return null;
  if (sa[0] > sb[1]) return null;
  return { from: sa[0], to: sb[1] };
}

// Überschneidet ein datierter Eintrag (entryDate) den Bereich? Ein Eintrag, der
// nur auf den Monat oder das Jahr datiert ist, gilt für dessen ganze Spanne.
function entryInRange(ed, range) {
  if (!ed || !range) return false;
  const span = _isoSpan(ed.iso);
  if (!span) return false;
  return span[0] <= range.to && span[1] >= range.from;
}

// Vorangegangener Zeitraum: Monats-Rückblick → Vor-Monat (Januar → Dezember des
// Vorjahres), Jahres-Rückblick → Vorjahr. Liefert denselben String-Typ wie der
// Input ('YYYY-MM' bzw. 'YYYY') oder null bei ungültigem Input.
function previousZeitraum(z) {
  const p = parseZeitraum(z);
  if (!p) return null;
  if (p.month != null) {
    let y = p.year, m = p.month - 1;
    if (m < 1) { m = 12; y -= 1; }
    return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`;
  }
  return String(p.year - 1).padStart(4, '0');
}

// Aggregiert datierte Seiten + vorhandene Rückblicke zu Monats-/Jahres-Buckets.
// Pure (kein DB-State) — Datums-Parsing bleibt serverseitige SSoT: Overview-
// Heatmap und Rückblick-Karte (Zeitraum-Auswahl, Kalender, Aktualität, Sprung
// zum Tag) lesen beide diese Buckets, keiner parst Seitennamen selbst.
//   pages:  [{ page_id, page_name, updated_at }]
//   rbRows: [{ zeitraum, id, created_at, checked_at, entry_count }]  (jüngster je Zeitraum)
// Je Bucket: entries (Anzahl), newest (jüngstes updated_at in ms, 0 = unbekannt),
// rueckblick ({ id, created_at, stale } | null). days: Tagesdatum → page_id (erste
// Seite des Tages) für den Sprung aus Belegen und bemerkenswerten Tagen.
// minYear/maxYear spannen die Union aus Eintrags-Jahren UND Rückblick-Jahren,
// damit „verwaiste" Rückblicke (Einträge nachträglich gelöscht) sichtbar bleiben.
function buildRueckblickCoverage(pages, rbRows) {
  const months = {};
  const years = {};
  const days = {};
  let minYear = null, maxYear = null;
  const blank = () => ({ entries: 0, newest: 0, rueckblick: null });
  const ensureMonth = (k) => (months[k] || (months[k] = blank()));
  const ensureYear = (k) => (years[k] || (years[k] = blank()));
  const count = (bucket, ms) => { bucket.entries++; if (ms > bucket.newest) bucket.newest = ms; };
  const track = (y) => {
    if (minYear == null || y < minYear) minYear = y;
    if (maxYear == null || y > maxYear) maxYear = y;
  };
  const sorted = [...(pages || [])].sort((a, b) => (a.page_id || 0) - (b.page_id || 0));
  for (const p of sorted) {
    const ed = entryDate(p.page_name);
    if (!ed) continue;
    const ms = p.updated_at ? (Date.parse(p.updated_at) || 0) : 0;
    count(ensureYear(String(ed.year).padStart(4, '0')), ms);
    if (ed.monthKey) count(ensureMonth(ed.monthKey), ms);
    if (/^\d{4}-\d{2}-\d{2}$/.test(ed.iso) && days[ed.iso] == null && p.page_id != null) days[ed.iso] = p.page_id;
    track(ed.year);
  }
  for (const r of (rbRows || [])) {
    const z = String(r.zeitraum || '');
    const bucket = /^\d{4}-\d{2}$/.test(z) ? ensureMonth(z) : (/^\d{4}$/.test(z) ? ensureYear(z) : null);
    if (!bucket) continue;
    bucket.rueckblick = { id: r.id, created_at: r.created_at, stale: rueckblickStale(bucket, r) };
    track(parseInt(z.slice(0, 4), 10));
  }
  return { months, years, days, minYear, maxYear };
}

// Ist der jüngste Rückblick eines Zeitraums veraltet? Ja, wenn ein Eintrag nach
// dem Stand des Rückblicks bearbeitet wurde oder die Eintragszahl vom Snapshot
// abweicht. Stand ist `checked_at`: der Zeitpunkt, zu dem der letzte Lauf die
// Einträge gelesen hat (Erstellung oder Bestätigung als unverändert). Er liegt
// vor `created_at` — eine Änderung während des Laufs fehlt im Ergebnis und
// zählt darum als veraltet. Altzeilen ohne `checked_at` messen an `created_at`.
// Ein Zeitraum ohne Einträge gilt nicht als veraltet, sondern als verwaist (Karte).
function rueckblickStale(bucket, r) {
  if (!bucket?.entries) return false;
  const stand = Date.parse(r.checked_at) || Date.parse(r.created_at) || 0;
  if (bucket.newest && stand && bucket.newest > stand) return true;
  return r.entry_count != null && r.entry_count !== bucket.entries;
}

// Belegprüfung des KI-Ergebnisses gegen die tatsächlich vorgelegten Einträge.
// Das Modell soll nur vorhandene Daten nennen — geprüft wird es hier: Belege,
// die keinem Eintrag entsprechen, fallen heraus. Personen/Orte werden normalisiert
// (Name ohne Klammer-Zusatz, Aliase), Schreibvarianten zusammengeführt und ihre
// Belege um die Textsuche nach Name + Aliasen ergänzt (Vereinigung: das Modell
// erkennt auch gebeugte Formen, die Suche findet, was es übersehen hat).
// `haeufigkeit` ist danach die Zahl der Belegtage (nicht die Zahl des Modells),
// Themen über THEMEN_MAX fallen weg, Facetten ohne Beleg und bemerkenswerte
// Tage ohne passenden Eintrag entfallen.
// `entries`: [{ datum, text }] — oder nur Datums-Strings (ohne Textsuche).
// Idempotent — läuft auch über Cache-Treffer älterer, ungeprüfter Ergebnisse.
// Asynchron, weil die Textsuche den Prozess zwischendurch abgibt.
async function verifyRueckblickBelege(result, entries) {
  const pace = createPacer();
  const list = (entries || []).map(e => (typeof e === 'string' ? { datum: e } : e)).filter(e => e?.datum);
  const valid = new Set(list.map(e => e.datum));
  const withText = list.filter(e => typeof e.text === 'string');
  let dropped = 0;
  const norm = (d) => {
    const s = String(d || '').trim();
    if (valid.has(s)) return s;
    const m = /\d{4}-\d{2}-\d{2}/.exec(s);
    return m && valid.has(m[0]) ? m[0] : null;
  };
  const facet = async (arr, key) => {
    const raw = Array.isArray(arr) ? arr : [];
    const merged = mergeNennungen(raw.map(item => {
      const rb = Array.isArray(item?.belege) ? item.belege : [];
      const belege = [...new Set(rb.map(norm).filter(Boolean))];
      dropped += rb.length - belege.length;
      return { ...item, belege };
    }), key);
    const counted = [];
    for (const item of merged) {
      const days = new Set(item.belege);
      if (key !== 'label' && withText.length) {
        for (const d of await findTermDays([item[key], ...(item.aliase || [])], withText, pace)) days.add(d);
      }
      const belege = [...days].sort();
      counted.push({ ...item, haeufigkeit: belege.length, belege });
    }
    return counted
      .filter((item) => {
        const keep = item[key] && item.belege.length > 0;
        if (!keep) dropped++;
        return keep;
      })
      .sort((a, b) => b.haeufigkeit - a.haeufigkeit);
  };
  const seenTage = new Set();
  const tage = (Array.isArray(result?.bemerkenswerteTage) ? result.bemerkenswerteTage : [])
    .map(t => ({ ...t, datum: norm(t?.datum) }))
    .filter((t) => {
      const keep = t.datum && !seenTage.has(t.datum);
      if (keep) seenTage.add(t.datum); else dropped++;
      return keep;
    })
    .sort((a, b) => a.datum.localeCompare(b.datum));
  const themen = await facet(result?.themen, 'label');
  dropped += Math.max(0, themen.length - THEMEN_MAX);
  return {
    result: {
      ...result,
      themen: themen.slice(0, THEMEN_MAX),
      personen: await facet(result?.personen, 'name'),
      orte: await facet(result?.orte, 'name'),
      bemerkenswerteTage: tage,
    },
    dropped,
  };
}

module.exports = { parseZeitraum, entryDate, matchesZeitraum, parseDateRange, entryInRange, previousZeitraum, buildRueckblickCoverage, rueckblickStale, verifyRueckblickBelege };
