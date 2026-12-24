'use strict';
// Eingabe-Normalisierung der Chat-Vorschläge — geteilt von Plot-Chat
// (routes/jobs/plot-chat-tools.js), Ideen-Chat (routes/jobs/ideen-chat-tools.js)
// und den Ideen-Vorschlägen aus Abschnitts- und Buch-Chat
// (lib/chat-idee-proposals.js). Pure, ohne DB.

/** Getrimmter Text mit vereinheitlichten Zeilenenden, auf `max` gekürzt; '' für Nicht-Strings. */
function str(v, max) {
  if (typeof v !== 'string') return '';
  return v.replace(/\r\n?/g, '\n').trim().slice(0, max);
}

// Positive Ganzzahl: lib/coerce.js (auch von den Plot-Schreibpfaden genutzt).
const { posInt } = require('./coerce');

module.exports = { str, posInt };
