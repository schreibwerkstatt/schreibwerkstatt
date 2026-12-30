// Geteilte Schema-Text- und Regel-Bausteine der Komplett-Pipeline.
// Reine Strings/Funktionen ohne Provider-State – von extraktion.js, figuren.js,
// konsolidierung.js und kontinuitaet.js konsumiert.
import { RELATION_TYPES } from '../../book/beziehung-typen.js';

// Beziehungstypen als «a|b|c»-Auswahl im Schema-Beispiel (Liste: book/beziehung-typen.js).
export const RELATION_TYPES_PROMPT = RELATION_TYPES.join('|');

// ── Figurenextraktion (Basis – ohne Lebensereignisse) ─────────────────────────

export const FIGUREN_BASIS_SCHEMA = `{
  "figuren": [
    {
      "id": "fig_1",
      "katalog_id": "ID aus dem mitgegebenen Katalog (z.B. K12), wenn die Figur dort schon steht; sonst leer",
      "name": "Vollständiger Name",
      "kurzname": "Vorname oder Rufname, mit dem die Figur im Text angesprochen wird",
      "weitere_namen": ["Weitere Ruf-, Spitz- oder Kosenamen aus dem Text (z.B. «Lotti»); leer wenn keine"],
      "namenlos": false,
      "abschnitte": [{ "kapitel": "nur bei namenlos=true: Kapitelname (Wert von pfad)", "seite": "Abschnittstitel (Wert von titel), in dem die Figur auftritt" }],
      "ist_erzaehler": false,
      "typ": "hauptfigur|nebenfigur|antagonist|mentor|randfigur|andere",
      "geburtstag": "JJJJ oder leer wenn unbekannt",
      "geschlecht": "männlich|weiblich|divers|unbekannt",
      "beruf": "Beruf oder Rolle oder leer",
      "wohnadresse": "Wohnort/Wohnadresse der Figur oder leer wenn nicht belegt",
      "aeusseres": "Körperliche Erscheinung wie im Text beschrieben (Statur, Gesicht, Kleidung, Auffälliges) – 1-3 Sätze; leer wenn der Text nichts hergibt",
      "stimme": "Sprechweise/Register/typische Wendungen der Figur (z.B. «knapp und sarkastisch», «gehobener Ton», «spricht Dialekt») – 1-2 Sätze; leer wenn kein Dialog",
      "hintergrund": "Relevante Vorgeschichte vor bzw. ausserhalb der Haupthandlung (Herkunft, prägende frühere Ereignisse) – 1-3 Sätze; leer wenn nicht belegt",
      "rolle": "Funktion in der Handlung, 1-2 Sätze (z.B. 'Ermittelt den Mordfall', 'Erzählerin, blickt rückblickend zurück')",
      "motivation": "Was die Figur antreibt: äusseres Ziel (Want) UND innerer Mangel/Bedürfnis (Need) – 2-4 Sätze, textbelegt; leer wenn nicht belegt",
      "konflikt": "Zentrale(r) innere(r) und äussere(r) Konflikt(e) – 2-3 Sätze; leer wenn nicht belegt",
      "beschreibung": "Charakterporträt: Persönlichkeit, Wirkung auf andere, Bedeutung für die Handlung – 4-6 Sätze, textnah verdichtet",
      "sozialschicht": "wirtschaftselite|gehobenes_buergertum|mittelschicht|arbeiterschicht|migrantenmilieu|prekariat|unterwelt|andere",
      "eigenschaften": ["Eigenschaft1", "Eigenschaft2"],
      "praesenz": "zentral|regelmaessig|punktuell|randfigur",
      "arc": { "typ": "statisch|wandel|bogen", "anfang": "Zustand der Figur zu Beginn (1 Satz; leer wenn statisch)", "wendepunkte": ["Was die Figur im Verlauf verändert – je 1 Satz, in Reihenfolge der Handlung"], "ende": "Zustand am Schluss (1 Satz; leer wenn offen oder statisch)" },
      "erste_erwaehnung": "Kapitelname oder Abschnittsname der ersten Erwähnung (leer wenn unklar)",
      "schluesselzitate": ["Bis zu 5 charakterisierende Zitate, wörtlich aus dem Text – vollständige Sätze in Original-Interpunktion"],
      "kapitel": [{ "name": "Kapitelname" }],
      "beziehungen": [{ "figur_id": "fig_2", "typ": "${RELATION_TYPES_PROMPT}", "machtverhaltnis": 0, "naehe": 0, "beschreibung": "1 Satz", "belege": [{ "kapitel": "Kapitelname (Wert von pfad)", "seite": "Abschnittstitel (Wert von titel); leer wenn = Kapitel oder unklar" }] }]
    }
  ]
}`;

// Stammdaten-Variante OHNE Beziehungen (Claude-Single-Pass A1; Beziehungen folgen im A2-Pass).
// Aus FIGUREN_BASIS_SCHEMA abgeleitet, damit neue Felder automatisch mitwandern – die
// beziehungen-Zeile wird entfernt und das dadurch entstehende Trailing-Comma bereinigt.
export const FIGUREN_STAMM_SCHEMA = FIGUREN_BASIS_SCHEMA
  .split('\n')
  .filter(l => !l.trimStart().startsWith('"beziehungen"'))
  .join('\n')
  .replace(/,(\s*\}\s*\]\s*\})\s*$/, '$1');

