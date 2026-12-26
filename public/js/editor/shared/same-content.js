// Inhaltsvergleich zweier Editor-HTML-Stände für die Undo-Historie
// (shared/edit-history.js).

// Gleicher Inhalt bis auf Block-IDs und Fokus-Markierung. Die IDs setzen Save und Merge-Vorbereitung
// als reine Attribute ins Live-DOM (shared/block-ids.js) — ohne `input`, also
// ohne Push. Ein danach eingefrorener Vorher-Stand (Paste, Cut, Ersetzen)
// unterschiede sich von der Spitze nur darin und würde ein eigener Schritt,
// dessen Undo nichts Sichtbares tut. Dasselbe gilt für `focus-paragraph-*`: die
// Klasse wandert mit dem Caret (focus/dom-blocks.js), ein Absatzwechsel ist aber
// keine Änderung.
const BID_ATTR_RE = /\sdata-bid="[^"]*"/g;
const FOCUS_CLASS_RE = /\sclass="([^"]*\bfocus-paragraph-[^"]*)"/g;
const contentOf = (html) => html.replace(BID_ATTR_RE, '').replace(FOCUS_CLASS_RE, (_, list) => {
  const rest = list.split(/\s+/).filter((c) => c && !c.startsWith('focus-paragraph-')).join(' ');
  return rest ? ` class="${rest}"` : '';
});
export const sameContent = (a, b) => a === b || contentOf(a) === contentOf(b);
