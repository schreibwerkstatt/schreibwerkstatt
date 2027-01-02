// Such-Provider für die Command-Palette. Jeder Provider liefert
// für eine Query eine Liste fuzzy-gematchter Items.
//
// Item-Schema: { key, providerKey, label, sub, score, indices, run(root), available }
//   key        – stabile ID (provider:resourceId)
//   label      – Anzeigetext (highlight() bekommt indices)
//   sub        – sekundäre Zeile (Kapitel, Typ etc.)
//   score      – kleinerer = besser
//   indices    – Match-Positionen im label (für Highlight)
//   run(root)  – Aktion bei Enter/Klick
//   available  – immer true für Provider-Items (sie würden gar nicht in der Liste
//                stehen, wenn die zugrundeliegende Ressource fehlte)
//
// Optionale Hooks: prepare(root) lädt eine noch leere Datenquelle nach (die
// Palette ruft alle beim Öffnen), cancel() bricht laufende Anfragen ab (beim
// Schliessen). `mixMinLength`: Mindestlänge der Query, ab der der Provider im
// Mix-Modus (ohne Prefix) mitsucht. `legendKey`: Zeile der Prefix-Legende.
// `search(root, q, t, match)`: `match` ist fuzzyMatch, im Tippfehler-Rückfall
// typoMatch (palette-sections.js); die Volltextsuche ignoriert ihn.
// Prefix-Routing (`#`, `!`, `@`, `$`, `%`, `&`, `?`, `>`) parst `parseQuery`
// unten; die Sektionen baut palette-sections.js.

import { fuzzyMatch } from './palette-fuzzy.js';
import { EVT } from '../events.js';
import { pluralKey } from '../i18n.js';
import { activateSearchHit, hitStage } from './search-hit.js';
import { subtypIcon } from './ereignisse/subtyp.js';
import { isChapterItem } from '../book/tree/chapter-items.js';

const PER_PROVIDER_LIMIT = 8;
// Wartezeit, bevor die Volltextsuche eine Anfrage stellt — ohne sie ginge jeder
// Tastendruck als eigener FTS-Request an den Server.
const FULLTEXT_DEBOUNCE_MS = 200;
// Volltext getrennt nach Textstellen und übrigen Arten, je mit festen Plätzen.
// Ein gemeinsames bm25-Ranking bevorzugt kurze Dokumente: Figuren-Steckbriefe
// verdrängten sonst jeden Abschnitt aus den PER_PROVIDER_LIMIT Plätzen. Ein
// unbesetzter Platz der einen Gruppe geht an die andere.
export const FULLTEXT_TEXT_KINDS = ['page', 'chapter'];
export const FULLTEXT_OTHER_KINDS = ['figure', 'location', 'scene', 'idea', 'research', 'beat'];
const FULLTEXT_TEXT_SLOTS = 5;

// Mischt die zwei Volltext-Listen (je bm25-sortiert) in die Palette-Plätze:
// Textstellen zuerst, bis FULLTEXT_TEXT_SLOTS, der Rest an die übrigen Arten,
// freie Plätze füllt die jeweils andere Gruppe auf. `more`: der Server kennt
// weitere Treffer oder ein geholter Treffer fand keinen Platz.
export function mixFulltextHits(text, other, { textMore = false, otherMore = false } = {}) {
  const total = PER_PROVIDER_LIMIT;
  const otherSlots = Math.max(total - Math.min(text.length, FULLTEXT_TEXT_SLOTS), total - FULLTEXT_TEXT_SLOTS);
  const otherTake = Math.min(other.length, otherSlots);
  const textTake = Math.min(text.length, total - otherTake);
  return {
    hits: [...text.slice(0, textTake), ...other.slice(0, otherTake)],
    more: textMore || otherMore || text.length > textTake || other.length > otherTake,
  };
}

