// Shared Math fuer Tages-Schreibziel und Tagesbilanzen eines Buchs.
// Konsumenten:
//   - Header-Donut links neben Avatar: headerTodayRing (r=14), headerWeekBars,
//     headerStreak (app-view/bookscope.js)
//   - Buch-Overview-Karte: overviewTodayRing (r=28), overviewLast7Days
//     und die Streak-Heatmap (book-overview/stats.js)
//
// `makeDayDelta` ist die SSoT der Frage „wie viele Zeichen entfallen auf diesen
// Kalendertag". Jede Oberflaeche, die Tagesbalken, eine Schreib-Serie oder eine
// Heatmap zeichnet, geht durch sie — sonst zeigen Header-Popover und
// Uebersichts-Kachel fuer denselben Tag verschiedene Zahlen, obwohl beide
// dieselbe /history/book-stats-Antwort und dasselbe tokEsts lesen.
//
// Live-Delta fuer heute = Σ-chars aus tokEsts − letzter Snapshot strikt vor
// heute. Der Donut (Ziel-Semantik) klemmt negativ auf 0 (Lösch-Edits zählen
// nicht zurück); die Netto-Bilanz in makeDayDelta behält das Minus. Fehlt
// einer der beiden Werte (Vortagssnapshot fehlt, Live-Stand unvollstaendig),
// liefert der Donut 0 — er bleibt leer statt falsch optimistisch zu fuellen.
// Ausnahme auf ausdrueckliche Anforderung (`newBookBaseline`, Kopfzeile wie
// Buch-Uebersicht nach erfolgreich geladenem, aber leerem Verlauf): ein Buch
// ganz ohne Snapshot zaehlt den vollstaendigen Live-Stand gegen 0 — alles
// Geschriebene ist von heute; Ring, 7-Tage-Balken und Serie gleich. (Ein ueber
// POST /content/books angelegtes Buch hat schon eine Vortags-Baseline; der Fall
// betrifft Buecher aus anderen Wegen.) Ein fehlgeschlagener Verlaufs-Load sieht
// genauso leer aus; darum entscheidet der Aufrufer, der den Unterschied kennt,
// nicht diese Funktion.
//
// Naeherung (`computeTodayRing` → `approx`/`since`): liegt der Vergleichsstand
// vor gestern (ausgefallener Nacht-Abgleich), enthaelt „heute" mehrere Tage;
// das Ring-Popover zeigt dann „≈ seit …" — dieselbe Regel wie «Heute» in
// Meine Statistik (my-stats-compute/goals.js).
//
// `pages` (optional, alle Funktionen): die Seitenliste des Buchs. Mit ihr gilt
// der Live-Stand nur, wenn tokEsts JEDE Seite kennt (completeLiveBookStats) —
// eine Teilsumme waehrend des Nachladens waere sonst ein grosser Minus-Tag.
import { completeLiveBookStats, localIsoDate, progressPct, CHARS_PER_NORMSEITE, isoAddDays } from './utils.js';

// Netto-Bilanz von heute, VORZEICHENBEHAFTET: Live-Σ (bzw. heutiger Snapshot,
// solange tokEsts leer ist) minus letzter Snapshot strikt vor heute. Liefert
// { delta, since }: `delta` ist `null`, wenn einer der beiden Werte fehlt;
// `since` ist der Tag des Vergleichsstands (aelter als gestern = mehrere Tage
// in „heute", die Oberflaeche zeigt das als Naeherung). Grundlage von
// `computeCharsTodayDelta` (Ziel-Semantik, geklemmt) und `makeDayDelta`
// (Netto-Bilanz, mit Minus).
// Importe zaehlen nicht: der Live-Stand verliert den kumulativen Import-Zaehler
// des juengsten Snapshots (heute, sonst Vortag), der Vortag seinen eigenen
// (`writtenChars`) — ein Import am selben Tag faellt so aus der Differenz.
// `newBookBaseline` (siehe Kopf): ohne jeden Snapshot zaehlt der vollstaendige
// Live-Stand gegen 0 — fuer Ring, Balken und Serie gleich.
// `live` (optional): Live-Stand des Aufrufers, der auch das fertig geladene Buch
// ohne Abschnitte kennt (Stand 0 statt unbekannt); null = unbekannt.
function signedTodayDelta(stats, tokEsts, todayIso, pages, newBookBaseline = false, live = completeLiveBookStats(tokEsts, pages)) {
  let todayRow = null;
  let prevRow = null;
  const a = Array.isArray(stats) ? stats : [];
  for (let i = a.length - 1; i >= 0; i--) {
    const row = a[i];
    if (!row?.recorded_at) continue;
    if (row.recorded_at === todayIso && todayRow == null) {
      todayRow = row;
      continue;
    }
    if (row.recorded_at < todayIso && prevRow == null) {
      prevRow = row;
      break;
    }
  }
  if (prevRow == null) {
    const isNew = newBookBaseline && todayRow == null && Array.isArray(pages);
    return { delta: isNew && live ? live.chars : null, since: null };
  }
  const importedNow = Number((todayRow || prevRow).imported_chars) || 0;
  const curChars = live ? live.chars - importedNow : (todayRow ? writtenChars(todayRow) : null);
  if (curChars == null) return { delta: null, since: prevRow.recorded_at };
  return { delta: curChars - writtenChars(prevRow), since: prevRow.recorded_at };
}

