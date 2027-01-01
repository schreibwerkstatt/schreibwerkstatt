// Muster aller Übergaben zwischen Oberflächen (docs/chats.md): eine
// vorformulierte Frage geht in den Ziel-Chat als NEUE Session mit
// vorbereiteter Nachricht. Das Eingabefeld wird belegt (Cursor ans Ende),
// NICHT gesendet — ein Chat-Lauf kostet, der User prüft die Frage erst.
//
// Die Methode hängt an der geteilten Chat-Basis (chat-base.js#makeChatMethods):
// Session-Anlage, Eingabefeld und Fokus kennt nur dort. Ein bereits offenes,
// LEERES Gespräch wird weiterbenutzt (keine zweite leere Session), ein
// laufendes nicht — die neue Frage beginnt ein eigenes Gespräch.
// Daneben das Auf-/Zuklappen der Chat-Panels (makeToggleMethod), das denselben
// Eingabefeld-Selektor braucht.

import { setAsideZoom } from './chat-open-hotkey.js';
import { moveLayout } from '../app/layout-move.js';
import { chatOrigin, rememberOrigin, focusOrigin, keyboardInAside } from '../app/pane-focus.js';

/**
 * Factory: die Draft-Methode eines Chats (`prepare<L>Draft`).
 * @param {object} cfg
 * @param {object} cfg.props            Prop-Namen des Chats (`input` u. a.)
 * @param {Function} cfg.loadSessions    Sessions-Liste laden (Basis)
 * @param {Function} cfg.startNewSession neue Session anlegen (Basis)
 * @param {Function} cfg.gen             Generationszähler der Basis (Reset erkennen)
 * @param {Function} cfg.failStatus      Statuszeile (HTML), wenn kein neues Gespräch offen ist
 * @param {string} [cfg.inputSelector]   Selektor des Eingabefelds (Default `.chat-input`)
 */
export function makeDraftMethod({ props, loadSessions, startNewSession, gen, failStatus, inputSelector = '.chat-input' }) {
  return async function (text) {
    // Ein Zeilenumbruch am Ende bleibt: dort schreibt der Autor weiter (Zitat).
    const draft = String(text || '').trimStart();
    if (!draft) return;
    const g = gen(this);
    await loadSessions.call(this);
    await startNewSession.call(this);
    if (gen(this) !== g) return;
    if (this[props.sessionId] == null || (this[props.messages] || []).length) {
      this[props.status] = failStatus();
      return;
    }
    this[props.input] = draft;
    this.$nextTick(() => {
      const ta = this.$root?.querySelector(inputSelector);
      if (!ta) return;
      ta.focus();
      ta.setSelectionRange?.(ta.value.length, ta.value.length);
    });
  };
}

/**
 * Factory: Panel eines Chats neben seiner Werkstatt auf-/zuklappen (`toggle<L>`;
 * Plot-, Ideen-, Recherche-Chat). Beim Öffnen Sessions laden (onVisible-Pfad)
 * und das Eingabefeld fokussieren.
 * @param {object} cfg
 * @param {string} cfg.openProp          Sichtbarkeits-Prop der Karte (z.B. `plotChatOpen`)
 * @param {Function} cfg.onVisible        Öffnen-Pfad der Basis
 * @param {string} [cfg.inputSelector]   Selektor des Eingabefelds (Default `.chat-input`)
 */
export function makeToggleMethod({ openProp, onVisible, inputSelector = '.chat-input' }) {
  return async function () {
    const inside = keyboardInAside();
    if (!this[openProp]) rememberOrigin(chatOrigin);
    moveLayout(() => {
      this[openProp] = !this[openProp];
      setAsideZoom(this, false); // «kurz gross» endet mit dem Zuklappen
    });
    if (!this[openProp]) { if (inside) focusOrigin(chatOrigin); return; }
    await onVisible.call(this);
    this.$nextTick(() => this.$root?.querySelector(inputSelector)?.focus());
  };
}
