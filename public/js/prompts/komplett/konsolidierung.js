// Konsolidierungs-Prompts: Zeitstrahl, Songs, Schauplätze (kapitelweise → Gesamtliste).
import { ORTE_SCHEMA, ORTE_RULES, SONGS_SCHEMA, SONGS_RULES } from './schema-strings.js';

// Eine Zeile je Ereignis; die Nummer (ab 1) ist die Position in `events`.
const _ereignisZeile = (e, i) => [
  i + 1,
  `${e.datum_label || e.datum || 'ohne Datum'}${e.datum_unsicher ? ' (?)' : ''}`,
  (e.figuren || []).map(f => f.name).join(', '),
  e.ereignis || '',
  e.bedeutung || '',
  [...(e.kapitel || []), ...(e.seiten || [])].join(', '),
].map(v => String(v).replace(/\s*[|\n]\s*/g, ' / ')).join(' | ');

// Gefragt sind nur die Gruppen: Datum, Figuren, Kapitel und Abschnitte führt der Code
// zusammen (routes/jobs/komplett/zeitstrahl-refs.js#mergeGroups). Ein Modell, das die
// ganze Liste zurückschreibt, braucht Minuten und kann dabei Ereignisse verlieren.
export function buildZeitstrahlConsolidationPrompt(events) {
  return `Du erhältst die Lebensereignisse der Figuren eines Buchs, nummeriert und nach Datum geordnet. Finde Ereignisse, die denselben realen Vorfall beschreiben, nur unterschiedlich formuliert oder aus Sicht einer anderen Figur, und nenne ihre Nummern als Gruppe. Ein Ereignis ohne Entsprechung nennst du nicht, es bleibt unverändert stehen.

Antworte mit diesem JSON-Schema:
{
  "gruppen": [
    {
      "nummern": [3, 17],
      "ereignis": "kanonische Formulierung",
      "bedeutung": "zusammengeführte Bedeutung oder leer"
    }
  ]
}

Regeln:
- Ereignisse verschiedener Figuren, die denselben realen Vorfall beschreiben (z.B. Geburt, Heirat, Tod, Unfall, Krieg), MÜSSEN in eine Gruppe – auch wenn die Formulierungen abweichen oder ein Datum genauer ist als das andere.
- Ereignisse, die sich inhaltlich unterscheiden, bleiben getrennt – auch wenn sie im selben Jahr oder am selben Tag stattfanden: ein Vorfall und seine Folge, zwei Stationen derselben Reise, Wiederholungen zu verschiedenen Zeiten.
- Vergleiche auch über grössere Abstände in der Liste: ein ungenau datiertes Ereignis steht oft weit weg von seiner genau datierten Entsprechung.
- Jede Nummer steht in höchstens einer Gruppe, jede Gruppe hat mindestens zwei Nummern.
- ereignis: die präziseste Formulierung, gültig für alle Figuren der Gruppe. Nur was in ihren Ereignissen steht, nichts ergänzen.
- Gibt es keine Doppelungen, ist «gruppen» ein leeres Array.

Ereignisse (Nummer | Datum, «(?)» = nur aus dem Kontext abgeleitet | Figuren | Ereignis | Bedeutung | Kapitel und Abschnitte):
${events.map(_ereignisZeile).join('\n')}`;
}

// Figuren-Ref eines Songs im Konsolidierungs-Input: «Anna (spielt)»; ältere Extrakte
// tragen noch reine Namen.
const _songFigLabel = f => (typeof f === 'object' && f
  ? `${f.name || ''}${f.rolle ? ` (${f.rolle})` : ''}`
  : String(f ?? ''));

