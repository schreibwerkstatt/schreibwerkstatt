// Geteilter Kern der zwei Kommentar-Leisten (Notebook-Read-Modus + Bucheditor).
// Beide zeigen verankerte Share-Link-Leser-Kommentare als Margin-Rail neben dem
// Text; sie unterscheiden sich nur im Scope-Element, den Highlight-Namen, den
// State-Feldnamen und ein paar Verhaltens-Hooks (Read-Modus-Guard, Mirror auf
// Root-Flags, Scroll-Container). Die eigentliche Logik — Laden, Thread-Gruppieren,
// Re-Anchoring, Diff der „Stelle geändert"-Threads, Reply/Resolve/Delete — ist
// identisch und lebt hier (SSoT). Die CSS/DOM-Klassen der zwei Editoren bleiben
// getrennt (Editor-Entkopplung); geteilt wird nur das Verhalten.
//
// `createCommentRail(cfg)` liefert ein Methoden-Bündel (`_rail*`), das die
// Editor-Module spreaden und unter ihren Partial-erwarteten Namen aliasen.
// Ranges werden NIE im (reaktiven) Karten-State gehalten — ein in einen
// Alpine-Proxy gewrapptes Range bricht (Host-Objekt) —, sondern pro Aufruf
// frisch via locateRange lokalisiert.

import { fetchJson, sendJson, escHtml } from '../utils.js';
import { EVT } from '../events.js';
import { loadDiff } from '../lazy-libs.js';
import { renderInline } from '../page-revision-diff.js';
import { locateRange, resolveCurrentQuote, anchorFromRow, quoteWindow } from '../share-anchor.js';
import { hasCommandModifier, isImeComposing } from '../utils/keys.js';
import { caretPointAt } from '../utils/caret-point.js';
import { groupThreads } from './comment-threads.js';
import { avatarInitials } from '../avatar.js';
import { highlightRegistry } from './shared/highlights.js';
import { ANY_LINK } from '../cards/share-link-comments.js';
import { createSuggestionMethods } from './comment-rail-suggestion.js';
import { createTriageMethods, triageFilter } from './comment-rail-triage.js';

const anchorOf = anchorFromRow;

const highlightsApi = highlightRegistry;

// Plaintext für renderInline (block-/wort-basiert) als ein <p> verpacken;
// HTML-Sonderzeichen escapen, damit der DOMParser sie als Text liest.
function wrapP(text) {
  return `<p>${escHtml(text == null ? '' : String(text))}</p>`;
}

