// Fensteraufteilung, die ein Konto behält: Felder, erlaubte Werte und Zusammenführen.
// Eine Regel für Browser (app/layout-prefs.js) und Server (db/user-layout.js über
// esmSync). Pur, ohne DOM. Ein fehlendes Feld heisst «nicht verstellt, CSS-Default».
//
// `min`/`max` halten nur Unsinn fern; die Grenzen der Bedienung stehen in
// tokens/spacing.css und deckeln beim Anzeigen.

export const LAYOUT_FIELDS = Object.freeze({
  sidebarWidth:    { min: 50, max: 4000 }, // Seitenbaum, px
  asideWidth:      { min: 50, max: 4000 }, // Leisten neben dem Hauptbereich, px
  asideStackTop:   { min: 1, max: 99 },    // Höhenteilung zweier Leisten, Prozent
  motivPanelWidth: { min: 50, max: 4000 }, // Seitenpanel der Motiv-Werkstatt, px
  sidebarHidden:   { flag: true },         // Seitenbaum ausgeblendet (nur true gespeichert)
});

/** Gültiger Wert oder null (= nicht gesetzt). */
export function layoutValue(field, value) {
  const spec = Object.hasOwn(LAYOUT_FIELDS, field) ? LAYOUT_FIELDS[field] : null;
  if (!spec) return null;
  if (spec.flag) return value === true ? true : null;
  return typeof value === 'number' && value >= spec.min && value <= spec.max ? value : null;
}

/** `patch` über `base` legen: genannte Felder gelten, null (oder Ungültiges) setzt zurück. */
export function mergeLayout(base, patch) {
  const out = {};
  for (const field of Object.keys(LAYOUT_FIELDS)) {
    const from = patch && Object.hasOwn(patch, field) ? patch : base;
    const value = layoutValue(field, from?.[field]);
    if (value !== null) out[field] = value;
  }
  return out;
}
