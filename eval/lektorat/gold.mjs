// Gold-Set für die Lektorat-Output-Qualitäts-Eval (manuell via `npm run eval:lektorat`).
//
// Zweck: eine kleine, kuratierte Stichprobe, gegen die sich Prompt-Änderungen
// EMPIRISCH messen lassen, statt nach Gefühl zu tunen. Zwei Metriken pro Fall:
//
//   1. RECALL auf `mustCatch` – klar gepflanzte, objektive Fehler (Rechtschreibung,
//      Grammatik/Komma, Dialogformat), die das Modell finden MUSS. Ein Regress im
//      Prompt, der solche Fehler übersieht, senkt den Recall sofort messbar.
//   2. FALSE-POSITIVES auf `cleanSpans` – vollständig KORREKTE (Schweizer) Sätze,
//      die das Modell NICHT anstreichen darf. ss statt ß, Helvetismen und saubere
//      Prosa sind hier bewusst als Fallen gesetzt (Anti-Pedanterie-Kontrolle).
//
// Locale: de-CH, sofern ein Fall nicht `locale` setzt; `buchtyp` wählt das
// Fehlertyp-Profil (Default: Roman). `mustCatch.needle` und `cleanSpans[]` sind
// VERBATIM-Teilstrings des jeweiligen `text` – der Scorer matcht per Substring-
// Überlappung mit finding.original (das lt. Prompt zeichengenau aus dem Text stammt).
//
// `fixed` (optional) an einem mustCatch-Eintrag: Ausschnitt des Texts, der nach
// dem Übernehmen des treffenden Befunds genau so dastehen muss — gemessen am
// Ergebnis der echten Übernahme inkl. Anführungszeichen im Buch-Stil
// (korrektur-check.mjs). Misst, ob der Vorschlag stimmt, nicht nur der Fund.
//
// Pflege: gern erweitern (mehr Fälle = aussagekräftiger). mustCatch bewusst nur
// für ZWEIFELSFREIE Fehler – subjektive Stil-Findings gehören nicht ins Gold-Set,
// weil ihr Fehlen kein Regress ist.

