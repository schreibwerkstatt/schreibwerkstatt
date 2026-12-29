'use strict';
// Tod einer Figur aus dem Steckbrief (figures.verstorben, figures.todestag) — eine
// Lesart für Katalog, Jahres-Rechnung und Chat-Werkzeuge. Bewusst KEIN Rückgriff auf
// Todes-Ereignisse des Zeitstrahls: die Verknüpfung sagt nicht, wessen Tod es ist
// («Tod des Vaters» hängt auch an der Tochter), und eine Lebende fälschlich
// aufzuhören altern zu lassen wiegt schwerer als eine fehlende Angabe.

const { steckbriefGeburt } = require('./datum-parse');

/** `{ y, m, d }` (alle null, wenn kein lesbares Jahr angegeben ist) oder null, wenn
 *  die Figur nicht als verstorben geführt wird. */
function figureDeath(fig) {
  if (!fig?.verstorben && !fig?.todestag) return null;
  const p = fig.todestag ? steckbriefGeburt(fig.todestag) : {};
  const y = Number.isInteger(p.year) ? p.year : null;
  return { y, m: (y != null && p.month) || null, d: (y != null && p.day) || null };
}

module.exports = { figureDeath };
