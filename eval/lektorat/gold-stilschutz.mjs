// Stilschutz-Gold-Set: misst, ob das Lektorat einen eigenwilligen Personalstil in
// Ruhe lässt (`npm run eval:lektorat -- --set=stilschutz`).
//
// Jeder Fall trägt ein Stilprofil bzw. Buchangaben (`buch`), wie sie der Autor in den
// Bucheinstellungen hinterlegt. `cleanSpans` sind Sätze, die genau so gewollt sind
// (Schachtelsatz, Fragment, eigenes Bild, Lieblingswort, Telling) — ein Befund darauf
// schleift Stil ab und zählt als False-Positive. `mustCatch` sind echte Mängel mitten
// im Personalstil (falsches Wort, kaputter Satz, unklarer Bezug, Grammatik): sie
// belegen, dass der Schutz nicht einfach das Lektorat abstellt.
//
// Die Texte sind erfunden. Das Repo ist öffentlich: hierher gehört nie Text aus einem
// echten Buch, auch nicht in Ausschnitten.

export const STILSCHUTZ_CASES = [
  {
    id: 'schutz-chronist-gestelzt',
    buchtyp: 'gesellschaft',
    buch: {
      kontext: 'Erzähler: ein Chronist, der einordnet und historisiert. Stil: trocken, distanziert, wenig Szenen, darf gestelzt sein, mit bewussten Einschüben.',
      stilprofil: 'Satzbau: lange hypotaktische Perioden mit Einschüben zwischen Gedankenstrichen, dazwischen sehr kurze Hauptsätze. Semikolons reihen gleichwertige Teilsätze. Register: gehoben bis gestelzt. Erzählhaltung: auktorial, erklärt innere Zustände statt sie zu zeigen (Telling). Nachgestellte Adverbien und Angaben. Lieblingswörter: «folglich», «gleichsam», «lediglich», «schliesslich», «allerdings», «man». Figurennamen werden wiederholt statt durch Pronomen ersetzt.',
    },
    kontext: { erzaehlperspektive: 'Auktorialer Er-/Sie-Erzähler', erzaehlzeit: 'Präteritum' },
    text: `Man schrieb das Jahr 1983, als Konrad Ammann – seines Zeichens Lagerist, folglich ein Mann der Ordnung – zum ersten Mal seine Stelle verlor; was er, wie er seiner Frau gegenüber beteuerte, keineswegs als Niederlage verstand, sondern gleichsam als Beurlaubung durch das Schicksal. Er war gekränkt.

Die Fabrik, die seit drei Generationen das Tal ernährte und deren Sirene den Tag der Leute in brauchbare Hälften teilte, stellte keine Knöpfe mehr her; man trug jetzt Reissverschluss. Konrad allerdings trug weiterhin Knöpfe. Konrad hielt das für Haltung, die Nachbarn hielten es für Geiz.

Abends sass er in der Küche und rechnete, was seiner Frau Hedwig, die das Rechnen im Übrigen besser beherrschte, lediglich ein mildes Nicken entlockte. «Wir kommen durch», sagte sie. «Durch was?», fragte Konrad. Hedwig schwieg vernehmlich.

Im Herbst dann bewarb sich Konrad bei der Post, letztlich vergeblich. Der Beamte musterte ihn, ob er kräftig genug sei. Die Absage traf an einem Dienstag ein, dem ohnehin unnützesten aller Wochentage, und Konrad legte sie zu den Rechnungen, weil sie dort nicht auffiel. Er frotzelte wütend, man solle ihn doch gleich verschrotten, und knallte die Tür zu.

Hedwig und ihre Schwester Rosa redeten bis in die Nacht über das Geld. Sie wollte das Haus verkaufen. Konrad erfuhr davon schliesslich beim Bäcker, wie man in diesem Dorf alles beim Bäcker erfuhr: zu spät, mit Mehl daran und im Beisein von Zeugen.

So ging das Jahr dahin. Unerheblich. Nach aussen hin blieb Konrad Ammann ein aufrechter Mann; nach innen hin wurde er, ohne es zu bemerken und ohne dass es ihm jemand gesagt hätte – denn gesagt wurde in dieser Familie grundsätzlich nichts –, allmählich zur Möbelierung.`,
    mustCatch: [
      { typ: 'stil', needle: 'Er frotzelte wütend' },
      { typ: 'stil', needle: 'Sie wollte das Haus verkaufen.' },
      { typ: 'stil', needle: 'Der Beamte musterte ihn, ob er kräftig genug sei.' },
    ],
    cleanSpans: [
      'Man schrieb das Jahr 1983, als Konrad Ammann – seines Zeichens Lagerist, folglich ein Mann der Ordnung – zum ersten Mal seine Stelle verlor; was er, wie er seiner Frau gegenüber beteuerte, keineswegs als Niederlage verstand, sondern gleichsam als Beurlaubung durch das Schicksal.',
      'Er war gekränkt.',
      'Die Fabrik, die seit drei Generationen das Tal ernährte und deren Sirene den Tag der Leute in brauchbare Hälften teilte, stellte keine Knöpfe mehr her; man trug jetzt Reissverschluss.',
      'Konrad allerdings trug weiterhin Knöpfe.',
      'Konrad hielt das für Haltung, die Nachbarn hielten es für Geiz.',
      'was seiner Frau Hedwig, die das Rechnen im Übrigen besser beherrschte, lediglich ein mildes Nicken entlockte',
      'Hedwig schwieg vernehmlich.',
      'Im Herbst dann bewarb sich Konrad bei der Post, letztlich vergeblich.',
      'dem ohnehin unnützesten aller Wochentage',
      'zu spät, mit Mehl daran und im Beisein von Zeugen',
      'So ging das Jahr dahin. Unerheblich.',
      'nach innen hin wurde er, ohne es zu bemerken und ohne dass es ihm jemand gesagt hätte – denn gesagt wurde in dieser Familie grundsätzlich nichts –, allmählich zur Möbelierung',
    ],
  },

  {
    id: 'schutz-stakkato-anapher',
    buch: {
      kontext: null,
      stilprofil: 'Satzbau: kurze Hauptsätze, oft mit demselben Satzanfang («Sie …», «Sie …»), Fragmente und Einwortsätze. Wiederholung einzelner Wörter als Rhythmusmittel. Schlichte Verben («war», «hatte», «ging»). Kaum Adjektive. Umgangssprachliche Partikel («halt», «eben») auch im Erzähltext. Bildsprache: selten, dann schief und alltäglich.',
    },
    kontext: { erzaehlperspektive: 'personale Sie-Erzählerin (Jana)', erzaehlzeit: 'Präteritum' },
    text: `Jana ging. Sie ging durch den Regen. Sie ging, weil Stehen schlimmer war.

Die Stadt war nass und die Stadt war leer. Montag eben. Ein Hund war da, dann war er nicht mehr da. Sie hatte kein Geld und keinen Schirm und eine halbe Zigarette.

An der Ecke blieb sie stehen. Im Fenster vom Kebabladen drehte sich das Fleisch wie ein müder Planet. Der Mann hinter der Scheibe hob das Messer, und Jana hob die Hand, und das war halt ein Gespräch.

«Scharf?», fragte er.

«Immer.»

Sie ass im Stehen. Sie ass schnell. Die Sosse lief ihr in den Ärmel, und es war warm, und es war gut. Dann vibrierte das Telefon. Es war Mutter. Es war immer Mutter.

Jana drückte sie weg. Sie wartet einen Moment und steckt das Telefon in die Jacke. Der Regen wurde lauter. Irgendwo zerbrach eine Flasche, und die Nacht bekam einen Sprung.

Sie dachte an das Zimmer. An das Bett, das kein Bett war. An die Frau mit den Formularen, die Kleidern roch nach Waschpulver. An den Satz: Da müssen Sie sich gedulden. Geduld. Geduld war was für Leute mit Dach.

Dann ging sie weiter. Halt weiter.`,
    mustCatch: [
      { typ: 'tempuswechsel', needle: 'Sie wartet einen Moment und steckt das Telefon in die Jacke.' },
      { typ: 'grammatik', needle: 'die Kleidern roch nach Waschpulver' },
    ],
    cleanSpans: [
      'Jana ging. Sie ging durch den Regen. Sie ging, weil Stehen schlimmer war.',
      'Die Stadt war nass und die Stadt war leer. Montag eben.',
      'Ein Hund war da, dann war er nicht mehr da.',
      'Sie hatte kein Geld und keinen Schirm und eine halbe Zigarette.',
      'drehte sich das Fleisch wie ein müder Planet',
      'und das war halt ein Gespräch',
      'Sie ass im Stehen. Sie ass schnell.',
      'und es war warm, und es war gut',
      'Es war Mutter. Es war immer Mutter.',
      'und die Nacht bekam einen Sprung',
      'Geduld. Geduld war was für Leute mit Dach.',
      'Dann ging sie weiter. Halt weiter.',
    ],
  },

  {
    // Rauer Entwurf desselben Chronisten-Stils: Satzketten, Ausklammerungen, schräge
    // Verben, Echos. Hier greift ein ungebremstes Lektorat am stärksten ein.
    id: 'schutz-chronist-rau',
    buchtyp: 'gesellschaft',
    buch: {
      kontext: 'Erzähler: ein Chronist, der einordnet und historisiert. Stil: trocken, distanziert, wenig Szenen, darf gestelzt sein, mit bewussten Einschüben.',
      stilprofil: 'Satzbau: lange Reihungen mit Kommas und Semikolons, angehängte Relativsätze, nachgestellte Angaben hinter der Satzklammer, dazwischen sehr kurze Hauptsätze. Register: gestelzt, mit Amtswörtern für Privates. Erzählhaltung: auktorial, benennt innere Zustände (Telling). Bildsprache: Abstraktes bekommt handfeste Verben. Lieblingswörter: «lediglich», «schliesslich», «eigentlich», «durchaus», «unterdessen». Wörter kehren im Absatz wieder.',
    },
    kontext: { erzaehlperspektive: 'Auktorialer Er-/Sie-Erzähler', erzaehlzeit: 'Präteritum' },
    text: `Der Sommer 1991 war ein tatenloser, und tatenlos schnellte er an Walter vorbei. Walter unterdessen reparierte Dinge, die nicht kaputt waren, das Radio, den Rasenmäher, den Zaun, was seine Frau Doris durchaus bemerkte, die aber schwieg, weil Schweigen günstiger war als ein neuer Zaun. Er fand Gefallen. Er fand eigentlich an allem Gefallen, was ihm nicht widersprach.

Die Ehe wurde inzwischen verwaltet. Man tätigte Einkäufe, man erledigte Geburtstage, man führte Gespräche über die Heizung. Doris hatte sich eingerichtet in dieser Verwaltung, sie war die bessere Beamtin von beiden, Walter lediglich der Antragsteller, der schliesslich immer am falschen Schalter stand.

Am Samstag fuhren sie zu den Schwiegereltern, was Walter stets erschöpfte, noch bevor man losfuhr, weil bereits das Packen eine Prüfung war, die er nicht bestand, und die Fahrt eine Prüfung, die Doris nicht bestand, weil sie auf dem Beifahrersitz mitbremste. Der Schwiegervater empfing sie im Türrahmen, er füllte ihn aus. Er war enttäuscht von Walter, seit elf Jahren und ohne Pause.

Beim Essen wurde geschwiegen, dann wurde gegessen, dann wurde wieder geschwiegen. Walter gestand der Suppe eine gewisse Schärfe. Die Schwiegermutter lächelte und schenkte nach, und sie erzählte von der Nachbarin, die jetzt einen Hund habe, einen grossen, der alle anbellt, die nicht aus dem Quartier stammten. Das sei doch vernünftig, fand der Schwiegervater.

Auf der Heimfahrt regnete es hektisch. Walter hätte gerne etwas gesagt, er hatte es sich sogar zurechtgelegt, es lag bereit, irgendwo zwischen Olten und Aarburg, doch dann kam die Ausfahrt. Wegen dem Regen sah man sie erst spät. So blieb der Satz auf der Autobahn, wo er vermutlich heute noch liegt.

Doris und ihre Mutter telefonierten am Abend. Sie war krank und hatte es niemandem gesagt. Walter hörte es durch die Wand, er hörte es durchaus, und er stellte den Fernseher eine Spur lauter.`,
    mustCatch: [
      { typ: 'stil', needle: 'Walter gestand der Suppe eine gewisse Schärfe.' },
      { typ: 'tempuswechsel', needle: 'der alle anbellt, die nicht aus dem Quartier stammten' },
      { typ: 'grammatik', needle: 'Wegen dem Regen' },
      { typ: 'stil', needle: 'Sie war krank und hatte es niemandem gesagt.' },
    ],
    cleanSpans: [
      'Der Sommer 1991 war ein tatenloser, und tatenlos schnellte er an Walter vorbei.',
      'was seine Frau Doris durchaus bemerkte, die aber schwieg, weil Schweigen günstiger war als ein neuer Zaun',
      'Er fand Gefallen. Er fand eigentlich an allem Gefallen, was ihm nicht widersprach.',
      'Man tätigte Einkäufe, man erledigte Geburtstage, man führte Gespräche über die Heizung.',
      'Doris hatte sich eingerichtet in dieser Verwaltung, sie war die bessere Beamtin von beiden, Walter lediglich der Antragsteller, der schliesslich immer am falschen Schalter stand.',
      'was Walter stets erschöpfte, noch bevor man losfuhr, weil bereits das Packen eine Prüfung war, die er nicht bestand, und die Fahrt eine Prüfung, die Doris nicht bestand, weil sie auf dem Beifahrersitz mitbremste',
      'Er war enttäuscht von Walter, seit elf Jahren und ohne Pause.',
      'Beim Essen wurde geschwiegen, dann wurde gegessen, dann wurde wieder geschwiegen.',
      'Auf der Heimfahrt regnete es hektisch.',
      'doch dann kam die Ausfahrt',
      'er hörte es durchaus, und er stellte den Fernseher eine Spur lauter',
    ],
  },

  {
    // Ohne Stilprofil und Buchangaben: der Schutz muss auch am Text selbst greifen.
    id: 'schutz-ohne-profil',
    kontext: { erzaehlperspektive: 'Ich-Erzähler', erzaehlzeit: 'Präteritum' },
    text: `Mein Grossvater besass genau zwei Meinungen, und beide waren vom Wetter. Er trug sie abwechselnd, wie andere Leute ihre Hüte, und war damit, soviel ich weiss, glücklicher als wir alle zusammen, die wir mit unseren Meinungen ja ständig irgendwohin mussten.

Sonntags sass er auf der Bank vor dem Haus und liess die Zeit an sich vorbeischnellen. Er grüsste nicht. Er wurde gegrüsst, das genügte ihm vollauf, und wer ihn nicht grüsste, der war für ihn gestorben, was im Dorf mit den Jahren zu einer beträchtlichen Anzahl Toter führte, die munter weiter ihre Milch holten.

Einmal, ich war vielleicht sieben, fragte ich ihn, ob er den Krieg gesehen habe. Er überlegte lange. Er habe ihn gehört, sagte er dann, gesehen habe ihn der Nachbar.

Meine Grossmutter hingegen redete. Sie redete beim Kochen, sie redete beim Beten, sie redete vermutlich auch im Schlaf, aber da war niemand mehr wach, der es hätte bezeugen können. Als sie starb, ging sie mitten im Satz. Wir warteten noch eine Weille auf das Verb.

Nach der Beerdigung standen mein Vater und sein Bruder im Garten. Er weinte. Der Grossvater sah zum Himmel hinauf, wechselte die Meinung und sagte, es komme Regen. Gestern sagte er, es werde trocken bleiben.`,
    mustCatch: [
      { typ: 'rechtschreibung', needle: 'eine Weille' },
      { typ: 'stil', needle: 'Er weinte.' },
    ],
    cleanSpans: [
      'Mein Grossvater besass genau zwei Meinungen, und beide waren vom Wetter.',
      'die wir mit unseren Meinungen ja ständig irgendwohin mussten',
      'liess die Zeit an sich vorbeischnellen',
      'Er grüsste nicht. Er wurde gegrüsst, das genügte ihm vollauf, und wer ihn nicht grüsste, der war für ihn gestorben, was im Dorf mit den Jahren zu einer beträchtlichen Anzahl Toter führte, die munter weiter ihre Milch holten.',
      'Er habe ihn gehört, sagte er dann, gesehen habe ihn der Nachbar.',
      'Sie redete beim Kochen, sie redete beim Beten, sie redete vermutlich auch im Schlaf',
      'Als sie starb, ging sie mitten im Satz.',
    ],
  },
];
