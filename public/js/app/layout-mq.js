// Fensterbreiten, an denen die Aufteilung des Fensters kippt — in JS nur hier.
// Dieselben Werte (960 px) stehen in den Media Queries von public/css, das dort keine
// Variablen kennt; die Spalte selbst schaltet `.aside-split--beside`, ohne Media Query. Gegated: aside-split-single-place.test.mjs.
//
// Reaktiv liest man die Felder in `$store.shell` (`mirrorLayoutMq`), ausserhalb von
// Alpine `layoutFits(name)`.

// Einspaltig: der Seitenbaum wird zur Schublade.
export const NARROW_LAYOUT_MQ = '(max-width: 959.98px)';
// Ab hier steht die Leiste neben dem Hauptinhalt statt darunter bzw. darüber.
export const ASIDE_BESIDE_MQ = '(min-width: 1280px)';
// Platz für zwei Leisten übereinander. Höhe: darunter bliebe jeder Hälfte weniger als
// Kopf, zwei Einträge und Eingabefeld.
export const ASIDE_PAIR_MQ = '(min-width: 1280px) and (min-height: 720px)';
// Ablage allein neben dem Notebook-Editor: dafür reicht weniger Breite, weil der
// Seitenbaum solange zur Schublade wird.
export const ABLAGE_COLUMN_MQ = '(min-width: 1080px) and (min-height: 720px)';

// Feld in `$store.shell` → Media Query.
const QUERIES = Object.freeze({
  narrowLayout: NARROW_LAYOUT_MQ,
  asideBeside: ASIDE_BESIDE_MQ,
  asidePairFits: ASIDE_PAIR_MQ,
  ablageColumnFits: ABLAGE_COLUMN_MQ,
});

const lists = new Map();
function mq(field) {
  if (!lists.has(field)) {
    if (typeof window === 'undefined' || !window.matchMedia) return null;
    lists.set(field, window.matchMedia(QUERIES[field]));
  }
  return lists.get(field);
}

/** Passt das Fenster gerade? `field` wie in `$store.shell`. */
export const layoutFits = (field) => !!mq(field)?.matches;

/** Alle Felder in den Store spiegeln; `onChange(field)` nach jedem Kippen. */
export function mirrorLayoutMq(shell, { signal, onChange } = {}) {
  const sync = () => { for (const field of Object.keys(QUERIES)) shell[field] = layoutFits(field); };
  sync();
  for (const field of Object.keys(QUERIES)) {
    mq(field)?.addEventListener('change', () => { sync(); onChange?.(field); }, { signal });
  }
}
