// «Nächste Schritte»-Tile: bis zu drei Vorschläge aus den Buchdaten, jeder mit
// genau einer Aktion und dauerhaft wegklickbar (Alpine.store('hints'), Key je
// Buch — was in einem Buch erledigt ist, gilt nicht für das nächste). Rein
// abgeleitet, kein KI-Job: die Aktion öffnet nur die passende Karte bzw. legt
// eine Frage ins Eingabefeld des Buch-Chats (gesendet wird von Hand).
import { openOrClaim } from '../app/nav-intent.js';
import { openFirstReaderComment } from '../cards/share-link-comments.js';
import { IDEEN_CHECK_MIN, openAnchoredIdeenCount } from '../book/ideen-shared.js';
import { isChapterItem } from '../book/tree/chapter-items.js';

export const NEXT_STEPS_MAX = 3;
// Ab diesem Umfang lohnt die Figuren-Erkennung (Komplettanalyse).
const FIGUREN_MIN_CHARS = 20000;
// Ab so vielen Abschnitten trägt eine buchweite Frage (Reihenfolge, Bögen).
const BOOK_CHAT_MIN_PAGES = 8;
// Ab so vielen seit der letzten Komplettanalyse geänderten Abschnitten weist die
// Übersicht darauf hin, dass Figuren, Szenen, Orte usw. nicht mehr zum Text passen.
export const ANALYSIS_STALE_MIN_PAGES = 3;
// Buchtypen ohne Figurenensemble — dort ist «Figuren erkennen» kein Schritt.
const OHNE_FIGUREN = new Set(['tagebuch', 'journalismus', 'sachbuch', 'wissenschaft', 'essay', 'blog', 'lyrik']);

/**
 * Pure Auswahl (testbar ohne Alpine). Reihenfolge = Priorität.
 * @param {{ bookId, tree, ideen, figurenCount, figurenForbidden, figurenFailed, chars, buchtyp,
 *           pageCount, bookChatSessions, ideenChatUsed?, isFinished, isExcluded?, submissions?, readerComments? }} d
 *   `isExcluded(chapterId)` kaskadiert den Export-Ausschluss über die Vorfahren
 *   (_chapterRollup); ohne ihn zählt nur das Flag am Kapitel selbst.
 *   `figurenFailed`: der Figuren-Teil ist ausgefallen — eine leere Liste ist dann
 *   kein Befund, und ein weggeklickter Vorschlag bliebe dauerhaft weg.
 * @param {(key: string) => boolean} isOpen  Tipp-Key noch nicht weggeklickt
 * @returns {Array<{ kind, key, params }>}
 */
export function computeNextSteps(d, isOpen) {
  const out = [];
  const excluded = d.isExcluded || (() => false);
  // `keySuffix`: der Schritt gilt nur für einen Stand (Veraltet-Hinweis je
  // Analyse-Lauf) — wegklicken blendet ihn bis zum nächsten Lauf aus.
  const push = (kind, params = {}, keySuffix = '') => {
    const key = `overview.${kind}.${d.bookId}${keySuffix ? '.' + keySuffix : ''}`;
    if (isOpen(key)) out.push({ kind, key, params });
  };

  // Termine zuerst: Nachfassen fällig oder Einsendeschluss nah. Weggeklickt gilt
  // bis zum nächsten fälligen Termin (`latest`).
  if (d.submissions?.due > 0) push('submissionsDue', { n: d.submissions.due }, d.submissions.latest || '');

  // Offene Leser-Kommentare: jemand wartet auf eine Antwort. Weggeklickt gilt,
  // solange die Zahl gleich bleibt.
  if (d.readerComments > 0) push('readerComments', { n: d.readerComments }, String(d.readerComments));

  // Komplettanalyse veraltet: Abschnitte, die nach ihrem Ende geändert wurden.
  // Nur solche, die sie auch liest — ausgeschlossene Kapitel lässt sie weg.
  if (d.analysisAt) {
    const read = (d.pages || []).filter(p => !excluded(p.chapter_id));
    const n = read.filter(p => p.updated_at && p.updated_at > d.analysisAt).length;
    if (n >= ANALYSIS_STALE_MIN_PAGES) push('analysisStale', { n, total: read.length }, d.analysisAt);
  }

  // Erstes angelegtes, noch leeres Kapitel (ohne Unterkapitel, weder selbst
  // noch über ein Oberkapitel vom Export ausgeschlossen): dort steht die Schreibfront.
  // Im Tagebuch legt der Kalender die Einträge an, auch in einem leeren Jahr.
  if (!d.isFinished && d.buchtyp !== 'tagebuch') {
    const empty = (d.tree || []).find(c => isChapterItem(c)
      && !c.excluded && !excluded(c.id)
      && !c.hasChildren && !(c.pages || []).length
      && isOpen(`overview.emptyChapter.${d.bookId}.${c.id}`));
    // Ohne einen Abschnitt im Buch hat der Buch-Chat nichts zu lesen: dann ist
    // der erste Abschnitt der Schritt.
    if (empty) push(d.pageCount === 0 ? 'firstSection' : 'emptyChapter', { id: empty.id, name: empty.name || '' }, String(empty.id));
  }

  const anchored = openAnchoredIdeenCount(d.ideen);
  if (!d.ideenChatUsed && anchored >= IDEEN_CHECK_MIN) push('ideenCheck', { n: anchored });

  // Nach einer Komplettanalyse ist «keine Figuren» das Ergebnis, kein offener Schritt.
  if (!d.analysisAt && !d.figurenForbidden && !d.figurenFailed && d.figurenCount === 0 && d.chars >= FIGUREN_MIN_CHARS
      && !OHNE_FIGUREN.has(d.buchtyp)) push('figuren');

  if (d.bookChatSessions === 0 && d.pageCount >= BOOK_CHAT_MIN_PAGES) {
    push(d.buchtyp === 'tagebuch' ? 'bookChatDiary' : 'bookChat');
  }

  return out.slice(0, NEXT_STEPS_MAX);
}