export function buildSongsConsolidationPrompt(bookName, chapterSongs, figurenKompakt) {
  const synthInput = chapterSongs.map(cs =>
    `## Kapitel: ${cs.kapitel}\n` + (cs.songs || []).map(s =>
      `- «${s.titel || ''}»${s.interpret ? ` — ${s.interpret}` : ''} (${s.art ? s.art + ' / ' : ''}${s.genre || 'andere'} / ${s.kontext_typ || '?'}): ${s.beschreibung || ''}` +
      (s.stimmung ? ` | Stimmung: ${s.stimmung}` : '') +
      (s.figuren_namen?.length ? ` | Figuren: ${s.figuren_namen.map(_songFigLabel).join(', ')}` : '') +
      (s.kapitel?.length ? ` | Kapitel: ` + s.kapitel.map(k => k.name + (k.haeufigkeit > 1 ? ' ×' + k.haeufigkeit : '')).join(', ') : '')
    ).join('\n')
  ).join('\n\n');
  const figurenStr = figurenKompakt && figurenKompakt.length
    ? '\n\nBekannte Figuren (verwende in «figuren_namen» exakt diese Schreibweise):\n' + figurenKompakt.map(f => `- ${f.name}`).join('\n')
    : '';
  return `Konsolidiere die folgenden Musik-Analysen aller Kapitel des Buchs «${bookName}» zu einer einheitlichen Gesamtliste. Dedupliziere Songs anhand von Titel+Interpret (gleicher Song = ein Eintrag, Kapitel-Liste mergen), führe Informationen zusammen und vergib stabile IDs (song_1, song_2, …).${figurenStr}

Kapitelanalysen:

${synthInput}

Antworte mit diesem JSON-Schema:
${SONGS_SCHEMA}

${SONGS_RULES}

Konsolidierungs-Regeln:
- Keinen Song der Eingabe weglassen: jeder steht entweder als eigener Eintrag in der Ausgabe oder ist in einen anderen Song zusammengeführt.
- quellnamen: zusätzliches Feld je Song – alle Eingabetitel, die du in diesen Eintrag zusammengeführt hast (genau so geschrieben wie oben), auch der eigene Eingabetitel, wenn du ihn geändert hast; sonst leeres Array.`;
}

export function buildLocationsConsolidationPrompt(bookName, chapterOrte, figurenKompakt) {
  const synthInput = chapterOrte.map(co =>
    `## Kapitel: ${co.kapitel}\n` + co.orte.map(o =>
      `- ${o.name} (${o.typ || 'andere'}): ${o.beschreibung || ''}` +
      (o.katalog_id ? ` | Katalog-ID: ${o.katalog_id}` : '') +
      (o.land ? ` | Land: ${o.land}` : '') +
      (o.stimmung ? ` | Stimmung: ${o.stimmung}` : '') +
      (o.teil_von_name ? ` | Teil von: ${o.teil_von_name}` : '') +
      (o.figuren_namen?.length ? ` | Figuren: ${o.figuren_namen.join(', ')}` : '') +
      (o.kapitel?.length ? ` | Kapitel: ` + o.kapitel.map(k => (typeof k === 'string' ? k : k.name)).join(', ') : '')
    ).join('\n')
  ).join('\n\n');
  const figurenStr = figurenKompakt && figurenKompakt.length
    ? '\n\nBekannte Figuren (verwende in «figuren_namen» exakt diese Schreibweise):\n' + figurenKompakt.map(f => `- ${f.name}`).join('\n')
    : '';
  return `Konsolidiere die folgenden Schauplatz-Analysen aller Kapitel des Buchs «${bookName}» zu einer einheitlichen Gesamtliste. Erkenne Schauplätze, die unter verschiedenen Namen denselben realen Ort meinen (Synonyme, bestimmter Artikel, Schreibvarianten, Abkürzungen – z.B. «die Burg» / «Festung Hohenstein» / «das Schloss»), und fasse sie zu einem einzigen Eintrag zusammen. Führe dabei Kapitel- und Figuren-Listen zusammen und vergib stabile IDs (ort_1, ort_2, …).${figurenStr}

Kapitelanalysen:

${synthInput}

Antworte mit diesem JSON-Schema:
${ORTE_SCHEMA}

${ORTE_RULES}

Konsolidierungs-Regeln:
- katalog_id: die «Katalog-ID» der Eingabe unverändert übernehmen; hat keiner der zusammengeführten Einträge eine, leer lassen.
- name: den Namen des Eintrags mit Katalog-ID wortgleich übernehmen, auch wenn ein anderer kürzer oder gebräuchlicher ist; ohne Katalog-ID den Eingabenamen, der den Ort am eindeutigsten benennt. Nie kürzen, was «Teil von» schon sagt – einen Eingabenamen mit Ortsbezug («Hotel in Berlin») nicht kürzen.
- kapitel: Alle Kapitel der zusammengeführten Orte beibehalten (Union der Arrays, Duplikate entfernen) – ein in mehreren Kapiteln vorkommender Ort behält ALLE seine Kapitel.
- figuren_namen: Figuren-Namenslisten der zusammengeführten Orte vereinen (gleicher Name nur einmal); Klarnamen exakt wie in der bekannten Figurenliste.
- beschreibung/stimmung: bei Merge die Informationen zusammenführen und die präziseste/reichste Formulierung wählen.
- teil_von: die id des umgebenden Orts in DEINER Ausgabe – die Kapitelanalysen nennen ihn als «Teil von» (Name); ist er dort in einen anderen Ort aufgegangen, dessen id.
- Gleicher Name, aber klar verschiedene Orte (z.B. zwei verschiedene Gasthäuser «zum Löwen», zwei Städte gleichen Namens) bleiben getrennte Einträge.
- Hierarchisch verschachtelte Orte (Raum in Gebäude in Stadt) nur zusammenführen, wenn der Text sie tatsächlich gleichsetzt – sonst als eigenständige Schauplätze behalten.
- Keinen Schauplatz der Eingabe weglassen: jeder steht entweder als eigener Eintrag in der Ausgabe oder ist in einen anderen Schauplatz zusammengeführt.
- quellnamen: zusätzliches Feld je Ort – alle Eingabenamen, die du in diesen Eintrag zusammengeführt hast (genau so geschrieben wie oben), auch der eigene Eingabename, wenn du ihn geändert hast; sonst leeres Array.`;
}