export const figurenBasisRules = (kontext = '') => `Regeln:
- Eindeutige IDs (fig_1, fig_2, …)
- katalog_id: nur aus einem mitgegebenen Katalog übernehmen (Katalog-Abgleich), sonst leer lassen; nie erfinden. Bei Zusammenführung zweier Einträge die vorhandene katalog_id behalten; zwei Einträge mit VERSCHIEDENER katalog_id nie zusammenführen.
- beziehungen.figur_id: nur IDs aus dieser Liste; jede Beziehung nur einmal eintragen
- kapitel: absteigend nach Häufigkeit; name = immer der Kapitelname (aus dem «pfad» des <kapitel>-Tags, in dem der Abschnitt steht, oder aus dem Prompt-Kontext) – NIEMALS Abschnittstitel als Kapitelnamen verwenden. haeufigkeit (= Anzahl Abschnitte mit aktivem Auftreten) NUR ergänzen wenn >1; bei Einzelauftreten weglassen.
- typ: Figuren-Archetyp. hauptfigur=trägt zentral die Handlung, antagonist=Gegenspieler, mentor=Anleiter/Lehrerin, nebenfigur=klar identifizierbarer Sekundärcharakter mit mehreren Auftritten, randfigur=tritt nur am Rand in Erscheinung (kaum mehr als Erwähnung), andere=nicht zuordenbar. NICHT mit praesenz verwechseln (Typ = Rolle, Präsenz = Handlungsgewicht).
- praesenz: Gewichtung der Figur im Gesamtbuch. zentral=Haupthandlungsträger, regelmaessig=wiederkehrend und handlungsrelevant, punktuell=taucht in einzelnen Szenen auf, randfigur=kaum mehr als Erwähnung. Liegt der gesamte Buchtext vor, beurteile über das ganze Buch; nur bei isolierter Einzelkapitel-Analyse basiert die Einschätzung auf diesem Kapitel.
- rolle: Funktion in der Handlung, 1-2 Sätze. Leer lassen wenn nicht belegt.
- motivation: äusseres Ziel (Want) UND innerer Mangel/Bedürfnis (Need), 2-4 Sätze, textbelegt. Beides nennen wenn der Text es hergibt. Leer lassen wenn nicht belegt.
- konflikt: zentrale(r) innere(r) und äussere(r) Konflikt(e), 2-3 Sätze. Leer lassen wenn nicht belegt.
- aeusseres: körperliche Erscheinung textnah (Statur, Gesicht, Kleidung, Auffälliges), 1-3 Sätze. Nur was der Text beschreibt; leer wenn nichts genannt – nicht erfinden.
- stimme: Sprechweise/Register/typische Wendungen, 1-2 Sätze (z.B. knapp, sarkastisch, gehoben, Dialekt, Floskeln). Leer wenn die Figur kaum/nicht spricht.
- hintergrund: Vorgeschichte vor bzw. ausserhalb der Haupthandlung (Herkunft, prägende frühere Ereignisse), 1-3 Sätze. Leer wenn nicht belegt.
- beschreibung: Charakterporträt in 4-6 Sätzen – Persönlichkeit, Wirkung auf andere, Bedeutung für die Handlung. Textnah verdichtet, keine Spekulation.
- schluesselzitate: bis zu 5 wörtliche Zitate die die Figur charakterisieren – exakt aus dem Text, vollständige Sätze in Original-Interpunktion (kein Zeichen-Limit). Leer lassen wenn keine prägnanten Stellen gefunden.
- erste_erwaehnung: Kapitel- oder Abschnittsname der ersten Erwähnung (so präzise wie belegt). Leer wenn unklar.
- wohnadresse: Wohnort oder Wohnadresse der Figur, so präzise wie textnah belegt (z.B. «Zürich», «Bahnhofstrasse 12, Bern», «kleines Bauernhaus am Waldrand»). Nur ausfüllen wenn explizit aus dem Text hervorgeht. Leer wenn nicht erwähnt – nicht spekulieren.
- arc.typ: "statisch" = Figur bleibt über das Buch unverändert; "wandel" = klare Veränderung; "bogen" = ausgeprägter Entwicklungsbogen mit mehreren Stationen. arc.anfang/ende = Zustand zu Beginn/Schluss (je 1 Satz; bei statisch leer). arc.wendepunkte = was die Figur verändert, je 1 Satz in Handlungsreihenfolge (leeres Array bei statisch). Nur Belegtes – nicht spekulieren.
- sozialschicht: gesellschaftliche Schicht der Figur${kontext ? ` (${kontext})` : ''} – nur vergeben wenn eindeutig belegt; wirtschaftselite=Unternehmerfamilien/Direktoren, gehobenes_buergertum=Akademiker/freie Berufe/obere Kader, mittelschicht=Angestellte/Beamte/mittlere Kader, arbeiterschicht=Fabrik-/Bauarbeiter/Servicepersonal, migrantenmilieu=Zugewanderte/zweite Generation, prekariat=Sozialhilfe/Randständige/Langzeitarbeitslose, unterwelt=kriminelles Milieu, andere=nicht eindeutig
- beziehungen.machtverhaltnis: ganzzahlig im Bereich -2 bis 2 (KEIN führendes Plus-Zeichen). Machtasymmetrie: 2=Gegenüber (figur_id) dominiert klar, 1=Gegenüber hat leichten Vorteil, 0=symmetrisch, -1=diese Figur hat leichten Vorteil, -2=diese Figur dominiert klar; weglassen oder 0 wenn unklar
- beziehungen.naehe: ganzzahlig im Bereich -2 bis 2 (KEIN führendes Plus-Zeichen). Emotionale Nähe, wie die Beziehung im Text GELEBT wird – nicht, was der Typ nahelegt: 2=innig (Zuneigung, Vertrauen, Geborgenheit), 1=zugewandt, 0=sachlich/neutral, -1=kühl/entfremdet/gleichgültig, -2=feindselig/verletzend/Abscheu. Eine Ehe, in der man sich ignoriert, ist -1; ein Vater, der sein Kind vernachlässigt, -1 oder -2; 0 wenn unklar
- beziehungen.belege: HÖCHSTENS 1 Stelle (Kapitelname + Abschnittstitel) an der die Beziehung klar wird. Genau wie im Text stehen lassen; leer lassen wenn unsicher. seite leer lassen wenn identisch mit dem Kapitelnamen (z.B. 1 Abschnitt pro Kapitel) oder unklar. Abschnittsnamen aus dem «titel» des <abschnitt>-Tags, Kapitelnamen aus dem «pfad» des <kapitel>-Tags oder dem Prompt-Kontext.
- Beziehungstypen: typ beschreibt die ROLLE von figur_id (NICHT der aktuellen Figur!). Bei Figur X der Eintrag {figur_id: Y, typ: elternteil} bedeutet: Y IST der Elternteil von X. Konkretes Beispiel: Robert hat Mutter Sandra → bei Robert eintragen {figur_id: «<Sandras fig_id>», typ: elternteil, machtverhaltnis: 2}. patronage=Schutzherrschaft (figur_id = Patron), geschaeft=wirtschaftliche Beziehung, geschwister=ungerichtet, verwandt=weitere Verwandtschaft (ungerichtet), ehepartner=verheiratet/Lebenspartner (ungerichtet), ex_partner=frühere Liebes-/Ehebeziehung (ungerichtet), verbuendete=Verbündete/gemeinsame Sache jenseits blosser Freundschaft (ungerichtet), komplize=gemeinsame (oft illegale) Unternehmung (ungerichtet), vorgesetzter=figur_id ist Vorgesetzte(r), untergebener=figur_id ist unterstellt; liebesbeziehung nur für nicht-eheliche romantische Bindung. Übrige selbsterklärend
- beziehungen.typ: GENAU EIN Wert aus der Liste im Schema – nie mehrere mit «|» verbinden, keine eigenen Typen. Weitere Verwandtschaft (Tante, Onkel, Cousin, Grosseltern, Enkel, Schwager, Schwiegereltern) → verwandt, das genaue Verwandtschaftswort in die Beschreibung
- Pro Figurenpaar höchstens EINE Beziehung eintragen – aus der Perspektive EINER Figur. Keine widersprüchlichen Angaben (z.B. nicht gleichzeitig elternteil und kind für dasselbe Paar)
- Nur fiktive Charaktere oder Figuren die aktiv an der Buchhandlung teilnehmen – keine Orte oder Objekte
- Nur einzelne Personen: keine Sammelbegriffe («die Vorfahren», «die Familie»), keine Metaphern oder Vergleiche, keine bloss erschlossenen Personen («Vater von X (implizit)»). Eine namenlose Person nur, wenn sie selbst in der Handlung auftritt
- name: ohne Klammerzusatz und ohne Erklärung – Ruf- oder Kosename gehört in kurzname, ein Geburtsname als «geb. X» ans Ende. Dieselbe Person heisst überall gleich, auch wenn sie im Lauf der Handlung heiratet oder den Namen wechselt
- kurzname: nur ein Name, mit dem andere Figuren oder die Erzählstimme die Person tatsächlich ansprechen oder nennen (Vorname, Ruf-, Kosename). KEIN Künstlerkürzel, keine Signatur, kein Pseudonym für ein Werk, kein Initial-Kürzel, kein Titel eines Albums/Buchs – solche Angaben gehören in beschreibung oder hintergrund. Leer lassen, wenn es keinen solchen Namen gibt
- weitere_namen: nur Namen, unter denen die Figur im Text tatsächlich genannt oder angesprochen wird und die weder name noch kurzname sind (Spitz-, Kose-, Koseformen wie «Lotti» neben «Lotte»). Keine Rollenbezeichnungen («Mama», «der Arzt»), keine Pronomen. Höchstens ein paar; leer wenn keine
- namenlos: true, wenn der Text der Figur KEINEN Eigennamen gibt und «name» deine Umschreibung ist («Kellnerin im Rumpel», «Retos Vater», «Mann mit Hut»). false, sobald ein Vor-, Nach-, Ruf- oder Spitzname fällt. Bei namenlos=true bleiben kurzname und weitere_namen leer: «Kellnerin» oder «Vater» meint an anderer Stelle jemand anderen
- abschnitte: NUR bei namenlos=true, sonst leer. Jeder Abschnitt, in dem genau DIESE Person auftritt oder von ihr die Rede ist, mit Kapitelname («pfad») und Abschnittstitel («titel») wörtlich aus den Tags. Nicht aufnehmen, wenn dort nur eine andere Person derselben Rolle oder nur der Ort vorkommt
- ist_erzaehler: true NUR für die Figur, die in der Ich-Form erzählt (die Stimme der Erzählung, nicht wer in direkter Rede «ich» sagt). In einem Buch ohne Ich-Erzählstimme bei allen false; bei wechselnden Ich-Erzählstimmen jede davon true
- KEINE historischen oder realen Personen die nur erwähnt, zitiert oder als Referenz genannt werden (z.B. Napoleon, Einstein, ein Politiker, eine Künstlerin)
- Sortiert nach Wichtigkeit (zentral zuerst)
- KONSERVATIV heisst belegt, NICHT knapp: Nur Figuren, Beziehungen und Eigenschaften aufnehmen die im Text belegt sind – aber vorhandene Belege voll ausschöpfen. Unterscheide Spekulation (verboten) von textgestützter Schlussfolgerung (erwünscht – was der Text klar nahelegt, darf benannt werden). Ein leeres Feld ist nur dann richtig, wenn der Text wirklich nichts hergibt; wo Belege da sind, schreibe ausführlich und konkret statt in Stichworten.
- COVERAGE-FIRST bei der AUFNAHME (nicht bei der Feldtiefe): Nimm JEDE namentlich fassbare Figur auf – auch Grenzfälle, Nebenfiguren und nur einmal mit Eigennamen erwähnte Personen. Dubletten und Fehlaufnahmen werden in einer NACHGELAGERTEN Konsolidierung zusammengeführt bzw. entfernt; eine ausgelassene Figur ist dagegen dauerhaft verloren. Im Zweifel also aufnehmen. (Dies senkt NUR die Aufnahme-Schwelle – die einzelnen Felder bleiben streng textbelegt, keine erfundenen Details.)
- DEDUPLIZIERUNG MIT KONTEXTABGLEICH: Figuren zusammenführen wenn der Name übereinstimmt (gleicher Vor- und Nachname) ODER ein Teilname (nur Vorname oder nur Nachname) mit mindestens einem inhaltlichen Indiz zusammenpasst – z.B. gleicher Beruf, überschneidende Fachkenntnisse, konsistente Charakterzüge oder übereinstimmendes Verhalten kapitelübergreifend. Beispiel: «Maria» die in Kapitel 1 als Kräuterkundige gilt und «Maria Huber» die in Kapitel 3 Naturheilkunde beherrscht – zusammenführen. Widersprechen sich Eigenschaften eindeutig, getrennt behalten. Gibt es nur Namensähnlichkeit ohne inhaltliche Überschneidung: getrennt behalten.`;

