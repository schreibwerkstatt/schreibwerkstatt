// Druckreife-Check — reine Helfer für Karte und Streifen (ohne Alpine).
// Server: lib/druckreife.js (liefert `items` mit `kind`/`severity`),
// Doku: docs/druckreife.md.

// Anzeige-Reihenfolge der Sektionen; eine Sektion bündelt verwandte Kinds.
// Blockierendes zuerst, dann die Hinweise. Ein Kind, das hier fehlt, landet in
// keiner Sektion: neuer Kind im Server ⇒ hier eintragen (Test prüft beides).
export const DRUCKREIFE_SECTIONS = [
  { key: 'todo',        kinds: ['todo'] },
  { key: 'xref',        kinds: ['xref'] },
  { key: 'cite',        kinds: ['cite'] },
  { key: 'emptyPage',   kinds: ['emptyPage'] },
  { key: 'isbn',        kinds: ['isbnInvalid'] },
  { key: 'editStatus',  kinds: ['bookNotFinished', 'editStatusUnset', 'editStatus', 'editStatusStale'] },
  { key: 'comment',     kinds: ['comment'] },
  { key: 'suggestion',  kinds: ['suggestion'] },
  { key: 'idee',        kinds: ['idee'] },
  { key: 'publication', kinds: ['pubMissing', 'isbnUnchecked'] },
  { key: 'submission',  kinds: ['exposeMissing', 'exposeStale', 'contactMissing'] },
];

// Prüfziele (lib/druckreife.js#DRUCKREIFE_TARGETS): Export oder Einreichung.
export const DRUCKREIFE_TARGETS = ['export', 'submission'];

export const DRUCKREIFE_KINDS = DRUCKREIFE_SECTIONS.flatMap(s => s.kinds);

// So viele Zeilen zeigt eine Sektion, bevor «alle anzeigen» erscheint.
export const SECTION_PREVIEW = 20;

// Karten, die den Streifen «n Punkte offen» tragen (Flag am Root → Prüfziel).
export const STRIP_HOSTS = {
  showPdfExportCard: 'export',
  showEpubExportCard: 'export',
  showDocxExportCard: 'export',
  showSubmissionsCard: 'submission',
};
export const STRIP_HOST_FLAGS = Object.keys(STRIP_HOSTS);

/** Prüfziel des Streifens: das der offenen Host-Karte, sonst `null`. */
export function stripTargetFor(app) {
  const flag = STRIP_HOST_FLAGS.find(f => app?.[f]);
  return flag ? STRIP_HOSTS[flag] : null;
}

// Ein Streifen gilt so lange als frisch; die Karte selbst lädt beim Öffnen neu.
export const STRIP_MAX_AGE_MS = 60_000;

/** Sektionen mit ihren Punkten; leere Sektionen fallen weg. Schwere einer
 *  Sektion = schwerster Punkt darin. */
export function druckreifeSections(items) {
  const list = Array.isArray(items) ? items : [];
  const out = [];
  for (const s of DRUCKREIFE_SECTIONS) {
    const rows = list.filter(it => s.kinds.includes(it.kind));
    if (!rows.length) continue;
    out.push({ key: s.key, rows, severity: rows.some(r => r.severity === 'block') ? 'block' : 'hint' });
  }
  return out;
}

/** i18n-Key + Parameter der Zeilenbeschreibung. `statusLabel` übersetzt eine
 *  Bearbeitungsstufe (Root-`t` mit `redaktion.status.<key>`). */
export function druckreifeRowText(item, t) {
  switch (item.kind) {
    case 'editStatus':
      return item.status
        ? t('druckreife.row.editStatus', { status: t('redaktion.status.' + item.status) })
        : t('druckreife.row.editStatusNone');
    case 'pubMissing':
      return t('druckreife.row.pubMissing', { field: t('druckreife.pub.' + item.field) });
    case 'xref':
      return t('druckreife.row.xref', { target: t('druckreife.xrefTarget.' + (item.target || 'chapter')) });
    default:
      return t('druckreife.row.' + item.kind);
  }
}

// Kinds, deren `snippet` wörtlich im Abschnitt steht und darum als Sprungmarke
// taugt (gotoPageById → passage-highlight). Ideen und Kommentartexte stehen
// nicht im Text; ein Kommentar nur mit verankertem Zitat (`quoted`).
const SNIPPET_IN_TEXT = new Set(['todo', 'xref', 'cite']);

/** Sprungmarke für `x-entity-ref` oder `undefined` (Sprung an den Anfang). */
export function druckreifeJumpSnippet(item) {
  if (!item?.snippet) return undefined;
  if (SNIPPET_IN_TEXT.has(item.kind)) return item.snippet;
  if ((item.kind === 'comment' || item.kind === 'suggestion') && item.quoted) return item.snippet;
  return undefined;
}

/** Sprungziel einer Zeile ohne Abschnitt: Root-Methode bzw. Einstellungs-Reiter.
 *  `null` = die Zeile springt über ihre Entitäts-Referenz. */
export function druckreifeAction(item) {
  if (item.pageId != null) return null;
  if (item.kind === 'idee') return item.chapterId != null ? null : { key: 'ideen', toggle: 'toggleIdeenBoardCard' };
  if (item.kind === 'editStatusUnset') return { key: 'organizer', toggle: 'toggleBookOrganizerCard' };
  if (item.kind === 'bookNotFinished') return { key: 'myBooks', toggle: 'toggleMyBooksCard' };
  if (item.kind === 'comment' || item.kind === 'suggestion') return { key: 'shareLinks', toggle: 'toggleShareLinksCard' };
  if (item.kind === 'pubMissing' || item.kind === 'isbnUnchecked' || item.kind === 'isbnInvalid') return { key: 'publication', settingsTab: 'publication' };
  if (item.kind === 'exposeMissing' || item.kind === 'exposeStale') return { key: 'expose', settingsTab: 'expose' };
  // `foreign`: die Kontaktdaten gehören dem Buch-Owner — nur er trägt sie nach.
  if (item.kind === 'contactMissing') return item.foreign ? null : { key: 'contact', userSettingsTab: 'general' };
  return null;
}

/** Text des Streifens in den Export-Karten, oder '' wenn nichts offen ist. */
export function druckreifeStripText(counts, tn) {
  const block = counts?.block || 0;
  const hint = counts?.hint || 0;
  if (!block && !hint) return '';
  if (!block) return tn('druckreife.strip.hints', hint);
  if (!hint) return tn('druckreife.strip.blocks', block);
  return tn('druckreife.strip.blocks', block) + ', ' + tn('druckreife.strip.hints', hint);
}
