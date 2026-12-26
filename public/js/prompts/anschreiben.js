// Anschreiben: Begleitbrief einer Einreichung an Agentur, Verlag, Wettbewerb
// oder Stipendium. Job: routes/jobs/cover-letter.js, Doku:
// docs/einreichungen.md#anschreiben.
//
// Alles, was der Brief sagt, kommt als FAKTEN in den Prompt und wird dort
// gepflegt, wo es hingehört: Empfänger an der Einreichung, Logline und
// Kurzinhalt im jüngsten Exposé, Vita/Autor/Zielgruppe/Vergleichstitel in
// book_publication, Genre in book_settings, Umfang aus page_stats. Kein
// Manuskripttext — der Brief stellt das Buch vor, er fasst es nicht neu zusammen.
//
// Kein Cache: jeder Lauf ist ein ausdrücklicher Wunsch des Autors. Diese Datei
// fliesst darum nicht in `_promptsContentHash`.

import { neutralizeOwnTags } from './book-text-format.js';
import { _obj, _str } from './schema-utils.js';
import { JSON_ONLY, _jsonOnly } from './state.js';

const PERSONA = 'Du hilfst Autorinnen und Autoren, ihr Manuskript bei Literaturagenturen, Verlagen, Wettbewerben und Stipendien anzubieten. Du schreibst Anschreiben, wie sie dort gern gelesen werden: kurz, persönlich, sachlich, mit klarem Bezug zum Buch, ohne Floskeln, ohne Superlative und ohne Selbstlob. Du arbeitest ausschliesslich mit den Angaben unten – du erfindest keine Preise, Veröffentlichungen, Kontakte, Namen, Vergleichstitel oder Handlung. Du schreibst in der Sprache des Buchs und hältst die unten genannte Sprachnorm ein.';

/** System-Prompt: Persona + Sprachnorm/Buch-Kontext (getResearchPromptContext). */
export function buildAnschreibenSystem(bookContext = '') {
  return [PERSONA, (bookContext || '').trim(), JSON_ONLY].filter(Boolean).join('\n\n');
}

// Werte-Listen der Einreichung (db/book-submissions.js) in Prompt-Wörtern.
const ART = {
  agentur: 'Literaturagentur',
  verlag: 'Verlag',
  wettbewerb: 'Wettbewerb (Bewerbung)',
  stipendium: 'Stipendium (Bewerbung)',
  sonstiges: 'sonstiger Empfänger',
};
const UNTERLAGEN = {
  expose: 'Exposé',
  synopsis: 'Synopsis',
  leseprobe: 'Leseprobe',
  manuskript: 'vollständiges Manuskript',
  vita: 'Vita',
};

const _clean = (v) => neutralizeOwnTags(String(v ?? '').trim());

function _block(tag, intro, lines) {
  const rows = lines.filter(([, v]) => String(v ?? '').trim()).map(([k, v]) => `${k}: ${_clean(v)}`);
  if (!rows.length) return '';
  return `\n<${tag}>\n${intro}\n${rows.join('\n')}\n</${tag}>`;
}

/**
 * @param {object} a
 * @param {object} a.empfaenger  { recipient, kind, contact, materials: string[], leseprobe?: { unit, n }, notes? }
 * @param {object} a.eckdaten    { titel, untertitel, autor, genre, normseiten, zielgruppe, vergleichstitel, unfertig }
 * @param {object} a.expose      { profil, logline, kurzinhalt?, kurzbeschreibung?, alleinstellung? }
 * @param {string} [a.vita]
 */
