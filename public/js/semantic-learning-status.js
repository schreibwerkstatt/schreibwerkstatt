// x-semantic-learning-status — kompakter Lernstand des eigenen Kontos im
// Admin-Tab Semantik. Reine Anzeige + manuelle Aktualisierung, kein Karten-State.

import { fetchJson } from './utils/net.js';
import { tRaw, tnRaw, tFetchError } from './i18n.js';

export function registerSemanticLearningStatus() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.directive('semantic-learning-status', (el) => {
    const list = document.createElement('div');
    list.className = 'semantic-learning-status-list';
    const refresh = document.createElement('button');
    refresh.type = 'button';
    refresh.className = 'btn-compact semantic-learning-status-refresh';
    refresh.textContent = tRaw('semanticLearning.refresh');
    refresh.addEventListener('click', () => load());
    el.classList.add('semantic-learning-status');
    el.replaceChildren(list, refresh);

    async function load() {
      refresh.disabled = true;
      try {
        const data = await fetchJson('/semantic-learning/status');
        list.replaceChildren();
        for (const row of data.tasks || []) {
          const line = document.createElement('div');
          line.className = 'semantic-learning-status-row';
          const task = document.createElement('span');
          task.className = 'semantic-learning-status-task';
          task.textContent = tRaw(`semanticLearning.task.${row.task}`);
          const labels = document.createElement('span');
          labels.className = 'semantic-learning-status-labels';
          labels.textContent = tnRaw('semanticLearning.labels', Number(row.labels) || 0, row);
          const state = document.createElement('span');
          state.className = 'semantic-learning-status-state';
          state.textContent = row.active
            ? tRaw('semanticLearning.active', {
              f1: Math.round((row.metrics?.modelF1 || 0) * 100),
              baseline: Math.round((row.metrics?.baselineF1 || 0) * 100),
              threshold: Number(row.threshold || 0).toFixed(2),
            })
            : row.metrics?.reason === 'insufficient_queries'
              ? tRaw('semanticLearning.inactiveQueries', { queries: row.metrics.queries, minQueries: row.metrics.minQueries })
              : tRaw('semanticLearning.inactive');
          line.append(task, labels, state);
          list.append(line);
        }
      } catch (e) {
        list.textContent = tFetchError(e);
      } finally {
        refresh.disabled = false;
      }
    }
    load();
  });
}
