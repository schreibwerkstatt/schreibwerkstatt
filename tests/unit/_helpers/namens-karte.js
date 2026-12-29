'use strict';
// Namens-Karte aus { Name: ID }, wie sie die Komplettanalyse nach Phase 2/3 weiterreicht.
const { NamensKarte } = require('../../../routes/jobs/komplett/namens-karte');

module.exports.karte = (namen = {}) => {
  const k = new NamensKarte();
  for (const [name, id] of Object.entries(namen)) k.setze(name, id);
  return k;
};