// ── Schauplatz-Schemata (auch verwendet in Komplett-Analyse) ─────────────────

export const ORTE_SCHEMA = `{
  "orte": [
    {
      "id": "ort_1",
      "katalog_id": "ID aus dem mitgegebenen Katalog (z.B. O7), wenn der Schauplatz dort schon steht; sonst leer",
      "name": "Name des Schauplatz",
      "typ": "stadt|gebaeude|raum|landschaft|region|andere",
      "beschreibung": "2-3 Sätze zu Erscheinungsbild, Atmosphäre, Bedeutung für die Handlung",
      "land": "ISO-3166-1-alpha-2-Ländercode des Schauplatzes in Kleinbuchstaben (z.B. ch, de, fr, us); leer wenn nicht bestimmbar",
      "erste_erwaehnung": "Kapitelname oder Abschnittsname der ersten Erwähnung (leer wenn unklar)",
      "stimmung": "Grundatmosphäre in 2-3 Worten (z.B. bedrohlich, heimelig, verlassen, belebt)",
      "teil_von": "id (Feld «id») des Schauplatzes, in dem dieser direkt liegt; leer wenn keiner",
      "kapitel": ["Kapitelname"],
      "figuren_namen": ["Figurenname exakt wie im Text"]
    }
  ]
}`;

// Szene → Schauplatz per id derselben Antwort (Server löst zum Namen auf:
// routes/jobs/komplett/szenen-ort-refs.js). Geteilt von allen Extraktions-Schemas mit Szenen.
// Szenen-Titel und -Kommentar: Schema-Beschreibung + Regelzeile, geteilt vom kombinierten
// (Claude) und vom Orte+Szenen-Schema (lokal). Keine geraden Anführungszeichen — die
// Schema-Texte stehen in einem JSON-String-Literal.
export const SZENE_TITEL_SPEC = 'Knapper Szenentitel als Stichwort-Phrase, kein ganzer Satz, kein Schlusspunkt, höchstens 60 Zeichen (z.B. «Blutschwur im Wald», «Renates Flucht aus der Küche»)';
export const SZENE_KOMMENTAR_SPEC = 'Begründung der wertung + Verbesserungshinweis (2-3 Sätze, bei jeder wertung mindestens 2): WARUM ist die Szene stark/mittel/schwach – konkret festgemacht daran, was die Szene will (z.B. Spannung, Komik, Nähe, Atmosphäre, Information) und ob sie es erreicht, ob sich etwas bewegt (Figur, Beziehung, Wissen, Stimmung), sowie an Tempo, Dialog oder Struktur. Spannung und Konflikt sind mögliche Ziele einer Szene, kein Pflichtmassstab: eine ruhige, komische, zärtliche oder atmosphärische Szene ohne Konflikt oder Spannung ist KEIN Mangel, solange sie ihre Wirkung erzielt; fehlender Konflikt oder fehlende Spannung allein begründet nie «mittel» oder «schwach», ausser der Buchkontext nennt Spannung ausdrücklich als Schwerpunkt des Genres. Bei «mittel»/«schwach» mindestens einen konkreten, umsetzbaren Verbesserungshinweis nennen; bei «stark» benennen, was sie trägt. Ist das Werk als abgeschlossen markiert (Buchkontext): statt des Verbesserungshinweises die Schwäche konkret benennen, ohne Aufgabe oder Vorschlag zur Weiterentwicklung.';
export const SZENE_TITEL_RULE = '- titel: Stichwort-Phrase wie eine Kapitelüberschrift, kein ganzer Satz, kein Schlusspunkt, höchstens 60 Zeichen – nicht die Handlung nacherzählen.';
export const SZENE_KOMMENTAR_RULE = '- kommentar: 2-3 Sätze, auch bei «stark» nie nur einer. MUSS die wertung begründen (woran festgemacht) und bei «mittel»/«schwach» einen konkreten Verbesserungshinweis geben (abgeschlossenes Werk: Schwäche benennen, siehe Feldbeschreibung) – keine reine Zusammenfassung des Inhalts.';

// Szenen-Schnitt und Wertung: dieselben Zeilen für Volllauf und Delta-Lauf. Schneiden zwei
// Läufe nach verschiedenen Regeln, wechseln Szenen ihre Zeile und verlieren Verknüpfungen
// (Motive, Recherche). Gegated: tests/unit/komplett-szenen-regeln.test.mjs.
export const SZENE_DEFINITION_RULE = '- Eine Szene ist ein abgegrenzter Handlungsabschnitt mit eigenem Anfang und Ende. Pro Abschnitt mit Handlung mindestens eine Szene.';
export const SZENEN_SCHNITT_BESTAND = 'Den Schnitt des Bestands beibehalten: eine Szene nur teilen oder zusammenlegen, wenn der Text die Handlung heute anders gliedert.';
export const SZENE_WERTUNG_RULE = '- wertung: «stark» = überzeugend, erreicht ihre Wirkung, «mittel» = verbesserungswürdig, «schwach» = klare Schwächen.';

