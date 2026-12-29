// Nachprüfen einzelner Kontinuitäts-Befunde (Job `kontinuitaet-recheck`).
//
// Der Autor hat einen Befund bearbeitet und will wissen, ob er behoben ist — ohne
// einen ganzen Prüflauf. Das Modell sieht den Befund, den AKTUELLEN Text der beiden
// Stellen und die Abschnitte, die seit dem Befund geändert wurden: die Korrektur
// steht oft an einer dritten Stelle (z. B. eine Geburt in einem früheren Kapitel
// verschoben, damit eine spätere Altersangabe stimmt).
//
// Ein Aufruf trägt einen oder mehrere Befunde, die denselben Text brauchen; sie sind
// nummeriert, und jedes Urteil nennt seine Nummer.
//
// «behoben» braucht einen wörtlichen Beleg aus dem mitgegebenen Text. Der Job prüft
// ihn im Code nach; ein Urteil ohne auffindbaren Beleg erledigt nichts.
//
// Die Rolle (SYSTEM_KONTINUITAET) lebt in prompts/core.js.

import { _obj, _str } from './schema-utils.js';

export const RECHECK_URTEILE = ['behoben', 'teilweise', 'weiterhin'];

const ROLLE = { a: 'Stelle A von Befund', b: 'Stelle B von Befund' };

/** Rollen eines Abschnitts: «Stelle A von Befund 1, 3; seit dem Prüflauf geändert». */
function _rolleText(rollen) {
  const teile = Object.entries(ROLLE).map(([key, label]) => {
    const nummern = rollen.filter(r => r.rolle === key).map(r => r.befund);
    return nummern.length ? `${label} ${nummern.join(', ')}` : '';
  });
  if (rollen.some(r => r.rolle === 'geaendert')) teile.push('seit dem Prüflauf geändert');
  return teile.filter(Boolean).join('; ');
}

function _befundBlock(issue, i) {
  return `<befund nummer="${i + 1}" typ="${issue.typ || 'sonstiges'}">
${issue.beschreibung || ''}
Stelle A: ${issue.stelle_a || '–'}
Stelle B: ${issue.stelle_b || '–'}${issue.empfehlung ? `\nDamalige Empfehlung: ${issue.empfehlung}` : ''}
</befund>`;
}

/**
 * @param {string} bookName
 * @param {Array<{typ, beschreibung, stelle_a, stelle_b, empfehlung}>} issues  Nummer = Position + 1
 * @param {Array<{titel: string, rollen: Array<{befund: number, rolle: 'a'|'b'|'geaendert'}>, text: string}>} abschnitte
 * @param {string[]} [figurenInfo]  Kurzzeilen zu beteiligten Figuren (Geburtsjahr …)
 */
export function buildKontinuitaetRecheckPrompt(bookName, issues, abschnitte, figurenInfo = []) {
  const bloecke = abschnitte.map(a =>
    `<abschnitt titel="${String(a.titel || '').replace(/"/g, '\'')}" rolle="${_rolleText(a.rollen)}">\n${a.text}\n</abschnitt>`,
  ).join('\n\n');
  const figBlock = figurenInfo.length
    ? `\n<figuren>\n${figurenInfo.map(f => `- ${f}`).join('\n')}\n</figuren>\n`
    : '';
  return `<aufgabe>
Im Buch «${bookName}» hat eine frühere Kontinuitätsprüfung die unten stehenden Befunde gemeldet (Anzahl: ${issues.length}). Der Autor hat den Text seither bearbeitet. Prüfe für jeden Befund einzeln anhand des AKTUELLEN Texts, ob der Widerspruch noch besteht.
</aufgabe>

${issues.map(_befundBlock).join('\n\n')}
${figBlock}
<aktueller_text>
${bloecke || '(kein Text verfügbar)'}
</aktueller_text>

REGELN FÜR DEIN URTEIL:
- Genau ein Eintrag je Befund, «befund» ist seine Nummer. Jeder Befund wird für sich beurteilt: dass ein ähnlicher Befund behoben ist, sagt über diesen nichts.
- «behoben»: Der Widerspruch besteht im aktuellen Text nicht mehr — weil eine der Stellen geändert, gestrichen oder durch eine Änderung an anderer Stelle stimmig geworden ist.
- «teilweise»: Ein Teil ist gelöst, ein anderer Teil des Widerspruchs besteht weiter, oder die Änderung erzeugt einen neuen, kleineren Widerspruch.
- «weiterhin»: Der Widerspruch besteht unverändert.
- Urteile nur nach dem mitgegebenen Text. Fehlt eine Stelle im Text, weil sie gestrichen wurde, gilt sie als entfernt.
- «beleg»: bei «behoben» und «teilweise» PFLICHT — eine kurze Passage (ein Satz oder Satzteil, höchstens 200 Zeichen), WÖRTLICH und unverändert aus dem aktuellen Text kopiert, die zeigt, woran du die Lösung dieses Befunds festmachst. Bei «weiterhin» die Passage, in der der Widerspruch steht. Keine Anführungszeichen hinzufügen, nichts kürzen mit «…».
- «abschnitt»: der Titel des Abschnitts, aus dem der Beleg stammt.
- «begruendung»: ein bis zwei Sätze für den Autor, ohne die Befund-Nummer zu nennen (er sieht sie nicht).

<output_format>
Antworte mit diesem JSON-Schema:
{
  "urteile": [
    {
      "befund": 1,
      "urteil": "behoben|teilweise|weiterhin",
      "begruendung": "…",
      "beleg": "…",
      "abschnitt": "…"
    }
  ]
}
</output_format>`;
}

export function buildKontinuitaetRecheckSchema() {
  return _obj({
    urteile: {
      type: 'array',
      items: _obj({
        befund: { type: 'integer' },
        urteil: { type: 'string', enum: [...RECHECK_URTEILE] },
        begruendung: _str,
        beleg: _str,
        abschnitt: _str,
      }),
    },
  });
}
