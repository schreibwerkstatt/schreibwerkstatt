// Subtyp-Schicht der Ereignisse-Karte: Icon- und Farb-Zuordnung sowie die
// Unterscheidung Moment/Zeitraum. Reine Daten + Funktionen ohne Alpine.
// Die Karte (../ereignisse-card.js) importiert und re-exportiert sie.
//
// Die Schluessel-Whitelist ist deckungsgleich mit dem Prompt-Enum
// (public/js/prompts/komplett/schemas.js#EVENT_SUBTYP_ENUM) und der
// Server-Whitelist (db/event-subtyp.js) — gegated durch
// tests/unit/event-subtyp-drift.test.mjs, das zusaetzlich Icon-Map, CSS-Tokens
// und i18n-Keys gegen dasselbe Enum prueft.
import { validYear } from './date.js';

// Mapping Subtyp → Lucide-Sprite-Icon-ID. Unbekannte/ungueltige Subtypen fallen
// auf 'sonstiges' → more-horizontal.
export const SUBTYP_ICON = {
  geburt:            'baby',
  tod:               'skull',
  hochzeit:          'heart',
  liebe:             'heart-handshake',
  trennung:          'heart-off',
  krankheit:         'activity',
  reise:             'plane',
  umzug:             'truck',
  konflikt:          'swords',
  wendepunkt:        'git-fork',
  entdeckung:        'compass',
  verlust:           'heart-crack',
  sieg:              'trophy',
  ausbildung:        'graduation-cap',
  abschluss:         'award',
  stellenantritt:    'briefcase',
  berufswechsel:     'arrow-right-left',
  jobverlust:        'user-x',
  pensionierung:     'armchair',
  extern_politisch:  'landmark',
  extern_wirtschaftlich: 'banknote',
  extern_natur:      'mountain',
  extern_kulturell:  'book-open',
  extern_krieg:      'bomb',
  sonstiges:         'more-horizontal',
};

export function subtypIcon(subtyp) {
  return SUBTYP_ICON[subtyp] || SUBTYP_ICON.sonstiges;
}

// Farbgruppen der Zeitgrafik: 25 Kategorien sind als Punktfarbe nicht unterscheidbar,
// sechs schon. Die genaue Kategorie tragen Badge, Filter und Tooltip. Farben:
// `--event-group-*` (public/css/tokens/colors.css), auf Farbfehlsichtigkeit geprüft.
export const EVENT_GRUPPEN = ['familie', 'arbeit', 'konflikt', 'wende', 'welt', 'uebrig'];
const SUBTYP_GRUPPE = {
  geburt: 'familie', hochzeit: 'familie', liebe: 'familie', trennung: 'familie',
  ausbildung: 'arbeit', abschluss: 'arbeit', stellenantritt: 'arbeit', berufswechsel: 'arbeit', jobverlust: 'arbeit', pensionierung: 'arbeit',
  konflikt: 'konflikt', verlust: 'konflikt', krankheit: 'konflikt', tod: 'konflikt',
  wendepunkt: 'wende', entdeckung: 'wende', sieg: 'wende',
};
export function eventGruppe(ev) {
  if (ev?.typ === 'extern' || String(ev?.subtyp || '').startsWith('extern_')) return 'welt';
  return SUBTYP_GRUPPE[ev?.subtyp] || 'uebrig';
}

// Instantane Subtypen (Momente, kein Zeitraum): bekommen nie einen Span-Balken,
// auch wenn die Daten ein Ende-Jahr tragen (z.B. Geburt mit Ende = „Jetzt" der
// Geschichte → sonst 50-Jahre-Spanne statt Punkt). Dauer-faehige Subtypen
// (liebe, krankheit, reise, umzug, konflikt, ausbildung, extern_*) bleiben Spannen.
export const POINT_SUBTYPES = new Set([
  'geburt', 'tod', 'hochzeit', 'trennung',
  'wendepunkt', 'entdeckung', 'sieg', 'verlust',
  'abschluss', 'stellenantritt', 'berufswechsel', 'jobverlust', 'pensionierung',
]);

// Spannen-Hoehe eines Listen-Events in Jahren (0 = Punkt-Event). Geclampt, weil
// eine 300-Jahre-Spanne die Liste sonst auseinanderzieht. Konsumiert als
// CSS-Custom-Prop --span-years.
export function eventSpanYears(ev) {
  const y = validYear(ev.datum_year), ye = validYear(ev.datum_ende_year);
  if (y === null || ye === null) return 0;
  if (POINT_SUBTYPES.has(ev.subtyp || 'sonstiges')) return 0;
  const diff = ye - y;
  return diff > 0 ? Math.min(diff, 50) : 0;
}
