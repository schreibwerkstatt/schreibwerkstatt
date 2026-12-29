// Wie oft tritt eine Figur in einem Kapitel auf? SSoT für alle Lesestellen von
// `figure_appearances.haeufigkeit` (Alias der Tabelle als Parameter).
//
// Gezählt werden die aktiven Szenen des Kapitels. Die gespeicherte Häufigkeit ist
// eine KI-Angabe, die ohne Wert auf 1 fällt und Hauptfiguren damit unterzählt; sie
// gilt nur, wo das Kapitel keine Szene mit der Figur hat. Read-time statt im Index:
// Szenen-Edits wirken sofort, und der Aufbau in der Komplettanalyse bleibt unberührt.
const appearanceCountSql = (fa = 'fa') => `COALESCE(NULLIF((
  SELECT COUNT(*) FROM scene_figures ac_sf
    JOIN figure_scenes ac_fs ON ac_fs.id = ac_sf.scene_id
   WHERE ac_sf.figure_id = ${fa}.figure_id AND ac_fs.chapter_id = ${fa}.chapter_id AND ac_fs.stale = 0
), 0), ${fa}.haeufigkeit, 1)`;

module.exports = { appearanceCountSql };
