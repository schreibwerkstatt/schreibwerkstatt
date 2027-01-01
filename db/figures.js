// Facade des Figuren-Datenzugriffs. Die Umsetzung liegt in ./figures/:
// refs (fig_id↔id-Übersetzung, Namens-/Beleg-Auflösung), save (Match-Planung +
// die drei Reconcile-Modi), patch (figur-granulare Katalog-Pflege), catalog-validate
// (Form- und Identitäts-Prüfung des Katalog-PUT), aliases
// (dauerhafte Namens-Aliasse aus dem Merge), relation-edits (Löschen/Umhängen
// einzelner Beziehungen samt Löschmarke), active (SSoT «aktive Figur» der
// KI-Kontext-Loader), voices (Sprechweise je Figur für Lektorat/Abschnitts-Chat), events (Lebensereignisse, Soziogramm, nachgetragene
// Beziehungen) und queries (Lesepfade + der
// abgeleitete Auftritts-Index). Externe Konsumenten importieren nur diese Datei.

const { RELATION_INVERSES, dedupRelations, figIdMaps } = require('./figures/refs');
const { planFigurenMatch, saveFigurenToDb } = require('./figures/save');
const { activeFigureSql, countActiveFigures } = require('./figures/active');
const { listFigureAliasesByFigure, addFigureAliases } = require('./figures/aliases');
const { listFigureVoices, pagesNamingFigure } = require('./figures/voices');
const { PATCHABLE_FIELDS, validateFigurePatch, patchFigure, validateRestoreFields, restoreFigureAnalysis, deleteStaleFigures } = require('./figures/patch');
const { validateCatalogFiguren, checkCatalogIdentity } = require('./figures/catalog-validate');
const { updateFigurenEvents, updateFigurenSoziogramm, addFigurenBeziehungen } = require('./figures/events');
const { deleteFigureRelation, retargetFigureRelation } = require('./figures/relation-edits');
const {
  listFigurenWithDetails, getChapterFigures, rebuildFigureAppearances,
  getChapterFigureRelations, getFigureWithDetails,
} = require('./figures/queries');

module.exports = {
  planFigurenMatch,
  activeFigureSql,
  countActiveFigures,
  listFigureAliasesByFigure,
  addFigureAliases,
  listFigureVoices,
  pagesNamingFigure,
  PATCHABLE_FIELDS,
  validateFigurePatch,
  patchFigure,
  validateRestoreFields,
  restoreFigureAnalysis,
  deleteStaleFigures,
  validateCatalogFiguren,
  checkCatalogIdentity,
  RELATION_INVERSES,
  dedupRelations,
  figIdMaps,
  saveFigurenToDb,
  updateFigurenEvents,
  updateFigurenSoziogramm,
  addFigurenBeziehungen,
  deleteFigureRelation,
  retargetFigureRelation,
  listFigurenWithDetails,
  getChapterFigures,
  getChapterFigureRelations,
  getFigureWithDetails,
  rebuildFigureAppearances,
};
