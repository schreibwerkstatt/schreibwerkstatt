// x-semantic-feedback — explizite Relevanz-/Belegbewertung eines semantischen
// Treffers. Konsument: <span x-semantic-feedback="hit.feedback"></span>; das
// Element bleibt leer. Dieselbe Mechanik für Suche, Beats, Motive und Redundanz.

import { sendJson } from './utils/net.js';
import { tRaw, tFetchError } from './i18n.js';
import { learningProgressHint } from './utils/semantic-feedback-target.js';

// Wie lange der Lernstand-Hinweis nach einem Daumen stehen bleibt.
const PROGRESS_HINT_MS = 6000;

export async function submitSemanticFeedback(bookId, feedback, label, origin = 'explicit') {
  if (!bookId || !feedback) throw new Error('semantic feedback metadata missing');
  return sendJson('/semantic-learning', label === 0 ? 'DELETE' : 'PUT', {
    book_id: bookId, feedback, label, origin,
  });
}

function _button(icon, label) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'icon-btn icon-btn--ghost';
  btn.setAttribute('aria-label', label);
  btn.setAttribute('data-tip', label);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `/icons.svg#${icon}`);
  svg.append(use);
  btn.append(svg);
  return btn;
}

export function registerSemanticFeedback() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.directive('semantic-feedback', (el, { expression }, { evaluateLater, effect }) => {
    const up = _button('thumbs-up', tRaw('semanticFeedback.up'));
    const down = _button('thumbs-down', tRaw('semanticFeedback.down'));
    const status = document.createElement('span');
    status.className = 'semantic-feedback-status';
    status.setAttribute('role', 'alert');
    el.classList.add('semantic-feedback');
    el.replaceChildren(up, down, status);
    let spec = null;
    let current = 0;
    let busy = false;
    let hintTimer = null;

    // Status-Zeile: Fehler (rot, role=alert) oder Lernstand-Hinweis (gedämpft,
    // role=status, verschwindet nach PROGRESS_HINT_MS).
    function showStatus(text, { info = false } = {}) {
      clearTimeout(hintTimer);
      status.textContent = text;
      status.hidden = !text;
      status.classList.toggle('semantic-feedback-status--info', info);
      status.setAttribute('role', info ? 'status' : 'alert');
      if (info && text) hintTimer = setTimeout(() => showStatus(''), PROGRESS_HINT_MS);
    }

    function render() {
      // stale = Meta einer anderen Modellversion: anzeigen ja, bewerten nein
      // (der Server antwortet sonst mit 400 INVALID_FEEDBACK).
      el.hidden = !spec?.task || !spec?.modelKey || !!spec?.stale;
      if (el.hidden) return;
      for (const [btn, value] of [[up, 1], [down, -1]]) {
        const label = spec.task === 'redundancy'
          ? tRaw(`semanticFeedback.redundancy.${value === 1 ? 'up' : 'down'}`)
          : tRaw(`semanticFeedback.${value === 1 ? 'up' : 'down'}`);
        btn.setAttribute('aria-label', label);
        btn.setAttribute('data-tip', label);
        btn.disabled = busy;
        btn.setAttribute('aria-pressed', current === value ? 'true' : 'false');
      }
      const suggested = !current && Number(spec.priority) >= 0.75;
      el.classList.toggle('semantic-feedback--suggested', suggested);
      if (suggested) el.setAttribute('data-tip', tRaw('semanticFeedback.suggested'));
      else el.removeAttribute('data-tip');
      if (!busy && !status.textContent) status.hidden = true;
    }

    async function choose(value) {
      if (busy || !spec) return;
      const bookId = window.Alpine.store('nav').selectedBookId;
      if (!bookId) return;
      const previous = current;
      const next = previous === value ? 0 : value;
      current = next;
      busy = true;
      showStatus('');
      render();
      try {
        const result = await submitSemanticFeedback(bookId, spec, next);
        current = Number(result.label) || 0;
        spec.label = current;
        el.dispatchEvent(new CustomEvent('semantic-feedback-changed', {
          // unhidden: Zahl der vom Lernmodell ausgeblendeten Fundstellen, die der
          // Server mit diesem 👍 eingeblendet hat (Beat/Motiv).
          bubbles: true, detail: { bookId, feedback: spec, label: current, unhidden: Number(result.unhidden) || 0 },
        }));
        // Ohne aktives Modell: zeigen, wie weit es noch ist — sonst wirkt der
        // Daumen wirkungslos (docs/semantic-learning.md).
        const hint = current ? learningProgressHint(result.progress) : null;
        if (hint) showStatus(tRaw(hint.key, hint.params), { info: true });
      } catch (e) {
        current = previous;
        showStatus(tFetchError(e));
        console.error('[semantic-feedback]', e);
      } finally {
        busy = false;
        render();
      }
    }
    up.addEventListener('click', e => { e.stopPropagation(); choose(1); });
    down.addEventListener('click', e => { e.stopPropagation(); choose(-1); });

    effect(() => {
      evaluateLater(expression)(value => {
        spec = value || null;
        if (!busy) current = Number(spec?.label) || 0;
        render();
      });
    });
  });
}
