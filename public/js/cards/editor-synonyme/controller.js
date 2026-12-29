// Synonym-Controller — editor-agnostisch, Alpine-frei. Eine Instanz pro aktivem
// contenteditable-Editor. Vorbild: cards/editor-spellcheck/controller.js.
//
// Wird im OTA-Editor-Bundle ([lib/editor-bundle.js]) an den nativen macOS-Focus-
// Client ausgeliefert (Boot-Glue in dessen WebAssets.swift ist auf diese
// Factory-Signatur + die unten genutzten i18n-Keys verdrahtet). In der SPA
// laeuft daneben weiterhin die Alpine-Karte (editor-synonyme-card.js) — dieser
// Controller wird dort nicht gemountet, ist also rein additiv.
//
// Mounting durch Editor-Schale:
//   const ctl = createSynonymController({ root, getBookId, getPageId,
//                                         isEnabled, i18n,
//                                         lookupThesaurus, lookupAi,
//                                         onApplyReplacement });
//   ctl.attach();   // Hotkey-Handler an root
//   ctl.detach();   // Cleanup (Menue/Picker, Listener, laufender KI-Call)
//
// Ablauf:
//   ⌘/Ctrl+⇧+S -> markiertes Wort bzw. Wort unter Cursor -> Range -> Picker
//   mit zwei Sektionen (Thesaurus + KI), beide laden parallel -> Klick auf
//   Vorschlag bzw. ↑/↓ + Enter -> onApplyReplacement(range, text). Der Fokus
//   bleibt im Editor; ↑/↓/Enter/Escape gehören dem Picker, solange er offen
//   ist (Regel: synonym-text.js#synonymPickerKey). Steht an der Stelle beim
//   Übernehmen nicht mehr das Wort, schliesst der Picker ohne zu ersetzen.
//
// Die Default-Callbacks bilden den SPA-Pfad nach (OpenThesaurus-Sync-Call,
// /jobs/synonym + Polling, Range-Mutation via shared/apply-replacement.js).
// Der Mac-Client injiziert eigene Callbacks (Bridge-Transport; Swift pollt den
// KI-Job fertig, sodass lookupAi direkt { synonyme } liefert).
//
// Schlanke Closure: bewusst keine Imports aus editor/utils.js oder
// job-helpers.js (die zoegen schwere Closures ins Bundle). Der Job-Poll ist
// inline. Import-Kopplung nur an import-freie shared/-Module:
// apply-replacement.js (Range-Mutation), popup-position.js (Position am
// sichtbaren Band, Reflow) und synonym-text.js (Hotkey, Wort aus der Auswahl,
// Satz-Kontext mit Wortposition, Schreibung, Dubletten-Filter,
// Bedeutungsgruppen, Stellenprüfung, Picker-Tastatur — geteilt mit dem SPA-Picker).
//
// Die Klasse `.synonym-menu` (früheres Zwischenmenü) erzeugt der Controller
// nicht mehr; sie bleibt in synonym-menu.css, weil das Host-CSS des Mac-Clients
// sie nennt (contract/editor-surface.json).
//
// Lange Thesaurus-Listen zeigt der Picker gekürzt (synonym-text.js#
// visibleSynonymGroups) mit Knopf «Weitere Bedeutungen anzeigen» darunter,
// damit die KI-Sektion ohne Scrollen sichtbar bleibt. Der Knopf braucht den
// i18n-Key `synonym.moreGroups`; liefert der Host ihn nicht (i18n gibt den Key
// zurück, ältere Mac-Clients), bleibt die Liste ungekürzt. Treffer über die
// Grundform (`lemma`) sind ungebeugt und stehen darum ganz hinter dem Knopf, mit
// dem Text `synonym.showBaseForms` (fehlt er: `synonym.moreGroups`); die KI-Liste
// wird dann nicht gegen sie gefiltert.
//
// lookupAi bekommt neben word/satz auch `wortOffset` (Position des Worts in
// satz, oder null). Ein Host, der sie als `wort_offset` an POST /jobs/synonym
// weiterreicht, lässt den Server das gemeinte Vorkommen markieren.

