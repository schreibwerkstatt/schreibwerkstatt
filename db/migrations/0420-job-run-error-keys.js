'use strict';
// job_runs.error trägt i18n-Keys («Meine Statistik» übersetzt sie). Zwei Stellen schrieben
// deutschen Klartext — Abbruch in der Warteschlange und Prozess-Ende; Altzeilen umstellen.
module.exports = {
  version: 420,
  up(db) {
    const set = db.prepare('UPDATE job_runs SET error = ? WHERE error = ?');
    set.run('job.cancelled', 'Abgebrochen');
    set.run('job.error.processDied', 'Job-Prozess gestorben (Server-Neustart oder Absturz)');
  },
};