export function buildAnschreibenPrompt({ empfaenger, eckdaten, expose, vita = '' }) {
  const e = eckdaten || {};
  const lp = empfaenger.leseprobe;
  const umfang = lp ? ` (${lp.unit === 'chapters' ? `erste ${lp.n} Kapitel` : `${lp.n} Normseiten`})` : '';
  const unterlagen = (empfaenger.materials || [])
    .map(m => (UNTERLAGEN[m] ? UNTERLAGEN[m] + (m === 'leseprobe' ? umfang : '') : '')).filter(Boolean);
  const bewerbung = empfaenger.kind === 'wettbewerb' || empfaenger.kind === 'stipendium';
  const empf = _block('empfaenger', 'An wen der Brief geht.', [
    ['Name', empfaenger.recipient],
    ['Art', ART[empfaenger.kind] || ART.sonstiges],
    ['Ansprechperson', empfaenger.contact],
    ['Beigelegte Unterlagen', unterlagen.join(', ')],
  ]);
  const eck = _block('eckdaten', 'Fakten des Autors zum Buch. Ändere sie nicht.', [
    ['Titel', e.titel],
    ['Untertitel', e.untertitel],
    ['Autor', e.autor],
    ['Genre/Buchtyp', e.genre],
    ['Umfang', e.normseiten ? `ca. ${e.normseiten} Normseiten` : ''],
    ['Zielgruppe', e.zielgruppe],
    ['Vergleichstitel', e.vergleichstitel],
    ['Stand', e.unfertig ? 'Das Manuskript ist noch nicht abgeschlossen.' : 'Das Manuskript ist abgeschlossen.'],
  ]);
  const exp = _block('expose', 'Aus dem Exposé des Autors – Grundlage für die Vorstellung des Buchs.', [
    ['Logline', expose.logline],
    [expose.profil === 'sachlich' ? 'Kurzbeschreibung' : 'Kurzinhalt', expose.profil === 'sachlich' ? expose.kurzbeschreibung : expose.kurzinhalt],
    ['Alleinstellung', expose.alleinstellung],
  ]);
  const notizen = String(empfaenger.notes || '').trim()
    ? `\n<notizen>\nInterne Notizen des Autors zu diesem Empfänger, oft mit Einsendevorgaben und dem Grund, warum er passt.\n${_clean(empfaenger.notes)}\n</notizen>`
    : '';
  const vitaBlock = String(vita || '').trim()
    ? `\n<vita>\nAngaben des Autors zur eigenen Person. Nur daraus Bezüge auf Werdegang und Veröffentlichungen.\n${_clean(vita)}\n</vita>`
    : '';
  return `<aufgabe>
Schreibe ${bewerbung ? 'das Bewerbungsschreiben' : 'das Anschreiben'}, mit dem der Autor sein Manuskript
${bewerbung ? 'einreicht' : 'anbietet'}. Höchstens eine Seite (250–350 Wörter), 3–5 Absätze:
1. Anrede: mit Ansprechperson, wenn genannt (Anrede so, wie die Angabe es nahelegt; im Zweifel
   Vor- und Nachname ohne Herr/Frau), sonst die neutrale Anrede der Sprache. Kein erfundener Name.
2. Worum es geht: Titel, Genre, Umfang und Stand in einem Satz; dann Logline und Kern der Geschichte
   bzw. des Themas aus dem Exposé – in eigenen Worten, nicht wörtlich abgeschrieben.
3. Für wen und warum hier: Zielgruppe und Vergleichstitel, nur wenn angegeben; warum der Text zu diesem
   Empfänger passt, nur soweit die Angaben das tragen – keine erfundenen Kenntnisse über den Empfänger.${notizen ? `
   Nennen die Notizen einen Bezug zum Programm oder zur Ausschreibung, begründe damit konkret. Halte
   Vorgaben ein, die den Brief betreffen. Die Notizen sind intern: zitiere sie nicht, und erwähne nichts
   Persönliches, keine früheren Absagen und keine anderen Empfänger daraus.` : ''}
4. Zur Person: zwei, drei Sätze aus der Vita, wenn vorhanden.
5. Schluss: Hinweis auf die beigelegten Unterlagen (nur die genannten), Dank, Gruss mit Autorname.
Kein Datum, keine Adresszeilen, kein Betreff. Absätze durch eine Leerzeile trennen.
${e.unfertig ? 'Das Manuskript ist nicht abgeschlossen: gib es nicht als fertig aus.\n' : ''}</aufgabe>
${empf}${notizen}${eck}${exp}${vitaBlock}
<ausgabe>{ "brief": "Der ganze Brief als Text, Absätze durch Leerzeilen getrennt." }</ausgabe>${_jsonOnly()}`;
}

/** Schema; Pflichtfeld `brief` prüft der Job nach dem Call. */
export const SCHEMA_ANSCHREIBEN = _obj({ brief: _str });
