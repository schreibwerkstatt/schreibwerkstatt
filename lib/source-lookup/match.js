'use strict';
// Titel-/Personen-Abgleich der bibliografischen Suche (pure, ohne Netz).
// Facade: lib/source-lookup.js — dort steht, warum die Regel bewusst streng ist.

const { parseNaturalName } = require('../corporate-name');

// Anteil der Tokens des kuerzeren Titels, der im laengeren vorkommen muss.
const TITLE_MIN_SIM = 0.6;
// Ohne Autoren-Treffer reicht das nicht — dann muss der Titel praktisch stehen.
const TITLE_SOLO_SIM = 0.85;
// Auflagen und Nachdrucke verschieben das Jahr; mehr als das ist ein anderes Werk.
const YEAR_TOLERANCE = 2;

// Fuellwoerter fliegen raus, sonst hebt „die/der/and/of" die Ueberlappung
// kurzer Titel kuenstlich an.
const TITLE_STOPWORDS = new Set([
  'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einer', 'eines', 'einem', 'einen',
  // «für» wird nach der Diakritika-Entfernung zu «fur», «fuer» ist die Umschrift.
  'und', 'oder', 'von', 'vom', 'zu', 'zur', 'zum', 'im', 'in', 'am', 'an', 'auf', 'fuer', 'fur', 'mit',
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with',
]);

/** Titel → Token-Set: Diakritika weg, alles klein, Satzzeichen zu Leerraum,
 *  Fuellwoerter raus. Pure → ohne Netz testbar. */
