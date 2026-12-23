// Anmerkungsapparat: die Form EINER Note (End- oder Fussnote).
//
// Unterschied zum Verzeichniseintrag (styles.js): ein Verzeichnis listet WERKE,
// ein Apparat listet BELEGSTELLEN. Darum drei Dinge, die es im Verzeichnis nicht
// gibt — die Stellenangabe („S. 44") gehoert in die Note, dieselbe Quelle kann
// mehrfach vorkommen, und Wiederholungen werden gekuerzt.
//
// DIE DREI FORMEN, in der Reihenfolge, in der sie greifen:
//
//   full    Erstnennung im Kapitel → der vollstaendige Eintrag + Stellenangabe.
//   ibid    Die unmittelbar vorangehende Note belegt DIESELBE Quelle → „Ebd."
//           (bzw. „Ibid."). Nur die Stellenangabe kommt dazu, und auch die nur,
//           wenn sie sich geaendert hat: „Ebd." allein heisst „gleiche Quelle,
//           gleiche Stelle". Hat die vorige Note eine Stelle und diese keine,
//           ist es kein „Ebd." (das truege die Stelle weiter), sondern opCit.
//   opCit   Die Quelle kam im Kapitel schon vor, aber nicht direkt davor →
//           Kurzname + „a. a. O." (bzw. „op. cit.") + Stellenangabe. Traegt im
//           Kapitel schon ein ANDERES Werk denselben Kurznamen, ist „Müller,
//           a. a. O." mehrdeutig; dann steht wie in Chicago-Kurzanmerkungen
//           Kurzname + Kurztitel („Müller, Werk, S. 44") — der Kurztitel ersetzt
//           das „a. a. O.", beide zusammen waeren doppelt.
//
// PARAPHRASE („vgl."): ein Chip mit data-mode="paraphrase" setzt „Vgl."/„Cf."
// vor die Note, in jeder der drei Formen („Vgl. ebd., S. 51.").
//
// KEIN „ders."/„dies.": Die Kurzform fuer „derselbe Urheber, anderes Werk" gibt
// es im Deutschen nur in grammatisch gegenderter Form. Welches Geschlecht eine
// reale Person hat, steht nirgends im Datenmodell (`authors` fuehrt nur
// family/given/literal) und laesst sich aus einem Vornamen nicht erschliessen —
// ein geratenes „Ders." vergendert Autorinnen in einem gedruckten Buch. Der
// Apparat wiederholt an dieser Stelle stattdessen den Nachnamen; das ist in jedem
// Stil zulaessig und nie falsch.
//
// Reines Modul wie der Rest von format/ — keine DOM-/Alpine-Abhaengigkeit, damit
// der Server es im Render-Pfad laden kann (lib/endnotes.js).

import { txt, it, joinParts, terminate, pageLabel } from './runs.js';
import { shortNames, headEtAl } from './persons.js';

/** Stellenangabe einer Belegstelle als Run-Liste.
 *
 *  Gleiche Regel wie im Kurzbeleg (format.js#_loc): beginnt der Wert mit einer
 *  Ziffer, kommt die Sprach-Abkuerzung davor („44" → „S. 44"); beginnt er mit
 *  einem Buchstaben, hat der Autor bereits qualifiziert („Kap. 3", „Abs. 12")
 *  und der Wert bleibt unveraendert. Verhindert „S. S. 44". */
export function locatorRuns(loc, labels) {
  const s = loc == null ? '' : String(loc).trim();
  if (!s) return [];
  return txt(/^\d/.test(s) ? pageLabel(s, labels) : s);
}

/** Welche Form eine Belegstelle bekommt.
 *
 *  @param {object} cur   `{ sourceId, loc }` der aktuellen Belegstelle
 *  @param {object|null} prev  die unmittelbar vorangehende Note desselben
 *                             Kapitels (oder null bei der ersten)
 *  @param {Set} seen     Quellen-IDs, die im Kapitel schon eine Note haben
 *  @returns {'full'|'ibid'|'opCit'} */
export function noteForm(cur, prev, seen) {
  // „Ebd." heisst gleiche Quelle UND (ohne eigene Stelle) gleiche Stelle. Ein
  // Beleg ohne Stelle nach einem mit Stelle meint das ganze Werk — dann die
  // Kurzform ohne Stelle, nicht ein „Ebd.", das die vorige Seite weitertraegt.
  const locOf = x => String(x?.loc || '').trim();
  if (prev && prev.sourceId === cur.sourceId && !(locOf(prev) && !locOf(cur))) return 'ibid';
  if (seen && seen.has(cur.sourceId)) return 'opCit';
  return 'full';
}

// Kurzname einer Quelle in der Note (Urheber, sonst Herausgeber). Im
// numerischen Stil gibt es keine eigene Kurznamen-Schwelle, darum dort die
// APA-Regel (siehe format.js).
function _shortName(source, style, labels) {
  return shortNames(
    (Array.isArray(source?.authors) && source.authors.length) ? source.authors : source?.editors,
    style === 'numeric' ? 'apa7' : style,
    labels,
    { etAl: headEtAl(source) },
  );
}

