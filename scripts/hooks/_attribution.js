'use strict';
// Neues Rot am Turn-Ende: aus welcher Sitzung stammt es? Die roten Pruefungen laufen
// einzeln noch einmal: erst auf dem vollen Stand, dann auf der letzten Basis plus nur
// den Aenderungen EINER Sitzung, die eigenen zuerst.
//   einzeln gruen                  → wackelig (nur unter Last rot), gehoert niemandem
//   rot mit einer Sitzung          → gehoert ihr
//   mit keiner allein              → das Zusammenspiel bricht, gehoert allen
// Eine abgebrochene Nachpruefung zaehlt bei den eigenen Aenderungen als rot, bei
// fremden als unbekannt: im Zweifel sieht die Sitzung ihr Rot selbst.

/**
 * `rerun(wer, items)` → { red: Set, complete: boolean }; wer = 'all' oder eine Sitzung.
 * Liefert { owners: { pruefung: [sitzungen] }, flaky: [pruefungen] }.
 */
async function attribute({ items, me, others, rerun }) {
  const owners = {};
  const all = await rerun('all', items);
  const flaky = items.filter((i) => all.complete && !all.red.has(i));
  let rest = items.filter((i) => !flaky.includes(i));
  for (const who of [me, ...others]) {
    if (!rest.length) break;
    const { red, complete } = await rerun(who, rest);
    for (const i of rest) if (red.has(i) || (who === me && !complete)) owners[i] = [who];
    rest = rest.filter((i) => !owners[i]);
  }
  for (const i of rest) owners[i] = [me, ...others];
  return { owners, flaky };
}

module.exports = { attribute };
