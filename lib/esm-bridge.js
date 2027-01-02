'use strict';
// Brücke vom CommonJS-Server zu den puren ESM-Modulen unter public/js/.
//
// Mehrere Sachlogiken sind bewusst SSoT im Browser-Bundle und werden vom Server
// mitbenutzt statt kopiert — das Quellen-Markup (sources/cite-html.js), die
// Zitierstile (sources/format.js), die Querverweise (xrefs/xref-html.js), die
// Diagramm-Notation (diagram/mermaid-html.js), das Tabellen-Markup
// (table/table-html.js), Avatar-Pips + Thread-Gruppierung der Share-Kommentare
// (avatar.js, editor/comment-threads.js), der Block-Merge beim Stale-Write
// (editor/shared/block-merge.js), der Fassungs-Diff fuer den Drift-Check
// (book-snapshot-diff.js), die Schullaufbahn-Rechnung (book/school-path.js),
// der Vergleichsschluessel der Zeitstrahl-Ereignisse (cards/ereignisse/model.js),
// die Stichtag-Rechnung von Berufsweg und Hobbys (book/figure-stationen.js),
// die Beziehungstypen der Figuren (book/beziehung-typen.js), die Export-
// Vorgaben des Fine-Tuning-Exports (book/finetune-profiles.js), die Status und
// Beziehungs-Typen der Plot-Werkstatt (book/plot/constants.js), das Karten- und
// Feature-Verzeichnis (cards/feature-registry.js, synchron), die Label-Keys
// der Job-Typen (job-type-labels.js, synchron über `jobTypeLabels()`), das
// Manuskript-Stream-Modell samt Renderer (manuscript-stream.js, -render.js).
// Der Server lädt sie per dynamic
// `import()`; das Ergebnis ist pro Pfad genau EIN Promise, das offen liegen
// bleibt (Node cached den Modulgraphen ohnehin, aber ohne diesen Memo entsteht
// pro Aufruf eine neue Promise-Kette).
//
// Das Gegenstück für die Prompts ist lib/prompts-loader.js: der braucht
// ZWEI isolierte Instanzen (Provider-Klassen) und darf hier NICHT mitfahren.

const path = require('path');
const { pathToFileURL } = require('url');

const REPO_ROOT = path.resolve(__dirname, '..');

const _cache = new Map();

/** Modul unter einem repo-relativen Pfad laden (memoisiert).
 *  `esm('public/js/sources/format.js')` → Promise des Modul-Namespace. */
function esm(relPath) {
  const key = String(relPath);
  let p = _cache.get(key);
  if (!p) {
    p = import(pathToFileURL(path.resolve(REPO_ROOT, key)).href);
    _cache.set(key, p);
  }
  return p;
}

/** Synchron laden: `require()` lädt ESM ab Node 22.12 direkt (engines >=24).
 *  Nur für Module ohne Top-Level-await, deren Importe ebenfalls pur sind — gebraucht,
 *  wo ein CJS-Modul den Wert beim Laden oder in einem synchronen Pfad braucht
 *  (Escape-Atome, Daten-Tabellen, ehemalige CJS-Spiegel). Node teilt den Modulgraphen
 *  mit `esm()`: beide Wege liefern dieselbe Instanz. */
function esmSync(relPath) {
  return require(path.resolve(REPO_ROOT, String(relPath)));
}

