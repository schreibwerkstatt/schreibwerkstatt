'use strict';
const { db } = require('../../../db/schema');
const { getBookSettings } = require('../../../db/book-settings');

/** figures.id der Ich-Erzählstimme, die an jede Szene gehört — oder null. Nur bei
 *  Ich-Perspektive des Buchs (`book_settings.erzaehlperspektive`, nicht «gemischt»:
 *  dort trägt eine Ich-Stimme oft nur einzelne Kapitel) und genau einer aktiven Figur
 *  mit `ist_erzaehler`. Die Ich-Stimme erlebt jede Szene ihrer Erzählung, das Modell
 *  trägt sie aber oft nicht in `figuren_namen` ein, weil ihr Name im Text kaum steht. */
function ichErzaehlerFigureId(bookIdInt, email) {
  if (getBookSettings(bookIdInt)?.erzaehlperspektive !== 'ich') return null;
  const rows = db.prepare(
    'SELECT id FROM figures WHERE book_id = ? AND user_email IS ? AND ist_erzaehler = 1 AND stale = 0'
  ).all(bookIdInt, email);
  return rows.length === 1 ? rows[0].id : null;
}

module.exports = {
  ichErzaehlerFigureId,
};
