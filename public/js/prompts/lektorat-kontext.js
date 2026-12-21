// Buchkontext des Lektorats: Stammdaten des Kapitels (Figuren, Beziehungen,
// Schauplätze, Motive) und «Bisher im Buch» (Inhaltsangaben der vorherigen
// Abschnitte). Pure: alle Eingaben kommen als Argument, auch das Provider-Flag.
//
// Die Stammdaten-Blöcke teilen sich Kombi-/Stil-Pass (prompts/lektorat.js) und der
// Bewertungs-Pass langer Abschnitte (prompts/lektorat-bewertung.js) — die Bewertung
// eines Abschnitts soll nicht davon abhängen, ob er über der Stück-Schwelle liegt.

import { formatHandlungsverlauf } from './handlungsverlauf.js';

/**
 * @param {object} o
 * @param {Array} o.figuren / o.figurenBeziehungen / o.orte / o.motive  Kapitelkontext
 * @param {boolean} o.local  lokaler Provider: nur Namen, keine Beziehungen/Motive
 * @param {string} o.figurenZweck  Zweck-Angabe im Kopf der Figurenliste (Cloud)
 * @returns {{ figurenBlock: string, beziehungenBlock: string, orteBlock: string, motivBlock: string }}
 */
export function _buildStammdatenBlocks({
  figuren = [], figurenBeziehungen = [], orte = [], motive = [], local = false, figurenZweck = '',
} = {}) {
  // Lokal: nur Namen (+ Kurzname) als Erkennungshilfe – Geschlecht/Beruf/Typ/Beschreibung
  // werden für Rechtschreibung/Grammatik/Stil nicht gebraucht und kosten nur Tokens.
  const figurenBlock = figuren.length > 0
    ? (local
      ? `\nBekannte Figuren in diesem Kapitel (Namen sind KEINE Rechtschreibfehler):\n${figuren.map(f => {
          const parts = [f.name];
          if (f.kurzname && f.kurzname !== f.name) parts.push(f.kurzname);
          return '- ' + parts.join(' / ');
        }).join('\n')}\n`
      : `\nBekannte Figuren in diesem Kapitel (${figurenZweck}):\n${figuren.map(f => {
          const parts = [f.name];
          if (f.kurzname) parts.push(`Kurzname: ${f.kurzname}`);
          if (f.geschlecht) parts.push(f.geschlecht);
          if (f.beruf) parts.push(f.beruf);
          if (f.typ) parts.push(`Typ: ${f.typ}`);
          if (f.beschreibung) parts.push(f.beschreibung);
          return '- ' + parts.join(' | ');
        }).join('\n')}\nHinweis: Figurennamen und deren Varianten sind KEINE Rechtschreibfehler.\n`)
    : '';

  // Beziehungen dienen v.a. Anreden/Pronomen/Perspektiv-Prüfung – lokal nicht relevant.
  const beziehungenBlock = (local || figurenBeziehungen.length === 0)
    ? ''
    : `\nBeziehungen zwischen diesen Figuren (Kontext für Anreden, Pronomen, Rollen):\n${figurenBeziehungen.map(b => {
        const head = `${b.von} → ${b.zu}: ${b.typ}`;
        return b.beschreibung ? `- ${head} – ${b.beschreibung}` : `- ${head}`;
      }).join('\n')}\n`;

  // Lokal: nur Ortsnamen als Erkennungshilfe – Typ/Stimmung/Beschreibung sind für Lektorat irrelevant.
  const orteBlock = orte.length > 0
    ? (local
      ? `\nSchauplätze in diesem Kapitel (Ortsnamen sind KEINE Rechtschreibfehler):\n${orte.map(o => '- ' + o.name).join('\n')}\n`
      : `\nSchauplätze in diesem Kapitel (Kontext – Ortsnamen und deren Varianten sind KEINE Rechtschreibfehler):\n${orte.map(o => {
          const parts = [o.name];
          if (o.typ) parts.push(`Typ: ${o.typ}`);
          if (o.stimmung) parts.push(`Stimmung: ${o.stimmung}`);
          if (o.beschreibung) parts.push(o.beschreibung);
          return '- ' + parts.join(' | ');
        }).join('\n')}\n`)
    : '';

  // Geplante Motive (Soll aus der Motiv-Werkstatt) als PASSIVER Kontext. Zweck:
  // motivtragende Formulierungen nicht gegen ein Motiv wegkorrigieren – kein
  // Drift-Urteil, keine eigenen Findings. Lokal weggelassen (kleine Modelle
  // ziehen daraus keinen Nutzen, nur Token-Kosten). Für den Objektiv-Pass irrelevant.
  const motivBlock = (local || motive.length === 0)
    ? ''
    : `\nGeplante Motive/Themen für diese Stelle (Soll laut Motiv-Werkstatt – reiner HINTERGRUNDKONTEXT, NICHT bewerten und NICHT als «fehler» melden):\n${motive.map(m => {
        const parts = [m.name];
        if (m.theme_name) parts.push(`Thema: ${m.theme_name}`);
        if (m.beschreibung) parts.push(m.beschreibung);
        if (m.trigger_terms?.length) parts.push(`Schlüsselbegriffe: ${m.trigger_terms.join(', ')}`);
        return '- ' + parts.join(' | ');
      }).join('\n')}\nHinweis: Formulierungen, wiederkehrende Bilder, Symbole oder Schlüsselbegriffe, die bewusst eines dieser Motive tragen, NICHT als Wiederholung, Klischee, Füllwort oder Stilschwäche anstreichen – motivische Wiederholung ist gewollt. Bewerte weiterhin echte handwerkliche Schwächen; nur den bewussten Motiv-Bezug nicht wegkorrigieren.\n`;

  return { figurenBlock, beziehungenBlock, orteBlock, motivBlock };
}