// cfg:
//   scopeEl()              → Element|null (Wurzel mit den data-bid-Blöcken)
//   hlAll, hlActive        → CSS-Custom-Highlight-Namen (pro Editor eindeutig)
//   keys                   → Mapping abstrakter Felder auf die Karten-State-Namen:
//     { comments, threads, selectedRootId, railVisible, replyDrafts,
//       savingReply, savingResolve, loadingBookId, recomputeRaf,
//       pendingGotoToken?, generalThreads?, filterStatus?, filterReviewer?,
//       totalCount?, openCount? }
//     totalCount/openCount: Threads dieser Ansicht OHNE Triage-Filter (alle bzw.
//     nicht erledigte) — treiben Knopf-Sichtbarkeit und Badge, damit ein Filter
//     ohne Treffer den Zugang zur Leiste nicht wegnimmt.
//   generalFilter(root, app) → optional. Liefert true ⇒ dieser nicht-verankerte
//     (allgemeine) Kommentar gehört in diese Leiste. Nur ausgewertet, wenn
//     keys.generalThreads gesetzt ist; ohne Filter werden allgemeine Kommentare
//     verworfen (altes Verhalten). Notebook: nur Page-Share der offenen Seite;
//     Bucheditor: alle (ganzes Buch).
//   goneFilter(root, app)  → optional. Liefert true ⇒ ein Kommentar, dessen Block
//     es hier nicht mehr gibt, gehört trotzdem in diese Leiste («Stelle gelöscht»,
//     `thread.gone`). Notebook: nur Page-Share der offenen Seite (sonst ist es
//     einfach ein anderer Abschnitt); Bucheditor: alle.
//   revealThread(rootId, ctx, hasRange) → Karte in der Leiste sichtbar scrollen
//     (Sprung zu einem Thread, comment-rail-triage.js). hasRange=false: keine
//     Textstelle, zu der _railSelect scrollt (geändert, gelöscht, allgemein) —
//     dann muss die Karte selbst ins Bild.
//   idle(app)              → true ⇒ keine Threads zeigen (z.B. Notebook-Edit-Modus). Default: false
//   inScope(root, view, ctx) → false ⇒ verankerten Thread nicht führen (Bucheditor:
//     Stelle ausserhalb der Kapitelwahl). Default: alle
//   revealScope(root, view, ctx) → Sprung von aussen: Umfang auf die Stelle
//     wechseln; true ⇒ gewechselt, die Threads werden neu bestimmt
//   shouldWait(ctx, app)   → true ⇒ Recompute verschieben (Render noch nicht da)
//   afterRecompute(ctx)    → optionaler Hook nach Thread-Set (z.B. Root-Flags spiegeln)
//   scrollToRange(range, ctx) → Range in den Sichtbereich scrollen
//   suggestionTarget(thread, ctx) → { pageId } | { busy: true } | null
//     Abschnitt, in dem die verankerte Stelle eines Änderungsvorschlags steht.
//     `busy`: die Oberfläche hat dort ungespeicherte Änderungen (Bucheditor) —
//     Übernehmen wartet, statt sie zu überschreiben.
//   afterSuggestionApplied({ pageId, html, saved }, ctx) → neuen Stand anzeigen
//   id                     → Kennung der Leiste ('notebook' | 'bookeditor'): eigene
//     Änderungen melden die Leisten einander per EVT.SHARE_COMMENTS_CHANGED
//     `{ from: id }`; die auslösende Leiste ignoriert ihr eigenes Echo.
export function createCommentRail(cfg) {
  const K = cfg.keys;

  // Aktions-Fehler (Antworten/Erledigt/Löschen) sichtbar machen — die Leiste
  // hat keine eigene Fehlerzeile, die globale Statuszeile trägt es.
  const reportError = (key, e) => {
    console.warn('[comment-rail]', key, e);
    const app = window.__app;
    app?.setStatus?.(app.t(key), false, 6000);
  };

  // Laufendes Recompute-Scheduling abbrechen. Das Handle hält rAF UND den
  // inneren Retry-Timeout: nur den rAF zu canceln liesse eine bereits laufende
  // Retry-Kette weiterlaufen (parallele Ketten, Recompute nach destroy).
  const cancelSchedule = (ctx) => {
    const h = ctx[K.recomputeRaf];
    if (h && typeof h === 'object') {
      h.dead = true;
      if (h.raf) cancelAnimationFrame(h.raf);
      if (h.timer) clearTimeout(h.timer);
    } else if (h) {
      cancelAnimationFrame(h);
    }
    ctx[K.recomputeRaf] = null;
  };

  // Sperren je Thread (Antworten bzw. Erledigt/Vorschlag-Entscheid): eine Map
  // { [rootId]: true } statt eines Einzelwerts — sonst gäbe das Ende einer
  // Aktion an Thread A die Knöpfe eines noch laufenden «Übernehmen» an B frei.
  const lock = (ctx, key, id) => { ctx[key] = { ...(ctx[key] || {}), [id]: true }; };
  const unlock = (ctx, key, id) => {
    const next = { ...(ctx[key] || {}) };
    delete next[id];
    ctx[key] = next;
  };
  const locked = (ctx, key, id) => !!(ctx[key] || {})[id];

  // Die andere Leiste im selben Tab hält ihre eigene Kopie der Kommentare und
  // bekommt eigene Änderungen nicht über den Buch-Kanal (der Server schickt
  // dem auslösenden Tab kein Echo) — darum lokal melden.
  const notifyOthers = () => {
    try { window.dispatchEvent(new CustomEvent(EVT.SHARE_COMMENTS_CHANGED, { detail: { from: cfg.id } })); } catch {}
  };

  // Aktive Markierung setzen; ohne Range (geändert, gelöscht) fällt sie weg.
  const setActiveHL = (range) => {
    const api = highlightsApi();
    if (!api) return;
    try { if (range) api.set(cfg.hlActive, new Highlight(range)); else api.delete(cfg.hlActive); } catch {}
  };

  const clearHL = () => {
    const api = highlightsApi();
    if (!api) return;
    try { api.delete(cfg.hlAll); } catch {}
    try { api.delete(cfg.hlActive); } catch {}
  };

  return {
    _railClearHL: clearHL,
    // Lade-Zähler je Leiste: ohne Deklaration lägen sie am Root, und die Leisten
    // von Notebook und Bucheditor entwerteten einander das Laden.
    _railLoadSeq: 0, _railLoadInFlight: 0, _railLoadedBookId: null, _railGotoRetried: null,

    // Aus destroy()/Reset der Karte: Scheduling stoppen + laufenden Load
    // entwerten (seine Antwort gehört zu einem Buch, das nicht mehr offen ist).
    _railCancelSchedule() { cancelSchedule(this); },
    _railInvalidateLoad() { this[K.loadingBookId] = null; },

    // Laufnummer der Lade-Anfragen: nur die zuletzt gestartete darf schreiben.
    // Unter Last kommt eine ältere Antwort nach einer neueren zurück; ein
    // Vorschlags-Entscheid erhöht sie ebenfalls, weil ein vor seinem PATCH
    // gestartetes Laden den alten Zustand trägt. Nicht reaktiv, nur Zähler.
    _railBumpLoadSeq() { this._railLoadSeq = (this._railLoadSeq || 0) + 1; return this._railLoadSeq; },

    // Nach einer eigenen Änderung (Antwort, Erledigt, Vorschlag-Entscheid):
    // laufendes Laden entwerten (es trägt den Stand von vorher) — und, falls
    // eines lief, danach frisch laden: es konnte gerade den neuen Kommentar
    // eines Lesers bringen, für den kein weiteres Ereignis mehr kommt. Das neue
    // Laden startet nach dem Schreiben und sieht beides. Die andere Leiste im
    // Tab erfährt die Änderung per Ereignis.
    _railAfterLocalChange() {
      const wasLoading = !!this._railLoadInFlight;
      this._railBumpLoadSeq();
      if (wasLoading) this._railLoad();
      notifyOthers();
    },

    // Zustand an die AKTUELLE Zeile schreiben (per id), nicht an das beim Klick
    // gegriffene Objekt — ein Neuladen dazwischen ersetzt die Zeilen-Objekte.
    _railPatchRow(root, patch) {
      Object.assign(root, patch);
      for (const row of this[K.comments] || []) if (row !== root && row.id === root.id) Object.assign(row, patch);
    },

    // Buch-Kommentare laden (alle Links des Owners zum Buch) + auflösen.
    async _railLoad(bookId) {
      const id = bookId || Alpine.store('nav').selectedBookId;
      if (!id) { this[K.loadingBookId] = null; this[K.comments] = []; this[K.threads] = []; return; }
      this[K.loadingBookId] = id;
      const seq = this._railBumpLoadSeq();
      this._railLoadInFlight = seq;
      let rows;
      let failed = false;
      try {
        rows = await fetchJson(`/share/api/book-comments/${encodeURIComponent(id)}`);
      } catch (e) {
        failed = e;
      } finally {
        if (this._railLoadInFlight === seq) this._railLoadInFlight = 0;
      }
      // Buch in der Zwischenzeit gewechselt oder Karte zurückgesetzt? Verwerfen —
      // auch im Fehlerfall, sonst leert ein später Fehler die Liste des neuen Buchs.
      if (this[K.loadingBookId] !== id || seq !== this._railLoadSeq) return;
      if (failed) {
        // Neuladen gescheitert (Netz, 500): den bisherigen Stand dieses Buchs
        // behalten — ein Leeren nähme Threads, Zähler und offene Antwort-
        // Entwürfe ohne Meldung weg. Nur das erste Laden eines Buchs startet leer.
        if (this._railLoadedBookId !== id) { this[K.comments] = []; this._railSchedule(); }
        reportError('share.comments.loadFailed', failed);
        return;
      }
      this._railLoadedBookId = id;
      this[K.comments] = Array.isArray(rows) ? rows : [];
      this._railSchedule();
    },

    // Recompute debouncen + auf Seiten-/Stream-Render warten (Container wird erst
    // nach x-html/x-init befüllt). Mehrere Versuche, dann aufgeben.
    _railSchedule() {
      cancelSchedule(this);
      // Lokales Handle (roh, nicht der reaktive Proxy im State): `dead` beendet
      // die Kette, egal in welchem Schritt sie gerade wartet.
      const h = { raf: null, timer: null, dead: false };
      let tries = 0;
      const run = () => {
        h.raf = null;
        h.timer = null;
        if (h.dead) return;
        if (cfg.shouldWait(this, window.__app) && tries++ < 20) {
          h.raf = requestAnimationFrame(() => {
            h.raf = null;
            if (!h.dead) h.timer = setTimeout(run, 80);
          });
          return;
        }
        h.dead = true;
        this[K.recomputeRaf] = null;
        this._railRecompute();
      };
      this[K.recomputeRaf] = h;
      h.raf = requestAnimationFrame(run);
    },

    _railRecompute() {
      const app = window.__app;
      const view = cfg.scopeEl();
      if (cfg.idle?.(app) || !this[K.comments]?.length || !view) {
        this[K.threads] = [];
        if (K.generalThreads) this[K.generalThreads] = [];
        if (K.totalCount) this[K.totalCount] = 0;
        if (K.openCount) this[K.openCount] = 0;
        this[K.selectedRootId] = null;
        clearHL();
        cfg.afterRecompute?.(this);
        return;
      }

      const blockIndex = new Map();
      view.querySelectorAll('[data-bid]').forEach((b, i) => blockIndex.set(b.getAttribute('data-bid'), i));

      // Lage und Diff der bisherigen Karten übernehmen: ohne sie spränge jede
      // Karte bis zum nächsten Layout-Pass weg und verlöre ein Antwortfeld den
      // Fokus, sobald ein Leser schreibt.
      const before = new Map((this[K.threads] || []).map(t => [t.root.id, t]));
      const entry = (g, extra) => {
        const old = before.get(g.root.id);
        const e = { root: g.root, replies: g.replies, changed: false, gone: false, currentText: '', _diffHtml: '', ...extra };
        if (old?._railTop != null) e._railTop = old._railTop;
        if (old?._anchorY != null) e._anchorY = old._anchorY;
        if (e.changed && old?.changed && old.currentText === e.currentText && old.root.anchor_quote === g.root.anchor_quote) e._diffHtml = old._diffHtml;
        return e;
      };
      const onView = [];
      const general = [];
      const rangeById = new Map(); // root.id → Range (lokal, NIE in reaktiven State)
      for (const g of groupThreads(this[K.comments])) {
        const root = g.root;
        if (!root.anchor_bid) {
          // Allgemeine (nicht-verankerte) Kommentare: in den General-Bucket, wenn
          // diese Leiste sie führt (Notebook: Page-Share der Seite; Bucheditor: alle).
          if (K.generalThreads && cfg.generalFilter?.(root, app)) general.push({ root, replies: g.replies });
          continue;
        }
        const sortKey = (bi) => bi * 1e6 + (Number.isInteger(root.anchor_start) ? root.anchor_start : 0);
        const bi = blockIndex.has(String(root.anchor_bid)) ? blockIndex.get(String(root.anchor_bid)) : 1e6;
        const range = locateRange(view, anchorOf(root));
        if (range) {
          onView.push(entry(g, { _sort: sortKey(bi) }));
          rangeById.set(root.id, range);
          continue;
        }
        // Kein Range: Block da, Quote weg → „Stelle geändert"; Block ganz weg →
        // gelöscht oder in einem anderen Abschnitt (goneFilter trennt beides).
        const res = resolveCurrentQuote(view, anchorOf(root));
        if (res.status !== 'changed') {
          if (cfg.goneFilter?.(root, app)) onView.push(entry(g, { gone: true, _sort: sortKey(bi) }));
          continue;
        }
        // Übernommener Vorschlag: die Stelle ist wie gewünscht geändert.
        if (root.suggestion_state === 'accepted') { onView.push(entry(g, { _sort: sortKey(bi) })); continue; }
        // Diff gegen den Ausschnitt, der dem Zitat heute entspricht (auf
        // Wortgrenzen, mit „…") — gesucht im ganzen Block, weil die Offsets des
        // Ankers sich auf den Block beziehen, nicht auf res.currentText.
        let blockText = res.currentText;
        try { blockText = view.querySelector(`[data-bid="${CSS.escape(String(root.anchor_bid))}"]`)?.textContent ?? blockText; } catch {}
        onView.push(entry(g, { changed: true, currentText: quoteWindow(blockText, anchorOf(root)), _diffHtml: undefined, _sort: sortKey(bi) }));
        // kein Highlight (Stelle nicht mehr lokalisierbar)
      }
      onView.sort((a, b) => a._sort - b._sort);
      // Triage-Filter (comment-rail-triage.js); ohne Filter bleibt alles sichtbar.
      const passes = triageFilter(this, K);
      const inScope = cfg.inScope ? onView.filter(t => cfg.inScope(t.root, view, this)) : onView;
      const onViewF = passes ? inScope.filter(passes) : inScope;
      // Ungefilterte Zähler (Knopf + Badge): verankerte + allgemeine dieser Ansicht.
      const generalAll = K.generalThreads ? general : [];
      if (K.totalCount) this[K.totalCount] = inScope.length + generalAll.length;
      if (K.openCount) {
        this[K.openCount] = inScope.filter(t => !t.root.resolved_at).length
          + generalAll.filter(t => !t.root.resolved_at).length;
      }
      this[K.threads] = onViewF;
      // Allgemeine zuletzt zugefügt zuerst (neueste oben) — analog zur alten Karte.
      let generalF = general;
      if (K.generalThreads) {
        general.sort((a, b) => new Date(b.root.created_at) - new Date(a.root.created_at));
        generalF = passes ? general.filter(passes) : general;
        this[K.generalThreads] = generalF;
      }
      const inView = (id) => onViewF.some(t => t.root.id === id) || generalF.some(t => t.root.id === id);
      if (this[K.selectedRootId] && !inView(this[K.selectedRootId])) {
        // Ausgeblendet (Filter, erledigt, gelöscht): auch die aktive Markierung
        // weg — sie hielte sonst die Stelle und alte DOM-Knoten fest.
        this[K.selectedRootId] = null;
      }
      // Nach einem Neu-Render zeigte die alte Markierung auf abgehängte Knoten.
      setActiveHL(this[K.railVisible] && this[K.selectedRootId] ? rangeById.get(this[K.selectedRootId]) : null);

      // Anker-Highlights nur bei sichtbarer Leiste — eingeklappt = Kommentare aus,
      // also auch keine markierten Stellen im Text. Nur die sichtbaren (gefilterten)
      // verankerten Threads markieren. Erledigte Threads bleiben in der Leiste, ihre
      // Stelle wird aber nicht mehr im Manuskript hervorgehoben.
      const ranges = onViewF.filter(t => !t.root.resolved_at && rangeById.has(t.root.id)).map(t => rangeById.get(t.root.id));
      const api = highlightsApi();
      if (api) {
        try { if (this[K.railVisible] && ranges.length) api.set(cfg.hlAll, new Highlight(...ranges)); else api.delete(cfg.hlAll); } catch {}
      }
      cfg.afterRecompute?.(this);
      this._railComputeDiffs();

      // Sprung von aussen (Geteilte Links, Baum-Plakette, Übersicht): ersten
      // offenen Thread dieses Links öffnen, sonst den ersten überhaupt.
      if (K.pendingGotoToken && this[K.pendingGotoToken]) {
        const token = this[K.pendingGotoToken];
        // Reihenfolge: offen vor erledigt, darin verankert vor allgemein — auch
        // ausserhalb des Umfangs (dann wechselt er, siehe revealScope).
        const ofLink = [...(passes ? onView.filter(passes) : onView), ...(K.generalThreads ? generalF : [])]
          .filter(x => token === ANY_LINK || x.root.share_token === token);
        const t = ofLink.find(x => !x.root.resolved_at) || ofLink[0];
        // Noch nicht da: der Kommentar kann neuer sein als unser Stand. Läuft ein
        // Laden, darauf warten; sonst genau einmal nachladen, dann aufgeben.
        if (!t && this._railLoadInFlight) return;
        if (!t && this._railGotoRetried !== token) { this._railGotoRetried = token; this._railLoad(); return; }
        if (t?.root.anchor_bid && cfg.revealScope?.(t.root, view, this)) { this._railRecompute(); return; }
        this[K.pendingGotoToken] = null;
        this._railGotoRetried = null;
        if (t && this[K.selectedRootId] !== t.root.id) this._railGoTo(t);
      }
    },

    // „Stelle geändert"-Threads: Quote→aktuell-Diff lazy via jsdiff + renderInline.
    async _railComputeDiffs() {
      const pending = this[K.threads].filter(t => t.changed && t._diffHtml === undefined);
      if (!pending.length) return;
      let diffLib;
      try { diffLib = await loadDiff(); } catch { pending.forEach(t => { t._diffHtml = ''; }); return; }
      for (const t of pending) {
        try {
          const out = renderInline(wrapP(t.root.anchor_quote || ''), wrapP(t.currentText || ''), diffLib);
          t._diffHtml = out.unchanged ? '' : out.html;
        } catch { t._diffHtml = ''; }
      }
    },

    // Thread selektieren: Stelle hervorheben + hinscrollen (Toggle).
    _railSelect(rootId) {
      this[K.selectedRootId] = this[K.selectedRootId] === rootId ? null : rootId;
      setActiveHL(null);
      if (!this[K.selectedRootId]) return;
      // Verankerte Threads hervorheben; allgemeine (General-Bucket, kein Anker)
      // klappen nur ihre Aktionen auf — kein Range zum Markieren/Scrollen.
      const thread = this[K.threads].find(t => t.root.id === rootId);
      const view = cfg.scopeEl();
      if (!thread || !view) return;
      const range = locateRange(view, anchorOf(thread.root));
      if (!range) return;
      setActiveHL(range);
      cfg.scrollToRange(range, this);
    },

    // Klick im Text → rootId des verankerten Threads, dessen Range den Klickpunkt
    // enthält (oder null). „Stelle geändert"-Threads haben keine Range → übersprungen.
    // Erledigte Threads sind im Text nicht markiert und darum kein Klickziel —
    // ausser dem gerade gewählten (seine Stelle ist aktiv hervorgehoben).
    _railHitTest(clientX, clientY) {
      const view = cfg.scopeEl();
      if (!view) return null;
      const pos = caretPointAt(clientX, clientY);
      if (!pos || !pos.node) return null;
      const sel = this[K.selectedRootId];
      let hit = null;
      for (const t of (this[K.threads] || [])) {
        if (t.changed || t.gone) continue;
        if (t.root.resolved_at && t.root.id !== sel) continue;
        const range = locateRange(view, anchorOf(t.root));
        if (!range) continue;
        // Überlappen sich Stellen, gewinnt die kürzeste: die lange ist daneben
        // noch anklickbar, die kurze sonst nirgends.
        const len = (t.root.anchor_quote || '').length;
        try { if (range.isPointInRange(pos.node, pos.offset) && (!hit || len < hit.len)) hit = { id: t.root.id, len }; } catch {}
      }
      return hit?.id ?? null;
    },

    // Auswahl ausgehend vom Text-Klick: immer selektieren (kein Toggle), Stelle
    // hervorheben und die LEISTE zum Thread scrollen (Gegenrichtung zu _railSelect,
    // das den Text scrollt — der User ist hier schon an der Textstelle).
    _railSelectFromText(rootId) {
      this[K.selectedRootId] = rootId;
      const thread = this[K.threads].find(t => t.root.id === rootId);
      const view = cfg.scopeEl();
      setActiveHL(thread && view ? locateRange(view, anchorOf(thread.root)) : null);
      cfg.scrollRailToThread?.(rootId, this);
    },

    // Klick irgendwo ausserhalb des selektierten Threads → Thread schliessen
    // (Auswahl + Reply-Box + Aktionen klappen zu, Anker-Highlight weg). Klicks in
    // der Leiste selbst (`.comment-rail` — anderer Thread, Reply-Box, Aktionen)
    // bleiben der Leisten-Logik überlassen; ein Klick auf eine markierte
    // Kommentarstelle im Text selektiert dort weiter (Bucheditor) statt zu schliessen.
    _railDeselectOutside(ev) {
      if (!this[K.selectedRootId]) return;
      const target = ev.target;
      if (target?.closest?.('.comment-rail')) return;
      if (this._railHitTest(ev.clientX, ev.clientY) != null) return;
      this._railClose();
    },

    // Avatar-Daten für die Meta-Zeile (Google-Docs-Optik): Label + Initialen-Pip
    // mit deterministischer Hue pro Person (wiederverwendet die presence-pip-Optik,
    // DESIGN.md). Leser haben keine Email → Initialen/Hue leiten sich aus dem
    // Anzeigenamen ab; Owner-Antworten nutzen author_display_name (Fallback Badge).
    commentAvatar(c) {
      const app = window.__app;
      const isAuthor = !!(c.is_author || c.author_email);
      const label = isAuthor
        ? (c.author_display_name || app.t('share.reader.author_badge'))
        : (c.reader_name || app.t('share.reader.anon'));
      const seed = isAuthor ? (c.author_email || label) : (c.reader_name || 'anon');
      return { label, initials: avatarInitials(label), hue: app.userAvatarHue(seed) };
    },

    // Antwortfeld: Strg/Cmd+Enter sendet, Esc klappt den Thread zu (der Entwurf bleibt).
    onCommentReplyKeydown(ev, thread) {
      if (isImeComposing(ev)) return;
      if (ev.key === 'Enter' && hasCommandModifier(ev)) { ev.preventDefault(); ev.stopPropagation(); this._railReply(thread); return; }
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); this._railClose(); }
    },
    _railClose() {
      this[K.selectedRootId] = null;
      setActiveHL(null);
      cfg.afterRecompute?.(this);
    },

    async _railReply(thread) {
      const rootId = thread.root.id;
      const token = thread.root.share_token;
      const importId = thread.root.import_id;
      const rawDraft = this[K.replyDrafts][rootId] || '';
      const body = rawDraft.trim();
      if (!body || (!token && !importId) || locked(this, K.savingReply, rootId)) return;
      lock(this, K.savingReply, rootId);
      try {
        // Word-Rücklauf (docs/word-review.md): kein Link-Token, Antwort über die Kommentar-ID.
        const reply = token
          ? await sendJson(`/share/api/links/${encodeURIComponent(token)}/comments`, 'POST', { parent_id: rootId, body })
          : await sendJson(`/share/api/comments/${rootId}/replies`, 'POST', { body });
        // Ein vorher gestartetes Laden trüge den Stand ohne diese Antwort und
        // überschriebe sie — darum entwerten (und ggf. neu laden).
        this._railAfterLocalChange();
        if (!this[K.comments].some(c => c.id === reply.id)) this[K.comments] = [...this[K.comments], reply];
        // Gesendeten Ausgangstext entfernen, aber nur wenn der Entwurf weiterhin
        // mit ihm beginnt. So enthält der nächste Versuch ihn nicht erneut.
        const current = this[K.replyDrafts][rootId] || '';
        if (current.trim() === body) this[K.replyDrafts][rootId] = '';
        else if (current.startsWith(rawDraft)) this[K.replyDrafts][rootId] = current.slice(rawDraft.length).trimStart();
        this._railRecompute();
      } catch (e) {
        // Entwurf bleibt stehen — der User kann erneut senden.
        reportError('share.comments.replyFailed', e);
      } finally {
        unlock(this, K.savingReply, rootId);
      }
    },

    async _railResolve(comment) {
      if (locked(this, K.savingResolve, comment.id)) return;
      const resolved = !comment.resolved_at;
      lock(this, K.savingResolve, comment.id);
      try {
        const res = await sendJson(`/share/api/comments/${comment.id}/resolve`, 'PATCH', { resolved });
        this._railAfterLocalChange();
        // Erledigen lehnt einen offenen Vorschlag mit ab — Zustand vom Server.
        const row = res?.comment;
        this._railPatchRow(comment, row
          ? { resolved_at: row.resolved_at, suggestion_state: row.suggestion_state }
          : { resolved_at: resolved ? new Date().toISOString() : null });
        // Neu auflösen: erledigte Stellen verlieren ihr Highlight, und der
        // Status-Filter (offen/erledigt) blendet den Thread ggf. aus.
        this._railRecompute();
        // Tree-/Seiten-Badge (offene Reviewer-Kommentare) syncen — Resolve ändert
        // die Pro-Seite-Zählung.
        window.__app?.refreshShareCommentCounts?.();
      } catch (e) {
        reportError('share.comments.resolveFailed', e);
      } finally {
        unlock(this, K.savingResolve, comment.id);
      }
    },

    ...createTriageMethods(cfg),
    ...createSuggestionMethods(cfg, { reportError, lock, unlock, locked }),

    async _railDelete(comment) {
      const ok = await window.__app.appConfirm({
        message: window.__app.t('share.comments.deleteConfirm'),
        confirmLabel: window.__app.t('common.delete'),
        danger: true,
      });
      if (!ok) return;
      try {
        await fetchJson(`/share/api/comments/${comment.id}`, { method: 'DELETE' });
        // Der Server hat gelöscht; ein danach scheiternder Abgleich darf den
        // Thread nicht stehen lassen. Vor dem Delete gestartete Loads tragen den
        // alten Stand und werden entwertet; danach einmal frisch abgleichen.
        this._railBumpLoadSeq();
        this[K.comments] = (this[K.comments] || []).filter(c =>
          c.id !== comment.id && c.parent_id !== comment.id);
        this._railRecompute();
        notifyOthers();
        // Root-Delete kaskadiert serverseitig — Buch-Kommentare neu laden + Badge syncen.
        await this._railLoad();
        window.__app?.refreshShareCommentCounts?.();
      } catch (e) {
        reportError('share.comments.deleteFailed', e);
      }
    },
  };
}