import { applySpellcheckReplacement } from '../../editor/shared/apply-replacement.js';
import { positionPopupNearRect, attachReflow } from '../../editor/shared/popup-position.js';
import {
  synonymContext, matchSynonymCase, isSynonymHotkey, synonymTargetFromSelection,
  restoreSynonymCaret, isSynonymModifierKey, withoutDuplicates, groupSynonyms, visibleSynonymGroups,
  rememberSynonymEntry, synonymPickerEntries, isSynonymMore, synonymRangeHolds, synonymPickerKey,
  claimSynonymJob, orderSynonymSections,
} from '../../editor/shared/synonym-text.js';

const POLL_INTERVAL_MS = 2000;
// Deckel fuer das Warten auf den KI-Job: eine volle Queue haelt ihn sonst
// beliebig lange auf `queued`, und der Picker pollte endlos.
const AI_TIMEOUT_MS = 120000;

// Default-Callbacks bilden den SPA-Pfad nach. ───────────────────────────────

async function defaultLookupThesaurus({ word, bookId, signal }) {
  const url = `/openthesaurus/synonyms?word=${encodeURIComponent(word)}`
    + (bookId ? `&book_id=${bookId}` : '');
  const resp = await fetch(url, { signal, credentials: 'same-origin' });
  if (!resp.ok) throw new Error('thes_http_' + resp.status);
  const d = await resp.json();
  return {
    synonyme: Array.isArray(d.synonyme) ? d.synonyme : [],
    disabled: !!d.disabled,
    lemma: d.lemma || null,
  };
}

// POST /jobs/synonym + Polling bis Terminal-Status. Resolved { synonyme }.
async function defaultLookupAi({ word, satz, wortOffset, bookId, pageId, signal }) {
  // Das POST laeuft bewusst ohne `signal` zu Ende: abgebrochen legte der Server
  // den Job trotzdem an, und ohne jobId koennte ihn niemand mehr loeschen.
  const body = JSON.stringify({ wort: word, satz, wort_offset: wortOffset ?? null, book_id: bookId, page_id: pageId });
  const release = claimSynonymJob(body);
  const resp = await fetch('/jobs/synonym', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
    credentials: 'same-origin',
  }).catch((e) => { release(); throw e; });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.jobId) {
    release();
    throw new Error(data.error || 'job_failed');
  }
  const jobId = data.jobId;
  // Nur, wenn keine neuere Anfrage auf denselben Job wartet (claimSynonymJob).
  const killJob = () => { if (release()) fetch('/jobs/' + jobId, { method: 'DELETE' }).catch(() => {}); };
  // Picker zu, waehrend das POST unterwegs war: das abort-Ereignis ist schon
  // vorbei, ein spaeter Listener hoerte es nie — Job gleich wieder einsammeln.
  if (signal?.aborted) { killJob(); throw new DOMException('aborted', 'AbortError'); }

  return await new Promise((resolve, reject) => {
    let stopped = false;
    const finish = (fn) => {
      if (stopped) return;
      stopped = true;
      release();
      clearInterval(timer);
      clearTimeout(deadline);
      signal?.removeEventListener('abort', onAbort);
      fn();
    };
    const onAbort = () => {
      // Abbruch durch User (Picker zu / neuer Request): Job serverseitig killen.
      killJob();
      finish(() => reject(new DOMException('aborted', 'AbortError')));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    const deadline = setTimeout(() => {
      killJob();
      finish(() => reject(new Error('ki_timeout')));
    }, AI_TIMEOUT_MS);

    const timer = setInterval(async () => {
      if (stopped) return;
      try {
        const r = await fetch('/jobs/' + jobId, { credentials: 'same-origin' });
        if (stopped) return;
        if (r.status === 404) { finish(() => reject(new Error('job_unavailable'))); return; }
        if (!r.ok) return;
        const job = await r.json();
        if (stopped) return;
        if (job.status === 'running' || job.status === 'queued') return;
        if (job.status === 'error' || job.status === 'cancelled') {
          finish(() => reject(new Error(job.error || 'ki_failed')));
          return;
        }
        const list = Array.isArray(job.result?.synonyme) ? job.result.synonyme : [];
        finish(() => resolve({ synonyme: list }));
      } catch { /* transienter Netzfehler -> naechster Tick */ }
    }, POLL_INTERVAL_MS);
  });
}