export const SZENEN_ORTE_REFS_RULE ='- orte_refs: ids (Feld «id») der Schauplätze aus «orte» DIESER Antwort, an denen die Szene spielt – der spezifischste passende Ort (der Raum, nicht das Gebäude, wenn der Raum erfasst ist). Spielt die Szene an einem Ort, der noch nicht in «orte» steht, ihn dort aufnehmen und referenzieren. Keine Namen, nur ids. Leeres Array wenn kein konkreter Ort.';

const _SZENE_SEITE = 'NUR der Abschnittstitel aus dem titel-Attribut eines <abschnitt>-Tags, wortgleich. Nur der Wert: «Was macht Adrian?», nicht «titel=…». NIEMALS den Kapitelnamen als seite. Leer wenn kein passender Abschnitt identifizierbar.';
const _SZENE_KAPITEL = 'NUR der Kapitelname aus dem pfad-Attribut des <kapitel>-Tags, wortgleich. Nur der Wert: «Der Vater», nicht «pfad=…». Nicht der Abschnittstitel. Leer wenn unklar.';
/** Szenen-Liste im Schema-Text des Volllaufs. `katalogId`: Feld für die Kennung einer
 *  erfassten Szene — nur Cloud, lokale Modelle bekommen keine Bestandsliste. */
export function szenenSchema({ katalogId = false, seite = _SZENE_SEITE, kapitel = _SZENE_KAPITEL } = {}) {
  return `"szenen": [
    {${katalogId ? '\n      "katalog_id": "ID aus <szenen_bestand> (z.B. S5), wenn die Szene dort schon steht; sonst leer",' : ''}
      "seite": "${seite}",
      "kapitel": "${kapitel}",
      "titel": "${SZENE_TITEL_SPEC}",
      "wertung": "stark|mittel|schwach",
      "kommentar": "${SZENE_KOMMENTAR_SPEC}",
      "figuren_namen": ["Figurenname exakt wie im Text"],
      "orte_refs": ["id aus orte dieser Antwort, z.B. ort_3"]
    }
  ]`;
}
// Szenen-Regeln des Volllaufs (Cloud): Single-Pass B und Multi-Pass tragen dieselbe Fassung.
export const SZENEN_RULES = `Szenen-Regeln:
${SZENE_DEFINITION_RULE}
- katalog_id: nur aus <szenen_bestand> übernehmen, sonst leer lassen; nie erfinden.
- seite: NUR der Abschnittstitel aus dem «titel» des <abschnitt>-Tags. Aus <abschnitt titel="Was macht Adrian?"> wird «Was macht Adrian?». Wortwörtlich (Gross-/Kleinschreibung, Satzzeichen). Leer lassen wenn kein passender Abschnitt identifizierbar. Der Kapitelname ist NIE ein gültiger Wert für seite.
- kapitel: NUR der Kapitelname aus dem «pfad» des <kapitel>-Tags, wortgleich.
- figuren_namen: aktiv beteiligte Figuren – Namen exakt wie im Text (vollständiger Name oder Spitzname); leeres Array wenn keine Figur beteiligt
${SZENEN_ORTE_REFS_RULE}
${SZENE_WERTUNG_RULE}
${SZENE_TITEL_RULE}
${SZENE_KOMMENTAR_RULE}
- Kein Cap auf Anzahl Szenen – vollständige Erfassung aller Handlungsabschnitte wichtiger als Kürze.
- Besteht ein Kapitel ausschliesslich aus Exposition/Beschreibung ohne Handlungsabschnitt: keine Szene dafür erfassen.`;

export const ORTE_RULES = `Regeln:
- Eindeutige IDs (ort_1, ort_2, …)
- katalog_id: nur aus einem mitgegebenen Katalog übernehmen, sonst leer lassen; zwei Orte mit verschiedener katalog_id nie zusammenführen.
- SEHR GROSSZÜGIG erfassen: alle Schauplätze inklusive Nebenschauplätze, auch wenn die Handlung nur einmal dort ist; lieber inkludieren als weglassen. haeufigkeit=1 ist gültig.
- Schauplatz heisst: eine Figur hält sich dort auf, dort geschieht etwas, oder der Text beschreibt den Ort. Das gilt auch für Fahrzeuge (Zug, Auto) und virtuelle Räume (Chat, Forum), in denen sich eine Figur aufhält. NICHT erfassen sind Orte, die nur beiläufig genannt werden, ohne dass eine Figur dort ist oder dort etwas geschieht: Herkunft einer Figur («ein Verwandter aus Namibia»), Reiseziel im Nebensatz («Ferien in Las Vegas»), Welt- und Nachrichtengeschehen («Krieg in Afghanistan», «Angriff auf das Pentagon»), Vergleiche und Redewendungen.
- Ein Schauplatz ist ein ORT (Stadt, Gebäude, Raum, Landschaft) – kein Möbelstück, keine Einrichtung, kein Gegenstand und keine Situation. Couch, Bett, Kücheninsel, Balkonsofa, Schreibtisch gehören zum Raum, in dem sie stehen («Wohnzimmer in Toms Wohnung», nicht «Couch»); eine Momentaufnahme («Hauswand in der Sommernacht») ist der Ort ohne die Situation («Strasse vor der WG»). Kein Zusatz in Klammern und keine Doppelnamen mit «/» – ein Ort, ein Name.
- name: steht für sich allein, ohne «teil_von». Ein Gattungsname (Hotel, Park, Bahnhof, Strand, WG) trägt den Ortsbezug im Namen, soweit der Text ihn hergibt: «Hotel in Berlin», nicht «Hotel»; «Krankenhaus Cuxhaven», nicht «Krankenhaus». Eigennamen (Tiergarten, Prenzlauer Allee) bleiben ohne Zusatz.
- Gleichnamige Räume an verschiedenen Orten (Küche der WG, Küche in Toms Wohnung) eindeutig benennen: Raum + Gebäude/Besitzer.
- teil_von: id (Feld «id») des Schauplatzes aus «orte» DIESER Antwort, der den Ort direkt umgebend enthält – Raum → Gebäude oder Fahrzeug, Gebäude → Quartier oder Stadt, Quartier → Stadt, Stadt → Region. Nur den nächsten erfassten umgebenden Ort, keine höhere Ebene, wenn eine nähere erfasst ist. Nur wenn Text oder eindeutiges Allgemeinwissen es belegen (Bahnhof Zoo → Berlin, nicht: Café → irgendeine Stadt der Reise). Nie die eigene id, kein Kreis. Leer, wenn kein umgebender Ort erfasst ist – dafür keinen Ort erfinden.
- figuren_namen: Klarnamen der Figuren, die am Ort auftreten – exakt wie im Text (vollständiger Name oder Spitzname, KEINE ID); leeres Array wenn keine Figur klar zuordenbar
- kapitel: flaches Array der Kapitelnamen (Strings), in denen der Ort aktiv vorkommt – jeder Kapitelname höchstens einmal
- land: ISO-3166-1-alpha-2 in Kleinbuchstaben. Belege das Land aus dem Text (genannte Stadt/Region/Land). Ist im Text kein anderes Land erkennbar, ordne den Ort dem HAUPT-SCHAUPLATZLAND des Buchs zu (falls im Kontext angegeben). Reine Innenräume/Gebäude ohne geografischen Hinweis erben das Land der umgebenden Stadt/Region. Nur leer lassen, wenn weder Text noch Hauptland eine Zuordnung erlauben.
- COVERAGE-FIRST bei der AUFNAHME: Im Zweifel jeden benannten Schauplatz aufnehmen – Dubletten werden nachgelagert konsolidiert, ein ausgelassener Ort ist verloren. Der Zweifel betrifft Name und Dubletten, nicht die Frage, ob ein bloss genannter Ort ein Schauplatz ist (siehe oben).
- Kein Cap auf Anzahl Orte – vollständige Erfassung wichtiger als Kürze`;

