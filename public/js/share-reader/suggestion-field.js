'use strict';
// Eingabe eines Änderungsvorschlags (Composer und Bearbeiten in der Karte):
// Ersatztext-Feld + «Stelle streichen». Ein leeres Feld bedeutet streichen; die
// Zeile darunter sagt das, bevor der Leser sendet.

import { el } from './dom.js';

// → { root, field, sync() }. `field` ist das Textfeld; nach einer Zuweisung an
// `field.value` von aussen sync() rufen.
export function createSuggestionField({ t, cls, rows, value, onErase }) {
  const root = el('div', 'share-replace-field');
  const field = el('textarea', cls);
  field.rows = rows;
  field.maxLength = 4000;
  field.value = value;
  field.setAttribute('aria-label', t('suggestion_text_label'));
  const row = el('div', 'share-replace-field__row');
  const erase = el('button', 'share-replace-field__erase', t('suggestion_erase'));
  erase.type = 'button';
  const hint = el('span', 'share-replace-field__hint');
  hint.setAttribute('role', 'status');
  row.appendChild(erase);
  row.appendChild(hint);
  root.appendChild(field);
  root.appendChild(row);
  const sync = () => {
    const empty = !field.value.trim();
    erase.hidden = empty;
    hint.textContent = empty ? t('suggestion_erase_hint') : '';
  };
  field.addEventListener('input', sync);
  erase.addEventListener('click', () => {
    if (field.readOnly) return;
    field.value = '';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    onErase?.();
  });
  sync();
  return { root, field, sync };
}