// ── Entitäten-Paar-Urteil (Graubereich des Matchings) ────────────────────────
//
// Die deterministische Schicht (lib/entity-match.js) entscheidet nur, was sie sicher
// entscheiden kann: gleicher Name bzw. Token-Teilmenge mit Indizien → dieselbe
// Entität, Qualifizierer-/Land-/Datums-Widerspruch → verschiedene. Der Rest ist
// Graubereich, und genau dort ist eine Schwelle die falsche Antwort: ob «Schulhaus
// Frohheim» und «Frohheim-Schule Olten» dasselbe Gebäude sind, weiss nur der Text.
// Dieser Pass bekommt AUSSCHLIESSLICH die unsicheren Paare (nicht die Gesamtliste)
// und urteilt pro Paar — wenige Tokens, und die Regel bleibt für die klaren Fälle
// zuständig. `kind` steuert nur die Wortwahl; die Logik ist für Figuren, Schauplätze
// und Szenen dieselbe.
// Wortformen explizit pro Gattung: ein einziger Plural-String erzeugt sonst
// «dieselbe Schauplatz» — der Prompt soll den Leser (das Modell) nicht über
// Grammatikfehler stolpern lassen.
const _KIND_LABEL = {
  figur: { eintraege: 'Figuren-Einträgen',     akkusativ: 'dieselbe Figur',       plural: 'Figuren' },
  ort:   { eintraege: 'Schauplatz-Einträgen',  akkusativ: 'denselben Schauplatz', plural: 'Schauplätze' },
  szene: { eintraege: 'Szenen-Einträgen',      akkusativ: 'dieselbe Szene',       plural: 'Szenen' },
};

export function pairSide(side) {
  const bits = [];
  if (side.typ) bits.push(`Typ: ${side.typ}`);
  if (side.oberort) bits.push(`Teil von: ${side.oberort}`);
  if (side.kapitel) bits.push(`Kapitel: ${side.kapitel}`);
  if (side.seite) bits.push(`Abschnitt: ${side.seite}`);
  if (side.figuren) bits.push(`Figuren: ${side.figuren}`);
  if (side.land) bits.push(`Land: ${side.land}`);
  if (side.geburtstag) bits.push(`Geburtsjahr: ${side.geburtstag}`);
  if (side.beruf) bits.push(`Beruf: ${side.beruf}`);
  if (side.beziehungen) bits.push(`Beziehungen: ${side.beziehungen}`);
  const meta = bits.length ? ` [${bits.join('; ')}]` : '';
  const desc = side.beschreibung ? `\n    ${side.beschreibung}` : '';
  return `«${side.name}»${meta}${desc}`;
}