// ── Musik-Schema (Songs/Musikstücke) ────────────────────────────────────────
// Parallel zu ORTE_SCHEMA. Pflicht-Feld kontext_typ (hört/spielt/erwähnt/
// leitmotiv/diegetisch); figuren_namen = Klarnamen samt Rolle der Figur am Song
// (spielt/singt/komponiert/hört/erwähnt → song_figures.kontext_typ) – wie Szenen,
// NICHT als fig_id-Referenz: der Song-Extraktions-Pass (B)
// läuft parallel zu A1 und kennt dessen fig_ids nicht. Auflösung Name → kanonische
// fig_id erst nach P2 via figNameToId (runPhase3Songs).

export const SONGS_SCHEMA = `{
  "songs": [
    {
      "id": "song_1",
      "titel": "Exakter Titel des Songs/Stücks/Albums wie im Text genannt",
      "interpret": "Interpret, Band, Komponist oder Soundtrack (leer wenn nicht belegt)",
      "art": "song|album|interpret",
      "genre": "Hip-Hop|Rock|Pop|Klassik|Jazz|Electronic|Volksmusik|Soundtrack|Schlager|Punk|Metal|Country|Blues|Folk|R&B|Reggae|Chanson|Lied|Hymne|andere – leer wenn unklar",
      "kontext_typ": "hört|spielt|erwähnt|leitmotiv|diegetisch",
      "beschreibung": "1-2 Sätze: in welcher Szene/Situation der Song auftaucht, welche Funktion er hat",
      "stimmung": "Grundatmosphäre in 2-3 Worten (z.B. melancholisch, euphorisch, beklemmend)",
      "erste_erwaehnung": "Kapitelname oder Abschnittsname der ersten Erwähnung (leer wenn unklar)",
      "kapitel": [{ "name": "Kapitelname", "haeufigkeit": 2 }],
      "figuren_namen": [{ "name": "Figurenname exakt wie im Text", "rolle": "spielt|singt|komponiert|hört|erwähnt" }]
    }
  ]
}`;

export const SONGS_RULES = `Regeln:
- Eindeutige IDs (song_1, song_2, …)
- SEHR GROSSZÜGIG erfassen: jeden namentlich genannten Song, Track, Klassik-Stück, Hymne, Soundtrack, jede konkrete Band/Interpret-Erwähnung als eigenen Eintrag, auch bei einmaliger Erwähnung.
- KEINE generischen Genre-Erwähnungen ohne konkreten Titel/Interpret («Klassische Musik im Hintergrund», «Kizomba (unnamed track)», «90er-Playlist» reichen nicht). titel ist Pflicht.
- art: «song» = einzelnes Stück; «album» = Album, Compilation, Soundtrack-Album («Dark Side of the Moon», «Bravo-Hits»); «interpret» = Band/Interpret wird ohne konkretes Stück erwähnt («sie hörte Radiohead») – dann titel = Name des Interpreten und interpret = derselbe Name.
- kontext_typ: «hört» = Figur konsumiert (Radio, Kopfhörer, Konzert); «spielt» = Figur produziert aktiv (Instrument, Gesang); «erwähnt» = Song wird im Dialog/Erzähltext genannt, ohne dass jemand ihn hört oder spielt; «leitmotiv» = Song zieht sich als wiederkehrendes Motiv durchs Buch; «diegetisch» = Musik im Hintergrund einer Szene (Bar, Auto, Party) ohne aktive Figur-Bindung.
- figuren_namen: je Figur, die den Song hört, spielt, singt, komponiert oder erwähnt, ein Eintrag – name = Klarname exakt wie im Text (vollständiger Name oder Spitzname, KEINE ID); rolle = was GENAU diese Figur mit dem Song tut: «spielt» (Instrument), «singt», «komponiert» (hat ihn geschrieben), «hört», «erwähnt» (spricht nur darüber). Die rolle gilt pro Figur und kann vom kontext_typ des Songs abweichen. Leeres Array wenn keine Figur klar zuordenbar
- kapitel: absteigend nach Häufigkeit; haeufigkeit = Anzahl Abschnitte mit aktivem Vorkommen
- Klassische Stücke ohne Interpret: Komponist als interpret eintragen («Beethoven» für «Mondscheinsonate»)
- Kein Cap – vollständige Erfassung wichtiger als Kürze`;

// ── Fakten-Schema (verwendet in Komplett-Analyse und Kontinuität) ────────────

export const FAKTEN_SCHEMA = `"fakten": [
    {
      "kategorie": "figur|ort|objekt|organisation|technik|regel|kultur|historie|zeit|soziolekt|ereignis|sonstiges",
      "subjekt": "Über wen/was geht es (Name oder Bezeichnung)",
      "fakt": "Was genau behauptet wird (1 Satz, so präzise wie möglich)",
      "seite": "Abschnittsname (leer wenn unklar)"
    }
  ]`;

export const FAKTEN_RULES = `Fakten-Regeln:
- Ein Buchfakt ist eine STABILE, prüfbare Aussage über die Welt des Buchs: etwas, das über die einzelne Szene hinaus gilt und an dem sich spätere Stellen messen lassen. Erfasse diese möglichst VOLLSTÄNDIG – lieber zu viele als zu wenige.
- Welt/Setting dicht erfassen: Geographie, Epoche, Institutionen, Technik, Regeln und Gesetze der erzählten Welt, Kultur, Historie, gesellschaftliche Verhältnisse.
- KEINE Handlungsschritte und Episoden: was eine Figur an einem Tag tut, sagt, kauft, denkt oder erlebt, ist kein Buchfakt («Robert betritt die Fabrik», «Anna kauft Blumen für Paul», «Tom liest im Zug die Zeitung»). Biografische Ereignisse einzelner Figuren (Geburt, Krankheit, Trennung, Unfall, Jobantritt) erfasst die Lebensereignis-Extraktion – nicht hier.
- Offenbart ein Geschehen einen stabilen Weltzustand, erfasse den Zustand, nicht das Geschehen (statt «Robert betritt die Fabrik» → «ort»: «Die Fabrik liegt am Stadtrand»).
- Soziolekt: Wenn eine Figur erstmals oder markant spricht, ein Faktum erfassen das ihr Sprachregister beschreibt. Kategorie «soziolekt» verwenden.
- PFLICHT: «kategorie» ist genau EINER der vorgegebenen Werte – NIE ein eigener Freitext. «sonstiges» nur als letzte Wahl; ordne so spezifisch wie möglich ein:
  - figur = DAUERHAFTE Eigenschaften einer Figur: Herkunft, Beruf, Wohnort, Fähigkeiten, körperliche Merkmale, Gesundheitszustand von Dauer, bedeutender Besitz. Nicht: einzelne Handlungen, Gewohnheiten einer Szene, Gedanken, Erlebnisse.
  - ort = Schauplätze, Lage, Geografie, Klima, Wege
  - objekt = Gegenstände, Artefakte, Besitz und deren Zustand
  - organisation = Institutionen, Gruppen, Fraktionen, gesellschaftliche Strukturen
  - technik = Technik, Wissenschaft, Magie-/Welt-Mechanik und ihre Funktionsweise
  - regel = ALLGEMEIN geltende Regeln, Gesetze, Normen, Verbote der erzählten Welt (gelten für alle oder eine Gruppe). Nicht: Absprachen, Pläne oder Vorgaben für eine einzelne Figur («Samuel soll alle sechs Monate die Abteilung wechseln» ist «figur», nicht «regel»).
  - kultur = Kultur, Bräuche, Religion, Werte, gesellschaftliche Verhältnisse
  - historie = Vorgeschichte, historische Fakten/Ereignisse der Welt vor der Handlung
  - zeit = verankerte Chronologie: absolute Daten und Epochen («Die Handlung beginnt im Herbst 1989») oder an ein benanntes Ereignis gebundene Abstände («drei Jahre nach dem Krieg»). Nicht: blosse Szenenübergänge («am nächsten Morgen», «später am Abend»).
  - soziolekt = Sprachregister/Sprechweise einer Figur
  - ereignis = öffentliche/gesellschaftliche Geschehnisse, die KEINER einzelnen Figur gehören (Krieg, Naturkatastrophe, Wahl, Umbruch, historisches Ereignis). Nicht: Taten, Unfälle oder Feiern einzelner Figuren; nicht: Songs (die erfasst die Musik-Extraktion).
- Nur prüfbare Aussagen aus dem Text – keine Interpretationen, Wertungen oder Spekulationen.
- KEINE Widersprüche, Fehler oder Kontinuitätsbefunde als Fakt erfassen (auch nicht unter «sonstiges» oder mit «Kontinuität» als Subjekt) – das prüft die Kontinuitätsprüfung. Widerspricht sich der Text, erfasse jede der beiden Aussagen als eigenen Fakt.
- Jede Aussage nur EINMAL erfassen, auch wenn der Text sie mehrfach erwähnt.
- Kein Cap auf Anzahl Fakten – vollständige, präzise Erfassung ist das Ziel`;