// Lazy-Nachladen einer leeren Datenquelle, einmal pro Buch. Zwei Guards:
// `_inFlight` gegen Parallel-Starts, `_loadedList` gegen Wiederholung, wenn die
// Antwort schlicht leer war (Buch ohne Orte) — sonst lüde jeder Aufruf neu.
// Gemerkt wird die Listen-REFERENZ nach dem Laden: setzt ein Buchwechsel die
// Quelle zurück (Loader und Resets weisen neu zu, nie push), ist sie eine andere
// und darf erneut laden. Ein fehlgeschlagener Lauf merkt nichts — das nächste
// Öffnen der Palette versucht es wieder. Fehlschlag heisst: der Runner wirft,
// lehnt ab oder löst mit `false` auf. Die Katalog-Lader (loadFiguren, loadOrte,
// loadSzenen, _reloadZeitstrahl) fangen ihre Fehler selbst und melden ihn so.
const _inFlight = new Set();
const _loadedList = new Map();
export function ensureLoaded(providerKey, getList, runner) {
  const bookId = Alpine.store('nav').selectedBookId;
  if (!bookId || getList().length) return;
  const tag = providerKey + ':' + bookId;
  if (_inFlight.has(tag) || _loadedList.get(tag) === getList()) return;
  _inFlight.add(tag);
  let p;
  try { p = runner(bookId); } catch { _inFlight.delete(tag); return; }
  Promise.resolve(p)
    .then((ok) => { if (ok !== false) _loadedList.set(tag, getList()); }, () => {})
    .finally(() => { _inFlight.delete(tag); });
}

// Anzeigename eines Kapitels (disambiguiert, tree/build.js#_chapterLabelMap).
export function chapterLabel(root, chapterId) {
  if (chapterId == null || chapterId === '') return '';
  return root?._chapterLabelMap?.get?.(Number(chapterId)) || '';
}

function rank(items) {
  return items
    .filter(Boolean)
    .sort((a, b) => a.score - b.score)
    .slice(0, PER_PROVIDER_LIMIT);
}

