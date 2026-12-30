// Status eines Chat-Vorschlags persistieren — Frontend-Gegenstück zur geteilten
// Server-Fabrik routes/chat-proposal-status.js. Konsumenten: Plot-Chat
// (PATCH /plot/chat-proposal, plot-chat-proposals.js), Ideen-Chat und die
// Ideen-Vorschläge aus Abschnitts-, Buch- und Recherche-Chat (PATCH
// /ideen/chat-proposal, ideen-chat-proposals.js bzw. chat-idee-proposals.js),
// Änderungsvorschläge des Recherche-Chats (PATCH /research/chat-proposal,
// research-chat-changes.js: nur Status + Grundzustand, Übernehmen hat dort eine
// eigene Route). Dazu Übernehmen/Verwerfen der Board-Chats (Plot, Ideen) als
// Fabrik `makeProposalApplyMethods` samt dem Prädikat «übernehmbar».

import { fetchJson } from '../utils.js';
import { tFetchError, tRaw } from '../i18n.js';
import { trackChatProposal } from '../features-usage.js';
import { bookStill } from '../cards/book-guard.js';

/** Persistierter Grundzustand: 'applied' | 'discarded' | 'open'. Die Chats
 *  verfeinern ihn gegen ihren Bestand (z.B. «übernommen, aber Angelegtes weg»). */
export function proposalBaseState(p) {
  if (p?.applied_at) return 'applied';
  return p?.status === 'discarded' ? 'discarded' : 'open';
}

/**
 * Darf der Vorschlag (jetzt) übernommen werden? `st` = Zustand des Chats
 * ({ state, blocked }). Eine Blockade sperrt nur, solange nichts geschrieben ist:
 * ist das Board schon geändert (`_written`) und fehlt nur der Status, holt ein
 * Klick den Status nach — auch wenn der Bestand jetzt blockieren würde (die
 * gemergte Idee ist weg, die Verknüpfung steht schon). Gilt für Knopf UND Code.
 */
export function proposalCanApply(st, p) {
  return st?.state === 'open' && (!st.blocked || !!p?._written);
}

// Felder, die der Server am Vorschlag führt; transiente (_busy, _error, _written, …) bleiben.
const PERSISTED_KEYS = ['applied_at', 'applied_id', 'status', 'claimed_at'];

function _adopt(msg, index, proposal) {
  const p = msg?.context_info?.proposals?.[index];
  if (p && proposal) {
    for (const k of PERSISTED_KEYS) {
      if (k in proposal) p[k] = proposal[k];
      else delete p[k];
    }
  }
}

/**
 * Setzt den Status von msg.context_info.proposals[index] auf dem Server
 * (action: 'applied' | 'discarded' | 'reopen') und übernimmt den persistierten
 * Stand ins Vorschlagsobjekt. Wirft bei Fehler (fetchJson).
 *
 * `409 PROPOSAL_ALREADY_APPLIED` ist kein Fehler, sondern der Stand: der
 * Vorschlag ist schon übernommen (anderer Tab, verlorene Antwort eines ersten
 * Versuchs). Der Server schickt den gespeicherten Vorschlag mit; er wird
 * übernommen und zurückgegeben (`already: true`), nichts wird überschrieben.
 */
export async function persistProposalStatus(url, msg, index, action, appliedId = null, { force = false } = {}) {
  let res;
  try {
    res = await fetchJson(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message_id: msg.id, index, action,
        ...(appliedId ? { applied_id: appliedId } : {}),
        ...(force ? { force: true } : {}),
      }),
    });
  } catch (e) {
    if (e?.status === 409 && e.code === 'PROPOSAL_ALREADY_APPLIED' && e.body?.proposal) {
      _adopt(msg, index, e.body.proposal);
      return { ...e.body.proposal, already: true };
    }
    throw e;
  }
  _adopt(msg, index, res?.proposal);
  return res?.proposal || null;
}

