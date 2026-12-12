// x-semantic-learning-status — kompakter Lernstand des semantischen Active
// Learning. Ohne Modifier: eigenes Konto (Profil-Reiter «Lernstand»,
// /semantic-learning/status). `.all`: alle Konten mit Bewertungen
// (Admin-Tab Semantik, /admin/semantic-learning/status) — gelernt wird pro
// Konto, der Admin-Login hat selbst meist keine Bewertungen.
// Reine Anzeige + manuelle Aktualisierung, kein Karten-State.

import { fetchJson } from './utils/net.js';
import { tRaw, tnRaw, tFetchError } from './i18n.js';

function _el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function _stateText(row) {
  if (row.active) {
    return tRaw('semanticLearning.active', {
      f1: Math.round((row.metrics?.modelF1 || 0) * 100),
      baseline: Math.round((row.metrics?.baselineF1 || 0) * 100),
      threshold: Number(row.threshold || 0).toFixed(2),
    });
  }
  if (row.metrics?.reason === 'insufficient_queries') {
    return tRaw('semanticLearning.inactiveQueries', { queries: row.metrics.queries, minQueries: row.metrics.minQueries });
  }
  return tRaw('semanticLearning.inactive');
}

function _taskList(tasks) {
  const list = _el('div', 'semantic-learning-status-list');
  for (const row of tasks || []) {
    const line = _el('div', 'semantic-learning-status-row');
    line.append(
      _el('span', 'semantic-learning-status-task', tRaw(`semanticLearning.task.${row.task}`)),
      _el('span', 'semantic-learning-status-labels', tnRaw('semanticLearning.labels', Number(row.labels) || 0, row)),
      _el('span', 'semantic-learning-status-state', _stateText(row)),
    );
    list.append(line);
  }
  return list;
}

function _accountBlock(acc) {
  const block = _el('div', 'semantic-learning-status-account');
  const head = _el('div', 'semantic-learning-status-account-head');
  head.append(_el('span', 'semantic-learning-status-account-name', acc.displayName || acc.email));
  if (acc.displayName) head.append(_el('span', 'semantic-learning-status-account-email', acc.email));
  block.append(head, _taskList(acc.tasks));
  return block;
}

export function registerSemanticLearningStatus() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.directive('semantic-learning-status', (el, { modifiers }) => {
    const all = modifiers.includes('all');
    const body = _el('div', 'semantic-learning-status-body');
    const refresh = _el('button', 'btn-compact semantic-learning-status-refresh', tRaw('semanticLearning.refresh'));
    refresh.type = 'button';
    refresh.addEventListener('click', () => load());
    el.classList.add('semantic-learning-status');
    el.replaceChildren(body, refresh);

    async function load() {
      refresh.disabled = true;
      try {
        if (all) {
          const data = await fetchJson('/admin/semantic-learning/status');
          const accounts = data.accounts || [];
          body.replaceChildren(...(accounts.length
            ? accounts.map(_accountBlock)
            : [_el('p', 'muted-msg muted-msg--sm', tRaw('semanticLearning.noAccounts'))]));
        } else {
          const data = await fetchJson('/semantic-learning/status');
          body.replaceChildren(_taskList(data.tasks));
        }
      } catch (e) {
        body.textContent = tFetchError(e);
      } finally {
        refresh.disabled = false;
      }
    }
    load();
  });
}