// Die vom Server geteilten Browser-Module als benannte Zugänge: so steht der
// Pfad einmal im Repo und nicht in jedem Konsumenten.
const citeHtml     = () => esm('public/js/sources/cite-html.js');
const sourceFormat = () => esm('public/js/sources/format.js');
const mermaidHtml  = () => esm('public/js/diagram/mermaid-html.js');
const mermaidTheme = () => esm('public/js/diagram/mermaid-theme.js');
const tableHtml    = () => esm('public/js/table/table-html.js');
const figureHtml   = () => esm('public/js/figure/figure-html.js');
const todoHtml     = () => esm('public/js/editor/shared/todo-html.js');
const escapeUtil   = () => esm('public/js/utils/escape.js');
const textMatch    = () => esm('public/js/utils/text-match.js');
const avatarUtil   = () => esm('public/js/avatar.js');
const commentThreads = () => esm('public/js/editor/comment-threads.js');
const blockMerge   = () => esm('public/js/editor/shared/block-merge.js');
const blockIds     = () => esm('public/js/editor/shared/block-ids.js');
const snapshotDiff = () => esm('public/js/book-snapshot-diff.js');
const schoolPath   = () => esm('public/js/book/school-path.js');
const ageAtModule  = () => esm('public/js/book/age-at.js');
const figureStationen = () => esm('public/js/book/figure-stationen.js');
const eventModel   = () => esm('public/js/cards/ereignisse/model.js');
const relationTypes = () => esm('public/js/book/beziehung-typen.js');
const finetuneProfiles = () => esm('public/js/book/finetune-profiles.js');
const plotConstants = () => esm('public/js/book/plot/constants.js');
const finetuneStudioFiles = () => esm('public/js/book/finetune-studio-files.js');
const manuscriptStream = () => esm('public/js/manuscript-stream.js');
const manuscriptRender = () => esm('public/js/manuscript-render.js');

/** Job-Typ → Label-Key (public/js/job-type-labels.js). Synchron, weil die Tabelle
 *  beim Modul-Laden von routes/jobs/shared/jobs.js gebraucht wird. */
const jobTypeLabels = () => esmSync('public/js/job-type-labels.js');
/** Feature- und Karten-Verzeichnis (public/js/cards/feature-registry.js), synchron. */
const featureRegistry = () => esmSync('public/js/cards/feature-registry.js');
/** HTML-/Regex-Escape-Atome (public/js/utils/escape.js), synchron für Server-Renderer. */
const escapeSync   = () => esmSync('public/js/utils/escape.js');
/** Fliesstext kürzen (public/js/utils/text-clip.js), synchron. */
const textClip     = () => esmSync('public/js/utils/text-clip.js');
/** Vergleichsschlüssel für Freitext (public/js/utils/text-key.js), synchron. */
const textKeyUtil  = () => esmSync('public/js/utils/text-key.js');
/** «Vorschlag von Hand eingearbeitet?» (public/js/utils/text-overlap.js), synchron. */
const textOverlap  = () => esmSync('public/js/utils/text-overlap.js');

/** Querverweis-Module zu EINEM Namespace verschmolzen. Die Aufrufer brauchen
 *  unterschiedliche Teilmengen (der Index nur Markup + Anker, der Renderer
 *  zusätzlich Nummerierung + Formatierung) — die Vereinigung ist billiger als
 *  zwei Varianten, weil `esm()` jedes Modul ohnehin nur einmal lädt. */
function xrefModules({ withRender = true } = {}) {
  const files = ['public/js/xrefs/xref-html.js', 'public/js/xrefs/xref-anchor.js'];
  if (withRender) files.push('public/js/xrefs/xref-number.js', 'public/js/xrefs/xref-format.js');
  return Promise.all(files.map(esm)).then(mods => Object.assign({}, ...mods));
}

module.exports = {
  esm,
  esmSync,
  escapeSync,
  textOverlap,
  textClip,
  textKeyUtil,
  jobTypeLabels,
  featureRegistry,
  citeHtml,
  sourceFormat,
  mermaidHtml,
  mermaidTheme,
  tableHtml,
  figureHtml,
  todoHtml,
  escapeUtil,
  textMatch,
  avatarUtil,
  commentThreads,
  blockMerge,
  blockIds,
  snapshotDiff,
  schoolPath,
  ageAtModule,
  figureStationen,
  eventModel,
  relationTypes,
  finetuneProfiles,
  finetuneStudioFiles,
  plotConstants,
  manuscriptStream,
  manuscriptRender,
  xrefModules,
};