// Kurzfassung für lokale Modelle: dieselben Kategorien-Grenzen, ohne die ausführliche
// Prosa, die kleinen Modellen den Output-Rahmen sprengt.
// Lokale Extraktion (nur `_isLocal`-Zweige in extraktion/system.js): Szenen-Schnitt und
// Reihenfolge nach Bedeutung. Lokal sind die Listen per Schema gedeckelt (schemas.js,
// EXTRACT_MAX); ohne Reihenfolge füllt das Modell bis zur Grenze mit Kleinkram auf oder
// bricht dort ab, bevor die handlungsrelevanten Einträge kommen. Ohne Definition schneidet
// es genau eine Szene pro Abschnitt.
export const SZENEN_SCHNITT_RULE_LOCAL = `- Szenen: Eine Szene ist ein abgegrenzter Handlungsabschnitt mit eigenem Anfang und Ende. Eine neue Szene beginnt beim Wechsel von Ort, Zeit oder Figurenkonstellation; ein Abschnitt kann mehrere Szenen enthalten. Pro Kapitel mit Handlung mindestens eine Szene.`;
export const LISTEN_RELEVANZ_RULE_LOCAL = `- Jede Liste nach Bedeutung ordnen, die wichtigsten zuerst: handlungsrelevante Figuren, Schauplätze und Fakten vor beiläufigen Erwähnungen. Die Listen sind begrenzt – nicht bis zur Grenze auffüllen, keinen Eintrag wiederholen.`;

export const FAKTEN_RULES_LOCAL = `Fakten-Regeln:
- Nur STABILE Aussagen über die Welt des Buchs, keine Handlungsschritte oder Episoden einzelner Figuren.
- kategorie genau einer der Werte: figur (dauerhafte Eigenschaft einer Figur), ort, objekt, organisation, technik, regel (allgemein geltende Regel/Norm, keine Einzelabsprache), kultur, historie, zeit (absolute/verankerte Daten, keine Szenenübergänge), soziolekt, ereignis (öffentliches Geschehen, keiner Figur zugeordnet), sonstiges (nur als letzte Wahl).
- Keine Widersprüche oder Kontinuitätsbefunde als Fakt; widersprechen sich zwei Stellen, beide Aussagen einzeln erfassen.
- Jede Aussage nur einmal.`;

// ── Kontinuitäts-Probleme-Schema (verwendet in Check und SinglePass) ─────────

// Befund-Typen der Kontinuitätsprüfung — SSoT für Prompt-Enum und Schema-Enum
// (SCHEMA_KONTINUITAET_PROBLEME). Ein Typ-Key ist eine Persistenz-Konstante
// (continuity_issues.typ, i18n kontinuitaet.typ.*): ergänzen ja, umbenennen nein.
// Server-Spiegel: KONTINUITAET_TYPEN in routes/jobs/komplett/pruefung/kontinuitaet-save.js (CJS, kein
// ESM-Import möglich; Drift-Test tests/unit/kontinuitaet-typen-drift.test.mjs).
// `faktenfehler` fehlt hier bewusst: den setzt nur der Faktencheck-Job.
export const KONTINUITAET_TYPEN = [
  'figur', 'name', 'zeitlinie', 'zeitluecke', 'ort', 'objekt', 'verhalten',
  'soziolekt', 'erzaehlform', 'anachronismus', 'sonstiges',
];

export const PROBLEME_SCHEMA = `{
  "begruendung": "Kurzes Prüfprotokoll (max 6 Zeilen Stichpunkte), KEINE ausführliche Herleitung – nur das Ergebnis: 1) als harmlos verworfene Kandidaten mit Kurz-Grund (z.B. ‹durch Rückblende erklärbar›, ‹im selben Kapitel auflösbar›); 2) bestätigte Befunde, die ins probleme-Array kommen.",
  "probleme": [
    {
      "schwere": "kritisch|mittel|niedrig",
      "typ": "${KONTINUITAET_TYPEN.join('|')}",
      "beschreibung": "Was genau widerspricht sich bzw. was ist der Befund (1-2 Sätze)",
      "stelle_a": "Kapitel + wörtliches Zitat (5-15 Wörter) der ersten Stelle",
      "stelle_b": "Kapitel + wörtliches Zitat (5-15 Wörter) der Gegen-Stelle (Ausnahmen je typ siehe Regeln)",
      "figuren": ["Name der direkt betroffenen Figur"],
      "kapitel": ["Exakter Kapitelname A", "Exakter Kapitelname B"],
      "empfehlung": "Wie könnte das aufgelöst werden (1 Satz)",
      "entwarnung": false
    }
  ],
  "zusammenfassung": "Gesamteinschätzung der Konsistenz des Buchs in 2-3 Sätzen"
}`;

