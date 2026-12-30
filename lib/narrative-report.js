'use strict';
// Deterministische Buch-Befund-Engine (read-time, PURE — kein DB, kein KI-Call).
//
// Verdichtet das Kapitel-Erzählprofil und die datierten Ereignisse zu strukturellen
// Schlüssen über die Erzählweise: «Pacing sackt in Kap. 12–16 ab», «Kap. 4 und 5 weichen
// von der Erzählzeit ab». Figuren, Motive und Schauplätze gehören nicht hierher: dafür gibt
// es Figuren → Präsenz (book/figuren-presence.js), die Motiv-Werkstatt und die
// Schauplätze-Karte (book/orte-insights.js).
//
// Alle Befunde sind falsifizierbar (aus Zeilen berechnet, nicht vom Modell erfunden) —
// die KI-Synthese obendrauf (routes/jobs/komplett/pruefung/erzaehlprofil.js) darf sie nur
// benennen und priorisieren, nie neue behaupten. Rein rückwärtsgewandt / überwachend.
//
// Eingabe: das von db/narrative-report.js gesammelte Roh-Objekt (siehe computeNarrativeReport).
// Ausgabe: ein serialisierbares Befund-Objekt für die Erzählprofil-Karte + KI-Synthese.

// ── Schwellen (zentral, damit Tuning an einer Stelle sitzt) ──────────────────────
const NARRATIVE_REPORT_THRESHOLDS = {
  PACING_SAG_MIN_RUN: 3,            // ≥3 Kapitel in Folge …
  PACING_SAG_MAX_INTENSITY: 2,      // … mit Intensität ≤2 ⇒ Sag
  PACING_PEAK_MIN: 4,               // kein Kapitel ≥4 ⇒ «kein Höhepunkt»
  PACING_FLAT_SPREAD: 1,            // max−min ≤1 ⇒ «flache Kurve»
  LOW_CONF_THRESHOLD: 0.6,          // POV-Konfidenz < 0.6 …
  LOW_CONF_MIN_RUN: 2,              // … in ≥2 Kapiteln in Folge ⇒ wacklige Erzählhaltung
  EVENT_DESERT_MIN_RUN: 5,          // ≥5 Kapitel ohne datiertes Ereignis ⇒ Ereignis-Wüste
  MIN_CHAPTERS_FOR_SPAN_FINDINGS: 6,   // Ereignis-Wüsten erst ab genug Kapiteln
  MIN_CHAPTERS_FOR_REPORT: 6,          // darunter kein Befund (Gate in db/narrative-report.js)
};

const T = NARRATIVE_REPORT_THRESHOLDS;

/** Erkannte Erzählform eines Kapitels gegen die deklarierte: `abweichung`, `gemischt`
 *  (wechselt im Kapitel — Rückblenden, Protokolle; nur ein Hinweis) oder null. Soll
 *  «gemischt» ist tolerant. SSoT für Karte und Buch-Befund. */
function compareErzaehlform(soll, ist) {
  if (!soll || soll === 'gemischt' || !ist || ist === soll) return null;
  return ist === 'gemischt' ? 'gemischt' : 'abweichung';
}

/**
 * @param {object} input
 *   input.chapters   [{ chapter_id, kapitel, sort_order }] — geordnete Kapitel-Achse (Buchreihenfolge)
 *   input.events     [{ chapter_id }] — Lebensereignisse
 *   input.narrative  [{ chapter_id, perspektive, erzaehlzeit, intensitaet, pov_konfidenz, pov_abweichung, tempus_abweichung }]
 * @returns {object} Befund
 */
function computeNarrativeReport(input) {
  const chapters = Array.isArray(input?.chapters) ? input.chapters : [];
  const n = chapters.length;
  if (!n) return _empty();

  // Kapitel-Achse: chapter_id → Index; Index → Anzeigename.
  const idxById = new Map();
  chapters.forEach((c, i) => { if (c.chapter_id != null) idxById.set(c.chapter_id, i); });
  const kapAt = (i) => (i >= 0 && i < n ? (chapters[i].kapitel || `#${i + 1}`) : null);
  const chIdAt = (i) => (i >= 0 && i < n ? (chapters[i].chapter_id ?? null) : null);

  return {
    chapterCount: n,
    // Welche Befunde überhaupt berechnet wurden. Ein leeres Array heisst «geprüft,
    // unauffällig»; `false` hier heisst «zu wenig Daten» — die KI-Synthese bekommt
    // nicht berechnete Abschnitte gar nicht erst zu sehen (siehe pruefung/erzaehlprofil.js).
    computed: {
      eventDeserts: n >= T.MIN_CHAPTERS_FOR_SPAN_FINDINGS && (input.events || []).some(e => idxById.has(e.chapter_id)),
    },
    pacing: _pacing(input, { n, idxById, kapAt, chIdAt }),
    pov: _pov(input, { n, idxById, kapAt, chIdAt }),
    eventDeserts: _eventDeserts(input, { n, idxById, kapAt, chIdAt }),
  };
}

function _empty() {
  return {
    chapterCount: 0, computed: { eventDeserts: false },
    pacing: { curve: [], sags: [], flags: [], peakKap: null, peakIntensitaet: null },
    pov: { deviationCount: 0, deviations: [], lowConfidenceRuns: [] }, eventDeserts: [],
  };
}

