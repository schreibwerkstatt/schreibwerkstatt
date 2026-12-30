// Textlücken-Block: angelegte, aber leere Kapitel/Abschnitte mitten im Buch. Geteilt
// von Buchbewertung und Kontinuitätsprüfung, Daten aus routes/jobs/text-luecken.js.
//
// Im unfertigen Buch ist eine Lücke Schreibstand und kein Befund, im abgeschlossenen
// wird sie benannt. Auch dort nur bedingt: ein leeres Kapitel kann eine reine
// Zwischenüberschrift sein («Teil II»), ein Kurztext eine Widmung.

const _AUFTRAG = {
  review: {
    offen: `Ein Sprung oder fehlendes Wissen genau an diesen Stellen ist Schreibstand und kein Mangel: nicht als
Schwäche nennen, nicht in die Note einrechnen. Was davor und danach steht, bewertest du mit vollem Massstab.`,
    fertig: `Nenne die Lücken, an denen Text zu fehlen scheint, in "schwaechen" und empfiehl, den Text zu ergänzen oder die
leere Stelle zu entfernen. Das ist hier ausdrücklich erlaubt, auch wenn das Werk abgeschlossen ist. Die Note
richtet sich nach dem vorhandenen Text.`,
  },
  kontinuitaet: {
    offen: `Der Sprung an diesen Stellen ist Schreibstand und kein Fehler: melde ihn nicht als «zeitluecke», und melde
nicht, dass dort ein Ereignis, ein Übergang oder eine Erklärung fehlt. Echte Widersprüche zwischen vorhandenen
Textstellen meldest du weiterhin.`,
    fertig: `Melde den Sprung an diesen Stellen nicht als «zeitluecke»: die Ursache ist fehlender Text, kein Fehler im
vorhandenen. Nenne in «zusammenfassung» stattdessen in einem Satz jede Lücke, an der Text zu fehlen scheint.
Echte Widersprüche zwischen vorhandenen Textstellen meldest du weiterhin.`,
  },
};

function _ort({ vor, nach }) {
  if (vor && nach) return ` (zwischen «${vor}» und «${nach}»)`;
  if (vor) return ` (nach «${vor}»)`;
  return nach ? ` (vor «${nach}»)` : '';
}

/**
 * @param {{fertig:boolean, gesamt:number, eintraege:object[]}|null} luecken
 * @param {'review'|'kontinuitaet'} zweck
 * @returns {string} Block oder '' (keine Lücke)
 */
export function _buildLueckenBlock(luecken, zweck) {
  if (!luecken?.eintraege?.length) return '';
  const { fertig, gesamt, eintraege } = luecken;
  const zeilen = eintraege.map(e => {
    const was = e.art === 'kapitel'
      ? `Kapitel «${e.name}»`
      : `Abschnitt «${e.name}»${e.kapitel ? ` im Kapitel «${e.kapitel}»` : ''}`;
    return `- ${was}${_ort(e)}${e.notiz ? `: dort steht bisher nur «${e.notiz}»` : ''}`;
  });
  if (gesamt > eintraege.length) zeilen.push(`(${gesamt - eintraege.length} weitere nicht gelistet.)`);
  const vorbehalt = fertig
    ? '\nNicht jede ist ein Versäumnis: eine reine Zwischenüberschrift («Teil II»), eine Widmung oder ein Motto braucht keinen weiteren Text — solche lässt du weg.'
    : '';
  return `
=== TEXTLÜCKEN${fertig ? ' IM ABGESCHLOSSENEN WERK' : ''} ===
Diese Stellen sind im Buch angelegt, haben aber keinen Text. Im vorliegenden Inhalt fehlen sie, was davor und
danach steht, folgt dort scheinbar direkt aufeinander:
${zeilen.join('\n')}${vorbehalt}
${_AUFTRAG[zweck][fertig ? 'fertig' : 'offen']}
=== ENDE TEXTLÜCKEN ===
`;
}
