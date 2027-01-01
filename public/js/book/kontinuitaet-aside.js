// Leiste «Kontinuität» neben dem Notebook-Editor: die offenen Befunde des offenen
// Abschnitts, mit Sprung an ihre Stellen (gespreadet in cards/kontinuitaet-aside-card.js).
// Auflösung der Stellen und Triage teilt sie mit der Karte (kontinuitaet-issue.js).

import { highlightOccurrenceOnPage } from './passage-highlight.js';
import { kontinuitaetIssueMethods } from './kontinuitaet-issue.js';
import { kontinuitaetSeverity, KONTINUITAET_SEVERITIES } from './kontinuitaet-view.js';
import { isOpenIssue, issueOnPage } from '../cards/kontinuitaet-store.js';
import { decodeEntities } from '../html-text.js';
import { BLOCK_TAG } from '../utils/text-match.js';
import { quoteIndex, locateQuote, quotedPart } from '../shared/text-search/quotes.js';

const _rank = (i) => KONTINUITAET_SEVERITIES.indexOf(kontinuitaetSeverity(i));

// Abschnitts-HTML als Text: Blockgrenzen trennen Wörter, Auszeichnung mitten im
// Wort nicht.
const _pageText = (html) => decodeEntities(html.replace(/<[^<>]+>/g, tag => (BLOCK_TAG.test(tag) ? ' ' : '')));

/** Zustand der Leiste; `seen` und `gone` merken sich Fundstellen dieser Sitzung. */
export function kontinuitaetAsideState() {
  return {
    _memos: {},
    // Hier gerade erledigte Befunde { id: pageId }: sie bleiben bis zum
    // Abschnittswechsel stehen, damit ein Fehlklick rückgängig zu machen ist.
    kontAsideHandled: {},
    // Stellen, die ein Sprung im Text nicht fand: { key: HTML-Stand }.
    kontAsideGone: {},
  };
}

// Schon einmal gefundene Stellen. Modul-Variable statt State: wird beim Rendern
// geschrieben, ein reaktives Feld stiesse den Render selbst wieder an.
const _seen = new Set();

export const kontinuitaetAsideMethods = {
  ...kontinuitaetIssueMethods,
  // Die Liste ist nicht memoisiert, es gibt nichts zu verwerfen.
  _invalidateKontinuitaetSort() {},

  kontAsidePageId() { return window.__app.currentPage?.id ?? null; },

  /** Offene Befunde des Abschnitts, schwerste zuerst; eben erledigte bleiben an ihrem Platz. */
  kontAsideIssues() {
    const pageId = this.kontAsidePageId();
    return Alpine.store('kontinuitaet').issues()
      .filter(i => issueOnPage(i, pageId) && (isOpenIssue(i) || this.kontAsideHandled[i.id] === pageId))
      .sort((a, b) => _rank(a) - _rank(b));
  },

  // Gespeicherter Text des Abschnitts in Suchform; null, solange er lädt.
  _kontAsideText() {
    const app = window.__app;
    const html = app.originalHtml;
    if (app.pageContentLoading || typeof html !== 'string') return null;
    return this._memo('pageText', [html], () => quoteIndex(_pageText(html)));
  },

  // Steht das Zitat noch im offenen Abschnitt?
  //   found    ja
  //   changed  nein, und der Abschnitt wurde seit dem Prüflauf bearbeitet
  //   differs  nein, aber unbearbeitet: die Prüfung hat sinngemäss zitiert
  //   ''       nicht zu sagen (kein Zitat, Text lädt noch)
  _kontAsideStand(key, quote, issue) {
    const index = quote ? this._kontAsideText() : null;
    if (!index) return '';
    const gone = this.kontAsideGone[key] === window.__app.originalHtml;
    if (!gone && locateQuote(index, quote)) { _seen.add(key); return 'found'; }
    return issue.changed || gone || _seen.has(key) ? 'changed' : 'differs';
  },

  /** Die Stellen A und B eines Befunds, wie die Leiste sie zeigt. */
  kontAsideStellen(issue) {
    const here = this.kontAsidePageId();
    return [['a', issue.stelle_a, issue.page_a_id], ['b', issue.stelle_b, issue.page_b_id]]
      .filter(([, stelle]) => stelle)
      .map(([side, stelle, anchor]) => {
        const key = `${issue.id}:${side}`;
        const quote = quotedPart(stelle);
        if (this.kontinuitaetStelleErzaehlzeit(issue, side)) {
          return { key, here: false, zeit: true, place: '', text: stelle, quote: '', pageId: null, stand: '' };
        }
        if (anchor === here) {
          return { key, here: true, zeit: false, place: '', text: quote || stelle, quote, pageId: here, stand: this._kontAsideStand(key, quote, issue) };
        }
        const hit = this._kontinuitaetResolveStelleDetail(stelle, issue, side);
        const exact = hit && !hit.chapterRef && !hit.approx;
        return {
          key, here: false, zeit: false, stand: '',
          place: exact ? hit.page.name : '',
          // Ohne sicheren Abschnitt trägt der Stellen-Text selbst das Kapitel.
          text: exact ? (quote || stelle) : stelle,
          quote: exact ? quote : '',
          pageId: hit?.page?.id ?? null,
        };
      });
  },

  /** Führt ein Klick auf die Stelle irgendwohin? */
  kontAsideCanJump(st) {
    return st.here ? st.stand === 'found' : st.pageId != null;
  },

  kontAsideJump(st) {
    if (!this.kontAsideCanJump(st)) return null;
    const app = window.__app;
    if (!st.here) return app.gotoPageById(st.pageId, { snippet: st.quote, exact: true });
    const html = app.originalHtml;
    // Ungespeichert umgeschrieben: gespeichert steht das Zitat noch, im Editor nicht mehr.
    highlightOccurrenceOnPage(st.quote, { pageId: st.pageId, exact: true, onMiss: () => { this.kontAsideGone[st.key] = html; } });
    return null;
  },

  kontAsideResolve(issue) { this._kontAsideKeep(issue); return this.kontinuitaetToggleResolved(issue); },
  kontAsideDismiss(issue) { this._kontAsideKeep(issue); return this.kontinuitaetToggleDismissed(issue); },
  _kontAsideKeep(issue) { this.kontAsideHandled[issue.id] = this.kontAsidePageId(); },

  /** Befund als Entwurf in den Abschnitts-Chat; gesendet wird nichts. */
  kontAsideDiscuss(issue) {
    const app = window.__app;
    const stellen = [issue.stelle_a, issue.stelle_b].filter(Boolean).join(' ↔ ');
    return app.openPageChatDraft([
      app.t('kontinuitaet.aside.chatIntro'),
      issue.beschreibung,
      stellen && app.t('kontinuitaet.aside.chatStellen', { stellen }),
      issue.empfehlung && app.t('kontinuitaet.aside.chatEmpfehlung', { text: issue.empfehlung }),
      app.t('kontinuitaet.aside.chatFrage'),
    ].filter(Boolean).join('\n'));
  },
};
