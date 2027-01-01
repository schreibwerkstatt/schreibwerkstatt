// Spellcheck-Controller fuer Form-Felder (input/textarea). Eine Instanz pro
// Feld. Unterschied zur contenteditable-Variante in controller.js:
//
//   - Quelle: `el.value` (kein DOM-Walk noetig).
//   - Kein Inline-Overlay/Squiggle — Form-Felder rendern Text intern (kein
//     CSS.highlights-Support). Stattdessen kompaktes Badge rechts im Feld
//     (Lage: badgePlace); Klick oeffnet Popover mit Vorschlaegen.
//   - Filter: Spelling-only — Grammar/Style/Punctuation werden in Form-Feldern
//     bewusst weggelassen (Titel/Notizen kurz, kein Mehrwert).
//   - Apply: setRangeText + input-Event (Alpine/x-model bekommt mit).
//
// Mounting / Lifecycle: siehe dispatch.js (focusin-basiert, WeakMap-cached).
//
// Layout: Beim attach wird das Feld einmalig in <span class="lt-field-wrap">
// eingewickelt; der Badge wird Kind dieses Wraps mit position: absolute.
// Dadurch sitzt der Badge in jedem Feld gleich (badgePlace) — unabhaengig vom
// Eltern-Layout (flex/grid/block). Beim detach wird das Feld
// wieder ausgewickelt (DOM bleibt sauber). Alpine-Bindings bleiben intakt,
// weil das Element-Objekt unveraendert bleibt.

import { ignoreKey, ignoreAllKey, isIgnored, isSpellingMatch } from './categories.js';
import { renderBadge } from './badge.js';
import { resolvePopoverHost, ensurePositioned, positionPopover } from '../../word-popover/position.js';
import { replacementList, actionButtons } from './popover-parts.js';
import { closeButton, installDismiss } from '../../word-popover/parts.js';
import { WORD_POPOVER_CLASS } from '../../word-popover/word-popover.js';
import { checkTextRequest, addWordRequest, disableRuleRequest, dictLang } from './requests.js';

const DEFAULT_DEBOUNCE_INPUT = 500;
const DEFAULT_DEBOUNCE_TEXTAREA = 1000;
const POPOVER_MAX_MATCHES = 12;

function _extractWord(text, m) {
  const w = (text || '').substr(m.offset || 0, m.length || 0);
  const trimmed = (w || '').trim();
  return trimmed.length > 0 && trimmed.length <= 80 ? trimmed : '';
}

// Rolle des Feldes im Eltern-Layout, die der Wrap übernimmt — vor dem Einwickeln
// gelesen. Ohne sie änderte sich die Feldbreite beim ersten Fokus. Bei `flex-basis: 0`
// ist ein Feld in einer Zeile nie schmaler als Polster + Rahmen; der Wrap hat
// beides nicht und bekommt die Summe darum als Basis.
export function wrapLayout(field) {
  const cs = getComputedStyle(field);
  const parent = getComputedStyle(field.parentNode);
  let basis = cs.flexBasis;
  if (/^0(px|%)?$/.test(basis) && !parent.flexDirection.startsWith('column')) {
    const px = [cs.paddingLeft, cs.paddingRight, cs.borderLeftWidth, cs.borderRightWidth]
      .reduce((sum, v) => sum + (parseFloat(v) || 0), 0);
    basis = `${px}px`;
  }
  return { flex: `${cs.flexGrow} ${cs.flexShrink} ${basis}`, align: cs.alignSelf };
}