export function buildEntityMatchJudgePrompt(bookName, kind, pairs) {
  const label = _KIND_LABEL[kind] || _KIND_LABEL.ort;
  const list = pairs.map(p =>
    `${p.nr}. A: ${pairSide(p.a)}\n   B: ${pairSide(p.b)}`
  ).join('\n\n');
  return `Buch: «${bookName}»

Unten stehen Paare von ${label.eintraege} aus dem Katalog dieses Buchs. Jedes Paar ist sich ähnlich, aber die automatische Prüfung konnte NICHT entscheiden, ob es sich um ${label.akkusativ} handelt oder um zwei verschiedene. Entscheide pro Paar.

Paare:

${list}

Antworte mit diesem JSON-Schema:
{
  "paare": [
    { "nr": 1, "begruendung": "kurze Begründung aus den gegebenen Angaben", "gleich": true }
  ]
}

Regeln:
- Für JEDES oben genannte Paar genau einen Eintrag mit derselben Nummer ausgeben.
- KONSERVATIV urteilen: «gleich» nur, wenn die Angaben die Identität stützen. Im Zweifel «gleich»: false — zwei getrennte Einträge sind ein kleiner Schönheitsfehler, ein falsches Zusammenführen verschmilzt zwei echte ${label.plural} unwiderruflich.
- Ein unterschiedlicher ORTSZUSATZ (verschiedene Stadt, verschiedenes Quartier, verschiedenes Land) bedeutet verschiedene Einträge, auch bei identischem Kern-Namen.
- Ober- und Unterbegriff sind NICHT dasselbe: Stadt vs. Quartier, Gebäude vs. Raum darin, Figur vs. Familie.
- Ein unspezifischer Name («Bahnhof», «die Wohnung», «Gespräch») ist nur dann dieselbe Entität wie ein spezifischer, wenn Kapitel/Abschnitt/Figuren das klar stützen.
- Nichts erfinden: nur die oben angegebenen Informationen verwenden, keine Annahmen über den Buchinhalt darüber hinaus.`;
}

// ── Namensvettern (gleicher blosser Rufname in verschiedenen Kapiteln) ───────
// Grundhaltung umgekehrt zum Paar-Urteil oben: derselbe Rufname meint meist dieselbe Figur,
// und eine zerrissene Hauptfigur wiegt schwerer als ein übersehener Namensvetter.
// Antwortform: SCHEMA_ENTITY_MATCH.
export function buildNamesakeJudgePrompt(bookName, pairs) {
  const list = pairs.map(p => `${p.nr}. A: ${pairSide(p.a)}\n   B: ${pairSide(p.b)}`).join('\n\n');
  return `Buch: «${bookName}»

Unten stehen Paare von Figuren-Einträgen mit demselben Rufnamen aus verschiedenen Kapiteln. Entscheide pro Paar, ob A und B dieselbe Person sind oder zwei Personen, die nur gleich heissen.

Paare:

${list}

Antworte mit diesem JSON-Schema:
{
  "paare": [
    { "nr": 1, "begruendung": "kurze Begründung aus den gegebenen Angaben", "gleich": true }
  ]
}

Regeln:
- Für JEDES oben genannte Paar genau einen Eintrag mit derselben Nummer ausgeben.
- «gleich»: false nur, wenn die Angaben nicht zu EINER Person passen: anderes Alter oder andere Generation (ein Vater mit Jahrgang 1964 und ein Schulkind in den 1990ern), andere Familie, andere Herkunft, unvereinbare Lebensumstände.
- Verschiedene Kapitel, andere Bezugspersonen, ein anderer Lebensabschnitt oder ein anderer Beruf im Lauf der Zeit sind für sich KEIN Grund: eine Figur tritt in mehreren Kapiteln in verschiedenen Rollen auf. Im Zweifel «gleich»: true.
- Nichts erfinden: nur die oben angegebenen Informationen verwenden.`;
}
