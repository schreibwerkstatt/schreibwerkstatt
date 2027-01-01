// Alpine-Direktive `x-job-progress` — Fortschritt eines laufenden Jobs an einem
// Ort. Konsument, Element leer:
//
//   <div x-job-progress="{ active: apGenerating, progress: apGenProgress,
//                          status: apGenStatus }"></div>
//
// In einer Karte (`.card`): der Lauf steht als schmaler Balken an der Oberkante
// der Karte, gemalt in ihren Hintergrund (`--job-progress`, card-shell.css).
// Status und «Abbrechen» stehen in der Job-Leiste unten. Why: ein Block in der
// Karte schöbe beim Start den Inhalt weg, den der User gerade liest.
// Das Element selbst erscheint erst nach dem Lauf, wenn eine Statuszeile steht
// (Ergebnis, Fehler, «abgebrochen»).
//
// Ausserhalb einer Karte (Status-Panel der Komplettanalyse): Balken, Statuszeile
// und «Abbrechen» als Block am Ort; dort liegt nichts darunter, das rutschen könnte.
//
// Spec (wird bei jeder Änderung neu ausgewertet):
//   active    — läuft der Job.
//   progress  — 0–100.
//   status    — Statuszeile als vorab escaptes HTML (runningJobStatus,
//               statusHtml, escHtml — dieselbe Invariante wie x-html).
//   text      — Statuszeile als Klartext; statt `status`, wenn der Wert nicht
//               escaped ist.
//   error     — true: Statuszeile als Fehler (`card-status--error`).
//   timer     — nur ausserhalb einer Karte: timerProp des startPoll-Pollers;
//               Abbrechen holt die Job-ID daraus (polledJobId).
//
// Optik: `.job-progress` in card-blocks.css, Kartenkante in card-shell.css.
// Regel + Gate: DESIGN.md «KI-Lauf verfolgen» / «Karten-Innenraum», tests/unit/job-progress-single-place.test.mjs.

import { polledJobId } from './cards/job-helpers.js';

function t(key, params) {
  return window.__app?.t?.(key, params) ?? key;
}

function build(el) {
  el.classList.add('job-progress');
  const wrap = document.createElement('div');
  wrap.className = 'progress-bar-wrap';
  const bar = document.createElement('div');
  bar.className = 'progress-bar';
  wrap.append(bar);
  const row = document.createElement('div');
  row.className = 'job-progress-row';
  const status = document.createElement('div');
  status.className = 'card-status';
  status.setAttribute('role', 'status');
  const btn = document.createElement('button');
  btn.type = 'button';
  // Mit Rahmen, nicht Ghost: Touch hat kein Hover, das den Knopf zeigen würde.
  // Quadrat = Stopp-Zeichen wie am Senden-Knopf der Chats (hier gefüllt, card-blocks.css).
  btn.className = 'btn-compact job-progress-cancel';
  btn.innerHTML = '<svg class="icon" aria-hidden="true"><use href="/icons.svg#square"/></svg><span></span>';
  const label = btn.querySelector('span');
  row.append(status, btn);
  el.replaceChildren(wrap, row);
  return { wrap, bar, status, btn, label };
}

// Mindestbreite, damit ein eben gestarteter Lauf (0 %) an der Kante schon zu sehen ist.
const EDGE_MIN = 2;

/** Breite an der Kartenkante aus allen Läufen der Karte; null = keiner läuft. */
export function edgeProgress(values) {
  const list = [...values];
  return list.length ? Math.max(EDGE_MIN, Math.min(100, Math.max(...list))) : null;
}

// Karte → (Element → Prozent) ihrer laufenden Jobs: mehrere Läufe teilen eine Kante.
const edges = new WeakMap();
function setEdge(card, el, pct) {
  let runs = edges.get(card);
  if (!runs) edges.set(card, runs = new Map());
  if (pct == null) runs.delete(el);
  else runs.set(el, pct);
  const width = edgeProgress(runs.values());
  card.toggleAttribute('data-job-running', width != null);
  if (width == null) card.style.removeProperty('--job-progress');
  else card.style.setProperty('--job-progress', `${width}%`);
}

export function registerJobProgress() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.directive('job-progress', (el, { expression }, { evaluateLater, effect, cleanup }) => {
    const get = evaluateLater(expression);
    const parts = build(el);
    const card = el.closest('.card');
    let spec = {};
    let cancelling = false;

    if (card) cleanup(() => setEdge(card, el, null));

    const cancelFn = () => {
      if (!spec.timer) return null;
      const data = window.Alpine.$data(el);
      const jobId = polledJobId(data, spec.timer);
      return jobId ? () => window.__app?.cancelJob?.(jobId) : null;
    };

    parts.btn.addEventListener('click', async () => {
      const fn = cancelFn();
      if (!fn || cancelling) return;
      cancelling = true;
      parts.btn.disabled = true;
      // Gescheiterter Abbruch (Netzfehler, `cancelJob` → false): der Job läuft
      // weiter, also muss «Abbrechen» wieder greifen. Erfolg hält den Knopf
      // gesperrt, bis `active` fällt.
      let ok = false;
      try { ok = (await fn()) !== false; } catch (e) { console.error('[job-progress cancel]', e); }
      if (!ok) {
        cancelling = false;
        parts.btn.disabled = false;
      }
    });

    effect(() => {
      get((value) => {
        spec = value || {};
        const active = !!spec.active;
        if (!active) cancelling = false;
        const pct = Math.max(0, Math.min(100, Number(spec.progress) || 0));
        const html = spec.status ? String(spec.status) : '';
        const text = spec.text ? String(spec.text) : '';
        const hasStatus = !!(html || text);

        if (html) parts.status.innerHTML = html;
        else parts.status.textContent = text;
        parts.status.classList.toggle('card-status--error', !!spec.error);

        // `active` läuft am Ort nur ohne Karte; mit Karte zeigt ihn die Kante.
        const here = active && !card;
        if (card) setEdge(card, el, active ? pct : null);

        // Solange der Job läuft, hält auch die leere Zeile ihren Platz (card-blocks.css).
        parts.status.hidden = !(here || hasStatus);
        parts.wrap.hidden = !here;
        parts.bar.style.setProperty('--progress', `${pct}%`);

        parts.btn.hidden = !(here && spec.timer);
        parts.btn.disabled = cancelling;
        parts.label.textContent = t('common.cancel');
        parts.btn.setAttribute('data-tip', t('job.cancelTip'));

        el.hidden = !(here || (!active && hasStatus));
      });
    });
  });
}
