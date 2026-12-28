// Stilprofil-Extraktion: destilliert aus einer Leseprobe den Autorenstil zu
// einem kompakten, editierbaren Profiltext. Persona lebt in core.js
// (SYSTEM_STILPROFIL), hier nur User-Prompt-Builder + Schema.
//
// Das Ergebnis wird pro Buch in book_settings.stilprofil gespeichert und in
// Synonym-Suche und Chat als Imitations-Referenz, im Lektorat als Schutz
// (stilprofilLektoratBlock) und in Buch-/Kapitel-Review als Massstab fuer
// Stimmen-Treue injiziert. Es ist
// rein deskriptiv – kein Werturteil, keine Textfortschreibung.

import { _obj, _str } from './schema-utils.js';

export function buildStilprofilPrompt(text) {
  return `Destilliere aus der folgenden Leseprobe ein kompaktes, präzises STILPROFIL des Autors. Es soll später Korrektur- und Textvorschläge so steuern, dass sie nach diesem Autor klingen – beschreibe daher den Stil so konkret, dass eine andere Instanz ihn nachahmen könnte.

Vorgehen:
- Beschreibe NUR, was die Leseprobe belegt. Nicht werten («gut»/«schwach»), nicht den Text fortschreiben, keine Verbesserungsvorschläge.
- Konkret statt allgemein: «kurze, parataktische Hauptsätze, selten länger als 12 Wörter» statt «klarer Stil». Wo möglich mit knappem Beispiel-Beleg (1-3 Wörter) aus dem Text.
- Wenn ein Aspekt uneinheitlich ist, benenne die Bandbreite statt einen Durchschnitt zu erfinden.

Decke diese Dimensionen ab (als Fliesstext mit kurzen Stichwort-Überschriften, KEINE Markdown-Tabellen):
- Satzbau & Satzlänge (Parataxe/Hypotaxe, typische Länge, Verbstellung, Fragmente)
- Rhythmus & Tempo (Stakkato vs. Fluss, Absatzlänge, Umgang mit Pausen)
- Wortwahl & Register (konkret/abstrakt, Adjektivdichte, Fremdwörter, Dialekt/Umgangssprache, Schweizer Eigenheiten)
- Bildsprache (Häufigkeit, Art der Metaphern/Vergleiche, eher nüchtern oder bildreich)
- Erzählhaltung (Distanz/Nähe, Ironie, Humor, Pathos, Direktheit zum Leser)
- Dialoggestaltung (Anteil, Inquit-Stil, Knappheit, Figurensprache)
- Interpunktions-Eigenheiten (Gedankenstriche, Auslassungspunkte, Doppelpunkte, Kommasetzung als Stilmittel)
- Wiederkehrende Wendungen, Tics, Lieblingswörter

Halte das Profil kompakt (Richtwert 150-300 Wörter). Lieber dicht und konkret als lang und vage.

Antworte mit diesem JSON-Schema:
{
  "stilprofil": "Der zusammenhängende Profiltext mit den oben genannten Dimensionen, kurze Stichwort-Überschriften erlaubt"
}

Leseprobe:
"""
${text}
"""`;
}

export const SCHEMA_STILPROFIL = _obj({
  stilprofil: _str,
});

/**
 * Stilprofil im Lektorat: beschriebene Eigenheiten sind Absicht und kein Befund.
 * Why: wer sein Stilprofil pflegt, erwartet, dass das Lektorat diesen Stil stehen
 * laesst — als blosse Formulierungsvorlage schliff es ihn Lauf fuer Lauf ab.
 * Der Block geht an alle Paesse des Lektorats, darum nennt er die mechanischen
 * Fehler ausdruecklich als weiterhin meldepflichtig.
 */
export function stilprofilLektoratBlock(stilprofil) {
  const stp = (stilprofil || '').trim();
  if (!stp) return '';
  return `ETABLIERTES STILPROFIL DES AUTORS – GEWOLLT, NICHT BEANSTANDEN (geht allen Stil-Regeln vor, auch denen im Auftrag und der Regel «URTEIL VS. FORMULIERUNG TRENNEN»):
- Was das Profil als Eigenheit beschreibt – Satzbau, Satzlänge, Wortstellung, Wortwahl, Register, Wiederholungen, Erzählhaltung, Interpunktion als Stilmittel, Lieblingswörter –, ist Absicht: NICHT melden, auch nicht unter einem anderen Typ. Kein Synonym-Tausch, kein Straffen und kein Glätten, wenn der Satz sonst verständlich und richtig ist. Im Zweifel, ob Eigenheit oder Schwäche: stehen lassen.
- Weiterhin VOLLSTÄNDIG melden, auch in einem profiltypischen Satz: Rechtschreibung, Grammatik, Zeichensetzung, Tempus- und Perspektivbrüche, Konsistenz-Befunde; falsches Wort oder falsche Kollokation, unklarer Bezug, Widerspruch, unverständlicher Satz, doppelt gemachte Aussage, dasselbe Wort versehentlich zweimal im selben Satz; ausserdem deutliche Schwächen, die das Profil nicht beschreibt.
- Korrekturvorschläge müssen sich nahtlos in diesen Stil einfügen, als wären sie vom Autor selbst geschrieben.
Profil:
${stp}`;
}
