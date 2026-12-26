// Das eine Original für Browser und Server: lib/style-lang.js lädt diese Datei
// per require(), die Live-Stilmarkierungen des Notebook-Editors importieren sie.
//
// Sprachabhängige Teile der Stil-Metriken (lib/page-index.js#computeStyleStats,
// #computePronounsAndDialog): Füllwörter, Adverb-Heuristik, Passiv-Erkennung,
// Silbenzählung + Flesch-Formel und Pronomen-Gruppen. Je Buchsprache ein Profil;
// `styleProfile(language)` wählt es ('en' → Englisch, alles andere → Deutsch).
//
// Die Gruppen-SCHLÜSSEL der Pronomen sind sprachunabhängig (ich, du, er, sie_sg,
// wir, ihr_pl, man): Ich-Anteil (lib/stil-heatmap.js) und Pronomen-Werkzeug der
// agentischen Chats (routes/jobs/chat-tools/tools-figures.js) lesen dieselben
// Schlüssel, egal in welcher Sprache das Buch geschrieben ist.
//
// Änderung an einer Liste oder Regel ⇒ METRICS_VERSION in lib/page-index.js erhöhen.

// ── Deutsch ──────────────────────────────────────────────────────────────────

// Pronomen-Gruppen: jede Gruppe ist eine Liste regulärer Wortformen.
// Der Index speichert pro Schlüssel (Gruppe) getrennt `narr` und `dlg`.
const PRONOUN_GROUPS_DE = {
  ich:     ['ich', 'mich', 'mir', 'mein', 'meine', 'meiner', 'meines', 'meinem', 'meinen'],
  du:      ['du', 'dich', 'dir', 'dein', 'deine', 'deiner', 'deines', 'deinem', 'deinen'],
  er:      ['er', 'ihn', 'ihm', 'sein', 'seine', 'seiner', 'seines', 'seinem', 'seinen'],
  sie_sg:  ['sie', 'ihr', 'ihre', 'ihrer', 'ihres', 'ihrem', 'ihren'],
  wir:     ['wir', 'uns', 'unser', 'unsere', 'unserer', 'unseres', 'unserem', 'unseren'],
  ihr_pl:  ['ihr', 'euch', 'euer', 'eure', 'eurer', 'eures', 'eurem', 'euren'],
  man:     ['man'],
};

// Kuratierte Füllwörter-Liste DE. Heuristisch: viele sind im Dialog legitim,
// im erzählenden Text aber oft tilgbar. Die Metrik zählt Vorkommen absolut;
// UI zeigt Dichte pro 1000 Wörter und macht sie vergleichbar (nicht absolut «schlecht»).
const FILLER_WORDS_DE = new Set([
  'eigentlich', 'halt', 'einfach', 'irgendwie', 'irgendwo', 'irgendwas', 'irgendwer',
  'quasi', 'sozusagen', 'praktisch', 'buchstäblich', 'regelrecht', 'schlichtweg',
  'gewissermaßen', 'gewissermassen', 'schließlich', 'schliesslich', 'letztendlich',
  'wirklich', 'sehr', 'total', 'ganz', 'ziemlich', 'eher', 'wohl', 'etwa',
  'vielleicht', 'bestimmt', 'natürlich', 'offensichtlich', 'offenbar', 'eventuell',
  'tatsächlich', 'durchaus', 'ohnehin', 'sowieso', 'anscheinend', 'vermutlich',
]);

// Adverbien: nur Verstärker, Abschwächer und Art und Weise — das, was ein
// Lektorat streichen oder durch ein genaueres Verb ersetzen würde. Orts-, Zeit-
// und Häufigkeitsadverbien (hier, dort, damals, immer, nie, jemals) tragen
// Handlung und sind kein Stilbefund; deshalb auch keine Suffixe -mals/-wärts.
const ADVERB_WORDS_DE = new Set([
  'sehr', 'wirklich', 'tatsächlich', 'kaum', 'fast', 'beinahe', 'ungefähr', 'etwa',
  'plötzlich', 'langsam', 'schnell', 'allmählich',
  'ziemlich', 'durchaus', 'völlig', 'gänzlich', 'nahezu', 'überwiegend', 'vorwiegend',
]);