// 1: Pacing-Struktur aus der Intensitäts-Kurve (chapter_narrative_profile.intensitaet).
function _pacing(input, { n, idxById, kapAt, chIdAt }) {
  const byIdx = new Array(n).fill(null);
  for (const p of (input.narrative || [])) {
    const idx = idxById.get(p.chapter_id);
    if (idx != null && Number.isFinite(p.intensitaet)) byIdx[idx] = p.intensitaet;
  }
  const curve = byIdx.map((v, i) => ({ kap: kapAt(i), chapter_id: chIdAt(i), intensitaet: v }));

  // Sag-Läufe: ≥MIN_RUN Kapitel in Folge mit Intensität ≤MAX (null bricht den Lauf).
  const sags = [];
  let runStart = -1;
  const flush = (endIdx) => {
    if (runStart >= 0 && endIdx - runStart >= T.PACING_SAG_MIN_RUN) {
      sags.push({ fromKap: kapAt(runStart), toKap: kapAt(endIdx - 1), fromChapterId: chIdAt(runStart), len: endIdx - runStart });
    }
    runStart = -1;
  };
  for (let i = 0; i < n; i++) {
    const v = byIdx[i];
    if (v != null && v <= T.PACING_SAG_MAX_INTENSITY) { if (runStart < 0) runStart = i; }
    else flush(i);
  }
  flush(n);

  const known = byIdx.filter(v => v != null);
  const flags = [];
  let peakIntensitaet = null, peakIdx = -1;
  if (known.length) {
    const max = Math.max(...known), min = Math.min(...known);
    peakIntensitaet = max;
    peakIdx = byIdx.indexOf(max);
    const firstHalf = byIdx.slice(0, Math.floor(n / 2)).filter(v => v != null);
    if (firstHalf.length && Math.max(...firstHalf) < T.PACING_PEAK_MIN) flags.push('monotone_first_half');
    if (max < T.PACING_PEAK_MIN) flags.push('no_peak');
    if (max - min <= T.PACING_FLAT_SPREAD) flags.push('flat');
  }
  return { curve, sags, flags, peakKap: peakIdx >= 0 ? kapAt(peakIdx) : null, peakIntensitaet };
}

// 2: POV-Disziplin — Abweichungs-Zähler + Läufe niedriger POV-Konfidenz.
function _pov(input, { n, idxById, kapAt, chIdAt }) {
  const conf = new Array(n).fill(null);
  const deviations = []; // [Kapitel-Index, Eintrag]
  for (const p of (input.narrative || [])) {
    const idx = idxById.get(p.chapter_id);
    if (idx == null) continue;
    if (p.pov_abweichung || p.tempus_abweichung) {
      deviations.push([idx, {
        kap: kapAt(idx),
        ...(p.pov_abweichung ? { perspektive: p.perspektive || null } : {}),
        ...(p.tempus_abweichung ? { erzaehlzeit: p.erzaehlzeit || null } : {}),
      }]);
    }
    if (typeof p.pov_konfidenz === 'number' && isFinite(p.pov_konfidenz)) conf[idx] = p.pov_konfidenz;
  }
  const lowConfidenceRuns = [];
  let runStart = -1;
  const flush = (endIdx) => {
    if (runStart >= 0 && endIdx - runStart >= T.LOW_CONF_MIN_RUN) {
      lowConfidenceRuns.push({ fromKap: kapAt(runStart), toKap: kapAt(endIdx - 1), fromChapterId: chIdAt(runStart), len: endIdx - runStart });
    }
    runStart = -1;
  };
  for (let i = 0; i < n; i++) {
    const c = conf[i];
    if (c != null && c < T.LOW_CONF_THRESHOLD) { if (runStart < 0) runStart = i; }
    else flush(i);
  }
  flush(n);
  deviations.sort((a, b) => a[0] - b[0]);
  return { deviationCount: deviations.length, deviations: deviations.map(d => d[1]), lowConfidenceRuns };
}

// 3: Ereignis-Wüsten — Läufe von ≥MIN_RUN Kapiteln ohne datiertes Lebensereignis.
function _eventDeserts(input, { n, idxById, kapAt, chIdAt }) {
  if (n < T.MIN_CHAPTERS_FOR_SPAN_FINDINGS) return [];
  const has = new Array(n).fill(false);
  for (const e of (input.events || [])) {
    const idx = idxById.get(e.chapter_id);
    if (idx != null) has[idx] = true;
  }
  // Nur sinnvoll, wenn das Buch überhaupt datierte Ereignisse hat.
  if (!has.some(Boolean)) return [];
  const deserts = [];
  let runStart = -1;
  const flush = (endIdx) => {
    if (runStart >= 0 && endIdx - runStart >= T.EVENT_DESERT_MIN_RUN) {
      deserts.push({ fromKap: kapAt(runStart), toKap: kapAt(endIdx - 1), fromChapterId: chIdAt(runStart), len: endIdx - runStart });
    }
    runStart = -1;
  };
  for (let i = 0; i < n; i++) {
    if (!has[i]) { if (runStart < 0) runStart = i; }
    else flush(i);
  }
  flush(n);
  return deserts;
}

module.exports = { computeNarrativeReport, compareErzaehlform, NARRATIVE_REPORT_THRESHOLDS };
