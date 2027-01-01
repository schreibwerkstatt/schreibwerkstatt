// Welche Jobs verändern, was Buchübersicht und Heute-Ring zeigen? Beide laden
// nach EVT.JOB_FINISHED im aktuellen Buch nach. Unabhängig vom Ausgang: ein
// abgebrochener Lauf hat meist schon einen Teil geschrieben.

// Legen Text an oder ersetzen ihn → Umfang, Snapshot-Verlauf, Import-Zähler
// (lib/import-baseline.js). Ohne Nachladen zählte der Heute-Ring den Import als
// heute geschrieben.
export const TEXT_JOB_TYPES = new Set([
  'folder-import', 'manuscript-import', 'book-import',
  'blog-import', 'blog-pull', 'blog-repull', 'hubspot-import', 'hubspot-pull',
]);

// Füllen eine Kachel der Buchübersicht.
export const OVERVIEW_JOB_TYPES = new Set([
  ...TEXT_JOB_TYPES,
  'komplett-analyse', 'komplett-delta', 'check', 'batch-check', 'review',
  'lexicon-scan', 'motif-scan', 'beat-anchor', 'rueckblick', 'ideen-auto-check',
]);

// Schreiben Kontinuitäts-Befunde → Knopf und Leiste am Notebook-Editor
// ($store.kontinuitaet). Die Karte lädt über ihren eigenen Poller.
export const KONTINUITAET_JOB_TYPES = new Set([
  'komplett-analyse', 'komplett-delta', 'kontinuitaet', 'kontinuitaet-recheck', 'faktencheck',
]);
