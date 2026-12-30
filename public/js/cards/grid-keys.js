// Pfeiltasten in einer Tabelle mit vielen Klickzielen (Kapitel × Figur …): ein
// Tabstopp für die ganze Matrix, darin wandert der Fokus mit den Pfeilen. Ohne
// das hinge jede Zelle einzeln in der Tab-Folge — hundert Stopps bis zur
// nächsten Kachel.
//
// Einbau: `@keydown="moveGridFocus($event)"` an der Tabelle, `:tabindex` der
// Ziele 0 für das erste, sonst -1. Ziele sind Buttons und `.internal-link`.
const TARGET = 'button, .internal-link';

const targetsOf = (row) => [...row.cells]
  .map(cell => ({ col: cell.cellIndex, el: cell.querySelector(TARGET) }))
  .filter(t => t.el);

/** Nächstes Ziel für eine Taste, pur über Zeilen von `{ col, el }`. */
export function nextGridTarget(rows, r, col, key) {
  const row = rows[r];
  const i = row.findIndex(t => t.col === col);
  if (key === 'ArrowRight') return row[i + 1] || null;
  if (key === 'ArrowLeft') return row[i - 1] || null;
  if (key === 'Home') return row[0];
  if (key === 'End') return row.at(-1);
  const step = key === 'ArrowDown' ? 1 : -1;
  for (let n = r + step; n >= 0 && n < rows.length; n += step) {
    if (!rows[n].length) continue;
    // Leere Zellen haben kein Ziel: das nächstgelegene der Zeile nehmen.
    return rows[n].reduce((best, t) => (Math.abs(t.col - col) < Math.abs(best.col - col) ? t : best));
  }
  return null;
}

const KEYS = new Set(['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'Home', 'End']);

export function moveGridFocus(event) {
  if (!KEYS.has(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const from = event.target.closest?.(TARGET);
  const cell = from?.closest('td, th');
  const tr = cell?.closest('tr');
  if (!tr) return;
  const trs = [...tr.parentElement.rows];
  const next = nextGridTarget(trs.map(targetsOf), trs.indexOf(tr), cell.cellIndex, event.key);
  event.preventDefault();
  if (!next || next.el === from) return;
  from.tabIndex = -1;
  next.el.tabIndex = 0;
  next.el.focus();
}

/** Nach einem Neu-Rendern: ist die Zelle mit dem Tabstopp weg, bekommt ihn das
 *  erste Ziel — sonst wäre die Tabelle per Tab nicht mehr erreichbar. */
export function ensureGridTabstop(table) {
  const els = [...(table?.querySelectorAll(TARGET) || [])];
  if (els.length && !els.some(el => el.tabIndex === 0)) els[0].tabIndex = 0;
}
