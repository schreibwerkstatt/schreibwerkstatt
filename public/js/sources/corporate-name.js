// Koerperschaft oder Person? Ein Name aus Fliesstext (Quellen-Erkennung, PDF-
// Entwurf) oder aus einem Register (OpenLibrary) kommt als ein String. Eine
// Person wird in Vor-/Nachname zerlegt, eine Organisation bleibt `{literal}` —
// sonst steht im Verzeichnis „Statistik, B. f." statt „Bundesamt für Statistik".
//
// Bewusst eine dumme Heuristik ohne Wortlisten-Ehrgeiz: ein Organisations-Wort
// (auch als Wortende eines Kompositums: „Bundesamt", „Robert Koch-Institut")
// oder eine Rechtsform, oder mehr als vier Woerter. Im Zweifel Person — die
// Zerlegung laesst sich im Formular korrigieren, wie bisher.
//
// Pure, ohne DOM: Server ueber die Fassade lib/corporate-name.js (require()).

// Wortenden deutscher Komposita (klein, ohne Umlaut-Varianten-Zwang: beide Formen).
const STEM_SUFFIXES = [
  'amt', 'institut', 'ministerium', 'verband', 'gesellschaft', 'kommission',
  'stiftung', 'verein', 'behörde', 'behoerde', 'bibliothek', 'archiv', 'akademie',
  'universität', 'universitaet', 'hochschule', 'redaktion', 'projekte', 'zentrum',
  'zentrale', 'konferenz', 'agentur', 'organisation',
];

// Ganze Woerter (klein verglichen).
const WORDS = new Set([
  'university', 'universidad', 'université', 'institute', 'foundation', 'office',
  'department', 'association', 'council', 'centre', 'center', 'commission',
  'ministry', 'committee', 'organization', 'organisation', 'agency', 'society',
  'project', 'projects', 'contributors', 'team', 'bureau', 'autoren',
  'authors', 'redaktion', 'editorial', 'staff', 'wikipedia', 'wikimedia',
]);

// Rechtsformen — Gross-/Kleinschreibung zaehlt („AG" ja, „Ag" ist ein Vorname).
const LEGAL_FORMS = new Set(['AG', 'GmbH', 'gGmbH', 'KG', 'OHG', 'Inc', 'Ltd', 'LLC', 'PLC', 'Corp', 'GbR', 'eG']);
const RE_EV = /(^|\s)e\.\s?V\.?(\s|$)/;

const MAX_PERSON_WORDS = 4;

/** true, wenn `raw` eine Organisation bezeichnet. */
export function isCorporateName(raw) {
  const s = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return false;
  if (RE_EV.test(s)) return true;
  const words = s.split(' ');
  if (words.length > MAX_PERSON_WORDS) return true;
  for (const w of words) {
    const bare = w.replace(/[.,;:()]+$/g, '').replace(/^[(]+/, '');
    if (LEGAL_FORMS.has(bare)) return true;
    for (const part of bare.split('-')) {
      const lower = part.toLowerCase();
      if (!lower) continue;
      if (WORDS.has(lower)) return true;
      if (STEM_SUFFIXES.some(stem => lower.endsWith(stem))) return true;
    }
  }
  return false;
}
