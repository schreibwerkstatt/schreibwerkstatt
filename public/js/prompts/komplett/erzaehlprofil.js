// Kapitel-Erzählprofil-Prompts (Komplettanalyse-Phase «Erzählprofil»):
// pro Kapitel erkannte Erzählperspektive/-zeit + Erzähler-/Fokusfigur, POV-Konfidenz +
// Beleg und Spannungs-Intensität (Pacing).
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
- erzaehler_figur: Klarname der Erzähler- bzw. Fokusfigur (die Figur, aus deren Sicht erzählt wird) – EXAKT wie im Text. Leer lassen bei auktorialer Perspektive oder wenn keine Figur klar Träger der Sicht ist. KEINE erfundenen Namen.
- pov_konfidenz: 0.0–1.0, wie eindeutig die Perspektive im Kapitel bestimmbar ist (1.0 = völlig eindeutig).
- pov_beleg: kurzes wörtliches Zitat (5–15 Wörter), das die Perspektive belegt (z.B. eine Ich-Formulierung, eine Innensicht). Leer wenn kein prägnanter Beleg.
- intensitaet: dramaturgische Spannungs-/Intensitätsstufe des Kapitels, ganzzahlig 1–5 (1 = ruhig/reflexiv/expositorisch, 2 = ansteigend, 3 = mittlere Spannung, 4 = hohe Spannung/Konflikt, 5 = Höhepunkt/Eskalation/Wendepunkt). Beurteile die erzählerische Wirkung, nicht die Wortzahl.
- intensitaet_begruendung: 1 Satz, warum diese Stufe (was das Kapitel dramaturgisch trägt).
- zusammenfassung: 1 Satz zum erzählerischen Fokus des Kapitels (worum es erzähltechnisch geht).`;

const _PROFIL_ITEM = `{
      "perspektive": "ich|du|er_sie_personal|er_sie_auktorial|wir|gemischt",
      "erzaehlzeit": "praeteritum|praesens|gemischt",
      "erzaehler_figur": "Klarname der Fokusfigur oder leer",
      "pov_konfidenz": 0.9,
      "pov_beleg": "kurzes wörtliches Zitat oder leer",
      "intensitaet": 3,
      "intensitaet_begruendung": "1 Satz",
      "zusammenfassung": "1 Satz erzählerischer Fokus"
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

/** Werkstand des Buchs (routes/jobs/review-context.js#werkstandFor); '' = abgeschlossen. */
function _werkstandTeil(w) {
  if (!w?.inArbeit) return '';
  const u = w.ungeschrieben;
  const teile = [
    'Der Autor hat das Buch NICHT als abgeschlossen markiert.',
    w.zielProzent != null ? `Geschrieben sind etwa ${w.zielProzent} % des Zielumfangs.` : '',
    u?.namen?.length ? `Angelegt, aber noch leer (${u.gesamt} Kapitel nach dem bisherigen Text): ${u.namen.map(n => `«${n}»`).join(', ')}${u.gesamt > u.namen.length ? ' …' : ''}.` : '',
  ].filter(Boolean).join(' ');
  return `
WERKSTAND: ${teile}
Alle Kennzahlen gelten nur für den geschriebenen Teil. Das letzte geschriebene Kapitel ist dann nicht der Buchschluss: KEINE Aussage über Schluss, Schlussdrittel, fehlenden Höhepunkt am Ende oder Figuren, die «bis zum Ende» fehlen. Zulässig ist, was der weitere Text noch aufnehmen kann («seit Kap. 12 nicht mehr aufgetreten»).${u?.namen?.length || (w.zielProzent != null && w.zielProzent < 90) ? '' : ' Spricht alles dafür, dass der Text trotzdem vollständig ist, bewerte ihn als Ganzes.'}
`;
}

/** KI-Dach-Befund («Autoren-Befund»): verdichtet die bereits DETERMINISTISCH berechneten
 *  Struktur-Befunde (befund) zu einer priorisierten Autoren-Einschätzung. Das Modell darf
 *  NUR die gelieferten Kennzahlen benennen/priorisieren/formulieren — es erfindet keine
 *  neuen Befunde und schreibt keinen Buchtext (rein diagnostisch, rückwärtsgewandt). */
export function buildAutorenBefundPrompt(bookName, befund, declared, werkstand = null) {
  const decl = [
    declared?.erzaehlperspektive ? `Soll-Perspektive: ${declared.erzaehlperspektive}` : null,
    declared?.erzaehlzeit ? `Soll-Erzählzeit: ${declared.erzaehlzeit}` : null,
  ].filter(Boolean).join(', ');
  return `Du bist Lektor:in und erstellst den «Autoren-Befund» für das Buch «${bookName}» — eine kurze, priorisierte Einschätzung von Erzählweise und Spannung.

Dir liegen DETERMINISTISCH aus dem Manuskript-Katalog berechnete Struktur-Befunde als JSON vor (Pacing-Kurve, Ereignis-Dichte, Abweichungen von der Erzählform, Perspektiv-Konfidenz). Kapitelangaben sind echte Kapitelnamen.

STRIKTE REGELN:
- Stütze JEDEN Befund AUSSCHLIESSLICH auf die gelieferten Zahlen/Fakten. Erfinde NICHTS, spekuliere nicht über den Inhalt, den du nicht siehst.
- Jeder Befund nennt im Feld «beleg» die konkrete Kennzahl/Stelle, auf der er beruht (z.B. «Spannungstief Kap. 12–16 (5 Kapitel)»).
- Sei diagnostisch und rückwärtsgewandt: beschreibe, was strukturell auffällt, ggf. mit einem knappen handwerklichen Hinweis worauf zu achten ist. Schreibe KEINEN Buchtext, keine Szenen, keine Formulierungsvorschläge für das Manuskript.
- Priorisiere: «hoch» nur für strukturell gravierende Muster (z.B. durchgehend flaches Pacing, wechselnde Erzählzeit ohne erkennbares Muster). Redundanzen weglassen.
- Fehlt ein Abschnitt im JSON (z.B. «eventDeserts»), wurde er mangels Daten NICHT berechnet: leite daraus KEINEN Befund ab und erwähne ihn nicht. Ein vorhandenes, leeres Array heisst dagegen «geprüft, unauffällig».
- Nur Befunde mit Handlungsbedarf: «text» endet mit dem, was der Autor prüfen oder entscheiden soll. Was du selbst als passend, folgerichtig, genretypisch oder unproblematisch einstufst, und was nur beschreibt, wie das Buch gebaut ist, lässt du weg.
- Wenn die Befunde insgesamt unauffällig sind, gib wenige oder keine Einträge zurück und sage das in der Zusammenfassung.
- «beleg» liest der Autor: in Worten mit Kapitelnamen und Zahlen («Präteritum statt Präsens in Kap. 4 und Kap. 9»). KEINE Feldnamen oder Rohwerte aus dem JSON (nicht «deviationCount 3», «sags leer»).
- KEINE Aussagen über einzelne Figuren (Auftritte, Begegnungen, Entwicklung): dafür gibt es eine eigene Auswertung.
- «pov.deviations» nennt je Kapitel, was abweicht: Perspektive und Erzählzeit getrennt halten und die Kapitel nennen. Haben die Kapitel laut Namen eine gemeinsame Form (z.B. Protokoll, Brief), benenne das Muster statt eines Fehlers.
- Höchstens 8 Befunde.
${decl ? `\nDeklarierte Erzählform: ${decl}\n` : ''}${_werkstandTeil(werkstand)}
Antworte mit diesem JSON-Schema:
{
  "zusammenfassung": "1–3 Sätze Gesamteinschätzung der Struktur",
  "befunde": [
    { "kategorie": "pacing|struktur|perspektive|kohaerenz|dramaturgie", "prio": "hoch|mittel|niedrig", "titel": "kurze Überschrift", "text": "die Beobachtung", "beleg": "die konkrete Kennzahl/Stelle" }
  ]
}

Struktur-Befunde (JSON):
${JSON.stringify(befund)}`;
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
