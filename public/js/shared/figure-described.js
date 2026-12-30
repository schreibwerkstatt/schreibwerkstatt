// Figuren ohne Eigennamen: «Kellnerin im Rumpel», «Retos Vater», «Taffe Dame». Ihr Name
// ist eine Umschreibung der Analyse, die so nicht im Text steht. In Teile zerlegt nennte
// jedes «Rumpel», «Vater» oder «Olten» des Buchs die Figur. Eine Regel für den Server
// (lib/figure-name-patterns.js) und die Figuren-Verlinkung des Notebook-Editors
// (editor/notebook/entities.js).
//
// Die Analyse sagt es selbst (figures.namenlos: 1/0). Die Ableitung aus dem Namen gilt
// nur, wo die Angabe fehlt (NULL): im Katalog angelegte und ältere Figuren.

// Verhältniswörter, die in einer Umschreibung stehen, in einem Namen nicht. Nur klein
// geschrieben: «In der Au» und «Zum Stein» sind Nachnamen.
const LINKS = new Set(['im', 'am', 'in', 'an', 'aus', 'vom', 'beim', 'bei', 'mit', 'auf', 'ohne', 'des', 'eines', 'einer', 'hinter', 'neben', '&',
  'at', 'of', 'with', 'from']);
// «von»/«der» stehen auch in Namen («Hans von Arx», «Karl der Grosse»): nur nach einer Rolle.
const ROLE_LINKS = new Set(['von', 'der']);
const ARTICLES = new Set(['der', 'die', 'das', 'ein', 'eine', 'the', 'a', 'an']);

// Rollen, auch als letzter Teil einer Zusammensetzung («Klassenlehrerin», «Doktorvater»).
const ROLES = `mutter schwester tochter sohn tante onkel cousin cousine neffe nichte enkelin
  schwägerin gatte gattin ehefrau ehemann freundin geliebte geliebter liebhaber liebhaberin partnerin kollege kollegin
  nachbarin bekannte bekannter bekanntschaft mitbewohner mitbewohnerin mitstreiter mitstreiterin mitreisender besitzer
  besitzerin lehrerin lehrperson schülerin rektor rektorin direktorin professorin chefin leiterin mitarbeiter
  mitarbeiterin angestellter angestellte arbeiter arbeiterin beamter beamtin ärztin psychiater psychiaterin psychologe
  psychologin therapeut therapeutin polizist polizistin fahrerin kellnerin barmann barfrau barkeeper
  verkäufer verkäuferin kassiererin sekretärin bademeister hausmeister vermieter vermieterin präsident präsidentin
  regierungsrat mäzenin sozialarbeiter sozialarbeiterin betreuer betreuerin prostituierte türsteher passant passantin
  dealer junkie teenager mädchen jungs dame`.split(/\s+/);
// Kurz oder auch Nachname («Thomas Mann», «Anna Freund»): nur als ganzes Wort, und am
// Ende eines Namens nur nach einem Genitiv oder Eigenschaftswort.
const SURNAME_ROLES = new Set(['mann', 'frau', 'herr', 'junge', 'kind', 'freund', 'gast', 'lehrer', 'chef', 'arzt', 'leiter', 'partner',
  'nachbar', 'vater', 'bruder', 'schwager', 'enkel', 'fahrer', 'pfarrer', 'wirt', 'wirtin', 'koch', 'bauer', 'richter', 'knabe', 'kellner', 'schüler', 'clown', 'dj', 'deutscher', 'schweizer',
  'mother', 'father', 'brother', 'sister', 'son', 'daughter', 'friend', 'boss', 'wife', 'husband', 'boyfriend', 'girlfriend']);
const SURNAME_ROLE_TAILS = ['vater', 'bruder', 'schwager', 'enkel', 'fahrer', 'lehrer', 'chef', 'arzt', 'leiter', 'kellner', 'schüler'];
// Anreden in der Familie: viele Kinder sagen «Mami», jedes meint eine andere.
const FAMILY = new Set(['mama', 'mami', 'mutti', 'mum', 'mom', 'mummy', 'mommy', 'papa', 'papi', 'vati', 'dad', 'daddy', 'oma', 'omi', 'opa',
  'opi', 'grosi', 'grosspapi', 'grossmami', 'nonna', 'nonno', 'schatz', 'brudi']);
