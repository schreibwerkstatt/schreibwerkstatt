// Ideen-Vorschläge im Abschnitts-, Buch-, Recherche- und Plot-Chat (context_info.proposals
// einer Assistant-Nachricht, Typ `idee_create`, Format: lib/chat-idee-proposals.js;
// nur Abschnitts-Chat zusätzlich `idee_update` — Text/Stufe einer offenen Idee,
// «erledigt» mit geprüftem Beleg, normalizeChatIdeeUpdates).
// Je Chat über makeChatIdeeProposalMethods('<art>') gespreadet in chatMethods (chat.js),
// bookChatMethods (book-chat.js), researchChatMethods (research-chat.js) und
// plotChatMethods (plot-chat.js) — `this` ist die jeweilige Chat-Karte;
// das Fragment chat-idee-vorschlaege.html ruft nur die Methoden hier.
//
// Erfassen läuft über DIESELBE Route wie die Ideen-Karte (POST /ideen: Buch-ACL,
// Anker im Buch), danach hält PATCH /ideen/chat-proposal fest, DASS erfasst bzw.
// verworfen wurde — sonst stünde der Vorschlag nach einem Reload wieder offen
// da. Der Text lässt sich vor dem Erfassen bearbeiten (transient `_draft`).
// Transient am Vorschlagsobjekt: _draft, _editing, _busy, _error und
// _written/_appliedId (Idee angelegt, Status noch nicht — proposal-status.js#applyProposalOnce).

import { sendJson, fetchJson } from '../utils.js';
import { tFetchError } from '../i18n.js';
import { persistProposalStatus, applyProposalOnce, proposalApplyError, proposalBaseState } from './proposal-status.js';
import { trackChatProposal } from '../features-usage.js';
import { ideeUpdateRows, confirmIdeeBeleg } from './ideen-chat-proposals.js';
import { IDEE_OPEN_STATUSES } from '../book/ideen-shared.js';
import { bumpIdeenCount as _bumpIdeenCount, notifyIdeenChanged as _ideenChanged } from '../book/ideen-notify.js';

// Aktueller Stand der Idee eines idee_update (über die Liste ihres Ankers, gleiche
// Route wie die Ideen-Karte) — null = gibt es nicht mehr. Ohne Anker im Vorschlag:
// undefined (nicht prüfbar, die PATCH-Route entscheidet).
async function _currentIdee(p) {
  const s = p.scope;
  if (!s?.id || (s.kind !== 'page' && s.kind !== 'chapter')) return undefined;
  const list = await fetchJson(`/ideen?${s.kind === 'page' ? 'page_id' : 'chapter_id'}=${encodeURIComponent(s.id)}`);
  return (Array.isArray(list) ? list : []).find(i => i.id === p.idee_id) || null;
}

// Chats, die dieses Modul spreaden — die Art steht in der Herkunft der Idee
// (`chat_<art>`, lib/ideen-status.js#IDEE_SOURCE_KINDS) und im Nutzungs-Event.
export const CHAT_IDEE_KINDS = ['page', 'book', 'research', 'plot'];

/**
 * Methoden für einen Chat-Wirt; `ideen` nur für den Bereich «Aus Chats» im
 * Ideen-Board (ideen-board/chat-proposals.js). `chat` nennt den Chat ausdrücklich — eine
 * unbekannte Art ist ein Programmierfehler und wirft beim Laden.
 * @param {'page'|'book'|'research'|'plot'|'ideen'} chat
 */
