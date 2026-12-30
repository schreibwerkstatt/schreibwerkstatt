// Kapitel-Erzählprofil-Prompts (Komplettanalyse-Phase «Erzählprofil»):
// pro Kapitel erkannte Erzählperspektive/-zeit + Erzähler-/Fokusfigur.
// Single-Pass (ganzes Buch → Array) + Multi-Pass (ein Kapitel pro Call).
//
// Die perspektive-/erzaehlzeit-Keys sind deckungsgleich mit routes/jobs/narrative-labels.js
// (POV_LABELS/TEMPUS_LABELS) — bei Änderung dort HIER die Legende mitziehen (SSoT-Drift).

// Legende Key → menschliche Beschreibung. Bewusst KEIN Hinweis auf die deklarierte
// Soll-Perspektive des Buchs (kein Anchoring) – das Modell klassifiziert unabhängig,
// die Abweichung wird serverseitig berechnet.
const _POV_LEGENDE = `- «ich» = Ich-Erzähler (1. Person Singular)
- «wir» = Wir-Erzähler (1. Person Plural)
- «du» = Du-Erzähler (2. Person)
- «er_sie_personal» = 3. Person personal (an EINE Figur pro Szene gebunden, keine allwissende Instanz)
- «er_sie_auktorial» = 3. Person auktorial (allwissender Erzähler, Innensicht mehrerer Figuren)
- «gemischt» = innerhalb des Kapitels wechselnde/uneindeutige Perspektiven`;

const _TEMPUS_LEGENDE = `- «praeteritum» = überwiegend Vergangenheit (Präteritum/Imperfekt)
- «praesens» = überwiegend Gegenwart (Präsens)
- «gemischt» = deutlicher Wechsel innerhalb des Kapitels`;

const _PROFIL_FELDER = `Bestimme für JEDES Kapitel:
- perspektive: die dominante Erzählperspektive. Genau EINER dieser Keys:
${_POV_LEGENDE}
- erzaehlzeit: die dominante Erzählzeit. Genau EINER dieser Keys:
${_TEMPUS_LEGENDE}
- erzaehler_figur: Klarname der Erzähler- bzw. Fokusfigur (die Figur, aus deren Sicht erzählt wird) – EXAKT wie im Text. Leer lassen bei auktorialer Perspektive oder wenn keine Figur klar Träger der Sicht ist. KEINE erfundenen Namen.`;

const _PROFIL_ITEM = `{
      "perspektive": "ich|du|er_sie_personal|er_sie_auktorial|wir|gemischt",
      "erzaehlzeit": "praeteritum|praesens|gemischt",
      "erzaehler_figur": "Klarname der Fokusfigur oder leer"
    }`;

/** Single-Pass: das ganze Buch → ein Profil-Eintrag pro Kapitel. `bookText === null`
 *  ⇒ der Buchtext steht im (gecachten) System-Prompt. `kapitelListe` = [{ id, pfad }]
 *  in Buchreihenfolge: die Antwort trägt die ID als Bezug, weil Kapitelnamen nicht
 *  eindeutig sind (zwei «Prolog» in Teil I und II). Die Liste steht hier im User-Prompt,
 *  nicht im gecachten Buchblock — der geteilte Präfix bleibt byte-identisch. */
export function buildErzaehlprofilSinglePassPrompt(bookName, bookText, kapitelListe = []) {
  const textBlock = bookText == null
    ? 'Der Buchtext steht im System-Prompt oben.'
    : `Buchtext:\n\n${bookText}`;
  const liste = (kapitelListe || []).map(k => `- kapitel_id ${k.id}: ${k.pfad}`).join('\n');
  const listeBlock = liste ? `Kapitel des Buchs (kapitel_id: pfad des <kapitel>-Tags), in Buchreihenfolge:\n${liste}\n\n` : '';
  return `Erstelle ein Erzählprofil des Buchs «${bookName}» – pro Kapitel eine Analyse der Erzählweise.

${_PROFIL_FELDER}

${listeBlock}WICHTIG: «kapitel_id» MUSS die Zahl aus der Kapitel-Liste sein, die zum «pfad» des <kapitel>-Tags gehört. «kapitel» ist der vollständige «pfad» des <kapitel>-Tags im Text (keine Abschnittstitel, keine Nummerierung ergänzen). Gib genau EINEN Eintrag pro Kapitel aus, in Buchreihenfolge.

Antworte mit diesem JSON-Schema:
{
  "kapitel": [
    {
      "kapitel_id": 0,
      "kapitel": "Vollständiger pfad des <kapitel>-Tags",
      ${_PROFIL_ITEM.trim().replace(/^\{\s*/, '').replace(/\s*\}$/, '')}
    }
  ]
}

${textBlock}`;
}

/** Multi-Pass: ein einzelnes Kapitel → ein Profil-Objekt (Kapitelname ist bekannt). */
export function buildErzaehlprofilChapterPrompt(bookName, chapterName, chText) {
  return `Analysiere die Erzählweise des Kapitels «${chapterName}» aus dem Buch «${bookName}».

${_PROFIL_FELDER}

Antworte mit diesem JSON-Schema (genau EIN Objekt für dieses Kapitel):
${_PROFIL_ITEM}

Kapiteltext:

${chText}`;
}
