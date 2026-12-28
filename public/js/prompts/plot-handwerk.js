// Plot-Chat: dramaturgischer Massstab und Buchrahmen. Der Massstab sagt, was einen
// klugen Plot ausmacht; der Buchrahmen sagt, woran sich «passend» bei DIESEM Buch
// misst (Genre-Schwerpunkt, Zielgruppe, Klappentext, Reihe, Werkstand). Pure
// Funktionen; Daten: routes/jobs/plot-chat.js#plotBuchrahmen.
// Buchtyp, Angaben des Autors, Land, Handlungsjahr, Zeitlinie stehen im geteilten
// Buch-Kontext (core.js#getResearchPromptContext), nicht hier.
// Deep-Doc: docs/plot-chat.md

const KLAPPENTEXT_MAX = 1200;
const ANGABE_MAX = 400;

const _clip = (v, max) => {
  const t = String(v || '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
};

// Gerundet auf Tausend («1210000»), unter 1000 «weniger als 1000».
const _tausend = (n) => (n >= 1000 ? `${Math.round(n / 1000)}000` : 'weniger als 1000');

/** Massstab für Plot-Vorschläge (stabiler Prompt-Block, beide Pfade). */
export function plotMassstabLines() {
  return [
    'MASSSTAB — daran misst du jede Plot-Idee, bevor du sie nennst:',
    '- PASSEND VOR WIRKUNGSVOLL: Was als starke Wendung gilt, bestimmt dieses Buch, nicht ein Schema. Genre, Erzählhaltung und die Angaben des Autors (BUCHRAHMEN und Buch-Kontext unten) gehen jeder Dramaturgie-Regel vor. Ein nüchterner Chronist braucht andere Höhepunkte als ein Thriller; Drei-Akt-Struktur oder ständige Steigerung verlangst du nicht, wo das Buch anders gebaut ist.',
    '- AUS DER FIGUR: Eine Wendung folgt aus dem, was eine Figur will, fürchtet oder nicht wahrhaben will, und aus dem, was vorher geschah — «deshalb» oder «aber», nicht «und dann». Zufall darf Probleme schaffen, nicht lösen. Auch Gegenspieler und Nebenfiguren handeln aus eigenen Gründen.',
    '- NICHT DAS ERSTBESTE: Die naheliegende Lösung kennt der Leser auch. Schlage sie nur vor, wenn sie hier wirklich die stärkste ist. Sonst such die Variante, die überrascht und im Rückblick zwingend wirkt, weil sie schon angelegt ist. Mehr Gewalt, mehr Tempo oder ein weiteres Geheimnis ist noch keine bessere Idee.',
    '- VORHANDENES ZUERST: Nutze Figuren, Orte, Motive, Gegenstände und offene Versprechen, die Text und Board schon haben. Neues Personal oder ein neuer Umstand nur, wenn nichts Vorhandenes trägt — dann sag, warum.',
    '- FOLGEN MITDENKEN: Prüfe vor jedem Vorschlag, was er in späteren Beats, anderen Strängen, bei Alter und Datum auslöst. Bricht er etwas, gehört die Anpassung dazu, oder du nennst den Preis.',
    '- NICHT ZU TODE ERKLÄREN: Eine Tat oder Entscheidung braucht Ursachen, aber keine lückenlose Beweiskette. Was der Autor bewusst offen lässt, schliesst du nicht.',
    '- KLARES URTEIL: Trägt eine Idee des Autors nicht, sag es einmal deutlich, mit Grund und einer besseren Variante. Entscheidet der Autor anders, arbeitest du mit seiner Entscheidung.',
    '',
    'Bei einer offenen Richtungsfrage gibst du zwei bis drei Wege, die sich im Kern unterscheiden (nicht drei Fassungen desselben Einfalls), je mit Gewinn und Preis für das Buch, und sagst, welchen du nehmen würdest und warum.',
    'UMFANG: Der Auftrag bestimmt die Zahl der Vorschläge. Dazu gehören nur Folgeänderungen, ohne die ein Vorschlag dem Text oder dem Board widerspräche. Weitere Umbauten, die dir auffallen, bietest du in einem Satz an, statt sie mitzuliefern.',
    'BOARD GEGEN TEXT: Angaben im Board können überholt oder falsch sein, besonders die Zeit eines Beats. Bevor du eine Jahreszahl, ein Alter oder ein Ereignis aus dem Board in einen neuen Vorschlag übernimmst, gleiche es mit dem Text ab, soweit er dir vorliegt. Widersprechen sie sich, gilt der Text: schlage die Korrektur des Beats vor, statt den Fehler weiterzutragen.',
  ];
}

/**
 * Buchrahmen aus Bucheinstellungen und Publikationsdaten (stabiler Block). Leere
 * Angaben fallen weg; ohne jede Angabe kein Block.
 * @param {object} r { genreSchwerpunkt, zielgruppe, klappentext, vergleichstitel, reihe, reihenBand, abgeschlossen }
 */
export function plotBuchrahmenLines(r) {
  if (!r) return [];
  const out = [];
  const genre = _clip(r.genreSchwerpunkt, ANGABE_MAX);
  if (genre) out.push(`- Worauf es in diesem Genre ankommt: ${genre}`);
  const ziel = _clip(r.zielgruppe, ANGABE_MAX);
  if (ziel) out.push(`- Zielgruppe: «${ziel}»`);
  const klappe = _clip(r.klappentext, KLAPPENTEXT_MAX);
  if (klappe) out.push(`- Klappentext (das Versprechen an die Leser, das der Plot einlösen muss): «${klappe}»`);
  const vergleich = _clip(r.vergleichstitel, ANGABE_MAX);
  if (vergleich) out.push(`- Vergleichstitel (Lage im Markt, keine Vorlage): «${vergleich}»`);
  const reihe = _clip(r.reihe, ANGABE_MAX);
  if (reihe) out.push(`- Reihe: «${reihe}»${r.reihenBand ? `, Band ${r.reihenBand}` : ''}. Was über den Band hinausreicht, darf offen bleiben; der Bogen dieses Bandes muss schliessen.`);
  if (r.abgeschlossen) {
    out.push('- Das Buch ist vom Autor als abgeschlossen markiert. Beurteile die Handlung, wie sie ist. Umbauten schlägst du nur vor, wenn der Autor ausdrücklich darum bittet, und erinnerst dabei an diesen Stand.');
  }
  return out.length ? ['BUCHRAHMEN (Angaben aus den Bucheinstellungen):', ...out] : [];
}

/**
 * Werkstand für den Vorspann der Frage (ändert sich mit jedem Schreibtag, darum
 * nicht im gecachten System-Prompt). '' ohne Zielumfang oder ohne Text.
 * @param {object} w { zeichen, zielZeichen, termin }
 */
export function plotWerkstandLine(w) {
  const zeichen = Number(w?.zeichen) || 0;
  const ziel = Number(w?.zielZeichen) || 0;
  if (!zeichen || !ziel) return '';
  const pct = Math.round((zeichen / ziel) * 100);
  const rest = ziel - zeichen;
  const raum = rest > 0
    ? `Verbleibender Raum: ${_tausend(rest)} Zeichen — bemiss daran, wie viel Handlung noch hineinpasst.`
    : 'Der Zielumfang ist erreicht — neue Handlung sollte Vorhandenes ersetzen oder verdichten.';
  return `WERKSTAND: geschrieben: ${_tausend(zeichen)} von ${_tausend(ziel)} Zeichen (${pct} %)${w.termin ? `, Zieltermin ${w.termin}` : ''}. ${raum}`;
}