export function makeChatIdeeProposalMethods(chat) {
  if (!CHAT_IDEE_KINDS.includes(chat) && chat !== 'ideen') throw new Error(`makeChatIdeeProposalMethods: unbekannter Chat ${chat}`);
  return {
    /** Ideen-Vorschläge einer Nachricht als [{ p, idx }] (idx = Index in proposals). */
    chatIdeeProposals(msg) {
      const list = msg?.role === 'assistant' ? msg.context_info?.proposals : null;
      if (!Array.isArray(list)) return [];
      return list.map((p, idx) => ({ p, idx })).filter(e => (e.p?.type === 'idee_create' && !e.p.aus_befund) || e.p?.type === 'idee_update');
    },

    /** Idee aus einem Widerspruch ohne Behebung (Logik-Prüfung, `aus_befund`), als
     *  [{ p, idx }] mit höchstens einem Eintrag — steht am Widerspruch selbst. */
    chatBefundIdeen(msg, n) {
      const list = msg?.context_info?.proposals;
      if (!Array.isArray(list)) return [];
      return list.map((p, idx) => ({ p, idx })).filter(e => e.p?.aus_befund && e.p.befund === n);
    },

    /** Feld-Zeilen eines idee_update (vorher → nachher, Text als Wort-Diff). */
    chatIdeeUpdateRows(p) { return ideeUpdateRows(p); },

    chatIdeeState(p) { return proposalBaseState(p); },

    editChatIdee(p) {
      if (p._draft == null) p._draft = p.fields?.content || '';
      p._editing = !p._editing;
    },

    async captureChatIdee(msg, idx) {
      const p = msg?.context_info?.proposals?.[idx];
      const app = window.__app;
      if (!p || p._busy || !msg.id) return;
      const content = String(p._draft ?? p.fields?.content ?? '').trim();
      if (!content) { p._error = app.t('chat.ideeEmpty'); return; }
      const bookId = parseInt(window.Alpine.store('nav').selectedBookId, 10);
      p._busy = true;
      p._error = '';
      // Ist die Idee schon angelegt und nur der Status-PATCH gescheitert, legt ein
      // zweiter Klick keine Dublette an, sondern holt nur den Status nach.
      const r = await applyProposalOnce('/ideen/chat-proposal', msg, idx, async () => {
        // Anker: Abschnitt ODER Kapitel — höchstens eins steht in fields; keins
        // (nur Plot-Chat) = Idee am Buch.
        // Herkunft = der vorschlagende Chat (Anzeige nur im Ideen-Board); der
        // Schlüssel (Nachricht + Index) sperrt zusätzlich serverseitig die Dublette.
        const row = await sendJson('/ideen', 'POST', {
          book_id: bookId, content,
          ...(p.fields.page_id != null ? { page_id: p.fields.page_id } : p.fields.chapter_id != null ? { chapter_id: p.fields.chapter_id } : {}),
          source: { kind: 'chat_' + chat, ref: `msg:${msg.id}:${idx}` },
        });
        // Der Server legt sie ggf. an einen anderen Anker (Einabschnitts-Kapitel →
        // Abschnitt, lib/idee-anchor.js) — gezählt wird, wo sie wirklich hängt.
        _bumpIdeenCount(row?.page_id != null || row?.chapter_id != null ? row : p.fields);
        _ideenChanged();
        // Erfasster Text ersetzt den Vorschlag in der Anzeige (lokal; der Server
        // hält nur den Status fest, die Idee selbst steht in `ideen`).
        p.fields = { ...p.fields, content };
        p._editing = false;
        return row?.id || null;
      });
      if (!r.ok) {
        // Schreibfehler: Server-Grund; angelegt, nur der Status fehlt: eigener
        // Hinweis (der nächste Klick holt nur den Status nach).
        if (r.phase !== 'cancelled') console.error('[captureChatIdee]', r.error);
        const err = proposalApplyError(r, { applyKey: 'ideenBoard.chat.applyError', statusKey: 'chat.ideeCaptureStatusError' });
        if (err) p._error = err;
      } else if (!r.already) {
        trackChatProposal(chat, 'applied', p.type);
      }
      p._busy = false;
    },

    // Änderung an einer bestehenden Idee übernehmen (nur Abschnitts-Chat): erst den
    // Beleg eines «erledigt» gegen den AKTUELLEN Abschnitt prüfen und den Stand der
    // Idee nachlesen (gelöscht → Hinweis, seither geändert → Rückfrage), dann über
    // dieselbe Route wie die Ideen-Karte (PATCH /ideen/:id) schreiben.
    async applyChatIdeeUpdate(msg, idx) {
      const p = msg?.context_info?.proposals?.[idx];
      const app = window.__app;
      if (!p || p.type !== 'idee_update' || p._busy || !msg.id) return;
      p._busy = true;
      p._error = '';
      try {
        if (!p._written) {
          if (!(await confirmIdeeBeleg(msg, idx, p, (s) => app.t('ideen.status.' + s)))) return;
          const cur = await _currentIdee(p);
          if (cur === null) { p._error = app.t('ideenBoard.chat.block.ideeGone'); return; }
          const b = p.before || {};
          const stale = cur && Object.keys(b).some(k => (cur[k] ?? null) !== (b[k] ?? null));
          if (stale && !(await app.appConfirm({ message: app.t('chat.ideeStaleConfirm') }))) return;
        }
        let row = null;
        const r = await applyProposalOnce('/ideen/chat-proposal', msg, idx, async () => {
          const f = p.fields || {};
          const body = {};
          for (const k of ['content', 'status']) if (k in f) body[k] = f[k];
          row = await sendJson(`/ideen/${p.idee_id}`, 'PATCH', body);
          return p.idee_id;
        });
        if (row) {
          // Offene Idee abgeschlossen bzw. wieder geöffnet: Plaketten nachziehen.
          const wasOpen = IDEE_OPEN_STATUSES.includes(p.before?.status ?? 'offen');
          const isOpen = IDEE_OPEN_STATUSES.includes(row.status);
          if (wasOpen !== isOpen) _bumpIdeenCount(row, isOpen ? 1 : -1);
          _ideenChanged();
        }
        if (r.ok) { if (!r.already) trackChatProposal(chat, 'applied', p.type); return; }
        const err = proposalApplyError(r, { applyKey: 'ideenBoard.chat.applyError', statusKey: 'chat.ideeUpdateStatusError' });
        if (err) p._error = err;
      } catch (e) {
        console.error('[applyChatIdeeUpdate]', e);
        p._error = tFetchError(e);
      } finally {
        p._busy = false;
      }
    },

    async toggleDiscardChatIdee(msg, idx) {
      const p = msg?.context_info?.proposals?.[idx];
      if (!p || p._busy || !msg.id) return;
      p._busy = true;
      p._error = '';
      try {
        const action = p.status === 'discarded' ? 'reopen' : 'discarded';
        await persistProposalStatus('/ideen/chat-proposal', msg, idx, action);
        trackChatProposal(chat, action === 'reopen' ? 'reopened' : 'discarded', p.type);
        p._editing = false;
      } catch (e) {
        console.error('[toggleDiscardChatIdee]', e);
        p._error = tFetchError(e);
      } finally {
        p._busy = false;
      }
    },
  };
}