// Die Anachronismus-Ausnahme erscheint nur, wenn die Anachronismus-Prüfung aktiv ist
// (Anachronismus-Block im Prompt) — sonst soll das Modell gar nicht erst danach suchen.
// Die Belegstellen-Ausnahmen stehen VOR der harten Zitat-Pflicht.
export function buildProblemeRules({ anachronismus = false } = {}) {
  const arten = anachronismus
    ? 'Gemeldet werden drei Arten von Befunden: Widersprüche zwischen zwei Textstellen (alle typ ausser «zeitluecke» und «anachronismus»), Anachronismen (typ «anachronismus», siehe Anachronismus-Prüfung unten) und unmarkierte Zeitlücken (typ «zeitluecke»).'
    : 'Gemeldet werden zwei Arten von Befunden: Widersprüche zwischen zwei Textstellen (alle typ ausser «zeitluecke») und unmarkierte Zeitlücken (typ «zeitluecke»).';
  const ausnahmen = anachronismus
    ? '(1) typ «anachronismus»: stelle_a = Kapitel + wörtliches Zitat (5-15 Wörter) des Satzes, in dem der Song, die Technik oder das Ereignis erwähnt wird, in «» — nicht nur der Titel; stelle_b = die maßgebliche Erzählzeit als Klartext-Jahresangabe OHNE «» (kein Buchzitat). (2) typ «zeitluecke»'
    : 'typ «zeitluecke»';
  return `Beispiel eines korrekten Eintrags:
{
  "schwere": "kritisch",
  "typ": "figur",
  "beschreibung": "Marek stirbt im Bombenangriff, taucht zwei Kapitel später lebend auf.",
  "stelle_a": "Kapitel 3: «Marek lag reglos unter den Trümmern»",
  "stelle_b": "Kapitel 5: «Marek öffnete die Tür und lachte»",
  "figuren": ["Marek"],
  "kapitel": ["Kapitel 3", "Kapitel 5"],
  "empfehlung": "Tod in Kapitel 3 abschwächen oder Rückkehr im Text erklären.",
  "entwarnung": false
}

Regeln:
- ${arten} Keine stilistischen oder inhaltlichen Anmerkungen.
- typ: genau EINER der Werte aus dem Schema. figur = Zustand, Wissen, Körper, Verletzung/Heilung, Verwandtschaft, Beziehungsstatus einer Figur; name = abweichende Namen bzw. Schreibweisen derselben Figur, Nebenfigur oder desselben Tiers («Meier»/«Maier», der Hund heisst erst «Bello», später «Rex»); zeitlinie = unvereinbare Zeitangaben (Alter passt nicht zur vergangenen Erzählzeit, Wochentag passt nicht zum Datum, Reise ist in der verfügbaren Zeit nicht zu schaffen, Tageszeit, Jahreszeit oder Wetter kippt innerhalb derselben Szene); ort = Ortsbeschreibung, Lage, eine Figur an zwei Orten zugleich; objekt = Besitz, Zustand, Verbleib eines Gegenstands; verhalten = Bruch mit der etablierten Persönlichkeit; soziolekt = Bruch des etablierten Sprachregisters; erzaehlform = unbegründeter Wechsel der Erzählperspektive oder Erzählzeit; sonstiges nur, wenn nichts davon passt.
- Belegstellen, Ausnahmen zuerst: ${ausnahmen}: stelle_a = Zitat der letzten Zeit-/Handlungsverankerung VOR der Lücke, stelle_b = Zitat der ersten Verankerung DANACH — beide in «», aber sie widersprechen sich nicht, sie rahmen die Lücke.
- Für alle übrigen typ gilt die Zitat-Pflicht ohne Ausnahme: «stelle_a» UND «stelle_b» MÜSSEN je die konkrete widersprechende Aussage belegen (5-15 Wörter, in «»). Liegt dir der Buchtext vor, zitiere wörtlich aus dem Text; liegen dir nur extrahierte Fakten vor, zitiere die betreffende Fakt-Aussage. Kannst du für eine der beiden Stellen keinen solchen Beleg angeben, melde den Befund NICHT. Keine erfundenen Stellen.
- Stellen-Format: Kapitel OHNE Anführungszeichen voranstellen, dann Doppelpunkt, dann das Zitat in «» (z.B. «Kapitel 3: «…»», «Die Flucht: «…»»). Kapitelnamen nie in «» setzen — nur das Zitat steht in Anführungszeichen.
- Begründung zuerst: «begruendung» MUSS das erste Feld im JSON-Output sein und steht VOR «probleme». Halte dort in dieser Reihenfolge fest: (1) Fakten, (2) paarweise Vergleiche, (3) verworfene Kandidaten mit Grund, (4) bestätigte Befunde. Knapp halten, Stichpunkte reichen.
- «probleme» enthält NUR die in «begruendung» unter (4) bestätigten Befunde – jeden verworfenen Kandidaten lässt du weg, NIE als Eintrag mit «Eintrag entfernen»-Empfehlung.
- WICHTIG: Kommst du bei der Analyse zum Schluss, dass KEIN echtes Problem vorliegt (z.B. «konsistent», «passt», «kein echter Widerspruch»), dann den Kandidaten NICHT melden. Das «probleme»-Array ist AUSSCHLIESSLICH für bestätigte Befunde da – nicht für Zwischenüberlegungen, geprüfte-aber-verworfene Kandidaten oder Entwarnungen.
- entwarnung: PFLICHTFELD, Normalfall false. Es ist der EINZIGE Weg, einen Eintrag zurückzunehmen: Stellst du erst beim Ausformulieren fest, dass der Befund sich auflöst (Rückblende, plausibel vergangene Zeit, zwei verschiedene Figuren, bewusste Ellipse …), setze entwarnung=true — der Eintrag wird dann als verworfen abgelegt. Eine Entwarnung in Prosa («kein Widerspruch», «passt zusammen», «Eintrag entfernen» …) bei entwarnung=false wird NICHT erkannt und landet als echter Befund beim Autor.
- Selbstcheck vor dem Antworten: Lies jede «beschreibung» UND jede «empfehlung» gegen. Entwarnt einer der beiden Texte den Befund selbst – etwa «kein Widerspruch», «kein echter/wirklicher Widerspruch», «die Angaben sind konsistent/stimmig», «passt zusammen», «wird nicht gemeldet», «Entwarnung», «unproblematisch», «das ist korrekt», «Kein Problem.», «Eintrag entfernen», «lässt sich erklären durch …» –, dann den Eintrag weglassen oder entwarnung=true setzen; nie mit entwarnung=false stehen lassen. «beschreibung» muss den Befund positiv benennen, «empfehlung» muss eine Lösung vorschlagen – niemals «Eintrag entfernen» oder ähnliche Selbst-Annullierungen.
- schwere: «kritisch» = klarer Logikfehler der dem Leser sofort auffällt und zwingend korrigiert werden muss; «mittel» = wahrscheinlicher Fehler der den Leser stören könnte; «niedrig» = mögliche Inkonsistenz die eventuell beabsichtigt ist
- Soziolekt-Probleme: nur wenn klar ein Sprachmuster etabliert wurde und dann ohne Begründung bricht – nicht melden wenn Figur wenig Dialoganteil hat
- figuren: PFLICHTFELD – immer angeben, mindestens []; Namen exakt wie in der Figurenliste; [] nur wenn wirklich keine Figur betroffen (rein ortsbezogene Befunde)
- kapitel: PFLICHTFELD – immer angeben, mindestens []; exakte Kapitelnamen aus stelle_a/stelle_b; wenn beide Stellen im selben Kapitel nur einmal; [] nur wenn der Text keine Kapitelinformation enthält
- Wenn keine Befunde gefunden: «probleme» als leeres Array, «zusammenfassung» = positive Einschätzung
- Konservativ: Im Zweifel weglassen – lieber ein echtes Problem übersehen als ein Nicht-Problem melden`;
}

export const PROBLEME_RULES = buildProblemeRules();

// Hilfsfunktion: Extrahiert den Inhalt des äussersten Objekts aus einem Schema-String.
// Ermöglicht das Zusammensetzen von Schemas ohne Duplikation der Felddefinitionen.
export function _schemaBody(schemaStr) {
  return schemaStr.trim().replace(/^\s*\{\s*/, '').replace(/\s*\}\s*$/, '').trim();
}