// Deckel des Verlaufs (Zeichen). Amoklauf auf Prod: 73 Angaben à ~575 Zeichen =
// 42K — der Deckel behält davon die letzten ~17 Abschnitte, ein Buch wie das
// Sockenbuch (14 Angaben, 9K) passt ganz. ~2,5K Tokens je bewertendem Pass.
export const BISHER_MAX_CHARS = 10000;

// Auswahl für den Block: von hinten auffüllen, der direkt vorherige Abschnitt
// zuerst. Kapitelköpfe grob mitgerechnet; formatHandlungsverlauf kappt am Ende
// noch einmal exakt.
function _bisherAuswahl(bisher, maxChars) {
  const all = (bisher?.items || []).filter(it => it && it.inhalt);
  let used = 0;
  let start = all.length;
  for (let i = all.length - 1; i >= 0; i--) {
    const cost = (all[i].page_name || '').length + all[i].inhalt.length + 20;
    if (used + cost > maxChars) break;
    used += cost;
    start = i;
  }
  return { all, kept: all.slice(start) };
}

/**
 * Cache-Signatur-Eingabe des Verlaufs: genau die Angaben, die der Block zeigt, und
 * die Zählerstände seines Kopfs. Eine geänderte Angabe weit vorne, die der Deckel
 * ohnehin weglässt, bricht so den Lektorat-Cache nicht. null = kein Block.
 */
export function bisherSignatur(bisher, { maxChars = BISHER_MAX_CHARS } = {}) {
  const { all, kept } = _bisherAuswahl(bisher, maxChars);
  if (!kept.length) return null;
  return {
    items: kept.map(it => [it.page_id, it.page_name, (it.path || []).join('›'), it.inhalt, it.stale ? 1 : 0]),
    total: all.length, missing: bisher?.missing || 0,
  };
}

/**
 * «Bisher im Buch»: was vor diesem Abschnitt geschieht, als Inhaltsangaben in
 * Lesereihenfolge. Nur für die Bewertung (Feld «szenen», «stilanalyse», «fazit»):
 * ob eine Figur, ein Ort, ein Konflikt schon eingeführt ist, ob eine Szene etwas
 * Bekanntes wiederholt oder weiterführt. Passt nicht alles in den Deckel, fallen
 * die am weitesten zurückliegenden Abschnitte zuerst weg.
 *
 * @param {{ items: Array<{page_name, path, inhalt, stale}>, missing?: number }|null} bisher
 *   Abschnitte VOR dem geprüften (routes/jobs/lektorat-context.js#verlaufVorher)
 * @param {{ fach?: boolean, eintrag?: boolean, local?: boolean, maxChars?: number }} opts
 * @returns {string} '' = kein Block
 */
export function _buildBisherBlock(bisher, { fach = false, eintrag = false, local = false, maxChars = BISHER_MAX_CHARS } = {}) {
  if (local) return '';
  const { all, kept } = _bisherAuswahl(bisher, maxChars);
  if (!kept.length) return '';
  const { lines, shown } = formatHandlungsverlauf(kept, { maxChars, withIds: false });
  if (!shown) return '';
  const notes = [];
  if (shown < all.length) notes.push(`nur die letzten ${shown} von ${all.length} Abschnitten mit Angabe aufgeführt, frühere fehlen hier`);
  if (bisher?.missing) notes.push(`${bisher.missing} vorherige Abschnitte ohne Angabe (leer oder noch nicht zusammengefasst)`);
  const wozu = eintrag
    ? 'ob ein Thema, eine Person oder ein Ort schon in früheren Einträgen vorkam, ob der Eintrag etwas Bekanntes wiederholt oder weiterführt'
    : fach
    ? 'ob ein Begriff, eine These oder ein Beleg schon eingeführt ist, ob der Abschnitt etwas Bekanntes wiederholt oder weiterführt'
    : 'ob eine Figur, ein Ort oder ein Konflikt schon eingeführt ist, wer eine Figur ist, ob eine Szene etwas Bekanntes wiederholt oder weiterführt';
  return `
<bisher_im_buch>
Was im Buch VOR diesem Abschnitt geschieht: Inhaltsangaben der vorherigen Abschnitte in Lesereihenfolge (Verdichtung, nicht der Wortlaut; «(veraltet)» = Abschnitt seither geändert). Hintergrund NUR für «szenen», «stilanalyse» und «fazit»: ${wozu}.
PFLICHT: Nichts daraus in «fehler» aufnehmen und den Inhalt nicht nacherzählen. Was hier nicht steht, ist nicht zwingend neu.${notes.length ? `\n(${notes.join('; ')}.)` : ''}
${lines.join('\n')}
</bisher_im_buch>
`;
}