const ADJECTIVE = /^(?:mein|dein|sein|ihr|unser|verstorben|tot|leiblich|streng|ehemalig|betrunken|alt|ält|jung|jüng|klein|gross|groß|fremd|unbekannt|schlank|dick|blond|braunhaarig|rothaarig|spanisch|taff)\p{Ll}*(?:e|er|es|en)$|^(?:mein|dein|sein|ihr|unser|my|your|his|her|our)$/iu;
// Vornamen auf -s: «Thomas Mann» ist kein Genitiv, «Claudias Mann» schon.
const S_NAMES = new Set(['thomas', 'klaus', 'hans', 'markus', 'andreas', 'lukas', 'niklas', 'jonas', 'tobias', 'matthias', 'mathias', 'elias',
  'jens', 'nils', 'niels', 'lars', 'chris', 'dennis', 'urs', 'marcus', 'nicolas', 'julius', 'marius', 'linus', 'silas', 'james', 'charles',
  'lucas', 'ines', 'carlos', 'marcos', 'denis', 'luis', 'jules', 'yves', 'gilles', 'andres', 'joris', 'hannes', 'jannis', 'yannis', 'janis',
  'marlies', 'annelies', 'dolores', 'mercedes', 'phyllis', 'alexis', 'cornelius', 'titus', 'pius', 'nicholas', 'nikolaus', 'mats', 'moses',
  'agnes', 'doris', 'iris', 'johannes', 'boris', 'louis', 'francis', 'alois', 'claus', 'magnus', 'justus',
  'mathis', 'matthis', 'darius', 'loris', 'elvis', 'andrés', 'curtis', 'travis', 'otis', 'morris', 'lewis', 'ellis', 'rasmus', 'cornelis',
  'enis', 'denys', 'thaddäus', 'aurelius', 'fabius', 'anaïs', 'anais', 'paris', 'nikos', 'kostas', 'jules', 'hermes', 'zacharias', 'tamás']);

const _low = (t) => t.toLowerCase().replace(/[.,]$/, '');
const _isGenitive = (t) => /['’]$/.test(t) || (/^\p{Lu}.*s$/u.test(t) && t.length > 3 && !S_NAMES.has(t.toLowerCase()));

function _isRole(token) {
  const t = _low(token).split('-').pop();
  if (SURNAME_ROLES.has(t)) return true;
  return ROLES.some(r => t === r || (r.length >= 5 && t.length > r.length && t.endsWith(r)))
    || SURNAME_ROLE_TAILS.some(r => t.length > r.length + 2 && t.endsWith(r));
}

/** Rolle oder Familienanrede statt Name: «Kellnerin», «Mami», «der Älteste». Als Rufname
 *  taugt das nur im Umfeld der Figur: anderswo ist eine andere gemeint. */
export function isRoleName(name) {
  const tokens = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!tokens.length || tokens.length > 3) return false;
  const last = tokens[tokens.length - 1];
  if (tokens.length > 1 && ARTICLES.has(tokens[0].toLowerCase())) return true;
  if (tokens.length > 1) return isDescribedName(name);
  return FAMILY.has(_low(last)) || _isRole(last);
}

/** Ist der Name eine Umschreibung statt eines Eigennamens? «Kellnerin im Rumpel» ja,
 *  «Hans von Arx», «Thomas Mann» und ein einzelnes Wort nein. */
export function isDescribedName(name) {
  // Der Zusatz in Klammern unterscheidet Namensvettern, er macht den Namen nicht zur Umschreibung.
  let tokens = String(name || '').replace(/\s*\([^)]*\)\s*$/, '').trim().split(/\s+/).filter(Boolean);
  if (tokens.length > 1 && ARTICLES.has(tokens[0].toLowerCase())) tokens = tokens.slice(1);
  if (tokens.length < 2) return false;
  const first = tokens[0];
  // Was vor dem Verhältniswort steht, entscheidet: «Kellnerin im Rumpel» ist eine
  // Umschreibung, «Sandra aus Basel» und «Anna & Tom» nennen einen Namen.
  const link = tokens.findIndex((t, i) => i > 0 && (LINKS.has(t) || t === 'Herrn'));
  if (link === 1) return _isRole(first) || FAMILY.has(_low(first)) || ADJECTIVE.test(first);
  if (link > 1) return isDescribedName(tokens.slice(0, link).join(' '));
  if (_isRole(first) && ROLE_LINKS.has(tokens[1])) return true;
  const last = tokens[tokens.length - 1];
  if (!_isRole(last)) return false;
  const t = _low(last).split('-').pop();
  if (!SURNAME_ROLES.has(t)) return true;
  return tokens.slice(0, -1).some(x => _isGenitive(x) || ADJECTIVE.test(x));
}

/** Figur ohne Eigennamen: die Angabe der Analyse, sonst die Ableitung aus dem Namen. */
export function isDescribedFigure(figure) {
  const n = figure?.namenlos;
  if (n === 1 || n === true) return true;
  if (n === 0 || n === false) return false;
  return isDescribedName(figure?.name);
}

/** Taugt der Rufname einer umschriebenen Figur im Fliesstext? Sagt die Analyse selbst «ohne
 *  Eigennamen» (namenlos=1), nie. Sonst schon, wenn er ein Name ist und keine Rolle: der
 *  Autor hat «Rosa» bei «Kellnerin im Rumpel» eingetragen. */
export function isRealRufname(rufname, namenlos) {
  return !(namenlos === 1 || namenlos === true) && !!String(rufname || '').trim() && !isRoleName(rufname);
}
