// Eigenheiten, die der Autor am Befund mit «Das ist mein Stil» festhält. Sie stehen
// als eigener Abschnitt am Ende des Stilprofils (`book_settings.stilprofil`), nicht
// in einem zweiten Speicher: dort sind sie sichtbar, bearbeitbar und schützen über
// stilprofilLektoratBlock (prompts/stilprofil.js) auch gleichartige Stellen.
// Pure, ohne DOM. Konsumenten: Route POST /booksettings/:id/stilprofil/eigenheit und
// lib/lektorat-style-guard.js (über lib/esm-bridge.js), Bucheinstellungen
// («Aus Buch destillieren» behält den Abschnitt).

import { clipText } from '../utils/text-clip.js';
import { normalizeMatchText } from '../utils/text-match.js';

// Teil des gespeicherten Texts, darum in der Buchsprache; erkannt werden beide.
const UEBERSCHRIFT = {
  de: 'Eigenheiten aus dem Lektorat (gewollt; gleichartige Stellen ebenfalls nicht anstreichen):',
  en: 'Traits confirmed while editing (intentional; do not flag similar passages either):',
};
const STELLE_MAX = 120;
const GRUND_MAX = 100;
const LABEL_MAX = 40;

const _clip = (s, max) => clipText(s, max, { trimEnd: true });
const _zitat = (original) => `«${_clip(original, STELLE_MAX)}»`;

/** Profil in den freien Teil und den Eigenheiten-Abschnitt (samt Überschrift) trennen. */
function _split(profil) {
  const s = String(profil ?? '');
  const at = Object.values(UEBERSCHRIFT).map(h => s.indexOf(h)).filter(i => i >= 0);
  if (!at.length) return { frei: s.trimEnd(), block: '' };
  const i = Math.min(...at);
  return { frei: s.slice(0, i).trimEnd(), block: s.slice(i).trimEnd() };
}

/** Prüfer für viele Stellen gegen ein Profil: (original) => festgehalten? */
export function eigenheitMatcher(profil) {
  const { block } = _split(profil);
  if (!block) return () => false;
  // Im eigenen Format zählt nur die Stelle gleich nach dem Etikett: die Begründung und
  // die Stelle selbst zitieren oft einzelne Wörter, die niemand festgehalten hat.
  const stellen = [];
  const frei = [];
  for (const zeile of block.split(/\n(?=- )/).slice(1).map(normalizeMatchText)) {
    const m = /^- [^":]+: (?=")/.exec(zeile);
    if (m) stellen.push(zeile.slice(m[0].length));
    else frei.push(zeile);
  }
  return (original) => {
    if (!String(original ?? '').trim()) return false;
    const z = normalizeMatchText(_zitat(original));
    return stellen.some(s => s === z || s.startsWith(`${z} `)) || frei.some(s => s.includes(z));
  };
}

export function hasEigenheit(profil, original) {
  return eigenheitMatcher(profil)(original);
}

/** Eintrag anhängen; schon festgehalten → Profil unverändert. */
export function appendEigenheit(profil, { label, original, erklaerung }, lang = 'de') {
  if (hasEigenheit(profil, original)) return String(profil);
  const { frei, block } = _split(profil);
  const grund = _clip(erklaerung, GRUND_MAX).replace(/\.$/, '');
  const zeile = `- ${_clip(label, LABEL_MAX)}: ${_zitat(original)}${grund ? ` (${grund})` : ''}`;
  const kopf = block || UEBERSCHRIFT[lang === 'en' ? 'en' : 'de'];
  return [frei, `${kopf}\n${zeile}`].filter(Boolean).join('\n\n');
}

/** Neues Profil (destilliert, aus dem Autorenprofil) mit den Eigenheiten des alten. */
export function keepEigenheiten(alt, neu) {
  const { block } = _split(alt);
  if (!block) return neu;
  return [_split(neu).frei, block].filter(Boolean).join('\n\n');
}