// Lage des Badges im Wrap: `y` = Mitte der Textzeile (mehrzeilige Textarea:
// letzte Zeile, oben bleibt der Text frei), `end` = Abstand des rechten
// Feldrands vom Wrap. Gemessen am Feld, nicht am Wrap: ein Feld mit eigenem
// Aussenabstand (Abschnittstitel im Fokus) deckt sich nicht mit ihm.
export function badgePlace(field) {
  const wrap = field.parentNode;
  const bottom = field.offsetTop + field.offsetHeight;
  const end = wrap.clientWidth - field.offsetLeft - field.offsetWidth;
  const middle = field.offsetTop + field.offsetHeight / 2;
  if (field.tagName !== 'TEXTAREA') return { y: middle, end };
  const cs = getComputedStyle(field);
  const px = (v) => parseFloat(v) || 0;
  const line = px(cs.lineHeight) || px(cs.fontSize) * 1.2;
  const inner = field.clientHeight - px(cs.paddingTop) - px(cs.paddingBottom);
  if (inner < line * 1.9) return { y: middle, end };
  return { y: bottom - px(cs.borderBottomWidth) - px(cs.paddingBottom) - line / 2, end };
}

export function createFormFieldSpellcheck({
  el,
  getBookLocale,
  getBookId,
  isEnabled = () => true,
  i18n = (k) => k,
  // Ignorier-Liste der Sitzung, geteilt mit allen Controllern (dispatch.js).
  ignored = new Set(),
  addWord = addWordRequest,
}) {
  if (!el) throw new Error('form-spellcheck: el required');
  const isTextarea = el.tagName === 'TEXTAREA';
  const debounceMs = isTextarea ? DEFAULT_DEBOUNCE_TEXTAREA : DEFAULT_DEBOUNCE_INPUT;

  let badge = null;
  let fieldWrap = null;
  let sizeObserver = null;
  let popover = null;
  let popCtrl = null;         // Signal der Listener des offenen Popovers
  let restoreHost = () => {};
  let matches = [];           // filtered: spelling only
  let abortCtrl = null;
  let debounceTimer = null;
  let seq = 0;
  let attached = false;
  let lastValueSnapshot = '';
  // Der Text, zu dem `matches` gehoert. Nicht dasselbe wie lastValueSnapshot
  // (Text der zuletzt GESENDETEN Pruefung): scheitert diese oder laeuft sie
  // noch, stammen die Treffer weiter vom aelteren Text, und nur gegen den
  // stimmen ihre Offsets.
  let matchesText = '';

  function _ensureBadge() {
    if (badge) return badge;
    badge = document.createElement('button');
    badge.type = 'button';
    badge.className = 'lt-badge lt-badge--form';
    badge.setAttribute('data-state', 'idle');
    badge.setAttribute('aria-live', 'polite');
    badge.addEventListener('mousedown', (ev) => ev.preventDefault());
    badge.addEventListener('click', _onBadgeClick);
    _insertBadge();
    return badge;
  }

  function _insertBadge() {
    if (!el.parentNode) return;
    let wrap = el.parentNode;
    const wrapped = wrap.classList && wrap.classList.contains('lt-field-wrap');
    if (!wrapped) {
      // Move steals focus + blurs synchronously. Snapshot focus/selection und
      // restore — sonst feuert @blur (z.B. onRenamePage im Buchorganizer)
      // direkt beim ersten Klick und User kann nicht tippen.
      const wasFocused = document.activeElement === el;
      let selStart = null, selEnd = null;
      if (wasFocused) {
        try { selStart = el.selectionStart; selEnd = el.selectionEnd; } catch {}
      }
      wrap = document.createElement('span');
      wrap.className = 'lt-field-wrap';
      const layout = wrapLayout(el);
      wrap.style.setProperty('--lt-field-flex', layout.flex);
      wrap.style.setProperty('--lt-field-align', layout.align);
      el.parentNode.insertBefore(wrap, el);
      wrap.appendChild(el);
      if (wasFocused) {
        try {
          el.focus({ preventScroll: true });
          if (selStart != null && typeof el.setSelectionRange === 'function') {
            el.setSelectionRange(selStart, selEnd);
          }
        } catch {}
      }
    }
    if (badge.parentNode !== wrap) wrap.appendChild(badge);
    fieldWrap = wrap;
    _placeBadge();
  }

  // Nur schreiben, wenn messbar: ein ausgeblendetes Feld (x-show) hat keine
  // Masse, beim Einblenden meldet sich der ResizeObserver.
  function _placeBadge() {
    if (!fieldWrap || !el.offsetHeight) return;
    const { y, end } = badgePlace(el);
    fieldWrap.style.setProperty('--lt-badge-y', `${y}px`);
    fieldWrap.style.setProperty('--lt-field-end', `${end}px`);
  }

  function _removeBadge() {
    if (badge && badge.parentNode) badge.parentNode.removeChild(badge);
    badge = null;
    // Unwrap field — move it back to grandparent at the wrap's position.
    if (fieldWrap && fieldWrap.parentNode && fieldWrap.classList.contains('lt-field-wrap')) {
      const parent = fieldWrap.parentNode;
      while (fieldWrap.firstChild) parent.insertBefore(fieldWrap.firstChild, fieldWrap);
      parent.removeChild(fieldWrap);
    }
    fieldWrap = null;
  }

  function _updateBadge(state, opts = {}) {
    _ensureBadge();
    renderBadge(badge, state, { count: opts.count, i18n });
    // Idle/clean: Badge nur sichtbar wenn Feld fokussiert oder Hover —
    // weniger visuelles Rauschen in Listen (Buchorganizer).
    badge.classList.toggle('lt-badge--quiet', state === 'idle' || state === 'clean' || state === 'disabled');
  }

  function _onBadgeClick(ev) {
    ev.preventDefault();
    ev.stopPropagation();
    if (popover) { _closePopover(); return; }
    if (!matches.length) return;
    _openPopover();
  }

  function _closePopover() {
    if (popCtrl) { popCtrl.abort(); popCtrl = null; }
    if (popover && popover.parentNode) popover.parentNode.removeChild(popover);
    popover = null;
    restoreHost();
    restoreHost = () => {};
  }

  function _openPopover() {
    _closePopover();
    popover = document.createElement('div');
    // Rahmen, Kopf und Leerzeile aus der Wort-Popover-Optik; die Befund-Zeilen
    // (`lt-popover__match*`) sind die Geometrie dieses Listen-Popovers.
    popover.className = `${WORD_POPOVER_CLASS} lt-popover lt-popover--form`;
    popover.setAttribute('role', 'dialog');
    popover.setAttribute('data-editor', 'form');

    // Kopf mit Schliessen-Knopf: Schliessweg ohne Tastatur, der nicht „daneben
    // tippen" heisst (auf Touch trifft das das naechste Feld).
    const header = document.createElement('div');
    header.className = 'word-popover__header';
    header.appendChild(closeButton(i18n, _closePopover));
    popover.appendChild(header);

    const visible = matches.filter((m) => !isIgnored(ignored, m)).slice(0, POPOVER_MAX_MATCHES);
    if (!visible.length) {
      const empty = document.createElement('p');
      empty.className = 'word-popover__empty';
      empty.textContent = i18n('spellcheck.popover.no_suggestions');
      popover.appendChild(empty);
    }
    for (const m of visible) {
      popover.appendChild(_renderMatchRow(m));
    }
    // Im offenen <dialog> (Tabellen-/Bild-Dialog) bzw. im Vollbild ist <body>
    // unsichtbar und inert: Host ist das Top-Layer-Element ueber dem Feld.
    const host = resolvePopoverHost(null, el);
    restoreHost = ensurePositioned(host);
    host.appendChild(popover);
    positionPopover(popover, el.getBoundingClientRect(), host);
    popCtrl = new AbortController();
    installDismiss({
      signal: popCtrl.signal,
      isInside: (n) => !!popover && (popover.contains(n) || (badge && badge.contains(n))),
      onClose: _closePopover,
    });
  }

  function _renderMatchRow(m) {
    const row = document.createElement('div');
    row.className = 'lt-popover__match';
    const word = _extractWord(matchesText, m);
    const head = document.createElement('div');
    head.className = 'lt-popover__match-head';
    const wordEl = document.createElement('span');
    wordEl.className = 'lt-popover__match-word';
    wordEl.textContent = word || (m.shortMessage || '');
    head.appendChild(wordEl);
    if (m.message && m.message !== m.shortMessage) {
      const msg = document.createElement('span');
      msg.className = 'lt-popover__match-msg';
      msg.textContent = m.message;
      head.appendChild(msg);
    }
    row.appendChild(head);
    row.appendChild(replacementList(m, (text) => _applyReplacement(m, text), i18n, 'span'));

    const actions = document.createElement('div');
    actions.className = 'lt-popover__row-actions';
    const buttons = actionButtons(m, {
      i18n,
      bookId: getBookId ? getBookId() : null,
      word,
      lang: dictLang(getBookLocale ? getBookLocale() : '*'),
      addWord,
      disableRule: disableRuleRequest,
    }, {
      ignore: () => { ignored.add(ignoreKey(m)); _afterLocalChange(); },
      ignoreAll: () => { ignored.add(ignoreAllKey(m)); _afterLocalChange(); },
      // Server filtert beim naechsten Check; bis dahin dieselben Woerter lokal weg.
      dictAdded: () => {
        matches = matches.filter((x) => _extractWord(matchesText, x) !== word);
        _afterLocalChange();
        _scheduleCheck();
      },
      ruleDisabled: (ruleId) => {
        matches = matches.filter((x) => x.rule?.id !== ruleId);
        _afterLocalChange();
        _scheduleCheck();
      },
    });
    for (const b of buttons) actions.appendChild(b);
    row.appendChild(actions);
    return row;
  }

  // Nach Ignorieren/Woerterbuch/Regel: Plakette und Liste sofort nachziehen.
  function _afterLocalChange() {
    const n = matches.filter((x) => !isIgnored(ignored, x)).length;
    if (n === 0) { _updateBadge('clean'); _closePopover(); return; }
    _updateBadge('matches', { count: n });
    if (popover) _openPopover();
  }

  function _applyReplacement(m, text) {
    const off = Number(m.offset || 0);
    const len = Number(m.length || 0);
    const value = el.value || '';
    // Drift (User hat seit dem Check getippt): steht an der Stelle nicht mehr
    // genau der Text, zu dem der Treffer gehoert, nicht ersetzen, neu pruefen.
    if (value.substr(off, len) !== matchesText.substr(off, len)) {
      _closePopover();
      _scheduleCheck();
      return;
    }
    // setRangeText respektiert Undo-Stack des Form-Felds.
    try {
      el.focus({ preventScroll: true });
      el.setSelectionRange(off, off + len);
      if (typeof el.setRangeText === 'function') {
        el.setRangeText(text, off, off + len, 'end');
      } else {
        el.value = value.slice(0, off) + text + value.slice(off + len);
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    } catch { /* swallowed; next check rebuilds */ }
    _closePopover();
    _scheduleCheck();
  }

  function _scheduleCheck() {
    if (!attached) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => _runCheck(), debounceMs);
  }

  async function _runCheck() {
    if (!attached) return;
    if (!isEnabled()) { _updateBadge('disabled'); return; }
    const text = el.value || '';
    if (!text.trim()) {
      matches = [];
      _updateBadge('idle');
      _closePopover();
      return;
    }
    if (abortCtrl) abortCtrl.abort();
    abortCtrl = new AbortController();
    const myReq = ++seq;
    lastValueSnapshot = text;
    const language = getBookLocale ? getBookLocale() : 'auto';
    const bookId = getBookId ? getBookId() : null;
    _updateBadge('loading');
    let result;
    try {
      result = await checkTextRequest({ text, language, bookId, signal: abortCtrl.signal });
    } catch (err) {
      if (myReq === seq && !(err && err.name === 'AbortError')) _updateBadge('error');
      return;
    }
    if (myReq !== seq) return;
    if (result.disabled) { matches = []; _updateBadge('disabled'); return; }
    if (result.tooLarge) { matches = []; _updateBadge('too_large'); return; }
    // Snapshot-Check: User hat waehrend Flight getippt → Match-Offsets stale.
    if ((el.value || '') !== lastValueSnapshot) return;
    matches = result.matches.filter(isSpellingMatch);
    matchesText = lastValueSnapshot;
    const visibleCount = matches.filter((m) => !isIgnored(ignored, m)).length;
    if (visibleCount === 0) {
      _updateBadge('clean');
      _closePopover();
    } else {
      _updateBadge('matches', { count: visibleCount });
      if (popover) _openPopover();
    }
  }

  function _onInput() { _scheduleCheck(); }

  // Programmatische Wertaenderungen (Alpine `x-model`/`:value` nach Reset,
  // Eintrags- oder Abschnittswechsel bei bestehendem Feld) feuern kein
  // input-Event. Damit kein Badge mit dem Befund des alten Textes stehen
  // bleibt, faengt der Controller den `value`-Setter der Instanz ab und
  // prueft danach neu — fuer jedes Feld, ohne Watcher je Karte. Tippen geht
  // nicht ueber den Setter, dafuer bleibt der input-Listener.
  function _hookValueSetter() {
    const proto = Object.getPrototypeOf(el);
    const desc = Object.getOwnPropertyDescriptor(proto, 'value')
      || Object.getOwnPropertyDescriptor(isTextarea ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value');
    if (!desc || !desc.set || Object.prototype.hasOwnProperty.call(el, 'value')) return;
    Object.defineProperty(el, 'value', {
      configurable: true,
      enumerable: desc.enumerable,
      get() { return desc.get.call(this); },
      set(v) {
        desc.set.call(this, v);
        if (attached && (desc.get.call(this) || '') !== lastValueSnapshot) refresh();
      },
    });
  }

  function _unhookValueSetter() {
    if (Object.prototype.hasOwnProperty.call(el, 'value')) {
      try { delete el.value; } catch {}
    }
  }

  function attach() {
    if (attached) return;
    attached = true;
    _ensureBadge();
    el.addEventListener('input', _onInput);
    // Fokus aendert bei span-artigen Titelfeldern Polster und Aussenabstand,
    // Auto-Grow und Ziehgriff die Hoehe.
    el.addEventListener('focus', _placeBadge);
    el.addEventListener('blur', _placeBadge);
    if (typeof ResizeObserver === 'function') {
      sizeObserver = new ResizeObserver(_placeBadge);
      sizeObserver.observe(el, { box: 'border-box' });
    }
    _hookValueSetter();
    _runCheck();
  }

  function detach() {
    if (!attached) return;
    attached = false;
    _unhookValueSetter();
    if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
    if (abortCtrl) { abortCtrl.abort(); abortCtrl = null; }
    el.removeEventListener('input', _onInput);
    el.removeEventListener('focus', _placeBadge);
    el.removeEventListener('blur', _placeBadge);
    if (sizeObserver) { sizeObserver.disconnect(); sizeObserver = null; }
    _closePopover();
    _removeBadge();
    matches = [];
  }

  function refresh() {
    // Externe Wertaenderung (value-Setter, siehe _hookValueSetter, oder
    // Buchwechsel aus dem Dispatcher): Stale-State sofort verwerfen, damit
    // der Indikator nicht haengen bleibt — danach debounced neu pruefen.
    if (attached && (el.value || '') !== lastValueSnapshot) {
      matches = [];
      _closePopover();
      _updateBadge((el.value || '').trim() ? 'loading' : 'idle');
    }
    _scheduleCheck();
  }

  return { attach, detach, refresh, isAttached: () => attached, getElement: () => el };
}