export const PROVIDERS = [
  {
    key: 'pages',
    legendKey: 'palette.legend.pages',
    prefix: '#',
    sectionKey: 'palette.section.pages',
    list(root) {
      return Array.isArray(Alpine.store('nav').pages) ? Alpine.store('nav').pages : [];
    },
    search(root, q, _t, match = fuzzyMatch) {
      const pages = this.list(root);
      if (!pages.length) return [];
      const out = [];
      for (const p of pages) {
        const m = match(q, p.name || '');
        if (!m) continue;
        out.push({
          key: 'page:' + p.id,
          providerKey: 'pages',
          label: p.name || '',
          sub: chapterLabel(root, p.chapter_id) || p.chapterName || '',
          score: m.score,
          indices: m.indices,
          available: true,
          run: (r) => r.gotoPageById(p.id),
        });
      }
      return rank(out);
    },
  },
  {
    key: 'chapters',
    legendKey: 'palette.legend.chapters',
    prefix: '!',
    sectionKey: 'palette.section.chapters',
    list(root) {
      return Array.isArray(Alpine.store('nav').tree) ? Alpine.store('nav').tree.filter(t => isChapterItem(t)) : [];
    },
    search(root, q, t, match = fuzzyMatch) {
      const chapters = this.list(root);
      if (!chapters.length) return [];
      const out = [];
      for (const c of chapters) {
        // Label wie in allen Kapitel-Filtern: gleichnamige Kapitel mit dem
        // Elternkapitel davor (tree/build.js#_chapterLabelMap). Gesucht wird im
        // Label, damit die Treffer-Indizes zur angezeigten Zeichenkette passen.
        const label = chapterLabel(root, c.id) || c.name || '';
        const m = match(q, label);
        if (!m) continue;
        // Abschnitte im ganzen Unterbaum — wie das Kapitel-Tag des Seitenbaums.
        const pageCount = c.pageTotal ?? (c.pages?.length || 0);
        out.push({
          key: 'chapter:' + c.id,
          providerKey: 'chapters',
          label,
          sub: t(pluralKey('palette.chapter.pageCount', pageCount), { n: pageCount }),
          score: m.score,
          indices: m.indices,
          available: true,
          // Gleiches Ziel wie jede Kapitel-Referenz (entity-ref.js).
          run: (r) => r.openChapterById(c.id),
        });
      }
      return rank(out);
    },
  },
  {
    key: 'figuren',
    legendKey: 'palette.legend.figuren',
    prefix: '@',
    sectionKey: 'palette.section.figuren',
    list(root) {
      return Array.isArray(root.$store.catalog.figuren) ? root.$store.catalog.figuren : [];
    },
    drafts(root) {
      const list = root.$store.nav.werkstattDrafts;
      return Array.isArray(list) ? list : [];
    },
    // Defensive: Falls beim Buch-Wechsel der Reset durchläuft bevor loadFiguren
    // fertig ist. Werkstatt-Drafts werden ebenfalls einmal pro Buch nachgeladen,
    // damit die Palette sie auch findet, wenn die Werkstatt-Karte nie geöffnet
    // wurde.
    prepare(root) {
      if (typeof root.loadFiguren === 'function') {
        ensureLoaded('figuren', () => this.list(root), (bookId) => root.loadFiguren(bookId));
      }
      ensureLoaded('werkstatt-drafts', () => this.drafts(root), async (bookId) => {
        const r = await fetch(`/draft-figures/${bookId}`, { credentials: 'same-origin' });
        if (!r.ok) return false;
        const data = await r.json();
        // Buch inzwischen gewechselt → Antwort gehört nicht mehr in den Store.
        if (Alpine.store('nav').selectedBookId !== bookId) return;
        root.$store.nav.werkstattDrafts = Array.isArray(data) ? data : [];
      });
    },
    search(root, q, t, match = fuzzyMatch) {
      const items = this.list(root);
      const drafts = this.drafts(root);
      if (!items.length && !drafts.length) return [];
      const out = [];
      for (const f of items) {
        const name = f.name || f.kurzname || '';
        const m = match(q, name);
        if (!m) continue;
        out.push({
          key: 'figur:' + f.id,
          providerKey: 'figuren',
          label: name,
          sub: f.typ || f.rolle || '',
          score: m.score,
          indices: m.indices,
          available: true,
          run: (r) => r.openFigurById(f.id),
        });
      }
      const werkstattLabel = t('palette.figur.werkstatt') || 'Werkstatt';
      for (const d of drafts) {
        const name = d.name || '';
        const m = match(q, name);
        if (!m) continue;
        const archetype = d.archetype || '';
        out.push({
          key: 'werkstatt:' + d.id,
          providerKey: 'figuren',
          label: name,
          sub: archetype ? (archetype + ', ' + werkstattLabel) : werkstattLabel,
          score: m.score,
          indices: m.indices,
          available: true,
          run: (r) => r.openWerkstattDraftById(d.id),
        });
      }
      return rank(out);
    },
  },
  {
    key: 'orte',
    legendKey: 'palette.legend.orte',
    prefix: '$',
    sectionKey: 'palette.section.orte',
    list(root) {
      return Array.isArray(root.$store.catalog.orte) ? root.$store.catalog.orte : [];
    },
    // Orte werden sonst nur beim Öffnen der Orte-Karte geladen.
    prepare(root) {
      if (typeof root.loadOrte !== 'function') return;
      ensureLoaded('orte', () => this.list(root), (bookId) => root.loadOrte(bookId));
    },
    search(root, q, _t, match = fuzzyMatch) {
      const items = this.list(root);
      if (!items.length) return [];
      const out = [];
      for (const o of items) {
        const m = match(q, o.name || '');
        if (!m) continue;
        out.push({
          key: 'ort:' + o.id,
          providerKey: 'orte',
          label: o.name || '',
          sub: o.typ || '',
          score: m.score,
          indices: m.indices,
          available: true,
          run: (r) => r.openOrtById(o.id),
        });
      }
      return rank(out);
    },
  },
  {
    key: 'szenen',
    legendKey: 'palette.legend.szenen',
    prefix: '%',
    sectionKey: 'palette.section.szenen',
    list(root) {
      return Array.isArray(root.$store.catalog.szenen) ? root.$store.catalog.szenen : [];
    },
    // Szenen werden sonst nur beim Öffnen der Szenen-Karte geladen.
    prepare(root) {
      if (typeof root.loadSzenen !== 'function') return;
      ensureLoaded('szenen', () => this.list(root), (bookId) => root.loadSzenen(bookId));
    },
    search(root, q, _t, match = fuzzyMatch) {
      const items = this.list(root);
      if (!items.length) return [];
      const out = [];
      for (const s of items) {
        // Ohne `id` ist die Szene nicht adressierbar (openSzeneById fände nichts).
        if (s.id == null) continue;
        const m = match(q, s.titel || '');
        if (!m) continue;
        out.push({
          key: 'szene:' + s.id,
          providerKey: 'szenen',
          label: s.titel || '',
          sub: s.kapitel ? (s.kapitel + (s.seite ? ' / ' + s.seite : '')) : '',
          score: m.score,
          indices: m.indices,
          available: true,
          run: (r) => r.openSzeneById(s.id),
        });
      }
      return rank(out);
    },
  },
  {
    key: 'ereignisse',
    legendKey: 'palette.legend.ereignisse',
    prefix: '&',
    sectionKey: 'palette.section.ereignisse',
    list(root) {
      return Array.isArray(root.$store.catalog.globalZeitstrahl) ? root.$store.catalog.globalZeitstrahl : [];
    },
    // Der Zeitstrahl wird sonst nur beim Öffnen der Ereignisse-Karte geladen.
    prepare(root) {
      if (typeof root._reloadZeitstrahl !== 'function') return;
      ensureLoaded('ereignisse', () => this.list(root), () => root._reloadZeitstrahl());
    },
    search(root, q, _t, match = fuzzyMatch) {
      const items = this.list(root);
      if (!items.length) return [];
      const out = [];
      for (const ev of items) {
        // Ohne `id` ist das Ereignis nicht adressierbar: solche Einträge stammen
        // aus dem Figuren-Fallback (`_buildGlobalZeitstrahl`) eines noch nicht
        // konsolidierten Buchs und stehen in keiner `zeitstrahl_events`-Zeile.
        if (ev.id == null) continue;
        const m = match(q, ev.ereignis || '');
        if (!m) continue;
        // Kanonform: `kapitel` ist immer eine Liste (cards/ereignisse/model.js).
        const kapitel = ev.kapitel?.[0];
        out.push({
          key: 'ereignis:' + ev.id,
          providerKey: 'ereignisse',
          label: ev.ereignis || '',
          sub: [ev.datum_label || ev.datum || '', kapitel || ''].filter(Boolean).join(', '),
          // Subtyp-Badge wie in Ereignisse-Karte, Referenz-Slot und Lebenslauf.
          subtyp: ev.subtyp && ev.subtyp !== 'sonstiges' ? ev.subtyp : null,
          subtypIcon: ev.subtyp ? subtypIcon(ev.subtyp) : null,
          score: m.score,
          indices: m.indices,
          available: true,
          run: (r) => r.openEreignisById(ev.id),
        });
      }
      return rank(out);
    },
  },
  {
    // Volltextsuche-Provider. Async: `request` stellt die Anfrage entprellt,
    // bricht die vorige ab und übernimmt nur die Antwort zur JÜNGSTEN Query —
    // eine spät eintreffende ältere Antwort würde sonst den Cache überschreiben.
    // Treffer landen in `_cache`; 'palette:rerender' lässt die Palette neu rechnen.
    // Ein Server- oder Netzfehler landet als `error: true` im Cache, damit die
    // Palette «Suche fehlgeschlagen» statt «Keine Treffer» zeigt; die nächste
    // geänderte Eingabe fragt neu.
    // Der Cache gilt nur, solange die Palette offen ist (`cancel` beim Schliessen
    // leert ihn): beim nächsten Öffnen kommen Textänderungen und ein zuvor
    // fehlgeschlagener Abruf frisch vom Server. Im Mix-Modus erst ab
    // `mixMinLength` Zeichen — kurze Eingaben suchen meist einen Befehl — und
    // nicht, wenn die Eingabe am Wortanfang eines Karten-Labels steht
    // (`mixSkipOnCardLabel`, palette-sections.js#cardLabelHit): auf Prod folgte
    // auf «buch», «ideen», «rech» jedes Mal die Karte, nie ein Volltext-Treffer.
    key: 'fulltext',
    legendKey: 'palette.legend.fulltext',
    prefix: '?',
    sectionKey: 'palette.section.fulltext',
    mixMinLength: 3,
    mixSkipOnCardLabel: true,
    _cache: { key: '', items: [], more: false, error: false },
    _wantKey: '',
    _timer: null,
    _abort: null,
    list() { return []; },
    request(q, bookId) {
      const key = q + '|' + bookId;
      if (this._cache.key === key || this._wantKey === key) return;
      this._abortPending();
      this._wantKey = key;
      this._timer = setTimeout(() => {
        this._timer = null;
        const ctrl = new AbortController();
        this._abort = ctrl;
        // closedLast: Abgeschlossenes (erledigte Ideen, eingearbeitete oder
        // archivierte Recherche, Beats im Buch, Verworfenes) hinter die übrigen —
        // serverseitig vor dem Schnitt auf PER_PROVIDER_LIMIT (routes/search.js).
        const get = (kinds, closedLast = false) => {
          const url = new URLSearchParams({ q, kind: kinds.join(','), limit: String(PER_PROVIDER_LIMIT), src: 'palette' });
          if (bookId) url.set('book_id', String(bookId));
          if (closedLast) url.set('closed_last', '1');
          return fetch('/search?' + url.toString(), { credentials: 'same-origin', signal: ctrl.signal })
            .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
            .then(d => ({ hits: Array.isArray(d?.hits) ? d.hits : [], more: !!d?.more }));
        };
        Promise.all([get(FULLTEXT_TEXT_KINDS), get(FULLTEXT_OTHER_KINDS, true)])
          .catch(e => {
            if (e?.name === 'AbortError') return null;
            console.error('[palette fulltext]', e);
            return 'error';
          })
          .then(res => {
            if (!res || this._wantKey !== key) return;
            if (res === 'error') {
              this._cache = { key, items: [], more: false, error: true };
            } else {
              const [text, other] = res;
              const mixed = mixFulltextHits(text.hits, other.hits, { textMore: text.more, otherMore: other.more });
              this._cache = { key, items: mixed.hits, more: mixed.more, error: false };
            }
            this._wantKey = '';
            window.dispatchEvent(new CustomEvent(EVT.PALETTE_RERENDER));
          })
          .finally(() => { if (this._abort === ctrl) this._abort = null; });
      }, FULLTEXT_DEBOUNCE_MS);
    },
    // Läuft gerade eine Anfrage (Entprellung oder Request)? Mit `q`/`bookId`
    // nur dann wahr, wenn sie genau zu dieser Eingabe gehört — eine ältere,
    // noch laufende Anfrage ist für eine kürzere Eingabe kein «Suche läuft».
    isPending(q, bookId) {
      if (q === undefined) return !!this._wantKey;
      return !!q && this._wantKey === q + '|' + (bookId || '');
    },
    hasError(q, bookId) {
      return !!q && !!this._cache.error && this._cache.key === q + '|' + (bookId || '');
    },
    _abortPending() {
      if (this._timer) { clearTimeout(this._timer); this._timer = null; }
      this._abort?.abort();
      this._abort = null;
      this._wantKey = '';
    },
    cancel() {
      this._abortPending();
      this._cache = { key: '', items: [], more: false, error: false };
    },
    search(root, q, t) {
      const query = (q || '').trim();
      if (query.length < 2) return [];
      const bookId = Alpine.store('nav').selectedBookId || '';
      this.request(query, bookId);
      // Beim Weitertippen bleiben die bisherigen Treffer stehen, bis die Antwort
      // zur neuen Eingabe da ist — sonst verschwindet die Sektion mit jedem
      // Buchstaben und klappt nach der Entprellung wieder auf.
      const cut = this._cache.key.lastIndexOf('|');
      const hitQuery = this._cache.key.slice(0, cut);
      if (!hitQuery || this._cache.key.slice(cut + 1) !== String(bookId)) return [];
      if (!query.startsWith(hitQuery) && !hitQuery.startsWith(query)) return [];
      const shown = Math.min(this._cache.items.length, PER_PROVIDER_LIMIT);
      // searchLog: die Palette meldet den gewählten Treffer samt der Anfrage, die
      // ihn an diesen Rang gestellt hat, ans Server-Log (palette-card.js#activateItem → POST /search/chosen).
      const items = this._cache.items.slice(0, PER_PROVIDER_LIMIT).map((h, i) => ({
        key: 'fts:' + h.kind + ':' + h.entity_id,
        searchLog: { q: hitQuery, kind: h.kind, id: h.entity_id, rank: i + 1, shown, book_id: bookId || null },
        providerKey: 'fulltext',
        label: h.title || (t('search.untitled') || ''),
        sub: t('search.kind.' + h.kind) || h.kind,
        snippet: h.snippet || '',
        // Arbeitsstand (Ideen, Recherche, Beats) → Stufen-Plakette in der Zeile.
        stage: hitStage(h),
        score: 0,
        indices: [],
        available: true,
        run: (r) => activateSearchHit(r, h),
      }));
      // Mehr Treffer, als die Palette zeigt → letzte Zeile öffnet die Suchkarte
      // mit derselben Anfrage (alle Arten, volle Trefferliste mit «Mehr laden»).
      if (items.length && this._cache.more) {
        items.push({
          key: 'fts:all',
          providerKey: 'fulltext',
          searchLog: { q: query, kind: 'all', shown, book_id: bookId || null },
          labelKey: 'palette.fulltextAll',
          sub: '',
          score: 0,
          indices: [],
          available: true,
          run: (r) => r.openSearchWithQuery(query, [...FULLTEXT_TEXT_KINDS, ...FULLTEXT_OTHER_KINDS]),
        });
      }
      return items;
    },
  },
];