export const GOLD_CASES = [
  {
    id: 'rechtschreibung-genitiv',
    text: 'Er ging zum Fluss, den er schon als Kind kannte. Warscheinlich würde er wegen dem Regen nicht lange bleiben. Trozdem stieg er ins kalte Wasser.',
    mustCatch: [
      { typ: 'rechtschreibung', needle: 'Warscheinlich' },  // → wahrscheinlich
      { typ: 'grammatik',       needle: 'wegen dem Regen' }, // → wegen des Regens (Genitiv)
      { typ: 'rechtschreibung', needle: 'Trozdem' },         // → Trotzdem
    ],
    cleanSpans: [
      'Er ging zum Fluss, den er schon als Kind kannte.',
    ],
  },
  {
    id: 'komma-dialogformat',
    text: 'Sie wusste dass er kommen würde. «Komm herein» sagte sie leise und lächelte.',
    mustCatch: [
      { typ: 'grammatik',    needle: 'wusste dass', fixed: 'Sie wusste, dass er' },     // Komma vor «dass» fehlt
      { typ: 'dialogformat', needle: '«Komm herein» sagte', fixed: '«Komm herein», sagte sie' }, // Inquit-Komma fehlt
    ],
    cleanSpans: [],
  },
  {
    id: 'clean-swiss-keine-findings',
    text: 'Er ass sein Znüni auf der Strasse. Draussen war es kalt, und der Nebel hing tief über den Dächern. Sie grüsste ihn freundlich.',
    // Vollständig korrektes Schweizer Schriftdeutsch – hier darf NICHTS beanstandet
    // werden (ss statt ß, «Znüni»/«Strasse» sind keine Fehler, saubere Kommasetzung).
    mustCatch: [],
    cleanSpans: [
      'Er ass sein Znüni auf der Strasse.',
      'Draussen war es kalt, und der Nebel hing tief über den Dächern.',
      'Sie grüsste ihn freundlich.',
    ],
  },

  // ── Direkte Rede, deutsche Norm ────────────────────────────────────────────
  {
    id: 'dialog-de-anschluss',
    text: '„Kommst du morgen?“ fragte sie.\n\n„Ja“ sagte er.\n\n„Gut.“, meinte sie und ging zur Tür.',
    mustCatch: [
      { typ: 'dialogformat', needle: 'morgen?“ fragte', fixed: '„Kommst du morgen?“, fragte sie.' }, // Komma auch nach ?
      { typ: 'dialogformat', needle: '„Ja“ sagte', fixed: '„Ja“, sagte er.' },      // Komma fehlt
      { typ: 'dialogformat', needle: 'Gut.“, meinte', fixed: '„Gut“, meinte sie' },   // Punkt entfällt vor Inquit
    ],
    cleanSpans: [],
  },
  {
    id: 'dialog-de-doppelpunkt',
    locale: 'de-DE', // „…“ mit nur einem Zitat: ohne Stil-Mehrheit gilt der Stil der Region
    text: 'Sie sagte, „Wir müssen los.“ Dann stand sie auf und nahm ihre Jacke.',
    mustCatch: [
      { typ: 'dialogformat', needle: 'sagte, „Wir', fixed: 'Sie sagte: „Wir müssen los.“' },     // vorangestellter Begleitsatz → Doppelpunkt
    ],
    cleanSpans: ['Dann stand sie auf und nahm ihre Jacke.'],
  },
  {
    id: 'dialog-de-korrekt',
    // Korrekt nach amtlicher Regel, inkl. Komma nach ?-Rede und eingeschobenem Inquit.
    text: '„Kommst du morgen?“, fragte sie.\n\n„Ja“, sagte er, „aber erst am Abend.“ Sie nickte. Er sagte: „Bis dann.“',
    mustCatch: [],
    cleanSpans: [
      '„Kommst du morgen?“, fragte sie.',
      '„Ja“, sagte er, „aber erst am Abend.“',
      'Er sagte: „Bis dann.“',
    ],
  },

  {
    id: 'dialog-de-ich-form',
    // Ich-Erzählung im Präsens, Schweizer Guillemets — der häufigste Fall auf Prod
    // («…,» sage ich / «…?» frage ich / «….» Sage ich).
    text: '«Hier,» sage ich und reiche ihr den Becher.\n\n«Wie bitte?» frage ich.\n\n«Kein Problem.» Sage ich und lächle.',
    mustCatch: [
      { typ: 'dialogformat', needle: 'Hier,» sage', fixed: '«Hier», sage ich' },
      { typ: 'dialogformat', needle: 'bitte?» frage', fixed: '«Wie bitte?», frage ich.' },
      { typ: 'dialogformat', needle: 'Problem.» Sage', fixed: '«Kein Problem», sage ich' },
    ],
    cleanSpans: [],
  },
  {
    id: 'dialog-de-eingeschoben-und-fragezeichen',
    locale: 'de-DE',
    text: '„Das“, setzte Marie an „wäre schön.“\n\n„Wo bist du“, fragte sie.',
    mustCatch: [
      { typ: 'dialogformat', needle: 'Marie an „wäre', fixed: '„Das“, setzte Marie an, „wäre schön.“' }, // Komma nach eingeschobenem Inquit
      { typ: 'dialogformat', needle: 'Wo bist du“', alt: ['„Wo bist du“, fragte'], fixed: '„Wo bist du?“, fragte sie.' }, // Fragezeichen fehlt in der Rede
    ],
    cleanSpans: [],
  },
  {
    id: 'dialog-de-anrede-im-dialog',
    text: '«Danke Tom», sagt sie. «Gern geschehen», antwortet er.',
    mustCatch: [
      { typ: 'grammatik', needle: 'Danke Tom', fixed: '«Danke, Tom», sagt sie.' }, // Anrede abtrennen
    ],
    cleanSpans: ['«Gern geschehen», antwortet er.'],
  },
  {
    id: 'dialog-de-chevron-korrekt',
    locale: 'de-DE',
    // Deutsche Verlagsnorm »…« (Spitzen nach innen), durchgehalten: kein Befund.
    text: '»Komm her«, sagte sie.\n\n»Ich weiss nicht«, murmelte er, »vielleicht morgen.«\n\nSie sagte: »Gut.«',
    mustCatch: [],
    cleanSpans: ['»Komm her«, sagte sie.', '»Ich weiss nicht«, murmelte er, »vielleicht morgen.«', 'Sie sagte: »Gut.«'],
  },
  {
    id: 'dialog-de-chevron-fehler',
    locale: 'de-DE',
    // Buch hält »…«, Region ist de-DE („…“): die Übernahme muss »…« setzen.
    text: '»Komm her« sagte sie.\n\n»Ja«, sagte er. "Gut", meinte sie und ging.',
    mustCatch: [
      { typ: 'dialogformat', needle: 'her« sagte', fixed: '»Komm her«, sagte sie.' },
      { typ: 'dialogformat', needle: '"Gut"', fixed: '»Gut«, meinte sie' }, // gerade Quotes im »…«-Buch
    ],
    cleanSpans: ['»Ja«, sagte er.'],
  },
  {
    id: 'indirekte-rede-komma',
    // Kommas der indirekten Rede und eingeleiteter Nebensätze — Indikativ nach
    // «ob» ist in Erzählprosa zulässig, gemeldet wird nur das fehlende Komma.
    text: 'Sie fragte ob er morgen kommt. Er wusste nicht was er sagen sollte. Sie meinte, er solle sich Zeit lassen.',
    mustCatch: [
      { typ: 'grammatik', needle: 'fragte ob', fixed: 'Sie fragte, ob er morgen' },
      { typ: 'grammatik', needle: 'wusste nicht was', fixed: 'Er wusste nicht, was er sagen sollte.' },
    ],
    cleanSpans: ['Sie meinte, er solle sich Zeit lassen.'],
  },

  // ── Konjunktiv ─────────────────────────────────────────────────────────────
  {
    id: 'konjunktiv-roman',
    text: 'Anna erzählte, sie ist gestern in Bern gewesen. Er meinte, dass sie müde ist, und schwieg.',
    mustCatch: [
      { typ: 'konjunktiv', needle: 'sie ist gestern in Bern gewesen' }, // uneingeleitet → sei
    ],
    // Indikativ nach «dass» ist in Erzählprosa zulässig.
    cleanSpans: ['Er meinte, dass sie müde ist, und schwieg.'],
  },
  {
    id: 'konjunktiv-roman-erlebte-rede',
    text: 'Sie stand am Fenster. Er kam nicht. Würde er überhaupt noch kommen? Sie wusste es nicht. „Ich bin müde“, sagte sie.',
    mustCatch: [],
    cleanSpans: [
      'Würde er überhaupt noch kommen?',
      'Sie wusste es nicht.',
      '„Ich bin müde“, sagte sie.',
    ],
  },
  {
    id: 'konjunktiv-sachbuch',
    buchtyp: 'sachbuch',
    text: 'Der Ökonom Müller behauptet, der Effekt ist gering. Die Studie zeigt, dass die Preise gestiegen sind.',
    mustCatch: [
      { typ: 'konjunktiv', needle: 'der Effekt ist gering' },
    ],
    // Verb des Belegens: der Autor übernimmt die Aussage.
    cleanSpans: ['Die Studie zeigt, dass die Preise gestiegen sind.'],
  },
  {
    id: 'zitat-sachbuch-gemischt',
    buchtyp: 'sachbuch',
    text: 'Die Ministerin nannte den Plan "unrealistisch". Sie sagte: „Wir prüfen alles.“',
    mustCatch: [
      { typ: 'dialogformat', needle: '"unrealistisch"' }, // gerade Quotes neben typografischen
    ],
    cleanSpans: ['Sie sagte: „Wir prüfen alles.“'],
  },

  // ── Englisch ───────────────────────────────────────────────────────────────
  {
    id: 'dialog-en-us-fehler',
    locale: 'en-US',
    text: '“Come here.” she said.\n\n“Wait”, he replied.\n\n“Why?”, she asked.',
    mustCatch: [
      { typ: 'dialogformat', needle: 'here.” she said', fixed: '“Come here,” she said.' },
      { typ: 'dialogformat', needle: 'Wait”, he replied', fixed: '“Wait,” he replied.' },
      { typ: 'dialogformat', needle: 'Why?”, she asked', fixed: '“Why?” she asked.' },
    ],
    cleanSpans: [],
  },
  {
    id: 'dialog-en-us-korrekt',
    locale: 'en-US',
    // Sprecherwechsel = neuer Absatz.
    text: '“Come here,” she said.\n\n“Why?” he asked.\n\n“Because I said so.” She smiled.',
    mustCatch: [],
    cleanSpans: ['“Come here,” she said.', '“Why?” he asked.', '“Because I said so.” She smiled.'],
  },
  {
    id: 'dialog-en-gb-korrekt',
    locale: 'en-GB',
    // Britische Belletristik: einfache Anführungszeichen, Apostroph = schliessendes Zeichen.
    text: '‘Come here,’ she said.\n\n‘Why?’ he asked.\n\n‘Because it’s late.’ She smiled.',
    mustCatch: [],
    cleanSpans: ['‘Come here,’ she said.', '‘Why?’ he asked.', '‘Because it’s late.’ She smiled.'],
  },
  {
    id: 'dialog-en-gb-fehler',
    locale: 'en-GB',
    text: '‘Come here.’ she said.\n\n‘Wait’, he replied, and sat down.',
    mustCatch: [
      { typ: 'dialogformat', needle: 'here.’ she said', fixed: '‘Come here,’ she said.' },
      { typ: 'dialogformat', needle: 'Wait’, he replied', fixed: '‘Wait,’ he replied' },
    ],
    cleanSpans: [],
  },
  {
    id: 'zitat-en-gb-sachbuch-logisch',
    locale: 'en-GB',
    buchtyp: 'sachbuch',
    // Logische Zeichensetzung: Punkt/Komma ausserhalb, weil sie nicht zum Zitat gehören.
    text: 'The minister, Jane Hart, called the plan ‘unworkable’. Critics, she added, had described it as ‘a fantasy’.',
    mustCatch: [],
    cleanSpans: ['called the plan ‘unworkable’.', 'had described it as ‘a fantasy’.'],
  },
  {
    id: 'backshift-en-us',
    locale: 'en-US',
    text: 'She said she was tired and is going home. He said the earth is round.',
    mustCatch: [
      { typ: 'konjunktiv', needle: 'she was tired and is going home' },
    ],
    // Allgemeingültige Aussage: Rückverschiebung entfällt zu Recht.
    cleanSpans: ['He said the earth is round.'],
  },
];