/**
 * Einen Vorschlag übernehmen, ohne ihn doppelt zu schreiben: `write()` legt an
 * bzw. ändert über die regulären Routen und liefert die id des Angelegten bzw.
 * Geänderten; danach hält `persistProposalStatus` den Status fest. Scheitert
 * nur der Status, merkt sich der Vorschlag (transient `_written`, `_appliedId`),
 * dass das Board schon geschrieben ist — ein zweiter Klick holt nur den Status
 * nach, statt ein Duplikat anzulegen.
 *
 * Vor dem Schreiben reserviert der Server den Vorschlag (`claim`): ein anderer Tab,
 * der ihn schon übernommen hat, liefert den Stand zurück (`already`), statt dass
 * hier ein zweites Mal geschrieben wird. Hängt eine Reservierung ohne Bestätigung
 * (Status-PATCH eines früheren Versuchs verloren, die transiente Markierung mit
 * dem Nachladen weg), fragt `confirmReclaim()` nach, ob trotzdem geschrieben wird.
 * → { ok: true, already? } | { ok: false, phase: 'write'|'persist'|'cancelled', error }
 */
function _confirmReclaim() {
  const app = typeof window !== 'undefined' ? window.__app : null;
  if (!app?.appConfirm) return Promise.resolve(false);
  return app.appConfirm({ message: app.t('chat.proposalReclaimConfirm') });
}

export async function applyProposalOnce(url, msg, index, write, { confirmReclaim = _confirmReclaim } = {}) {
  const p = msg?.context_info?.proposals?.[index];
  if (!p) return { ok: false, phase: 'write', error: new Error('proposal missing') };
  if (!p._written) {
    try {
      const claimed = await persistProposalStatus(url, msg, index, 'claim');
      if (claimed?.already) return { ok: true, already: true };
    } catch (error) {
      if (error?.status !== 409 || error.code !== 'PROPOSAL_CLAIMED') return { ok: false, phase: 'write', error };
      if (!confirmReclaim || !(await confirmReclaim())) return { ok: false, phase: 'cancelled', error };
      try {
        const claimed = await persistProposalStatus(url, msg, index, 'claim', null, { force: true });
        if (claimed?.already) return { ok: true, already: true };
      } catch (e) {
        return { ok: false, phase: 'write', error: e };
      }
    }
    try {
      p._appliedId = (await write()) ?? null;
      p._written = true;
    } catch (error) {
      // Nichts geschrieben: Reservierung freigeben (best effort — scheitert auch
      // das, fragt der nächste Klick nach).
      persistProposalStatus(url, msg, index, 'unclaim').catch(() => {});
      return { ok: false, phase: 'write', error };
    }
  }
  try {
    await persistProposalStatus(url, msg, index, 'applied', p._appliedId);
  } catch (error) {
    return { ok: false, phase: 'persist', error };
  }
  delete p._written;
  delete p._appliedId;
  return { ok: true };
}

/**
 * Fehlertext für ein gescheitertes `applyProposalOnce`-Ergebnis, `null` bei
 * Erfolg oder Abbruch. `write`: das Board wurde nicht geändert — Server-Grund,
 * sonst `applyKey`. `persist`: geändert, nur der Status fehlt — `statusKey`
 * (der nächste Klick holt nur den Status nach). Geteilt von Plot- und Ideen-Chat.
 */
export function proposalApplyError(r, { applyKey, statusKey }) {
  if (!r || r.ok || r.phase === 'cancelled') return null;
  if (r.phase === 'write') return r.error?.body ? tFetchError(r.error) : tRaw(applyKey);
  return tRaw(statusKey);
}

