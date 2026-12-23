'use strict';
// Direkte Rede in Anführungszeichen — das eine Original für die Dialog-Erkennung
// der Stil-Metriken (lib/page-index.js#findDialogRanges: Dialoganteil, Pronomen,
// Idiolekt, get_dialogue, Alters-Scan) und die Zitate des Finetune-Exports
// (routes/jobs/finetune-export/lib/text.js).
//
// Paare (öffnend, schliessend), als \u-Escapes: typografische Zeichen gehen beim
// Kopieren leicht als ASCII-`"` verloren, und dann matcht still kein Zitat mehr.
//   «…»  CH-Guillemets          »…«  DE-Guillemets
//   „…“  DE typografisch (auch mit ” oder " geschlossen)
//   “…”  EN typografisch         "…"  gerade
//   ‹…›  franz. einfach          ‚…‘  DE einfach
//   ‘…’  EN einfach (britisch)
// Ein Zitat endet am Absatz (kein Zeilenumbruch) und nach 500 Zeichen: ein
// unpaariges Zeichen am Absatzende darf nicht den Folgeabsatz zur Rede machen,
// und die Längengrenze hält die Muster frei von Catastrophic Backtracking.
// Keine Mindestlänge: ein kurzes Zitat («Ja.») muss erkannt werden, sonst paart
// die Gegenrichtung sein Schlusszeichen mit dem nächsten Öffnungszeichen.
// Gerade einfache Quotes ('…') bewusst nicht — zu viele Fehltreffer mit dem
// Apostroph (geht's, Annas'). ‘…’ nur mit Öffner nach Leerraum/Zeilenanfang/
// öffnendem Zeichen und Schliesser ohne folgenden Buchstaben: ’ ist zugleich
// Apostroph (don’t, ’tis, James’). Erst mit Satzzeichen vor dem Schliesser
// (überspringt «James’ hat»), sonst der erste.
const QUOTE_PATTERNS = [
  /\u00AB([^\u00AB\u00BB\n]{1,500})\u00BB/g,
  /\u00BB([^\u00AB\u00BB\n]{1,500})\u00AB/g,
  /\u201E([^\u201C\u201D\u201E\u0022\n]{1,500})[\u201C\u201D\u0022]/g,
  /\u201C([^\u201C\u201D\u201E\n]{1,500})\u201D/g,
  /\u0022([^\u0022\n]{1,500})\u0022/g,
  /\u2039([^\u2039\u203A\n]{1,500})\u203A/g,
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
function quoteSpans(text) {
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

module.exports = { QUOTE_PATTERNS, quoteSpans };
