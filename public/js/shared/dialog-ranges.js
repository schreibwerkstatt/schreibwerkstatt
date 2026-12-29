// Direkte Rede im Buchtext — das eine Original für Browser und Server: Stil-Metriken
// (lib/page-index.js: Dialoganteil, Pronomen), Idiolekt, get_dialogue, Alters-Scan,
// Finetune-Export (über lib/dialog-quotes.js) und die Live-Stilmarkierungen
// («Marken in direkter Rede ausblenden», ./style-analysis.js). Pur, ohne DOM.
// Änderung hier ⇒ METRICS_VERSION (lib/page-index.js) und LEXICON_VERSION
// (lib/lexicon/analyze.js) erhöhen.
//
// Paare (öffnend, schliessend), als \u-Escapes: typografische Zeichen gehen beim
// Kopieren leicht als ASCII-`"` verloren, und dann matcht still kein Zitat mehr.
//   «…»  CH-Guillemets          »…«  DE-Guillemets
//   „…“  DE typografisch (auch mit ” oder " geschlossen)
//   “…”  EN typografisch         "…"  gerade
//   ‹…›  franz. einfach          ‚…‘  DE einfach
//   ‘…’  EN einfach (britisch)
// Ein Zitat endet am Absatz (kein Zeilenumbruch): ein unpaariges Zeichen am
// Absatzende darf nicht den Folgeabsatz zur Rede machen. Der Text muss dafür
// eine Zeile je Block haben. Doppelte Zeichen haben keine Längengrenze: ein
// langer Monolog ist Rede, und ein übersprungenes Zitat paarte sein Schlusszeichen
// mit dem nächsten Öffner, der Erzähltext dazwischen gälte als Rede. Einfache
// Zeichen (‹› ausgenommen) enden nach 500 Zeichen, weil ’ auch Apostroph ist.
// Jedes Muster schliesst seinen eigenen Öffner im Inhalt aus und läuft darum
// linear (gegated: tests/unit/linear-text.test.mjs).
// Keine Mindestlänge: ein kurzes Zitat («Ja.») muss erkannt werden, sonst paart
// die Gegenrichtung sein Schlusszeichen mit dem nächsten Öffnungszeichen.
// Gerade einfache Quotes ('…') bewusst nicht — zu viele Fehltreffer mit dem
// Apostroph (geht's, Annas'). ‘…’ nur mit Öffner nach Leerraum/Zeilenanfang/
// öffnendem Zeichen und Schliesser ohne folgenden Buchstaben: ’ ist zugleich
// Apostroph (don’t, ’tis, James’). Erst mit Satzzeichen vor dem Schliesser
// (überspringt «James’ hat»), sonst der erste.
export const QUOTE_PATTERNS = [
  /\u00AB([^\u00AB\u00BB\n]+)\u00BB/g,
  /\u00BB([^\u00AB\u00BB\n]+)\u00AB/g,
  /\u201E([^\u201C\u201D\u201E\u0022\n]+)[\u201C\u201D\u0022]/g,
  /\u201C([^\u201C\u201D\u201E\n]+)\u201D/g,
  /\u0022([^\u0022\n]+)\u0022/g,
  /\u2039([^\u2039\u203A\n]+)\u203A/g,
  /\u201A([^\u201A\u2018\u2019\u0027\n]{1,500})[\u2018\u2019\u0027]/g,
  /(?<=^|[\s(\[\u2014\u2013\u201C\u201E\u00AB\u00BB"])\u2018([^\u2018\n]{0,500}?[.,!?;:\u2026\u2014\u2013-])\u2019(?!\p{L})/gu,
  /(?<=^|[\s(\[\u2014\u2013\u201C\u201E\u00AB\u00BB"])\u2018((?:[^\u2018\u2019\n]|\u2019(?=\p{L})){1,500}?)\u2019(?!\p{L})/gu,
];

/** Alle Zitatspannen in `text`, aufsteigend und überlappungsfrei:
 *  `{ quote, start, end }` — `start`/`end` umfassen die Anführungszeichen,
 *  `quote` ist der getrimmte Inhalt. Zwei Schreibweisen können dieselbe Stelle
 *  verschieden lesen (das Schlusszeichen von »A« öffnet zugleich ein falsches
 *  «…» bis zum nächsten Zitat): pro Textstelle gewinnt der früheste Treffer, bei
 *  gleichem Anfang der längere; überlappende spätere fallen weg. Leere Zitate
 *  zählen nicht. */
export function quoteSpans(text) {
  const src = String(text || '');
  const found = [];
  for (const re of QUOTE_PATTERNS) {
    re.lastIndex = 0;
    for (let m = re.exec(src); m !== null; m = re.exec(src)) {
      found.push({ quote: m[1].trim(), start: m.index, end: m.index + m[0].length });
    }
  }
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const out = [];
  let lastEnd = -1;
  for (const d of found) {
    if (d.start < lastEnd || !d.quote) continue;
    out.push(d);
    lastEnd = d.end;
  }
  return out;
}

// Speech-Verben (DE + EN), die eine direkte Rede einleiten können —
// Muster: "VERB: Text." Streng gehalten, um Aufzählungen (z.B. "Er hatte drei
// Probleme: …") nicht fälschlich als Dialog zu werten.
const SPEECH_VERBS = [
  'sagte', 'sagt', 'sage', 'sagten',
  'fragte', 'fragt', 'frage', 'fragten',
  'antwortete', 'antwortet', 'antworten',
  'entgegnete', 'entgegnet',
  'erwiderte', 'erwidert',
  'flüsterte', 'flüstert',
  'rief', 'ruft', 'rufen',
  'murmelte', 'murmelt',
  'brüllte', 'brüllt',
  'schrie', 'schreit',
  'zischte', 'zischt',
  'raunte', 'raunt',
  'stammelte', 'stammelt',
  'hauchte', 'haucht',
  'seufzte', 'seufzt',
  'stöhnte', 'stöhnt',
  'knurrte', 'knurrt',
  'fauchte', 'faucht',
  'lachte', 'lacht',
  'kicherte', 'kichert',
  'jammerte', 'jammert',
  'klagte', 'klagt',
  'wisperte', 'wispert',
  'meinte', 'meint',
  'bemerkte', 'bemerkt',
  'erklärte', 'erklärt',
  'verkündete', 'verkündet',
  'behauptete', 'behauptet',
  'versicherte', 'versichert',
  'gestand', 'gesteht',
  'fuhr fort',
  'dachte', 'denkt',
  'überlegte', 'überlegt',
  'said', 'says', 'asked', 'asks', 'replied', 'whispered', 'shouted',
  'murmured', 'muttered', 'cried', 'exclaimed', 'answered',
];

// Regex: Satz endet mit Speech-Verb + ":" + Inhalt bis Satzende.
// Wortgrenze mit Umlaut-Lookbehind. Verb-Liste wird zur Alternation.
const _SPEECH_VERB_ALT = SPEECH_VERBS
  .join('|');
const _SPEECH_COLON_RE = new RegExp(
  `(?<![A-Za-zÄÖÜäöüß])(?:${_SPEECH_VERB_ALT})(?![A-Za-zÄÖÜäöüß])\\s*:\\s*([^.!?\\n]{1,500}[.!?])`,
  'gi'
);

// Em-Dash-Dialogstil: Zeile beginnt mit — oder – + Leerzeichen + Inhalt.
// Nur am Zeilenanfang, damit normale Gedankenstriche nicht fälschlich greifen.
const _EM_DASH_LINE_RE = /(?:^|\n)[ \t]*[—–][ \t]+([^\n]{1,500})/g;

// Scan-Helper: iteriert alle Matches eines Regex und pusht Ranges.
function _pushMatches(re, text, ranges, groupIndex) {
  re.lastIndex = 0;
  for (let m = re.exec(text); m !== null; m = re.exec(text)) {
    if (groupIndex && m[groupIndex]) {
      const g = m[groupIndex];
      const start = m.index + m[0].lastIndexOf(g);
      ranges.push([start, start + g.length]);
    } else {
      ranges.push([m.index, m.index + m[0].length]);
    }
  }
}

/** Liefert die Zeichen-Ranges aller Dialog-Blöcke in `text`.
 *  Nicht-überlappend (erstes Match gewinnt pro Position).
 *  Kombiniert Anführungszeichen-Paare, Speech-Verb+Colon-Muster und
 *  Em-Dash-Zeilenanfänge. `text` mit `\n` zwischen Absätzen: Zitat und Em-Dash
 *  enden bzw. beginnen an der Zeile. `extraRanges`: Rede ohne Marker (Nachrichten, html-text.js#htmlToPlainTextWithMsgRanges). */
export function findDialogRanges(text, extraRanges = []) {
  const ranges = extraRanges.map(r => [r[0], r[1]]);
  for (const q of quoteSpans(text)) ranges.push([q.start, q.end]);
  // Speech-Verb + Doppelpunkt: nur der Inhalt nach dem ":" zählt als Dialog,
  // damit Erzähltext-Anteile (inkl. Verb) korrekt narrativ bleiben.
  _pushMatches(_SPEECH_COLON_RE, text, ranges, 1);
  // Em-Dash-Zeilenanfang: nur der Inhalt nach dem Dash (ohne führendes \n/Whitespace).
  _pushMatches(_EM_DASH_LINE_RE, text, ranges, 1);
  // Sortieren + mergen (Overlaps): bei unterschiedlichen Marker-Typen kann es Überschneidungen geben.
  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([...r]);
  }
  return merged;
}