/**
 * Übernehmen/Verwerfen eines Board-Chats (Plot, Ideen) als Methoden-Objekt.
 * `this` ist die Karte (mit `busy`/`errorMessage`). Jeder Vorschlag einzeln,
 * über applyProposalOnce (kein Duplikat, wenn nur der Status scheitert).
 * @param {object} cfg
 * @param {string} cfg.url       Status-Route (PATCH …/chat-proposal)
 * @param {string} cfg.chat      Usage-Kennung ('plot' | 'ideen')
 * @param {{ list: string, status: string, canApply: string, apply: string, discard: string }} cfg.names
 *                               Methodennamen: Vorschlagsliste + Zustand lesen (vorhanden),
 *                               canApply/apply/discard werden erzeugt
 * @param {string} cfg.applyKey / cfg.statusKey  Fehlertexte (proposalApplyError)
 * @param {Function} cfg.write   (p, list) → id des Geschriebenen; wirft bei Fehler
 * @param {Function} [cfg.locked]      () → true = jetzt nicht (z.B. Undo läuft)
 * @param {{ commit: Function, errorKey: string }} [cfg.openEdit]  offener Entwurf auf dem Board:
 *                               commit() speichert ihn wie beim Klick daneben, false = gescheitert
 * @param {Function} [cfg.confirmFirst] (msg, pi, p) → true = weiter; nur vor dem ersten Schreiben
 * @param {Function} [cfg.afterWrite]  (p, id) direkt nach dem Schreiben (busy schon frei)
 * @param {Function} [cfg.afterApply]  (p, id) nach dem Status — auch wenn nur der Status scheiterte
 * @param {object} cfg.view      Rahmen der Vorschlagskarte (Fragmente chat-vorschlag-board-head/-foot):
 *   names.view wird erzeugt: (msg, pi) → Anzeige-Modell. Schlüssel:
 *   appliedKey/reapplyKey/staleKey/removedKey (i18n), typeLabel (Methodenname, p → Text),
 *   blockedParams (optional, (params) → params: Werte des Blockier-Grunds übersetzen),
 *   show (optional, { can: Methodenname (p, msg) → bool, run: Methodenname (p, msg), labelKey }),
 *   hidden (optional, { is: Methodenname (p, msg) → bool, key }): Hinweis, solange die
 *   Ansicht des Boards das Übernommene verbirgt.
 */
