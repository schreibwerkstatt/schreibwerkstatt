'use strict';
// Erkennt im Antworttext eines agentischen Chats, dass das Modell einen Vorschlag als
// abgegeben hinstellt («Ich habe unten eine Pendenz angeboten»). Reine Textprüfung; was
// wirklich abgegeben wurde, weiss der Aufrufer (./proposal-followup.js).
//
// Gemeint ist nur die Behauptung, nicht das Angebot («Wenn du willst, lege ich eine Idee
// an»), nicht die Verneinung und nicht der Verweis auf eine frühere Antwort.

const IDEE_RE = /(?<![\p{L}])(?:ideen?|pendenz(?:en)?|to-?dos?|prüfpunkte?|prüfauftr[aä]ge?|ideas?|pending items?)(?![\p{L}])/iu;
const ANY_RE = /(?<![\p{L}])(?:[\p{L}-]*vorschl[aä]ge?n?|[\p{L}-]*einträge?|[\p{L}-]*eintrag|fundstücke?|proposals?|suggestions?|(?:archive |research )?entr(?:y|ies))(?![\p{L}])/iu;

// Abgegeben (Perfekt der ersten Person), gerade dabei, oder «liegt unten bereit».
const CLAIM_RES = [
  /(?<![\p{L}])(?:habe?|hab’|hab')(?![\p{L}]).*(?<![\p{L}])(?:angeboten|vorgeschlagen|angelegt|festgehalten|erfasst|abgelegt|vorbereitet|hinterlegt|beigelegt|eingetragen|gespeichert)(?![\p{L}])/iu,
  /(?<![\p{L}])ich (?:biete|lege|halte|schlage|erfasse)(?![\p{L}]).*(?<![\p{L}])(?:an|ab|fest|vor|bereit|unten)(?![\p{L}])/iu,
  /(?<![\p{L}])(?:biete|lege|halte|schlage) ich(?![\p{L}]).*(?<![\p{L}])(?:an|ab|fest|vor|bereit|unten)(?![\p{L}])/iu,
  /(?<![\p{L}])(?:liegt|liegen|steht|stehen|findest du|ist|sind)(?![\p{L}]).*(?<![\p{L}])(?:unten|darunter|bereit|unter (?:dieser|der|meiner) antwort)(?![\p{L}])/iu,
  /(?<![\p{L}])(?:unten|darunter|unter (?:dieser|der|meiner) antwort) (?:liegt|liegen|steht|stehen|findest du|ist|sind)(?![\p{L}])/iu,
  /\bI(?:'ve|’ve| have)\b.*\b(?:added|offered|proposed|suggested|created|saved|recorded|prepared)\b/i,
  /\b(?:is|are|find)\b.*\b(?:below|ready)\b/i,
];

// Angebot, Bedingung, Verneinung, früherer Stand.
const NOT_A_CLAIM_RE = /(?<![\p{L}])(?:wenn|falls|sobald|soll|sollen|möchtest|magst|könnte|könnten|kann|würde|kein|keine|keinen|keinem|nicht|nichts|ohne|früher\p{L}*|vorher\p{L}*|vorig\p{L}*|letzten|schon|bereits|if|should|could|would|can|no|not|earlier|previous|already)(?![\p{L}])/iu;

const QUOTED_RE = /«[^»]*»|„[^“”]*[“”]|“[^”]*”|"[^"\n]*"/g;
const MAX_CHARS = 60_000;

function _sentences(text) {
  return String(text || '').slice(0, MAX_CHARS).replace(QUOTED_RE, '«»').replace(/[*_`#]/g, '')
    .split(/(?<=[.!?:;])\s+|\n+/).filter(s => s.length <= 600);
}

/**
 * Behauptete Abgabe im Antworttext: 'idee' (Idee/Pendenz), 'any' (Vorschlag/Eintrag)
 * oder null. `idee` geht vor: dafür genügt ein Fundstück als Beleg nicht.
 */
function announcedProposal(text) {
  let any = null;
  for (const s of _sentences(text)) {
    const idee = IDEE_RE.test(s);
    if (!idee && (any || !ANY_RE.test(s))) continue;
    if (/\?\s*$/.test(s) || NOT_A_CLAIM_RE.test(s) || !CLAIM_RES.some(re => re.test(s))) continue;
    if (idee) return 'idee';
    any = 'any';
  }
  return any;
}

module.exports = { announcedProposal };