// «schliesslich» ist nur modal ein Füllwort («er hatte schliesslich keine Zeit»);
// zeitlich («Schliesslich begann er», «antwortete er schliesslich.», «benutzt
// und schliesslich verschmutzt») erzählt es Handlung. Erkannt an der Stellung:
// Satzanfang, vor einem Satzzeichen oder nach und/oder.
const _TEMPORAL_FILLERS_DE = new Set(['schliesslich', 'schließlich']);
// Zwischen Satzende und Wort: Leerraum (ohne Zeilenumbruch = Blockgrenze), Anführungszeichen, Strich.
const _OPENER_GAP = /[^\S\n]|[«»„“”"'‹›–—-]/u;
const _CLAUSE_END_AFTER = /^[\s«»„“”"'‹›]*(?:[.,;:!?()–—]|$)/u;
const _CONJ_BEFORE = /(?<![\p{L}\p{N}])(?:und|oder)\s+$/iu;

function _atSentenceStart(text, start) {
  let i = start - 1;
  while (i >= 0 && _OPENER_GAP.test(text[i])) i--;
  return i < 0 || '.!?:\n'.includes(text[i]);
}

function _isTemporalUse(text, start, end) {
  return _atSentenceStart(text, start)
    || _CLAUSE_END_AFTER.test(text.slice(end, end + 4))
    || _CONJ_BEFORE.test(text.slice(Math.max(0, start - 8), start));
}

/** Füllwort an dieser Stelle? `w` = Wort-Schlüssel (styleWordKey), `start`/`end`
 *  = Offsets in `text`. Eine Regel für Stil-Heatmap und Stilmarkierungen. */
function _isFillerDe(w, text, start, end) {
  if (!FILLER_WORDS_DE.has(w)) return false;
  // «Der nächste Halt», «Halt dich fest!»: gross geschrieben nie die Partikel.
  if (w === 'halt' && text[start] === 'H') return false;
  return !(_TEMPORAL_FILLERS_DE.has(w) && _isTemporalUse(text, start, end));
}

/** Adverb? `word` = Wort-Schlüssel (klein), `raw` = Schreibweise im Text.
 *  Suffix -weise/-halber: das Wort allein ist Nomen/Adjektiv («auf diese Weise»,
 *  «der weise Mann», «ein halber Apfel»), gross geschrieben ein Kompositum-Nomen
 *  («Schreibweise», «Lebensweise»). Gross am Satzanfang zählen nur die eindeutigen
 *  Satzadverbien auf -erweise («Glücklicherweise») und -halber
 *  («Sicherheitshalber»). */
function _isAdverbDe(word, raw = word) {
  const w = word.toLowerCase();
  if (ADVERB_WORDS_DE.has(w)) return true;
  // Typische Adverbial-Suffixe. Mindestlänge 5 verhindert Überzählen von kurzen Wörtern.
  if (w.length < 5) return false;
  const lower = /^\p{Ll}/u.test(raw);
  if (w.length > 5 && w.endsWith('weise')) return lower || w.endsWith('erweise');
  if (w.length > 6 && w.endsWith('halber')) return true;
  return false;
}

// Deutsches Vorgangspassiv: Form von «werden» + Partizip II im selben Teilsatz.
// Ohne Partizip ist «werden» Kopula («wurde immer müder», «es wurde Neujahr»)
// oder Futur («wird kommen») und zählt nicht.
const _PASSIVE_RE_DE = /(?<![A-Za-zÄÖÜäöüß])(wurde|wurden|wurdest|wurdet|wird|wirst|werde|werden|werdest|werdet|worden|ward|würde|würden|würdest|würdet)(?![A-Za-zÄÖÜäöüß])/gi;
const _PAST_AUX_DE = /^(?:wurde|wurden|wurdest|wurdet|worden|ward)$/i;
// Teilsatzgrenzen: Satzzeichen, Anführungszeichen, Gedankenstrich, Blockende.
const _CLAUSE_BREAK_DE = /[,;:.!?«»„“”"–—()\n]/;
// Nebenordnende Konjunktionen beenden den Teilsatz auch ohne Komma («Sie wurde
// wütend und hat ihn geschlagen»). Direkt hinter der werden-Form sind
// aber/doch/denn Abtönung («Es wurde doch entschieden») und trennen nicht.
const _COORD_DE = new Set(['und', 'oder', 'aber', 'sondern', 'denn', 'doch']);
// Partizip direkt vor sein/haben: Futur II / Konjunktiv Perfekt im Aktiv
// («wird es gewesen sein», «werden es vergessen haben»), kein Passiv.
const _PERF_AUX_INF_DE = new Set(['sein', 'haben']);
// Partizip-Suche: zwei Wörter vor der werden-Form (Verbletztsatz: «benutzt
// wurde»), bis zwölf danach (Satzklammer: «wurde im Sommer … renoviert»).
const _PART_BEFORE = 2;
const _PART_AFTER = 12;
// Infinitive mit ge-Anlaut — sonst sähe Futur «wird gehen» wie ein Partizip aus.
const _GE_INFINITIVES_DE = new Set([
  'gehen', 'geben', 'gelten', 'gewinnen', 'genießen', 'geniessen', 'geschehen',
  'gelingen', 'gestehen', 'gehören', 'gebrauchen', 'gewähren', 'gefallen', 'gedenken',
  'geraten', 'genesen', 'gehorchen', 'gewöhnen', 'genügen', 'gelangen', 'gestalten',
  'gefährden', 'gebären', 'gedeihen', 'gebieten', 'geloben',
]);
const _SEP_PREFIX_DE = '(?:ab|an|auf|aus|bei|dar|durch|ein|fest|fort|frei|her|herab|heran|herauf|heraus|herbei|herein|herum|herunter|hervor|hin|hinab|hinauf|hinaus|hinein|hinunter|hoch|los|mit|nach|nieder|statt|teil|um|vor|voran|voraus|vorbei|weg|weiter|wieder|zu|zurecht|zurück|zusammen)';
const _PART_SEP_GE_DE = new RegExp(`^${_SEP_PREFIX_DE}ge\\p{L}{2,}(?:t|en)$`, 'u');
const _PART_INSEP_DE = /^(?:be|emp|ent|er|ge|miss|ver|zer)\p{L}{2,}t$/u;
// Adjektive in Partizip-Gestalt nach Kopula «werden» («wurde ernst»).
const _PART_LOOKALIKE_DE = new Set([
  'ernst', 'bereit', 'berühmt', 'verrückt', 'beliebt', 'bewusst', 'gerecht', 'getrost',
  'gewiss', 'gesamt', 'erwachsen', 'verlegen', 'verschieden', 'verwandt', 'gescheit',
  'bekannt', 'gewesen', 'erneut',
]);
// Vor einem gebeugten Adjektiv: «den gesamten Tag», «in gewissen Aufgaben».
const _DETERMINER_DE = /^(?:d(?:er|ie|as|en|em|es)|(?:k?ein|mein|dein|sein|ihr|unser|eur)(?:e[nmrs]?)?|(?:dies|jen|jed|all|welch|manch)e[nmrs]?|[ia]m|vom|zu[mr]|beim|ins|ans|in|an|auf|aus|bei|mit|nach|seit|von|zu|vor|über|unter|hinter|neben|zwischen|für|gegen|ohne|um|durch)$/;

/** Partizip II (Heuristik, kleingeschrieben): ge-…-t/-en, abtrennbares Präfix +
 *  ge (losgetreten), untrennbares Präfix + -t (erinnert, benutzt), -iert.
 *  Starke Partizipien mit untrennbarem Präfix (verloren) zählen nur hinter
 *  Präteritum/Perfekt (wurde, wurdest, worden, ward …) — nach «wird/würde» sind sie vom Infinitiv
 *  (verlieren, vergessen) nicht zu trennen. */
function _isParticipleDe(raw, pastAux) {
  if (!/^[a-zäöüß]/.test(raw)) return false;
  const w = raw.toLowerCase();
  if (w.length < 5 || _PART_LOOKALIKE_DE.has(w)) return false;
  if (w.endsWith('iert')) return true;
  if (/^ge\p{L}{2,}(?:t|en)$/u.test(w)) return !_GE_INFINITIVES_DE.has(w);
  if (_PART_SEP_GE_DE.test(w)) return true;
  if (_PART_INSEP_DE.test(w)) return true;
  if (pastAux && /^(?:be|emp|ent|er|miss|ver|zer)\p{L}{3,}en$/u.test(w)) return true;
  return false;
}

function _clauseWords(s) {
  return s.match(/\p{L}+/gu) || [];
}

/** Kein Partizip an dieser Stelle, obwohl die Form passt: «bestimmt» mitten im
 *  Teilsatz ist Adverb («wird bestimmt regnen»), am Ende Partizip («wird vom
 *  Zufall bestimmt»); -en zwischen Artikel/Präposition und Nomen ist ein
 *  gebeugtes Adjektiv («meinen gesamten Lebenslauf»). */
function _isParticipleUseDe(words, i, pastAux) {
  const w = words[i], next = words[i + 1];
  if (_PERF_AUX_INF_DE.has(next)) return false;
  if (w === 'bestimmt' && !pastAux && next) return false;
  return !(w.endsWith('en') && next && /^\p{Lu}/u.test(next) && _DETERMINER_DE.test((words[i - 1] || '').toLowerCase()));
}

/** Partizip II unter `words` im Bereich [from, to)? Nachbarn zählen über den
 *  Bereich hinaus. */
function _hasParticipleDe(words, pastAux, from, to) {
  return words.some((w, i) => i >= from && i < to && _isParticipleDe(w, pastAux) && _isParticipleUseDe(words, i, pastAux));
}

/** Passiv-Treffer als [{ index, end, token }] in Textreihenfolge (`end` = Ende
 *  der werden-Form). */
function _findPassivesDe(text) {
  const out = [];
  _PASSIVE_RE_DE.lastIndex = 0;
  let pm;
  while ((pm = _PASSIVE_RE_DE.exec(text)) !== null) {
    const aux = pm[1];
    const pastAux = _PAST_AUX_DE.test(aux);
    const end = pm.index + aux.length;
    // Passiv im Futur II («wird gebaut worden sein») ist EIN Vorgang: «worden»
    // im selben Teilsatz wie der vorige Treffer zählt nicht zweimal.
    const prevHit = out[out.length - 1];
    if (/^worden$/i.test(aux) && prevHit && !_CLAUSE_BREAK_DE.test(text.slice(prevHit.end, pm.index))) continue;
    let before = _clauseWords(text.slice(Math.max(0, pm.index - 80), pm.index).split(_CLAUSE_BREAK_DE).pop());
    let after = _clauseWords(text.slice(end, end + 160).split(_CLAUSE_BREAK_DE)[0]);
    const lastCoord = before.findLastIndex(w => _COORD_DE.has(w));
    if (lastCoord >= 0) before = before.slice(lastCoord + 1);
    const firstCoord = after.findIndex((w, i) => i > 0 && _COORD_DE.has(w));
    if (firstCoord >= 0) after = after.slice(0, firstCoord);
    if (_hasParticipleDe(before, pastAux, before.length - _PART_BEFORE, before.length) || _hasParticipleDe(after, pastAux, 0, _PART_AFTER)) {
      out.push({ index: pm.index, end, token: aux });
    }
  }
  return out;
}

// Endungs-Silben die oft falsch gezählt werden — stumme -e am Wortende bei einigen Mustern.
// Pragmatisch ignoriert; Amstad-Flesch reagiert vor allem auf langer Wörter/langer Sätze.
function _countSyllablesDe(word) {
  const w = word.toLowerCase().replace(/[^a-zäöüß]/g, '');
  if (w.length === 0) return 0;
  if (w.length <= 2) return 1;
  const groups = w.match(/[aeiouäöüy]+/g);
  return groups ? groups.length : 1;
}

// Flesch (Amstad, deutsche Adaption): 180 - ASL - 58.5·ASW.
// ASL = Wörter/Sätze, ASW = Silben/Wörter. Höher = leichter.
function _fleschDe(asl, asw) {
  return 180 - asl - (58.5 * asw);
}

// ── Englisch ─────────────────────────────────────────────────────────────────

// Dieselben Gruppen-Schlüssel wie Deutsch. `they` steht wie das deutsche „sie"
// (Plural) in `sie_sg`: die 3. Person umfasst in beiden Sprachen Singular und
// Plural, so wie die 1. Person `ich` + `wir` umfasst. `you` ist Singular und
// Plural zugleich und zählt als `du`; nur `yourselves` ist eindeutig `ihr_pl`.
// „one" ist fast immer das Zahlwort, darum nur `oneself` in `man`.
const PRONOUN_GROUPS_EN = {
  ich:     ['i', 'me', 'my', 'mine', 'myself'],
  du:      ['you', 'your', 'yours', 'yourself'],
  er:      ['he', 'him', 'his', 'himself'],
  sie_sg:  ['she', 'her', 'hers', 'herself', 'they', 'them', 'their', 'theirs', 'themselves', 'themself'],
  wir:     ['we', 'us', 'our', 'ours', 'ourselves'],
  ihr_pl:  ['yourselves'],
  man:     ['oneself'],
};

// Füllwörter EN, gleicher Zuschnitt wie DE: Abtönung, Verstärker, Relativierer,
// Einschätzungs-Adverbien. Mehrwortfügungen („kind of", „sort of") zählt der
// Wort-Scan nicht.
const FILLER_WORDS_EN = new Set([
  'just', 'really', 'very', 'actually', 'basically', 'somehow', 'quite', 'rather',
  'simply', 'literally', 'totally', 'completely', 'absolutely', 'definitely',
  'certainly', 'probably', 'perhaps', 'maybe', 'apparently', 'obviously', 'seemingly',
  'essentially', 'practically', 'virtually', 'truly', 'utterly', 'somewhat', 'fairly',
  'merely', 'indeed', 'anyway', 'anyhow', 'naturally', 'presumably', 'possibly',
  'ultimately', 'downright', 'honestly', 'seriously',
]);

// Adverbien ohne -ly (Gegenstück zu ADVERB_WORDS_DE: nur Grad und Abschwächung;
// Ort, Zeit und Häufigkeit sind kein Stilbefund).
const ADVERB_WORDS_EN = new Set([
  'very', 'almost', 'quite', 'rather', 'somewhat', 'perhaps', 'maybe',
  'altogether', 'anyway',
]);

// Wörter auf -ly, die keine Adverbien sind (Adjektive, Nomen, Verben, Namen) —
// oder als Adjektiv häufiger als als Adverb (early, daily, likely).
const EN_LY_NON_ADVERBS = new Set([
  'only', 'early', 'daily', 'weekly', 'monthly', 'yearly', 'hourly', 'nightly', 'likely',
  'unlikely', 'family', 'reply', 'apply', 'supply', 'comply', 'imply', 'multiply', 'rely',
  'ally', 'belly', 'bully', 'gully', 'jelly', 'rally', 'tally', 'dally', 'sully', 'folly',
  'holly', 'jolly', 'lolly', 'dolly', 'golly', 'assembly', 'anomaly', 'monopoly', 'homily',
  'melancholy', 'butterfly', 'dragonfly', 'firefly', 'housefly', 'holy', 'ugly', 'lonely',
  'lovely', 'lively', 'friendly', 'unfriendly', 'silly', 'chilly', 'hilly', 'curly',
  'burly', 'surly', 'elderly', 'costly', 'deadly', 'manly', 'womanly', 'motherly',
  'fatherly', 'brotherly', 'sisterly', 'cowardly', 'scholarly', 'orderly', 'disorderly',
  'worldly', 'heavenly', 'ghostly', 'ghastly', 'beastly', 'priestly', 'stately', 'comely',
  'homely', 'unseemly', 'unruly', 'lowly', 'timely', 'untimely', 'leisurely', 'shapely',
  'sickly', 'prickly', 'wrinkly', 'bubbly', 'wobbly', 'cuddly', 'gnarly', 'pearly',
  'grizzly', 'measly', 'steely', 'woolly', 'wooly', 'frilly', 'kindly', 'gangly',
  'portly', 'courtly', 'saintly', 'princely', 'queenly', 'kingly', 'godly', 'ungodly',
  'italy', 'july', 'emily', 'lily', 'kelly', 'sally', 'molly', 'polly', 'billy', 'shelly',
  'beverly', 'wally',
]);

function _isAdverbEn(word) {
  const w = word.toLowerCase();
  if (ADVERB_WORDS_EN.has(w)) return true;
  // -ly ist das produktive Adverb-Suffix; Mindestlänge 5 lässt „fly", „only" & Co. aus.
  if (w.length < 5) return false;
  if (w.endsWith('ly')) return !EN_LY_NON_ADVERBS.has(w);
  // Gegenstück zu DE -weise: otherwise, likewise, clockwise (nicht „wise", „unwise").
  if (w.length >= 7 && w.endsWith('wise')) return true;
  return false;
}

// Englisches Passiv: Form von „be" oder „get" + Partizip II, dazwischen höchstens
// zwei Gradwörter oder -ly-Adverbien („was never told", „were quickly taken").
// Partizip = regelmässig auf -ed oder aus der Liste unregelmässiger Formen.
// Wie DE nur mit Partizip; Zustandsadjektive
// auf -ed („was tired", „is interested") und -ed-Wörter, die kein Partizip sind
// („was naked"), zählen nicht.
const _EN_AUX = 'am|is|are|was|were|be|been|being|get|gets|got|gotten|getting';
const _EN_MID = '(?:not|never|also|already|just|still|often|always|all|both|then|soon|even|only|ever|later|first|again|once|well|\\p{L}+ly)';
const _PASSIVE_RE_EN = new RegExp(
  `(?<!\\p{L})(${_EN_AUX})(?:n['’]t)?(?:\\s+${_EN_MID}){0,2}\\s+(\\p{L}+)(?!\\p{L})`,
  'giu'
);

const EN_IRREGULAR_PARTICIPLES = new Set([
  'told', 'given', 'taken', 'seen', 'known', 'shown', 'made', 'done', 'found', 'left',
  'held', 'kept', 'brought', 'bought', 'caught', 'taught', 'thought', 'sought', 'built',
  'sent', 'spent', 'lent', 'meant', 'felt', 'heard', 'said', 'paid', 'laid', 'led', 'fed',
  'bred', 'met', 'won', 'lost', 'sold', 'written', 'driven', 'ridden', 'hidden', 'bitten',
  'beaten', 'eaten', 'forgotten', 'forgiven', 'frozen', 'chosen', 'broken', 'spoken',
  'stolen', 'woken', 'worn', 'torn', 'born', 'borne', 'sworn', 'drawn', 'grown', 'thrown',
  'blown', 'flown', 'sewn', 'sown', 'shaken', 'begun', 'sung', 'rung', 'sunk', 'struck',
  'stricken', 'hung', 'spun', 'shot', 'cut', 'hit', 'hurt', 'put', 'set', 'shut', 'let',
  'cast', 'bound', 'ground', 'wound', 'fought', 'understood', 'overheard', 'overtaken',
  'undertaken', 'withdrawn', 'forbidden', 'overcome', 'overthrown', 'slain', 'bent', 'lit',
  'dealt', 'burnt', 'swept', 'dug', 'split', 'spread', 'upheld', 'withheld', 'misled',
  'misunderstood', 'rebuilt', 'rewritten', 'undone', 'proven', 'woven', 'trodden',
  'forsaken', 'strewn', 'shorn', 'stung', 'flung', 'wrung', 'mown', 'hewn',
]);

// -ed-Wörter, die nach „be/get" Zustandsadjektiv oder gar kein Partizip sind.
const EN_ED_NON_PASSIVE = new Set([
  // Zustandsadjektive (Gefühl, Lage) — „I was tired" ist kein Vorgang.
  'tired', 'excited', 'interested', 'bored', 'scared', 'worried', 'surprised', 'pleased',
  'married', 'supposed', 'used', 'concerned', 'involved', 'ashamed', 'amazed', 'annoyed',
  'confused', 'convinced', 'determined', 'disappointed', 'embarrassed', 'exhausted',
  'frightened', 'terrified', 'satisfied', 'relieved', 'delighted', 'thrilled', 'shocked',
  'stunned', 'puzzled', 'horrified', 'alarmed', 'astonished', 'depressed', 'devastated',
  'disgusted', 'irritated', 'overwhelmed', 'startled', 'bewildered', 'fascinated',
  'intrigued', 'tempted', 'inclined', 'entitled', 'agitated', 'acquainted', 'related',
  'experienced', 'qualified', 'talented', 'gifted', 'renowned', 'reserved', 'tangled',
  // Kein Partizip, endet nur auf -ed.
  'naked', 'wicked', 'sacred', 'beloved', 'crooked', 'rugged', 'jagged', 'ragged',
  'wretched', 'hundred', 'kindred', 'indeed', 'speed', 'steed', 'greed', 'breed', 'bleed',
  'creed', 'tweed', 'need', 'feed', 'seed', 'weed', 'deed', 'heed', 'reed', 'shed', 'sled',
  'bed', 'red', 'wed', 'sped', 'fled',
]);

/** Partizip II? Nur kleingeschrieben — «That was Fred.» ist ein Name. */
function _isParticipleEn(word) {
  if (!/^\p{Ll}/u.test(word)) return false;
  const w = word.toLowerCase();
  if (EN_IRREGULAR_PARTICIPLES.has(w)) return true;
  if (EN_ED_NON_PASSIVE.has(w)) return false;
  return w.length >= 4 && w.endsWith('ed');
}

/** Passiv-Treffer als [{ index, end, token }] — Token = Hilfsverb + Partizip
 *  („was taken"), damit der Drilldown gleiche Konstruktionen gruppiert; `end` =
 *  Ende des Partizips. */
function _findPassivesEn(text) {
  const out = [];
  _PASSIVE_RE_EN.lastIndex = 0;
  let m;
  while ((m = _PASSIVE_RE_EN.exec(text)) !== null) {
    if (_isParticipleEn(m[2])) {
      // Partizip-Gruppe steht am Ende des Treffers (kein indexOf: «completely let»).
      out.push({ index: m.index, end: m.index + m[0].length, token: `${m[1]} ${m[2]}` });
    } else {
      // Kein Partizip: hinter dem Hilfsverb weitersuchen, sonst ginge
      // „was being told" verloren (being wäre als Partizip-Kandidat verbraucht).
      _PASSIVE_RE_EN.lastIndex = m.index + m[1].length;
    }
  }
  return out;
}

// Silbenzählung EN: Vokalgruppen, vorher stumme Endungen ab — -e (make, aber
// nicht -le: table), -es (makes, aber nicht boxes/horses), -ed (walked, aber nicht
// wanted/ended). Führendes y ist Konsonant (yellow).
function _countSyllablesEn(word) {
  let w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (w.length === 0) return 0;
  if (w.length <= 3) return 1;
  w = w
    .replace(/([^aeiouyslxzcgh])es$/, '$1')
    .replace(/([^aeioutd])ed$/, '$1')
    .replace(/([^laeiouy])e$/, '$1')
    .replace(/^y/, '');
  const groups = w.match(/[aeiouy]+/g);
  return groups ? groups.length : 1;
}

// Flesch Reading Ease (Flesch 1948): 206.835 − 1.015·ASL − 84.6·ASW. Höher = leichter.
function _fleschEn(asl, asw) {
  return 206.835 - (1.015 * asl) - (84.6 * asw);
}

// ── Profile ──────────────────────────────────────────────────────────────────

// Flache Liste aller Wortformen → Gruppe, zur schnellen Zuordnung beim Scan.
function _wordToGroup(groups) {
  const m = new Map();
  for (const [grp, words] of Object.entries(groups)) {
    for (const w of words) {
      // sie/ihr sind mehrdeutig (sie_sg/sie_pl, ihr_sg/ihr_pl). Wir klassifizieren
      // sie bewusst als `sie_sg` bzw. `ihr_pl` — Disambiguierung pro Kontext wäre
      // unzuverlässig. Die Fragen „Ich-Erzähler", „Du-Erzähler" sind robust,
      // Er-/Sie-Fragen muss der Agent mit dem Hinweis auf diese Mehrdeutigkeit beantworten.
      if (!m.has(w)) m.set(w, grp);
    }
  }
  return m;
}

const PROFILE_DE = Object.freeze({
  language: 'de',
  pronounGroups: PRONOUN_GROUPS_DE,
  wordToGroup: _wordToGroup(PRONOUN_GROUPS_DE),
  fillerWords: FILLER_WORDS_DE,
  isFiller: _isFillerDe,
  isAdverb: _isAdverbDe,
  findPassives: _findPassivesDe,
  countSyllables: _countSyllablesDe,
  flesch: _fleschDe,
});

const PROFILE_EN = Object.freeze({
  language: 'en',
  pronounGroups: PRONOUN_GROUPS_EN,
  wordToGroup: _wordToGroup(PRONOUN_GROUPS_EN),
  fillerWords: FILLER_WORDS_EN,
  isFiller: (w) => FILLER_WORDS_EN.has(w),
  isAdverb: _isAdverbEn,
  findPassives: _findPassivesEn,
  countSyllables: _countSyllablesEn,
  flesch: _fleschEn,
});

/** Sprache, in der die Stil-Metriken eines Buchs gemessen sind: 'en' oder 'de'
 *  (unbekannt/leer → Deutsch). SSoT auch für alle Stellen, die Bücher nach
 *  Messsprache gruppieren (Autorenprofil, Meine Statistik) — sonst liefe ein Buch
 *  mit exotischer Sprachangabe dort in eine eigene Gruppe, obwohl es mit dem
 *  deutschen Profil gemessen ist. */
function styleLanguage(language) {
  return language === 'en' ? 'en' : 'de';
}

/** Profil der Buchsprache; unbekannt/leer → Deutsch. */
function styleProfile(language) {
  return styleLanguage(language) === 'en' ? PROFILE_EN : PROFILE_DE;
}

export {
  styleProfile,
  styleLanguage,
  PRONOUN_GROUPS_DE,
  PRONOUN_GROUPS_EN,
  // Für Tests der Einzelregeln.
  _countSyllablesEn,
  _isAdverbEn,
  _isParticipleEn,
};