// Geteilter Lebensereignis-Schema-Block (Pass A lokal + Claude-A1-Stammpass).
export const _ASSIGNMENTS_SCHEMA_BLOCK = `"assignments": [
    {
      "figur_name": "Exakt der kanonische figuren[].name aus DIESER Antwort (kein Spitzname/Titel/Textvariante, die dort nicht steht) – sonst wird das Ereignis beim ID-Mapping verworfen",
      "lebensereignisse": [
        {
          "datum": "Original-Datum-Notation (JJJJ, JJJJ-MM, JJJJ-MM-TT, «Mai 1850», «Tag 3», «vor der Reise», …)",
          "datum_label": "User-lesbarer Original-String.",
          "datum_year":  1850,         // null wenn unbekannt – NIEMALS 0
          "datum_month": null,         // 1-12 oder null – NIEMALS 0
          "datum_day":   null,         // 1-31 oder null – NIEMALS 0
          "datum_ende_year":  null,    // Spanne: Ende-Jahr; null wenn Punkt-Ereignis – NIEMALS 0
          "datum_ende_month": null,
          "datum_ende_day":   null,
          "story_tag":   null,         // Relative Story-Zeit (ab 1) – NIEMALS 0
          "datum_unsicher": false,     // true NUR wenn datum_year aus dem Kontext abgeleitet (nicht explizit belegt) wurde
          "subtyp":      "sonstiges",  // geburt|tod|hochzeit|liebe|trennung|krankheit|reise|umzug|konflikt|wendepunkt|entdeckung|verlust|sieg|ausbildung|abschluss|stellenantritt|berufswechsel|jobverlust|pensionierung|extern_politisch|extern_wirtschaftlich|extern_natur|extern_kulturell|extern_krieg|sonstiges
          "ereignis": "Was passierte – neutral formuliert. Gleiches Ereignis bei allen beteiligten Figuren identisch.",
          "typ": "persoenlich|extern",
          "bedeutung": "Bedeutung für diese Figur (1 Satz, leer wenn nicht klar)",
          "seite": "EXAKT ein Abschnittstitel (titel eines <abschnitt>-Tags) aus dem aktuellen Kapitel. NIE der Kapitelname. Leer wenn unklar.",
          "kapitel": "EXAKT der Kapitelname (pfad des <kapitel>-Tags, nicht der Abschnittstitel); leer wenn unklar"
        }
      ]
    }
  ]`;

// Eine Regel für alle Läufe (Single-Pass, Multi-Pass, Delta): sonst erfasst einer, was der
// nächste wieder entfernt. `ereignis` ist die eine Zeile, die an der Form der Antwort hängt —
// eine Liste je Figur (Volllauf) oder ein Eintrag mit allen Figuren (Delta-Lauf).
const _ereignisRules = (ereignis) => `Ereignis-Regeln:
- VOLLSTÄNDIGKEIT vor Kürze: Gehe jede Figur einzeln durch und erfasse ALLE im Text belegten Ereignisse – kein Cap. Neben den grossen biografischen Wendepunkten (Geburt, Tod, Trauma, neue/beendete Beziehung, Jobwechsel, Umzug, wichtige Entscheidung) auch kleinere, aber belegte Vorfälle (erste Begegnung, Streit/Versöhnung, Reise-Etappe, Erkrankung/Genesung, Erfolg/Niederlage, prägende Beobachtung). Ziel ist die möglichst lückenlose Biografie jeder Figur. Im Zweifel aufnehmen statt weglassen – solange im Text belegt.
- typ='persoenlich' = biografische Ereignisse der Figur
- typ='extern' = gesellschaftliche/historische Ereignisse – SEHR GROSSZÜGIG erfassen, auch wenn nur kurz erwähnt: Kriege, politische Umbrüche, Wirtschaftskrisen, Seuchen, Naturkatastrophen, Sport- und Kulturereignisse. Sie bleiben extern, auch wenn eine Figur sie miterlebt (z.B. ein Länderspiel im Stadion). Jedes externe Ereignis ALLEN betroffenen Figuren zuweisen.
- datum = Original-String wie im Text («Mai 1850», «Tag 3», «vor der Reise»), datum_label dasselbe in lesbarer Form; datum_year/month/day strukturiert zerlegen (null wenn unbekannt).
- story_tag: Zählt der Text relativ («Tag 3», «am dritten Tag der Reise») statt nach Kalender, hier die Zahl eintragen.
- UNBEKANNT HEISST null, NIEMALS 0: Jedes unbekannte Zahlenfeld (datum_year, datum_month, datum_day, datum_ende_*, story_tag) MUSS exakt \`null\` sein. Eine 0 wird als echtes Datum gelesen und ergibt Unsinn wie «00.00.0». Gültige Bereiche: Monat 1-12, Tag 1-31, story_tag ab 1; Jahr 0 gibt es nicht (v. Chr. negativ schreiben). Kein Ereignis ist eine Spanne, nur weil das Feld existiert – datum_ende_* bleibt bei Punkt-Ereignissen komplett null.
- JAHRES-INFERENZ (wichtig): Steht am Ereignis kein explizites Datum, das Jahr ist aber aus dem Kontext erschliessbar – z.B. aus einer vorher im Kapitel/Buch verankerten Jahreszahl plus relativen Angaben («zwei Jahre später», «im Frühjahr darauf», «als sie 30 war»), aus der Lebensspanne der Figur oder aus der etablierten Epoche/dem Setting – dann das abgeleitete Jahr (notfalls nur das Jahrzehnt, dann z.B. 1850) trotzdem in datum_year eintragen und datum_unsicher=true setzen. Sei dabei GROSSZÜGIG: lieber ein plausibel abgeleitetes Jahr (als unsicher markiert) als gar keins. Monat/Tag nur füllen, wenn ebenfalls ableitbar.
- datum_unsicher=false NUR für explizit im Text belegte Datumsangaben. Ist auch das Jahr nicht erschliessbar, bleibt alles null (Event landet im «unbekannt»-Bucket, darf aber NICHT entfallen).
- Spannen (Krieg, Reise, Studium, Schwangerschaft): Start in datum_*, Ende in datum_ende_*.
${ereignis}
- subtyp aus Whitelist; persoenlich → geburt|tod|hochzeit|liebe|trennung|krankheit|reise|umzug|konflikt|wendepunkt|entdeckung|verlust|sieg|ausbildung|abschluss|stellenantritt|berufswechsel|jobverlust|pensionierung|sonstiges; extern → extern_politisch|extern_wirtschaftlich|extern_natur|extern_kulturell|extern_krieg|sonstiges. liebe=Beginn einer Liebesbeziehung; trennung=Scheidung/Trennung; krankheit=Erkrankung/Verletzung; umzug=dauerhafter Wohnortwechsel (NICHT reise=temporär); extern_wirtschaftlich=Wirtschaftskrise/Crash/Inflation; extern_krieg=Krieg/Schlacht/militärischer Konflikt. ausbildung=Beginn von Lehre/Studium/Weiterbildung; abschluss=Lehr-/Studien-/Berufsabschluss (nicht Schulabschluss bis Matur); stellenantritt=neue Stelle oder Selbständigkeit; berufswechsel=Wechsel in einen anderen Beruf; jobverlust=Kündigung/Entlassung/Konkurs; pensionierung=Ruhestand.`;

export const _EREIGNIS_RULES = `${_ereignisRules("- ereignis: neutral und kanonisch formuliert (NICHT aus der Figurenperspektive). Ein Ereignis, das mehrere Figuren betrifft, bei ALLEN beteiligten Figuren WORTGLEICH formulieren (z.B. 'Geburt von Maria' für Vater, Mutter und Kind) – sonst scheitert die spätere Zusammenführung.")}
- Nur Figuren ausgeben die mindestens ein Ereignis haben; leeres assignments-Array wenn keine Ereignisse gefunden.`;

export const EREIGNIS_RULES_GEMEINSAM = _ereignisRules("- ereignis: neutral und kanonisch formuliert, NICHT aus der Perspektive einer Figur (z.B. 'Geburt von Maria', ob Vater, Mutter oder Kind beteiligt ist). Was es für die einzelne Figur heisst, steht in ihrer «bedeutung».");
