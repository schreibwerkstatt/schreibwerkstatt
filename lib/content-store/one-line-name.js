'use strict';
// Namen sind einzeilig, egal woher sie kommen (Titelfeld, Import, Client): ein
// mitgeschriebener Umbruch zerrisse Titelzeile, Verzeichnis und Export.

const { singleLineName } = require('../esm-bridge').textClip();

/** Body eines Schreibaufrufs mit einzeiligem `name`; ohne `name` unveraendert. */
function oneLineName(body) {
  return typeof body?.name === 'string' ? { ...body, name: singleLineName(body.name) } : body;
}

module.exports = { oneLineName, singleLineName };