export function makeProposalApplyMethods(cfg) {
  const n = cfg.names;

  // Offenen Entwurf vor der Übernahme speichern, nie verwerfen. false = nicht
  // übernehmen: Speichern gescheitert, oder der Entwurf hat gerade die Felder
  // geändert, die der Vorschlag überschriebe — dann zeigt die Karte «veraltet»
  // bzw. die Blockade, und erst ein zweiter Klick überschreibt.
  async function commitOpenEdit(card, msg, pi, p) {
    const wasStale = !!card[n.status](msg, pi).stale;
    if (await cfg.openEdit.commit.call(card) === false) {
      p._error = window.__app.t(cfg.openEdit.errorKey);
      return false;
    }
    const st = card[n.status](msg, pi);
    return !st.blocked && (wasStale || !st.stale);
  }

  // `cfg.setBusy`: die Karte zählt ihr Schreiben selbst mit (Plot: _boardWrites).
  const setBusy = (card, flag) => { if (cfg.setBusy) cfg.setBusy.call(card, flag); else card.busy = flag; };

  return {
    [n.canApply](msg, pi) {
      const p = this[n.list](msg)[pi];
      if (!p || p._applying || this.busy || cfg.locked?.call(this)) return false;
      return proposalCanApply(this[n.status](msg, pi), p);
    },

    async [n.apply](msg, pi) {
      const list = this[n.list](msg);
      const p = list[pi];
      if (!this[n.canApply](msg, pi)) return;
      p._applying = true;
      p._error = '';
      const still = bookStill(); // Rückfrage und Entwurf-Speichern warten
      let writtenId = null;
      let written = false;
      let held = false;
      try {
        if (!p._written && cfg.openEdit && !(await commitOpenEdit(this, msg, pi, p))) return;
        if (!p._written && cfg.confirmFirst && !(await cfg.confirmFirst.call(this, msg, pi, p))) return;
        if (!still()) return;
        setBusy(this, true);
        held = true;
        const r = await applyProposalOnce(cfg.url, msg, pi, async () => {
          const id = await cfg.write.call(this, p, list);
          writtenId = id;
          written = true;
          setBusy(this, false);
          held = false;
          this.errorMessage = '';
          if (cfg.afterWrite) await cfg.afterWrite.call(this, p, id);
          return id;
        });
        if (written && cfg.afterApply) await cfg.afterApply.call(this, p, writtenId);
        if (r.ok) { if (!r.already) trackChatProposal(cfg.chat, 'applied', p.type); return; }
        const err = proposalApplyError(r, { applyKey: cfg.applyKey, statusKey: cfg.statusKey });
        if (err) {
          p._error = err;
          trackChatProposal(cfg.chat, 'failed', p.type, 1, { reason: r.phase === 'write' ? 'error' : 'status' });
        }
      } finally {
        // Nur die eigene Sperre lösen: vor dem Sperren und nach dem Schreiben gehört
        // `busy` evtl. einer anderen Aktion.
        if (held) setBusy(this, false);
        p._applying = false;
        cfg.afterBusy?.call(this);
      }
    },

    // Anzeige-Modell für den Rahmen der Vorschlagskarte (Kopf mit Etikett und
    // Knöpfen, Fuss mit Begründung, Hinweisen, Fehler). Inhalt je Typ bleibt im Chat.
    [n.view](msg, pi) {
      const v = cfg.view;
      const t = (k, params) => window.__app.t(k, params);
      const p = this[n.list](msg)[pi];
      const st = this[n.status](msg, pi) || {};
      const state = st.state;
      let blockedText = '';
      if (st.blocked && !p?._written) {
        const params = { ...(st.blocked.params || {}) };
        blockedText = t(st.blocked.key, v.blockedParams ? v.blockedParams.call(this, params) : params);
      }
      const notes = [];
      if (state === 'open' && blockedText) notes.push(blockedText);
      if (state === 'open' && !st.blocked && st.stale) notes.push(t(v.staleKey));
      if (st.removed) notes.push(t(v.removedKey));
      if (v.hidden && state === 'applied' && this[v.hidden.is](p, msg)) notes.push(t(v.hidden.key));
      const canShow = !!(v.show && state === 'applied' && this[v.show.can](p, msg));
      return {
        state,
        cls: {
          'chat-vorschlag--applied': state === 'applied',
          'chat-vorschlag--discarded': state === 'discarded',
          'chat-vorschlag--stale': state === 'open' && !!(st.stale || st.blocked),
        },
        label: state === 'applied' ? t(v.appliedKey)
          : state === 'discarded' ? t('chat.discarded')
            : this[v.typeLabel](p),
        applying: !!p?._applying,
        canApply: this[n.canApply](msg, pi),
        applyLabel: p?._applying ? t('common.saving') : (st.removed ? t(v.reapplyKey) : t('chat.apply')),
        blockedText,
        canShow,
        showLabel: v.show ? t(v.show.labelKey) : '',
        discardLabel: state === 'discarded' ? t('chat.restore') : t('chat.discard'),
        begruendung: p?.begruendung || '',
        notes,
        error: p?._error || '',
        apply: () => this[n.apply](msg, pi),
        show: () => (canShow ? this[v.show.run](p, msg) : null),
        discard: () => this[n.discard](msg, pi, state !== 'discarded'),
      };
    },

    async [n.discard](msg, pi, discard = true) {
      const p = this[n.list](msg)[pi];
      if (!p || p._applying) return;
      p._error = '';
      try {
        await persistProposalStatus(cfg.url, msg, pi, discard ? 'discarded' : 'reopen');
        trackChatProposal(cfg.chat, discard ? 'discarded' : 'reopened', p.type);
      } catch (e) {
        p._error = tFetchError(e);
      }
    },
  };
}
