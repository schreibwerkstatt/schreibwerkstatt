// Job-Typ → i18n-Key seines Anzeigenamens. EINE Tabelle für jede Stelle, die
// einen Job-Typ beschriftet: Job-Statistik («Meine Statistik», Kachel «KI-Jobs»,
// Server liefert den Key als `typeLabel`), Admin-Nutzung (Jobs, Kosten nach Typ,
// Verhalten) und der Kostenblock «Eigener KI-Zugang» im Profil. Der Server lädt
// das Modul über lib/esm-bridge.js (`jobTypeLabels()`), der Browser importiert es.
//
// Die Keys müssen platzhalterfrei sein: übersetzt wird OHNE Parameter-Map. Ein
// parametrisiertes Job-Label ('job.label.docxExport' = "Word-Export ({profile})")
// braucht hier einen eigenen Typ-Key, sonst steht "{profile}" in der Tabelle.
// Gegated durch tests/unit/job-type-labels.test.mjs.
//
// Pure Daten, keine Imports: der Server lädt die Datei synchron.

export const JOB_TYPE_LABELS = Object.freeze({
  'check':                 'job.label.check',
  'batch-check':           'job.label.batchCheck',
  'komplett-analyse':      'job.label.komplett',
  'komplett-delta':        'job.label.komplettDelta',
  'kontinuitaet':          'job.label.kontinuitaet',
  'kontinuitaet-recheck':  'job.label.kontinuitaetRecheckType',
  'review':                'job.label.review',
  'chapter-review':        'job.label.chapterReview',
  'book-chat':             'job.label.bookChat',
  'chat':                  'job.label.chat',
  'synonym':               'job.label.synonym',
  'finetune-export':       'job.label.finetuneExport',
  'folder-import':         'job.label.folderImport',
  'manuscript-import':     'job.label.manuscriptImport',
  'word-review':           'job.label.wordReview',
  'geocode-resolve':       'job.label.geocodeResolveType',
  'pdf-export':            'job.label.pdfExport',
  'epub-export':           'job.label.epubExport',
  'book-import':           'job.label.bookImport',
  'blog-import':           'job.label.blogImport',
  'blog-pull':             'job.label.blogPull',
  'blog-push':             'job.label.blogPush',
  'blog-reconcile':        'job.label.blogReconcile',
  'blog-repull':           'job.label.blogRepull',
  'hubspot-import':        'job.label.hubspotImport',
  'hubspot-images':        'job.label.hubspotImages',
  'hubspot-pull':          'job.label.hubspotPull',
  'hubspot-stats':         'job.label.hubspotStats',
  'hubspot-state':         'job.label.hubspotState',
  'hubspot-push':          'job.label.hubspotPush',
  'hubspot-reconcile':     'job.label.hubspotReconcile',
  'werkstatt-brainstorm':  'job.label.werkstattBrainstorm',
  'werkstatt-consistency': 'job.label.werkstattConsistency',
  'plot-brainstorm':       'job.label.plotBrainstormType',
  'plot-consistency':      'job.label.plotConsistency',
  'plot-abgleich':         'job.label.plotAbgleich',
  'docx-export':           'job.label.docxExportType',
  'submission-package':    'job.label.submissionPackage',
  'embed-index':           'job.label.embedIndex',
  'motif-scan':            'job.label.motivScan',
  'motif-brainstorm':      'job.label.motivBrainstorm',
  'motif-consistency':     'job.label.motivConsistency',
  'beat-anchor':           'job.label.beatAnchor',
  'figur-anchor':          'job.label.figurAnchor',
  'erzaehlprofil':         'job.label.erzaehlprofil',
  'faktencheck':           'job.label.faktencheck',
  'lexicon-scan':          'job.label.lexiconScan',
  'redundancy':            'job.label.redundancy',
  'semantic-learning':     'job.label.semanticLearning',
  'book-map':              'job.label.bookMap',
  'book-map-label':        'job.label.bookMapLabel',
  'research-chat':         'job.label.researchChat',
  'plot-chat':             'job.label.plotChat',
  'ideen-chat':            'job.label.ideenChat',
  'ideen-auto-check':      'job.label.ideenAutoCheck',
  'research-link':         'job.label.researchLink',
  'research-link-check':   'job.label.researchLinkCheck',
  'research-crosscheck':   'job.label.researchCrosscheck',
  'rueckblick':            'job.label.rueckblickType',
  'page-summaries':        'job.label.pageSummaries',
  'expose':                'job.label.exposeType',
  'cover-letter':          'job.label.coverLetter',
  'source-detect':         'job.label.sourceDetect',
  'source-pdf-draft':      'job.label.sourcePdfDraft',
  'source-embed-index':    'job.label.sourceEmbedIndex',
  'chat-embed-index':      'job.label.chatEmbedIndex',
  'stilprofil':            'job.label.stilprofil',
  'autorenprofil':         'job.label.autorenprofil',
  'struktur-check':        'job.label.strukturCheck',
  'headline-variants':     'job.label.headlineVariants',
  'interview-transcribe':  'job.label.interviewTranscribe',
  'figur-innenleben':      'job.label.figurInnenleben',
  'figur-alter':           'job.label.figurAlter',
  'schulweg-vorschlag':    'job.label.schulwegVorschlag',
  'figuren-naehe':         'job.label.figurenNaehe',
  'stationen-vorschlag':   'job.label.stationenVorschlag',
});

// Chat-Verbrauch steht im Kosten-Ledger unter der Chat-Art (`chat_sessions.kind`),
// nicht unter dem Job-Typ — die Kostenauswertungen mischen beide Achsen.
export const CHAT_KIND_LABELS = Object.freeze({
  page:     'admin.usage.behavior.chat.page',
  book:     'admin.usage.behavior.chat.book',
  research: 'admin.usage.behavior.chat.research',
  plot:     'admin.usage.behavior.chat.plot',
  ideen:    'admin.usage.behavior.chat.ideen',
});

/** Label-Key für einen Typ aus `job_runs.type` bzw. `ai_cost_ledger.type`
 *  (Job-Typ oder Chat-Art); `null`, wenn der Typ unbekannt ist. */
export function usageTypeLabelKey(type) {
  return JOB_TYPE_LABELS[type] || CHAT_KIND_LABELS[type] || null;
}
