// «Wo kann ich einreichen?» — Slice der Karte «Einreichungen», Fragment
// submissions-find.html. Übergibt dem Recherche-Chat eine vorbelegte Frage
// (EVT.RESEARCH_CHAT_ASK, chat/research-chat-ask.js); gesendet wird sie vom User.
// Der Chat schlägt Adressaten einzeln vor, übernommen erscheinen sie hier als
// «geplant». Doku: docs/einreichungen.md#verlagsrecherche-im-recherche-chat.

import { EVT } from '../events.js';
import { selectedBookId } from './book-guard.js';
import { ACTIONS, hiddenForBuchtyp } from './feature-registry.js';

const FIND_KINDS = ['agentur', 'verlag', 'wettbewerb', 'stipendium'];
// Schon eingetragene Adressaten in der Frage: der Chat soll neue bringen.
const KNOWN_MAX = 20;

export function submissionFindState() {
  return { subFindOpen: false };
}

export const submissionFindMethods = {
  /** Nur, wo der Recherche-Chat das Werkzeug anbietet: Chat eingeschaltet,
   *  Schreibrecht, Buchtyp mit Exposé (routes/jobs/research-chat.js). */
  subCanFind() {
    if (!this.subCanEdit() || !window.Alpine.store('config')?.researchChatEnabled) return false;
    return !hiddenForBuchtyp(ACTIONS.find(f => f.key === 'action.expose'), window.__app.currentBuchtyp?.());
  },

  toggleSubFind() { this.subFindOpen = !this.subFindOpen; },

  subFindKinds() { return FIND_KINDS; },

  subFindQuestion(kind) {
    const app = window.__app;
    const known = [...new Set((this.submissions || []).filter(s => s.kind === kind).map(s => s.recipient))].slice(0, KNOWN_MAX);
    return [
      app.t('submissions.find.question.' + kind),
      known.length ? app.t('submissions.find.known', { list: known.join(', ') }) : '',
    ].filter(Boolean).join(' ');
  },

  askWhereToSubmit(kind) {
    const bookId = selectedBookId();
    if (!bookId || !this.subCanFind()) return;
    this.subFindOpen = false;
    window.dispatchEvent(new CustomEvent(EVT.RESEARCH_CHAT_ASK, {
      detail: { bookId, question: this.subFindQuestion(kind) },
    }));
  },
};