// Reine Zahl: heute geschriebene Zeichen (Live-Σ minus Vortagssnapshot),
// auf 0 geklemmt. Wird vom Donut konsumiert; 7-Tage-Bar und Streak lesen
// dieselbe Bilanz ungeklemmt über makeDayDelta, damit nichts auseinander driftet.
export function computeCharsTodayDelta(stats = [], tokEsts = {}, { pages, todayIso = localIsoDate(), newBookBaseline = false } = {}) {
  return Math.max(0, signedTodayDelta(stats, tokEsts, todayIso, pages, newBookBaseline).delta ?? 0);
}

// Kalendertag `n` Tage vor `iso` (utils/iso-day.js, UTC-Mittag-Anker). Der
// `iso`-Startpunkt kommt TZ-korrekt aus localIsoDate().
const isoMinusDays = (iso, n) => isoAddDays(iso, -n);

// Kumulativ-Zeichen am letzten Snapshot <= iso (Snapshots sind kumulative
// Tagesstaende; fehlt ein Tag, gilt der letzte davor). Dieses Nachziehen ist
// der Grund, warum ein ausgefallener Cron-Lauf nur den Tag selbst als Nulltag
// zeigt und nicht zusaetzlich den FOLGETAG verschluckt: dessen Vortagswert
// waere ohne Nachziehen unbekannt, und die an dem Tag geschriebenen Zeichen
// fielen aus jeder Bilanz.
function cumOnOrBefore(sortedIsos, cumByIso, iso) {
  let val = null;
  for (const k of sortedIsos) { if (k <= iso) val = cumByIso.get(k); else break; }
  return val;
}

// Geschriebener Stand eines Snapshots: Zeichen minus kumulativer Import-Zuwachs
// (`imported_chars`, lib/import-baseline.js). Die Differenz zweier solcher Werte
// ist, was zwischen den Snapshots GESCHRIEBEN wurde — ein Import ist es nicht.
export function writtenChars(row) {
  return (Number(row?.chars) || 0) - (Number(row?.imported_chars) || 0);
}

function buildCumMap(stats) {
  const cumByIso = new Map();
  for (const r of (Array.isArray(stats) ? stats : [])) {
    if (r?.recorded_at) cumByIso.set(r.recorded_at, writtenChars(r));
  }
  return { cumByIso, sortedIsos: [...cumByIso.keys()].sort() };
}

/**
 * Tagesbilanz-Funktion fuer ein Buch: `iso` → Zeichen dieses Kalendertags.
 *
 * `null` heisst „keine Datenlage" (der Tag liegt vor dem ersten Snapshot) und
 * ist bewusst von `0` („gemessen, nichts geschrieben") unterschieden: die
 * Streak-Heatmap zeichnet das eine als leere Zelle und das andere als Nulltag,
 * und die Zell-Tooltips sagen Verschiedenes.
 *
 * Importe zählen nicht: vergangene Tage rechnen auf `writtenChars`.
 *
 * Der Wert ist VORZEICHENBEHAFTET — ein Loesch-Edit ergibt ein negatives Delta.
 * Oberflaechen mit Ziel-Semantik (Donut, Fortschrittsbalken) klemmen selbst auf
 * 0; die Netto-Bilanz der Uebersicht zeigt das Minus bewusst an.
 *
 * @param {object} opts
 * @param {Array}  opts.stats     /history/book-stats-Rows { recorded_at, chars }.
 * @param {object} opts.tokEsts   Live-Zeichenstand pro Seite.
 * @param {string} [opts.todayIso] Heutiger Kalendertag (TZ-aware).
 * @param {Array}  [opts.pages]   Seiten des Buchs (Vollstaendigkeit des Live-Stands).
 * @param {boolean} [opts.newBookBaseline] Buch ohne Snapshot: heute gegen 0 (siehe Kopf).
 * @returns {(iso: string) => number|null}
 */
