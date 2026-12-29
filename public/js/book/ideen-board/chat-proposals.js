// «Aus Chats, nicht festgehalten»: neue Ideen, die einer der fünf Chats
// vorgeschlagen hat und die weder festgehalten noch verworfen sind
// (GET /ideen/chat-proposals/open, Regeln: lib/open-idee-proposals.js).
// Gezeigt werden die jüngsten, ältere auf Wunsch: vieles davon ist im Text längst
// erledigt, eine Gesamtzahl wäre keine Pendenzenliste.
// Festhalten/Verwerfen: dieselben Methoden wie an der Chat-Antwort.
// `this` = die ideenBoardCard-Instanz.

import { fetchJson } from '../../utils.js';
import { loadToken } from '../../cards/book-guard.js';
import { CHAT_IDEE_KINDS, makeChatIdeeProposalMethods } from '../../chat/chat-idee-proposals.js';
import { proposalBaseState } from '../../chat/proposal-status.js';
import { openChatMessage } from '../../chat/chat-jump.js';

const METHODS = Object.fromEntries([...CHAT_IDEE_KINDS, 'ideen'].map(k => [k, makeChatIdeeProposalMethods(k)]));

// Zeile der Route → Nachricht in der Form, die die Chat-Methoden erwarten
// (`proposals[index]`), damit es nur EINEN Schreibweg gibt.
function toEntry(row) {
  const proposals = [];
  proposals[row.index] = {
    type: 'idee_create',
    fields: {
      content: row.content,
      ...(row.page_id != null ? { page_id: row.page_id } : row.chapter_id != null ? { chapter_id: row.chapter_id } : {}),
    },
    begruendung: row.begruendung,
  };
  return { key: `${row.message_id}:${row.index}`, row, msg: { id: row.message_id, context_info: { proposals } } };
}

export const ideenBoardChatProposals = {
  // Still: der Bereich ist Beiwerk — scheitert das Laden, bleibt der alte Stand.
  async loadChatProposals() {
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId || !window.__app?.canEdit()) { this.resetChatProposals(); return; }
    const isCurrent = loadToken(this, '_chatProposalSeq', bookId);
    try {
      const data = await fetchJson(`/ideen/chat-proposals/open?book_id=${bookId}`);
      // Mitten im Festhalten nicht austauschen: der Status hängt am alten Objekt.
      if (!isCurrent() || this.chatProposals.some(e => this.chatProposalOf(e)._busy)) return;
      this.chatProposalDays = data?.recent_days || 30;
      this.chatProposals = (data?.items || []).map(toEntry);
    } catch (e) {
      console.error('[loadChatProposals]', e);
    }
  },
  resetChatProposals() {
    this._chatProposalSeq = (this._chatProposalSeq || 0) + 1;
    this.chatProposals = [];
    this.chatProposalsOlder = false;
  },

  // Steht das Gespräch gerade im Ideen-Chat daneben, gilt DESSEN Nachricht: beide
  // Stellen zeigen denselben Zustand, und hier fällt weg, was dort erledigt wurde.
  _chatProposalMsg(e) {
    const shown = e.row.kind === 'ideen' && (this.ideenChatMessages || []).find(m => m.id === e.msg.id);
    return shown?.context_info?.proposals?.[e.row.index] ? shown : e.msg;
  },
  chatProposalOf(e) { return this._chatProposalMsg(e).context_info.proposals[e.row.index]; },
  openChatProposals() { return this.chatProposals.filter(e => proposalBaseState(this.chatProposalOf(e)) === 'open'); },
  recentChatProposals() { return this.openChatProposals().filter(e => e.row.recent); },
  olderChatProposalCount() { return this.openChatProposals().length - this.recentChatProposals().length; },
  shownChatProposals() { return this.chatProposalsOlder ? this.openChatProposals() : this.recentChatProposals(); },

  chatProposalMeta(e) {
    const app = window.__app;
    return `${app.t('ideen.source.' + `chat_${e.row.kind}`)}, ${app.formatDate(e.row.created_at)}`;
  },
  // Ist der Vorschlag danach nicht mehr offen, fällt die Zeile von selbst weg.
  async captureChatProposal(e) {
    await METHODS[e.row.kind].captureChatIdee(this._chatProposalMsg(e), e.row.index);
    if (proposalBaseState(this.chatProposalOf(e)) === 'applied') await this.loadBoard({ silent: true });
  },
  async discardChatProposal(e) {
    await METHODS[e.row.kind].toggleDiscardChatIdee(this._chatProposalMsg(e), e.row.index);
  },

  canOpenChatProposal(e) { return e.row.kind !== 'research' || !!Alpine.store('config').researchChatEnabled; },
  openChatProposal(e) {
    return openChatMessage({
      kind: e.row.kind, sessionId: e.row.session_id, messageId: e.row.message_id, pageId: e.row.session_page_id,
    });
  },
};