const BY_PREFIX = new Map(PROVIDERS.filter(p => p.prefix).map(p => [p.prefix, p]));

// Erkennt führendes Prefix in der Query, gibt Provider + restliche Query zurück.
// Pure Befehls-Suche: `>` schaltet in den Befehls-Modus (kind:'action' only).
// Prefix-Legende des Leerzustands, in Reihenfolge von PROVIDERS.
export const PALETTE_LEGEND = Object.freeze([
  { prefix: '>', labelKey: 'palette.legend.commands' },
  ...PROVIDERS.filter(p => p.prefix && p.legendKey).map(p => ({ prefix: p.prefix, labelKey: p.legendKey })),
]);

// Die Anfrage, die die Volltextsuche zur Palette-Eingabe stellt ('' = keine).
// Spiegelt die Regeln aus palette-sections (Mix-Modus ab `mixMinLength`) und
// fulltext.search (getrimmt, ab 2 Zeichen) — Grundlage des Leerzustands.
// `mixSkipOnCardLabel` spiegelt sie nicht: greift er, gibt es einen Karten-
// Treffer, und der Leerzustand wird gar nicht gefragt.
export function fulltextQuery(raw) {
  const parsed = parseQuery(raw);
  const ft = PROVIDERS.find(p => p.key === 'fulltext');
  let q;
  if (parsed.mode === 'provider' && parsed.provider === ft) q = parsed.q;
  else if (parsed.mode === 'all' && parsed.q.length >= 2 && parsed.q.length >= ft.mixMinLength) q = parsed.q;
  else return '';
  q = q.trim();
  return q.length >= 2 ? q : '';
}

export function parseQuery(raw) {
  const trimmed = (raw || '').trimStart();
  if (!trimmed) return { mode: 'all', q: '' };
  const first = trimmed[0];
  if (first === '>') return { mode: 'commands', q: trimmed.slice(1).trimStart() };
  const provider = BY_PREFIX.get(first);
  if (provider) return { mode: 'provider', provider, q: trimmed.slice(1).trimStart() };
  return { mode: 'all', q: trimmed };
}