export function makeDayDelta({ stats = [], tokEsts = {}, todayIso = localIsoDate(), pages, newBookBaseline = false, live } = {}) {
  const { cumByIso, sortedIsos } = buildCumMap(stats);
  const todayDelta = signedTodayDelta(stats, tokEsts, todayIso, pages, newBookBaseline, live).delta;
  return (iso) => {
    // Heute zaehlt der Live-Stand — er ist frischer als jeder Cron-Snapshot.
    // Mit Vorzeichen: ein Loesch-Tag ist auch HEUTE schon ein negativer Tag,
    // sonst zeigte der Heute-Balken 0, waehrend die 7-Tage-Summe das Minus
    // (Live-Σ gegen Snapshot) schon enthaelt.
    // Ein Import von heute faellt heraus: signedTodayDelta zieht den
    // kumulativen Import-Zaehler ab (lib/import-baseline.js).
    if (iso === todayIso && todayDelta != null) return todayDelta;
    const cur = cumOnOrBefore(sortedIsos, cumByIso, iso);
    if (cur == null) return null;
    const prev = cumOnOrBefore(sortedIsos, cumByIso, isoMinusDays(iso, 1));
    if (prev == null) return null;
    return cur - prev;
  };
}

// Ziel-Semantik: unbekannt und negativ sind beide „heute nichts geschafft".
function clampDay(dayDelta, iso) {
  return Math.max(0, dayDelta(iso) ?? 0);
}

// Letzte `days` Kalendertage (aeltester zuerst) als Balken-Daten fuer das
// Header-Popover. Heute-Balken = Live-Delta, deckt sich mit dem Donut.
//
// Skala = max(Ziel, bester Tag im Fenster): `pct` ist die Balkenhoehe relativ
// dazu, `goalPct` die Hoehe der Ziel-Linie. Gegen das Ziel gekappt waeren alle
// Tage ueber dem Ziel gleich hoch — wer es regelmaessig uebertrifft, saehe nur
// volle Balken. Ob ein Tag das Ziel erreicht, sagt `reached` (Farbe) und die
// Ziel-Linie, nicht die Hoehe.
export function computeWeekBars({ stats = [], tokEsts = {}, days = 7, goalChars = CHARS_PER_NORMSEITE, todayIso = localIsoDate(), pages, newBookBaseline = false } = {}) {
  const goal = Math.max(1, Number(goalChars) || CHARS_PER_NORMSEITE);
  const dayDelta = makeDayDelta({ stats, tokEsts, todayIso, pages, newBookBaseline });
  const rows = [];
  for (let i = days - 1; i >= 0; i--) {
    const iso = isoMinusDays(todayIso, i);
    rows.push({ iso, chars: clampDay(dayDelta, iso) });
  }
  const scale = Math.max(goal, ...rows.map(r => r.chars));
  const goalPct = Math.round((goal / scale) * 100);
  return rows.map(({ iso, chars }) => ({
    iso,
    chars,
    pct: Math.round((chars / scale) * 100),
    goalPct,
    reached: chars >= goal,
    isToday: iso === todayIso,
  }));
}

// Aktuelle Schreib-Serie: aufeinanderfolgende Tage mit Zeichen > 0, rueckwaerts
// ab heute. Ist heute noch 0 geschrieben, bricht das die Serie nicht sofort
// (Kulanz) — gezaehlt wird dann ab gestern.
export function computeWritingStreak({ stats = [], tokEsts = {}, maxLookback = 400, todayIso = localIsoDate(), pages, newBookBaseline = false } = {}) {
  const dayDelta = makeDayDelta({ stats, tokEsts, todayIso, pages, newBookBaseline });
  const todayChars = clampDay(dayDelta, todayIso);
  let streak = 0;
  for (let i = (todayChars === 0 ? 1 : 0); i < maxLookback; i++) {
    const iso = isoMinusDays(todayIso, i);
    if (clampDay(dayDelta, iso) > 0) streak++;
    else break;
  }
  return streak;
}

// Donut-Geometrie + Flags. Caller waehlt Radius r (28 fuer Overview-Tile,
// 14 fuer Header-Donut).
export function computeTodayRing({ stats = [], tokEsts = {}, goalChars = CHARS_PER_NORMSEITE, r = 28, pages, todayIso = localIsoDate(), newBookBaseline = false, live } = {}) {
  const goal = Math.max(1, Number(goalChars) || CHARS_PER_NORMSEITE);
  const { delta, since } = signedTodayDelta(stats, tokEsts, todayIso, pages, newBookBaseline, live);
  const chars = Math.max(0, delta ?? 0);
  // Naeherung: Vergleichsstand nicht von gestern (ausgefallener Nacht-Abgleich).
  const approx = !!since && since < isoAddDays(todayIso, -1);
  const pct = progressPct(chars, goal);
  const circ = 2 * Math.PI * r;
  const dash = (pct / 100) * circ;
  const gap = circ - dash;
  return {
    chars,
    goal,
    pct,
    r,
    c: circ,
    dash,
    gap,
    reached: chars >= goal,
    active: chars > 0,
    approx,
    since,
  };
}