export const nextStepsMethods = {
  overviewNextSteps() {
    const hints = Alpine.store('hints');
    if (!hints?.loaded) return [];
    // Beim Buchwechsel stehen noch die Daten des vorigen Buchs, die Hint-Keys
    // trügen aber schon die neue Buch-ID — ein Klick blendete dann im falschen
    // Buch einen Schritt dauerhaft aus.
    if (this.overviewShowsOtherBook()) return [];
    // Dasselbe für den Baum: er wechselt unabhängig von den Kacheln.
    if (String(window.__app?._treeBookId ?? '') !== String(this.overviewBookId)) return [];
    const tree = Alpine.store('nav').tree || [];
    const pages = Alpine.store('nav').pages || [];
    const rollup = this._chapterRollup();
    const latest = this.overviewLatest();
    const analysisAt = Alpine.store('jobs').alleAktualisierenLastRunAt;
    // Das Template ruft die Methode zweimal je Render (x-if + x-for), und der
    // Veraltet-Check läuft über alle Abschnitte. Deps: alles, was die Auswahl
    // liest — `hints.dismissed` wechselt beim Wegklicken seine Identität.
    const deps = [
      this.overviewBookId, tree, pages, rollup, latest, analysisAt, hints.dismissed,
      this.overviewIdeen, this.overviewFiguren, this.overviewForbidden, this.overviewLoadErrors,
      this.overviewBuchtyp, this.overviewBookChatSessions, this.overviewIsFinished,
      this.overviewSubmissions, hints.usedChats, Alpine.store('badges')?.shareCommentCounts,
    ];
    return this._memo('nextSteps', deps, () => computeNextSteps({
      bookId: this.overviewBookId,
      tree,
      ideen: this.overviewIdeen,
      figurenCount: (this.overviewFiguren || []).length,
      figurenForbidden: (this.overviewForbidden || []).includes('figuren'),
      figurenFailed: ['overview', 'figuren'].some(k => (this.overviewLoadErrors || []).includes(k)),
      chars: Number(latest?.chars) || 0,
      buchtyp: this.overviewBuchtyp,
      pageCount: pages.length,
      bookChatSessions: this.overviewBookChatSessions,
      ideenChatUsed: hints.chatUsed('ideen', this.overviewBookId),
      isFinished: this.overviewIsFinished,
      isExcluded: rollup.isExcluded,
      submissions: this.overviewSubmissions,
      readerComments: Object.values(Alpine.store('badges')?.shareCommentCounts || {}).reduce((sum, n) => sum + (Number(n) || 0), 0),
      analysisAt,
      pages,
    }, key => hints.isOpen(key)));
  },

  overviewNextStepText(s) {
    if (s.kind === 'analysisStale') return window.__app.tn('overview.next.analysisStale.text', s.params.n, s.params);
    if (s.kind === 'readerComments') return window.__app.tn('overview.next.readerComments.text', s.params.n, s.params);
    if (s.kind === 'submissionsDue') return window.__app.tn('overview.next.submissionsDue.text', s.params.n, s.params);
    return window.__app.t(`overview.next.${s.kind}.text`, s.params);
  },

  overviewNextStepAction(s) {
    return window.__app.t(`overview.next.${s.kind}.action`);
  },

  // Aktion ausführen und den Schritt wegklicken, sobald seine Karte offen ist:
  // hält eine Rückfrage (ungespeicherter Text) den Wechsel auf, bleibt er stehen.
  // Den Veraltet-Hinweis erledigt nur ein neuer Lauf (sein Key hängt daran) —
  // der Klick öffnet bloss den Umfangs-Dialog.
  async runOverviewNextStep(s) {
    const app = window.__app;
    const chat = (key, params) => app.openBookChatDraft(app.t(`overview.next.${key}.question`, params));
    const openCard = (flag, toggle) => openOrClaim(app, flag, () => app[toggle]());
    const ACTIONS = {
      emptyChapter: ['showBookChatCard', () => chat('emptyChapter', { name: s.params.name })],
      bookChat: ['showBookChatCard', () => chat('bookChat')],
      bookChatDiary: ['showBookChatCard', () => chat('bookChatDiary')],
      ideenCheck: ['showIdeenBoardCard', () => openCard('showIdeenBoardCard', 'toggleIdeenBoardCard')],
      figuren: ['showFiguresCard', () => openCard('showFiguresCard', 'toggleFiguresCard')],
      submissionsDue: ['showSubmissionsCard', () => openCard('showSubmissionsCard', 'toggleSubmissionsCard')],
      // Verschwindet, sobald alle erledigt sind.
      readerComments: [null, () => openFirstReaderComment(app)],
      // Verschwindet von selbst: das Kapitel ist danach nicht mehr leer.
      firstSection: [null, () => app._createFirstSection(s.params)],
      analysisStale: [null, () => app.alleAktualisieren()],
    };
    const [flag, run] = ACTIONS[s.kind] || [];
    await run?.();
    if (flag && app[flag]) Alpine.store('hints').dismiss(s.key);
  },
};