/** Ist der Kurzname von `source` im Kapitel mehrdeutig — traegt ein anderes,
 *  schon belegtes Werk denselben Kurznamen? Dann reicht „Müller, a. a. O."
 *  nicht, die Note braucht den Kurztitel.
 *  @param {object} source
 *  @param {Iterable<object>} citedSources  im Kapitel bisher belegte Quellen */
export function shortNameAmbiguous(source, citedSources, style, labels) {
  const own = _shortName(source, style, labels);
  if (!own) return false;
  for (const other of citedSources || []) {
    if (!other || other.id === source?.id) continue;
    if (_shortName(other, style, labels) === own) return true;
  }
  return false;
}

// Kurztitel: Haupttitel ohne Untertitel (Chicago „short title"). Getrennt
// wird nur an Doppelpunkt und Gedankenstrich — ein Punkt steht auch in
// Abkuerzungen („Dr. Faustus").
function _shortTitle(source) {
  const t = String(source?.title || '').trim();
  return t.split(/\s*:\s+|\s+[–—]\s+/)[0].trim() || t;
}

/** Die Runs EINER Note.
 *
 *  `fullRuns` ist der vollstaendige Eintrag aus formatFullRuns — er wird
 *  uebergeben statt hier gebaut, damit dieses Modul die Stil-Builder nicht kennen
 *  muss und der Jahres-Buchstabe („2020a") schon drinsteckt.
 *
 *  @param {object} args
 *  @param {'full'|'ibid'|'opCit'} args.form
 *  @param {Array}  args.fullRuns   Voll-Eintrag (nur bei form='full' benutzt)
 *  @param {object} args.source     Quellen-Objekt (fuer den Kurznamen)
 *  @param {string} args.loc        Stellenangabe dieser Belegstelle
 *  @param {string} args.prevLoc    Stellenangabe der vorangehenden Note
 *  @param {string} args.style      Zitierstil (fuer die Kurznamen-Schwellen)
 *  @param {object} args.labels     labelsFor(lang)
 *  @param {string} [args.mode]     'paraphrase' → „Vgl."/„Cf." davor
 *  @param {boolean} [args.ambiguous] opCit: Kurzname mehrdeutig → Kurztitel
 *                                  statt „a. a. O." (shortNameAmbiguous) */
export function noteRuns({ form, fullRuns = [], source = null, loc = '', prevLoc = '', style = 'apa7', labels, mode = 'quote', ambiguous = false }) {
  const runs = _noteBody({ form, fullRuns, source, loc, prevLoc, style, labels, ambiguous, cf: mode === 'paraphrase' });
  if (mode !== 'paraphrase' || !runs.length) return runs;
  return [{ text: `${labels.cfNoteWord} ` }, ...runs];
}

function _noteBody({ form, fullRuns, source, loc, prevLoc, style, labels, ambiguous, cf }) {
  const locRuns = locatorRuns(loc, labels);

  if (form === 'ibid') {
    // „Ebd." allein heisst: gleiche Quelle, gleiche Stelle. Nur bei geaenderter
    // Stelle kommt sie dazu — sonst stuende in jeder Wiederholung dieselbe
    // Seitenzahl, was den Apparat aufblaeht, ohne etwas zu sagen.
    // Hinter „Vgl." steht „ebd." klein — es ist dann nicht mehr Satzanfang.
    const word = cf ? labels.ibidWord.charAt(0).toLowerCase() + labels.ibidWord.slice(1) : labels.ibidWord;
    const same = String(loc || '').trim() === String(prevLoc || '').trim();
    if (same || !locRuns.length) return terminate(txt(word));
    return terminate(joinParts([txt(word), locRuns], ', '));
  }

  if (form === 'opCit') {
    // Kurzname wie im Autor-Jahr-Kurzbeleg.
    const short = _shortName(source, style, labels);
    const names = short || String(source?.title || '').trim() || labels.noTitle;
    if (short && ambiguous) {
      return terminate(joinParts([txt(names), it(_shortTitle(source)), locRuns], ', '));
    }
    return terminate(joinParts([txt(names), txt(labels.opCitWord), locRuns], ', '));
  }

  // full: Voll-Eintrag, Stellenangabe hinten angehaengt.
  if (!locRuns.length) return terminate(fullRuns);
  // `joinParts` mit ', ' kollabiert den Schlusspunkt des Eintrags nicht — der
  // Eintrag endet terminal, die Stelle gehoert aber noch dazu. Darum den
  // Schlusspunkt vor dem Anhaengen abtragen.
  return terminate(joinParts([_unterminate(fullRuns), locRuns], ', '));
}

// Schlusspunkt des Voll-Eintrags entfernen, damit „…, Verlag. , S. 44" nicht
// entsteht. Nur den Punkt, den `terminate` als EIGENEN Run angehaengt hat: endet
// der Eintrag schon auf einem Punkt, gehoert der zum Inhalt — „o. J.", „Aufl.",
// eine Initiale — und bleibt stehen („o. J., S. 7").
function _unterminate(runs) {
  const list = (runs || []).filter(r => r && r.text);
  if (!list.length) return list;
  return list[list.length - 1].text === '.' ? list.slice(0, -1) : list;
}