function titleTokens(raw) {
  const s = String(raw ?? '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    // Das scharfe S ueberlebt die NFD-Zerlegung (es ist kein Buchstabe mit
    // Akzent) und wuerde danach als Satzzeichen ein Wort zerreissen: aus
    // "Prozess" mit scharfem S wuerde sonst das Token "proze".
    .replace(/\u00df/g, 'ss')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (!s) return new Set();
  return new Set(s.split(' ').filter(t => t.length > 1 && !TITLE_STOPWORDS.has(t)));
}

/**
 * Aehnlichkeit zweier Titel als Anteil des KUERZEREN Titels, der im laengeren
 * steckt (Containment, nicht Jaccard): „Die Struktur wissenschaftlicher
 * Revolutionen" und „Die Struktur wissenschaftlicher Revolutionen. Mit einem
 * Postskriptum" sind dasselbe Werk, und ein Untertitel darf das nicht kippen.
 *
 * Weil Containment kurze Titel ueberbewertet („Faust" steckt in „Faust und die
 * Welt"), liefert die Funktion die Zahl der gemeinsamen Tokens mit — der
 * Aufrufer verlangt zusaetzlich mindestens zwei davon.
 *
 * @returns {{ sim: number, shared: number }}
 */
function titleMatch(a, b) {
  const ta = titleTokens(a), tb = titleTokens(b);
  if (!ta.size || !tb.size) return { sim: 0, shared: 0 };
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared++;
  return { sim: shared / Math.min(ta.size, tb.size), shared };
}

/** Nachnamen aus Personen in `sources`-Form ODER aus Klarnamen-Strings. */
function _familyNames(persons) {
  const out = new Set();
  for (const p of Array.isArray(persons) ? persons : []) {
    let family = null;
    if (typeof p === 'string') { const n = parseNaturalName(p); family = n?.family || n?.literal || null; }
    else if (p && typeof p === 'object') family = p.family || p.literal || null;
    const norm = String(family ?? '')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      // wie titleTokens: ß ueberlebt NFD und fiele sonst als Nicht-Buchstabe
      // weg («Strauß» → «strau» statt «strauss»).
      .toLowerCase().replace(/\u00df/g, 'ss').replace(/[^a-z]+/g, '');
    if (norm.length > 1) out.add(norm);
  }
  return out;
}

/**
 * Passt ein Registertreffer zum gesuchten Werk? Pure → ohne Netz testbar.
 *
 * DIE REGEL IN EINEM SATZ: der kuerzere Titel muss zu mindestens
 * TITLE_MIN_SIM im laengeren stecken und das Jahr darf nicht davonlaufen;
 * traegt der Titel nur EIN inhaltliches Wort („Faust", „Der Prozess"), kann er
 * die Entscheidung nicht allein tragen und ein Nachname muss uebereinstimmen;
 * bei laengeren Titeln ersetzt eine Fast-Deckung (TITLE_SOLO_SIM, in BEIDE
 * Richtungen, Untertitel ausgenommen) den fehlenden Autoren-Treffer — aber nur,
 * wenn eine Seite keine Personen nennt. Nennen
 * beide welche und keine stimmt ueberein, ist es ein gleichnamiges Werk eines
 * anderen Autors, egal wie genau der Titel steht.
 *
 * @returns {{ ok: boolean, sim: number, authorHit: boolean, reason: string|null }}
 */
function acceptMatch(candidate, hit) {
  const { sim, shared } = titleMatch(candidate?.title, hit?.title);
  const minTokens = Math.min(titleTokens(candidate?.title).size, titleTokens(hit?.title).size);
  const wantFam = _familyNames(candidate?.authors);
  const gotFam = _familyNames(hit?.authors);
  let authorHit = false;
  for (const f of wantFam) if (gotFam.has(f)) { authorHit = true; break; }

  const yA = parseInt(candidate?.year, 10), yB = parseInt(hit?.year, 10);
  const yearOk = !Number.isInteger(yA) || !Number.isInteger(yB)
    || Math.abs(yA - yB) <= YEAR_TOLERANCE;

  const authorClash = wantFam.size > 0 && gotFam.size > 0 && !authorHit;
  const titleOk = sim >= TITLE_MIN_SIM && yearOk && !authorClash;
  const ok = titleOk && (minTokens >= 2
    ? (shared >= 2 && (authorHit || (sim >= TITLE_SOLO_SIM && _bothWays(candidate?.title, hit?.title) >= TITLE_SOLO_SIM)))
    : (shared >= 1 && authorHit));
  // Grund der Ablehnung — nur fuers Log (Schwellen auf Prod nachmessen).
  let reason = null;
  if (!ok) {
    if (sim < TITLE_MIN_SIM) reason = 'titel';
    else if (!yearOk) reason = 'jahr';
    else if (authorClash) reason = 'anderer-autor';
    else if (minTokens < 2) reason = 'kurzer-titel-ohne-autor';
    else if (shared < 2) reason = 'zu-wenig-woerter';
    else reason = 'titel-ohne-autor-ungenau';
  }
  return { ok, sim, authorHit, reason };
}

// Haupttitel ohne Untertitel: bis zum ersten „: ", „; ", „. " oder Gedankenstrich.
function _mainTitle(t) {
  return String(t ?? '').split(/\s*[:;]\s+|\.\s+|\s+[–—-]\s+/)[0];
}

// Deckung in BEIDE Richtungen (Anteil am LAENGEREN Titel), auf vollem Titel
// oder auf den Haupttiteln. Ohne Autoren-Treffer reicht Containment nicht:
// «Krieg und Frieden» steckt ganz in «Krieg und Frieden in der Ukraine» —
// erst die Gegenrichtung zeigt, dass der Treffer ein anderes Werk ist. Ein
// blosser Untertitel („…: Mit einem Postskriptum") kippt das nicht, weil die
// Haupttitel dann gleich sind.
function _bothWays(a, b) {
  const sym = (x, y) => {
    const tx = titleTokens(x), ty = titleTokens(y);
    if (!tx.size || !ty.size) return 0;
    let shared = 0;
    for (const t of tx) if (ty.has(t)) shared++;
    return shared / Math.max(tx.size, ty.size);
  };
  return Math.max(sym(a, b), sym(_mainTitle(a), _mainTitle(b)));
}

module.exports = {
  TITLE_MIN_SIM, TITLE_SOLO_SIM, YEAR_TOLERANCE,
  titleTokens, titleMatch, acceptMatch,
};
