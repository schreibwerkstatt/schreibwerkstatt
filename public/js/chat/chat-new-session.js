// Neues Gespräch anlegen — Teil von makeChatMethods (chat-base.js), für alle
// fünf Chats gleich. `gen` ist der Generationszähler der Basis (Reset erkennen).
import { sendJson } from '../utils.js';

export function makeStartNewSession({ cfg, gen, loadSessions, supersedeLoads, runGuard }) {
  const p = cfg.props;
  const L = cfg.label;

  // Ein offenes, noch leeres Gespräch IST schon ein neues: es wird weiterbenutzt
  // statt ein zweites leeres anzulegen. Ein Anlegen, das noch läuft, wird geteilt
  // (Karte öffnen + Klick auf „Neu" kurz nacheinander) — sonst bleiben leere
  // Sessions im Verlauf liegen.
  async function startNewSession() {
    if (!cfg.canOpen(this)) return;
    const inFlight = `_new${L}SessionInFlight`;
    // Nur teilen, was zum heutigen Stand der Karte gehört: nach einem Reset
    // (Buch-/Abschnittswechsel) verwirft sich das alte Anlegen selbst, und die
    // Karte bliebe ohne Gespräch.
    const g = gen(this);
    if (this[inFlight]?.gen === g) return this[inFlight].run;
    // `id` steht, sobald das Gespräch da ist; danach lädt nur noch die Liste.
    const mine = { gen: g, id: null };
    mine.run = createSession.call(this, mine).finally(() => { if (this[inFlight]?.gen === g) this[inFlight] = null; });
    this[inFlight] = mine;
    return mine.run;
  }

  // Weiterbenutzen wird VOR `onBeforeNewSession` geprüft: der Vorlauf (Buch-Chat:
  // Cache-Wurf) gehört nur zu einem wirklich neuen Gespräch.
  async function createSession(mine) {
    const g = gen(this);
    try {
      if (this[p.sessionId] && !(this[p.messages] || []).length && !this[p.loading]) {
        supersedeLoads(this); // ein Gespräch, das noch lädt, ist überholt
        this[p.status] = '';
        mine.id = this[p.sessionId];
        return;
      }
      if (cfg.onBeforeNewSession) await cfg.onBeforeNewSession.call(this);
      if (gen(this) !== g) return;
      const { id } = await sendJson(cfg.newSessionUrl, 'POST', cfg.newSessionBody(this));
      if (gen(this) !== g) return;
      supersedeLoads(this);
      this[p.sessionId] = mine.id = id;
      this[p.messages] = [];
      runGuard.afterNewSession.call(this);
      this._hitMsgId = null;
      await loadSessions.call(this);
    } catch (e) {
      console.error(`[startNew${L}Session]`, e);
    }
  }

  return startNewSession;
}

/** Karte öffnen (`onVisible`) und Gespräch fürs Senden besorgen (`ensureSession`).
 *  Öffnet die Karte gerade, wartet das Senden auf DIESEN Lauf: ein zweiter daneben
 *  überholte ihn, und die Frage bliebe ohne Gespräch liegen. Sonst wie beim Öffnen:
 *  das letzte Gespräch, erst ohne eines ein neues. */
export function makeOpenSession({ cfg, gen, showCard, startNewSession, loadSession, loadTarget }) {
  const sid = cfg.props.sessionId;
  const newInFlight = `_new${cfg.label}SessionInFlight`;
  let opening = null;

  function onVisible() {
    const mine = { gen: gen(this) };
    mine.run = showCard.call(this).finally(() => { if (opening === mine) opening = null; });
    opening = mine;
    return mine.run;
  }

  async function ensureSession() {
    const g = gen(this);
    if (opening?.gen === g) await opening.run;
    else if (this[newInFlight]) await startNewSession.call(this);
    else if (loadTarget(this) == null) await onVisible.call(this);
    // Ein anderes Gespräch aus dem Verlauf angeklickt, das noch lädt.
    if (gen(this) === g && loadTarget(this) != null && loadTarget(this) !== this[sid]) await loadSession.call(this, loadTarget(this));
  }

  return { onVisible, ensureSession };
}