export function createSynonymController({
  root,
  getBookId = () => null,
  getPageId = () => null,
  isEnabled = () => true,
  i18n = (k) => k,
  lookupThesaurus = defaultLookupThesaurus,
  lookupAi = defaultLookupAi,
  onApplyReplacement = (range, text) => applySpellcheckReplacement(range, text),
} = {}) {
  if (!root) throw new Error('synonym: root required');

  let attached = false;
  let pickerEl = null;
  let anchorRange = null;
  let anchorCaret = null;   // Caret vor der Wort-Erweiterung (Rückweg beim Schliessen ohne Übernahme)
  let word = '';
  let sentenceStart = false;
  let reflowDetach = null;
  let dismissBound = false;
  let reqAbort = null;          // AbortController des laufenden Synonym-Requests
  // Picker-Sektions-Container, befuellt sobald die jeweilige Quelle antwortet.
  let thesContentEl = null;
  let aiContentEl = null;
  // Zuletzt angezeigte Listen: die KI-Liste wird gegen den Thesaurus gefiltert.
  let thesList = [];
  let thesLemma = false;        // Treffer über die Grundform, also ungebeugt
  let aiList = null;            // null = KI laedt noch
  let activeEntry = null;       // per ↑/↓ gewaehlter Eintrag (Button) oder null
  let thesExpanded = false;     // «Weitere Bedeutungen anzeigen» geklickt (nur fuer diesen Picker)

  // ─── kleine DOM-/Geometrie-Helfer (inline) ───────────────────────────────

  function _makeIcon(name) {
    const NS = 'http://www.w3.org/2000/svg';
    const XLINK = 'http://www.w3.org/1999/xlink';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(NS, 'use');
    use.setAttribute('href', `/icons.svg#${name}`);
    use.setAttributeNS(XLINK, 'xlink:href', `/icons.svg#${name}`);
    svg.appendChild(use);
    return svg;
  }

  function _reposition() {
    const el = pickerEl;
    if (!el || !anchorRange) return;
    const rect = anchorRange.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) { _closeAll(); return; }
    const { x, y, maxHeight } = positionPopupNearRect(rect, el, {
      gap: 4, fallbackWidth: 360, fallbackHeight: 360, heightCap: 480,
      scrollEl: el.querySelector('.synonym-picker-body'),
    });
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.style.maxHeight = `${maxHeight}px`;
  }

  function _attachReflow() {
    if (reflowDetach) return;
    reflowDetach = attachReflow(() => _reposition());
  }

  function _detachReflow() {
    if (!reflowDetach) return;
    reflowDetach();
    reflowDetach = null;
  }

  // ─── Dismiss (Outside-Click + Escape) ─────────────────────────────────────

  function _onDocMousedown(ev) {
    if (pickerEl && pickerEl.contains(ev.target)) return;
    _closeAll();
  }
  function _entries() {
    return synonymPickerEntries(pickerEl);
  }
  // `scroll` nur bei Tastendruck: nach dem Neuzeichnen bliebe sonst nicht
  // stehen, was der User gerade liest.
  function _setActive(el, { scroll = false } = {}) {
    activeEntry?.classList.remove('synonym-entry--active');
    activeEntry = el || null;
    if (activeEntry) {
      activeEntry.classList.add('synonym-entry--active');
      if (scroll) activeEntry.scrollIntoView?.({ block: 'nearest' });
    }
  }
  // Capture auf document: laeuft vor dem Editor und dem Host. Was dem Picker
  // gehoert, endet hier (sonst verliesse Escape z.B. den Fokusmodus mit).
  function _onDocKeydown(ev) {
    const list = _entries();
    const act = synonymPickerKey(ev, { count: list.length, active: list.indexOf(activeEntry) });
    if (!act) {
      // Tippen schliesst den Picker. War es nur ein Caret, kommt er zurück und der
      // Anschlag wirkt dort, statt das markierte Wort zu überschreiben.
      if (!isSynonymModifierKey(ev)) _closeAll({ restoreCaret: true });
      return;
    }
    ev.preventDefault();
    ev.stopPropagation();
    if (act.action === 'close') _closeAll({ restoreCaret: true });
    else if (act.action === 'move') _setActive(list[act.index], { scroll: true });
    else if (act.action === 'apply') {
      const more = isSynonymMore(list[act.index]);
      list[act.index]?.click();
      if (more) _setActive(_entries()[act.index], { scroll: true });
    }
  }
  function _bindDismiss() {
    if (dismissBound) return;
    dismissBound = true;
    document.addEventListener('mousedown', _onDocMousedown, true);
    document.addEventListener('keydown', _onDocKeydown, true);
  }
  function _unbindDismiss() {
    if (!dismissBound) return;
    dismissBound = false;
    document.removeEventListener('mousedown', _onDocMousedown, true);
    document.removeEventListener('keydown', _onDocKeydown, true);
  }

  // ─── Picker ────────────────────────────────────────────────────────────────

  function _closePicker() {
    if (reqAbort) { reqAbort.abort(); reqAbort = null; }
    if (pickerEl && pickerEl.parentNode) pickerEl.parentNode.removeChild(pickerEl);
    pickerEl = null;
    thesContentEl = null;
    aiContentEl = null;
    thesList = [];
    thesLemma = false;
    aiList = null;
    activeEntry = null;
    thesExpanded = false;
  }

  // `restoreCaret`: Schliessen ohne Übernahme durch Escape, × oder Tippen.
  // Klick daneben, Übernehmen und detach lassen die Auswahl, wie sie ist.
  function _closeAll({ restoreCaret = false } = {}) {
    if (restoreCaret && pickerEl) restoreSynonymCaret(anchorRange, anchorCaret);
    anchorCaret = null;
    _closePicker();
    _detachReflow();
    _unbindDismiss();
    anchorRange = null;
    word = '';
  }

  // Befuellt einen Sektions-Content-Container mit Loading/Error/Leer/Liste.
  function _fillSection(contentEl, state) {
    if (!contentEl) return;
    if (activeEntry && contentEl.contains(activeEntry)) activeEntry = null;
    contentEl.replaceChildren();
    if (state.loading) {
      contentEl.className = 'synonym-picker-loading';
      contentEl.textContent = state.loadingLabel;
      return;
    }
    if (state.error) {
      contentEl.className = 'synonym-picker-error';
      contentEl.textContent = state.error;
      return;
    }
    const list = Array.isArray(state.list) ? state.list : [];
    if (list.length === 0) {
      contentEl.className = 'synonym-picker-empty';
      contentEl.textContent = state.emptyLabel;
      return;
    }
    contentEl.className = 'synonym-picker-list';
    for (const group of state.groups || groupSynonyms(list)) {
      const groupEl = document.createElement('div');
      groupEl.className = 'synonym-group';
      contentEl.appendChild(groupEl);
      for (const s of group) _appendEntry(groupEl, s);
    }
    if (state.onMore) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'synonym-more';
      more.textContent = state.moreLabel;
      // mousedown.preventDefault: Fokus und Auswahl bleiben im Editor.
      more.addEventListener('mousedown', (ev) => ev.preventDefault());
      more.addEventListener('click', state.onMore);
      contentEl.appendChild(more);
    }
  }

  // Text des Hosts oder '' — ein Host ohne den Key gibt den Key selbst zurück.
  function _label(key) {
    const s = i18n(key);
    return s && s !== key ? s : '';
  }

  // Gekürzte Thesaurus-Ansicht, solange nicht aufgeklappt und der Host den
  // Knopf-Text kennt; sonst alle Gruppen (ältere Mac-Clients: wie bisher).
  function _thesView() {
    const groups = groupSynonyms(thesList);
    const moreLabel = (thesLemma && _label('synonym.showBaseForms')) || _label('synonym.moreGroups');
    if (thesExpanded || !moreLabel) return { groups, hasMore: false, moreLabel };
    return { ...visibleSynonymGroups(groups, thesLemma ? 0 : undefined), moreLabel };
  }

  // Die per ↑/↓ gewaehlte Zeile ueberlebt das Neuzeichnen
  // (synonym-text.js#rememberSynonymEntry).
  function _keepActive(fn) {
    if (!activeEntry) { fn(); return; }
    const find = rememberSynonymEntry(activeEntry);
    fn();
    _setActive(find(_entries()));
  }

  function _fillThes() {
    const view = _thesView();
    _fillSection(thesContentEl, {
      list: thesList,
      groups: view.groups,
      emptyLabel: i18n('synonym.noMatches'),
      moreLabel: view.moreLabel,
      onMore: view.hasMore ? _expandThes : null,
    });
  }

  function _expandThes() {
    if (!pickerEl) return;
    thesExpanded = true;
    _keepActive(() => {
      _fillThes();
      if (aiList) _fillAi();
    });
    _reposition();
  }

  function _appendEntry(parentEl, s) {
    const entry = document.createElement('button');
    entry.type = 'button';
    entry.className = 'synonym-entry';
    // mousedown.preventDefault: Editor-Selection nicht verschieben.
    entry.addEventListener('mousedown', (ev) => ev.preventDefault());
    entry.addEventListener('click', () => _apply(s.wort));
    const w = document.createElement('span');
    w.className = 'synonym-word';
    w.textContent = s.wort;
    entry.appendChild(w);
    if (s.hinweis) {
      const h = document.createElement('span');
      h.className = 'synonym-hint';
      h.textContent = s.hinweis;
      entry.appendChild(h);
    }
    parentEl.appendChild(entry);
  }

  function _buildPickerShell(wort, withThes) {
    const el = document.createElement('div');
    el.className = 'synonym-picker';

    const header = document.createElement('div');
    header.className = 'synonym-picker-header';
    const title = document.createElement('span');
    title.textContent = i18n('synonym.picker.titleFor', { word: wort });
    header.appendChild(title);
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'btn-close synonym-picker-close';
    const closeLabel = i18n('synonym.close');
    close.setAttribute('data-tip', closeLabel);
    close.setAttribute('aria-label', closeLabel);
    close.addEventListener('mousedown', (ev) => ev.preventDefault());
    close.addEventListener('click', () => _closeAll({ restoreCaret: true }));
    close.appendChild(_makeIcon('x'));
    header.appendChild(close);
    el.appendChild(header);

    const body = document.createElement('div');
    body.className = 'synonym-picker-body';

    if (withThes) {
      const thesSection = document.createElement('div');
      thesSection.className = 'synonym-picker-section';
      thesSection.dataset.source = 'thesaurus';
      const thesHead = document.createElement('div');
      thesHead.className = 'synonym-picker-subheader';
      thesHead.textContent = i18n('synonym.thesaurus');
      thesContentEl = document.createElement('div');
      thesSection.appendChild(thesHead);
      thesSection.appendChild(thesContentEl);
      body.appendChild(thesSection);
    } else {
      thesContentEl = null;
    }

    const aiSection = document.createElement('div');
    aiSection.className = 'synonym-picker-section';
    aiSection.dataset.source = 'ai';
    const aiHead = document.createElement('div');
    aiHead.className = 'synonym-picker-subheader';
    aiHead.textContent = i18n('synonym.ki');
    aiContentEl = document.createElement('div');
    aiSection.appendChild(aiHead);
    aiSection.appendChild(aiContentEl);
    body.appendChild(aiSection);

    el.appendChild(body);
    return el;
  }

  function _openPicker(range, wort, caret) {
    _closeAll();
    anchorRange = range;
    anchorCaret = caret || null;
    word = wort;
    const ctx = synonymContext(range, wort, root);
    const satz = ctx.satz;
    const wortOffset = ctx.wortOffset;
    sentenceStart = ctx.sentenceStart;
    const bookId = getBookId();
    const pageId = getPageId();

    reqAbort = new AbortController();
    const { signal } = reqAbort;

    pickerEl = _buildPickerShell(wort, true);
    document.body.appendChild(pickerEl);
    _fillSection(thesContentEl, { loading: true, loadingLabel: i18n('synonym.loading') });
    _fillSection(aiContentEl, { loading: true, loadingLabel: i18n('synonym.kiLoading') });
    _reposition();
    _attachReflow();
    _bindDismiss();

    // Thesaurus (Sync-Call).
    Promise.resolve()
      .then(() => lookupThesaurus({ word: wort, bookId, signal }))
      .then((res) => {
        if (signal.aborted || !pickerEl) return;
        const r = res || {};
        if (r.disabled) {
          // Thesaurus deaktiviert -> Sektion ganz ausblenden, falls noch da.
          if (thesContentEl?.parentNode) thesContentEl.parentNode.style.display = 'none';
          return;
        }
        thesList = r.synonyme || [];
        thesLemma = !!r.lemma;
        // Nur, wenn der Host die Grundform mitliefert (`lemma` der Server-Antwort).
        orderSynonymSections(pickerEl, thesLemma);
        _keepActive(() => {
          _fillThes();
          // KI war schneller (selten): ihre Liste gegen den Thesaurus filtern.
          if (aiList) _fillAi();
        });
        _reposition();
      })
      .catch((err) => {
        if (signal.aborted || !pickerEl || err?.name === 'AbortError') return;
        _fillSection(thesContentEl, { error: i18n('synonym.error') });
        _reposition();
      });

    // KI (Job-Queue + Poll, bzw. Mac-Bridge liefert direkt).
    Promise.resolve()
      .then(() => lookupAi({ word: wort, satz, wortOffset, bookId, pageId, signal }))
      .then((res) => {
        if (signal.aborted || !pickerEl) return;
        aiList = (res && res.synonyme) || [];
        _keepActive(_fillAi);
        _reposition();
      })
      .catch((err) => {
        if (signal.aborted || !pickerEl || err?.name === 'AbortError') return;
        _fillSection(aiContentEl, { error: i18n('synonym.error') });
        _reposition();
      });
  }

  // KI-Sektion: was der Thesaurus gerade zeigt, nicht ein zweites Mal. Gekürzt
  // nur gegen die sichtbaren Wörter, sonst fehlte ein KI-Vorschlag, der oben
  // verborgen ist; die KI-Liste selbst wird nie gekürzt.
  function _fillAi() {
    _fillSection(aiContentEl, {
      list: thesLemma ? aiList : withoutDuplicates(aiList, _thesView().groups.flat()),
      emptyLabel: i18n('synonym.noneFound'),
    });
  }

  function _apply(suggestion) {
    const range = anchorRange;
    const holds = synonymRangeHolds(range, word);
    const text = matchSynonymCase(word, suggestion, sentenceStart);
    _closeAll();
    if (!range || !text || !holds) return;
    if (root && range.startContainer && !root.contains(range.startContainer)) return;
    try { onApplyReplacement(range, text); }
    catch { /* Host-Fehler schlucken; DOM-Stand bleibt konsistent */ }
  }

  // ─── Hotkey ────────────────────────────────────────────────────────────────

  function _onKeydown(e) {
    if (!attached || !isEnabled()) return;
    if (!isSynonymHotkey(e)) return;

    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    if (!root.contains(sel.getRangeAt(0).commonAncestorContainer)) return;
    // Griff gehoert ab hier dem Editor, auch wenn kein Wort passt.
    e.preventDefault();
    const target = synonymTargetFromSelection(sel);
    if (!target) return;
    _openPicker(target.range, target.word, target.caret);
  }

  // ─── Public ──────────────────────────────────────────────────────────────

  function attach() {
    if (attached) return;
    attached = true;
    root.addEventListener('keydown', _onKeydown);
  }

  function detach() {
    if (!attached) return;
    attached = false;
    root.removeEventListener('keydown', _onKeydown);
    _closeAll();
  }

  return { attach, detach, isAttached: () => attached };
}
