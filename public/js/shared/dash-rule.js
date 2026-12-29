// Bindestrich als Gedankenstrich → typografischer Gedankenstrich. Pure, ohne DOM:
// geteilt vom Editor (editor/shared/dash-normalize.js) und vom Lektorat-Job
// (lib/lektorat-dashes.js), damit der Server genau die Striche nicht mehr meldet,
// die der Client beim Übernehmen selbst setzt.
//
// Deutsch und britisches Englisch: Halbgeviert mit Leerzeichen («Wort – Wort»).
// US-Englisch: Geviert ohne Leerzeichen («word—word»). Hält der Abschnitt selbst
// eine Form durch, gilt die — wie bei den Anführungszeichen (detectQuoteStyle).
//
// Text ist eine Klartext-Sicht: `\n` trennt Absätze und Zeilen und ist nie Teil
// eines Treffers.

const EN = { text: ' – ' };
const EM_SPACED = { text: ' — ' };
const EM_CLOSED = { text: '—' };

/** Strich-Stil der Buch-Region. */
export function resolveDashStyle(language, region) {
  const en = (language || '').toLowerCase() === 'en';
  const gb = (region || '').toUpperCase() === 'GB';
  return { text: (en && !gb ? EM_CLOSED : EN).text, en };
}

// Mindestzahl und Anteil wie bei den Anführungszeichen: ein einzelner Strich
// oder ein Patt ist keine Entscheidung des Autors.
const DETECT_MIN = 2;
const DETECT_SHARE = 0.6;

/** Stil, den `text` durchhält, sonst `fallback`. */
export function detectDashStyle(text, fallback) {
  if (!text || !fallback) return fallback;
  const n = (re) => (text.match(re) || []).length;
  const counts = [
    [EN, n(/[^\s] – (?=[^\s])/g)],
    [EM_SPACED, n(/[^\s] — (?=[^\s])/g)],
    [EM_CLOSED, n(/[\p{L}\p{N}»”’"]—(?=[\p{L}\p{N}«“‘"])/gu)],
  ].sort((a, b) => b[1] - a[1]);
  const total = counts.reduce((sum, c) => sum + c[1], 0);
  if (total < DETECT_MIN || counts[0][1] / total < DETECT_SHARE) return fallback;
  return { ...fallback, text: counts[0][0].text };
}

// Nur die Striche; die Leerzeichen daneben zählt die Schleife. Als Muster (`[ ]*-`)
// liefe das auf langen Leerzeichen-Läufen quadratisch.
const RUN_RE = /-{1,3}/g;
const _isSpace = (c) => c === ' ' || c === '\u00a0';
// Platzhalter für Code, Bild oder leeres Element im Satz (dash-normalize.js).
export const OBJECT_CHAR = '\ufffc';
const BEFORE = /[\ufffc\p{L}\p{N}.,;:!?…%)\]»«"“”„’‘']/u;
const AFTER = /[\ufffc\p{L}\p{N}([…«»"“”„‚‘’']/u;
const WORD_END = /[\p{L}\p{N}'’-]+$/u;
const WORD_START = /^[\p{L}\p{N}'’-]+/u;
const UPPER = /^\p{Lu}/u;

// Kein Gedankenstrich, sondern Spielstand/Bereich («3 - 2»), Strecke oder
// Namenspaar («Olten - Aarau») oder Formel («a - b»). Grossgeschriebene Wörter auf
// beiden Seiten sind im Deutschen nicht zu unterscheiden («einen Bären - Larissa») —
// die bleiben stehen, und das Lektorat meldet sie weiter.
function _isPair(before, after, style, closesInsert) {
  const a = before.match(WORD_END)?.[0] || '';
  const b = after.match(WORD_START)?.[0] || '';
  if (!a || !b) return false;
  if (/\d$/.test(a) && /^\d/.test(b)) return true;
  if (a.length === 1 && b.length === 1 && /\p{L}/u.test(a + b)) return true;
  if (closesInsert) return false;
  if (style.en && /^I(?:['’]|$)/.test(b)) return false;
  return UPPER.test(a) && UPPER.test(b);
}

// Schliesst der Strich einen Einschub, den im selben Satz schon ein Gedankenstrich
// öffnet («hatte – je nach Perspektive - Glück»)? Dann ist er keine Strecke.
// Ein Bis- oder Streckenstrich ohne Leerzeichen («1914–1918», «Zürich–Bern») öffnet
// nichts; das Geviert zwischen Wörtern («word—word») schon.
const INSERT_MAX = 200;
const OPENER_RE = /[ \u00a0][–—][ \u00a0]|[^\s\d]—(?=[^\s\d])/g;
function _closesInsert(before, lastEdit, start) {
  let seit = null;
  for (const m of before.matchAll(OPENER_RE)) seit = m.index + m[0].length;
  if (seit != null && !/[.!?;:\n]/.test(before.slice(seit))) return true;
  if (!lastEdit || start - lastEdit.to > INSERT_MAX) return false;
  return !/[.!?;:\n]/.test(before.slice(before.length - (start - lastEdit.to)));
}

/** Ersetzungen `{ from, to, text }` (Textreihenfolge) für `text`.
 *  `sameLength`: nur Ersetzungen, die die Textlänge nicht ändern — für die
 *  Übernahme von Befunden, deren offene Nachbarn an Textpositionen hängen. */
export function dashEdits(text, style, { sameLength = false } = {}) {
  const out = [];
  if (!text || !style) return out;
  for (const m of text.matchAll(RUN_RE)) {
    const dash = m[0];
    let start = m.index;
    let end = start + dash.length;
    while (_isSpace(text[start - 1])) start--;
    while (_isSpace(text[end])) end++;
    const pre = m.index - start;
    const post = end - m.index - dash.length;
    const a = text[start - 1];
    const b = text[end];
    if (!a || !b || !BEFORE.test(a) || !AFTER.test(b)) continue;
    // Beidseitig gleich: «Berufs- wie» und «der -Teil» sind keine Gedankenstriche.
    if (!pre !== !post) continue;
    if (dash.length === 1 && !pre) continue;
    if (dash.length > 1 && !pre && !(/\p{L}|["'”’»…?!.]/u.test(a) && /\p{L}|["'“‘«]/u.test(b))) continue;
    if (dash.length === 1 && _isPair(text.slice(Math.max(0, start - 60), start), text.slice(end, end + 60), style,
      _closesInsert(text.slice(Math.max(0, start - INSERT_MAX), start), out.at(-1), start))) continue;
    const closed = style.text.length === 1;
    const edit = closed || !pre
      ? { from: start, to: end, text: style.text }
      : { from: m.index, to: m.index + dash.length, text: style.text.trim() };
    if (sameLength && edit.text.length !== edit.to - edit.from) continue;
    out.push(edit);
  }
  return out;
}

/** `text` mit allen Ersetzungen. */
export function applyDashes(text, style, opts) {
  let out = '';
  let at = 0;
  for (const e of dashEdits(text, style, opts)) {
    out += text.slice(at, e.from) + e.text;
    at = e.to;
  }
  return out + String(text ?? '').slice(at);
}
