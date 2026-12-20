// Inhaltsangaben je Abschnitt (docs/inhaltsangaben.md). Mehrere Abschnitte pro Call,
// jede Angabe getrennt; das Modell nennt nur, was im Abschnitt geschieht oder
// behauptet wird — die Grundlage, auf der der Buch-Chat ein grosses Buch überblickt
// und der Bedeutungs-Index ein Geschehen findet, das der Text nur umschreibt.
//
// Rückwärtsgewandt wie alle Analysen: keine Wertung, keine Deutung, nichts erfunden.

import { formatAbschnitt } from './book-text-format.js';
import { _obj, _str } from './schema-utils.js';
import { _jsonOnly } from './state.js';

// Zielumfang einer Angabe in Wörtern. Kurz genug, dass alle Angaben eines grossen
// Kapitels in eine Werkzeug-Antwort passen; lang genug für Wer/Was/Wo.
export const INHALTSANGABE_MAX_WORDS = 60;

/**
 * @param {Array<{ nr:number, title:string, text:string }>} sections
 * @param {{ buchtyp?: string|null }} [opts]
 */
export function buildInhaltsangabePrompt(sections, { buchtyp = null } = {}) {
  const tagebuch = buchtyp === 'tagebuch';
  return `<aufgabe>
Schreibe zu JEDEM der folgenden Abschnitte eine nüchterne Inhaltsangabe: was geschieht${tagebuch ? ' oder wird festgehalten' : ''}, wer handelt oder ist beteiligt, wo es spielt — in der Reihenfolge des Texts.
</aufgabe>

Regeln (verbindlich):
- Nur, was im Abschnitt steht. Nichts ergänzen, nichts aus anderen Abschnitten, keine Vermutungen.
- Keine Wertung, keine Deutung, keine Stilbeschreibung, keine Sätze über den Text («Der Abschnitt beschreibt …») — direkt den Inhalt.
- Eigennamen (Personen, Orte, Gegenstände) so, wie sie im Text stehen; konkret statt allgemein («Lea kündigt bei der Bank» statt «eine Figur trifft eine Entscheidung»).
- Höchstens ${INHALTSANGABE_MAX_WORDS} Wörter je Abschnitt, im Präsens, in der Sprache des Abschnitts.${tagebuch ? '\n- Tagebuch: in der dritten Person, keine Ich-Form. Die schreibende Person heisst immer «die schreibende Person» (Pronomen «sie», bezogen auf «Person»; englisch «the writer», «they») — nie «der Schreiber»/«die Schreiberin»: das Geschlecht steht kaum je im Abschnitt, geraten wechselt es von Angabe zu Angabe.' : ''}
- Genau eine Angabe je Abschnitt; "nr" ist die Nummer aus dem Attribut nr.

<output_format>
{ "angaben": [ { "nr": 1, "inhalt": "…" } ] }
</output_format>

<abschnitte anzahl="${sections.length}">
${sections.map(s => formatAbschnitt({ title: s.title, text: s.text }, { nr: s.nr })).join('\n\n')}
</abschnitte>${_jsonOnly()}`;
}

export const SCHEMA_INHALTSANGABE = _obj({
  angaben: { type: 'array', items: _obj({ nr: { type: 'integer' }, inhalt: _str }) },
});
