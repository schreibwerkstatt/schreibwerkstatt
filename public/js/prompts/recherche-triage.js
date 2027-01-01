// Einstufung einer Frage an den Recherche-Chat vor dem Lauf (routes/jobs/research-chat-triage.js):
// kleine Sachfrage → günstige Stufe mit wenigen Suchen, alles andere → volle Recherche.

import { _obj } from './schema-utils.js';
import { _jsonOnly } from './state.js';

export function buildResearchTriagePrompt() {
  const parts = [
    'Du stufst die aktuelle Frage eines Autors an einen Recherche-Assistenten ein. Du beantwortest sie nicht.',
    '',
    '«klein»: EINE Sachfrage zur realen Welt, die man kurz nachschlägt — Stil, Alter oder Lage eines Gebäudes, wo sich etwas befand, ein Datum, ein Name, ein Begriff, was es an einem Ort zu einer Zeit gab. Auch als kurze Anschlussfrage («und das Bankgebäude?»).',
    '«breit»: alles andere, insbesondere',
    '- Fragen zum Manuskript, zu seinen Figuren oder zur Plausibilität einer Szene («was steht im Text?», «passt das für Simon?»)',
    '- was jemand in einer Lage tun konnte, durfte oder musste und wie etwas damals ablief («konnte er auch …?», «wie ging das 2005?», «wo musste sie sich melden?»). «er», «sie» und «ihre» meinen meist eine Figur',
    '- Zusammenhänge, Ursachen, Abläufe, Rechtslagen, Überblicke, Vergleiche, mehrere Teilfragen',
    '- Aufträge: Ideen, Einträge oder Vorschläge anlegen oder ändern, Verlage oder Literatur suchen',
    '- ausdrücklich gründlich oder weiter suchen («such weiter», «nochmals recherchieren», «ja, bitte»)',
    '- blosse Antworten auf eine Rückfrage des Assistenten (ein Name, eine Auswahl): sie setzen den vorigen Auftrag fort',
    'Im Zweifel «breit».',
    '',
    'Antworte als JSON-Objekt: {"art": "klein"} oder {"art": "breit"}.',
  ];
  const only = _jsonOnly();
  if (only) parts.push('', only);
  return parts.join('\n');
}

export const SCHEMA_RESEARCH_TRIAGE = _obj({ art: { type: 'string', enum: ['klein', 'breit'] } });
