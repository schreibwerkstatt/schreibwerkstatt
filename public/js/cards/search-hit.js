// Sprung zu einem Volltext-Treffer (GET /search). Einzige Implementierung für
// Suchkarte (search-card.js#activateHit) und Command-Palette (`?`-Provider in
// palette-providers.js) — beide zeigen dieselben Treffer und müssen gleich
// springen.

import { claimNav } from '../app/nav-intent.js';

// Treffer-Art → Hash-Segment des Buch-Deep-Links (app-hash-router.js, Schema
// `#book/:bookId/<path>/:id`). `navId`: Figuren/Orte/Szenen adressiert der
// Router über ihre TEXT-ID, nicht über den INTEGER-PK.
export const CROSS_BOOK_SEGMENT = {
  page:     { path: 'page' },
  chapter:  { path: 'kapitel' },
  figure:   { path: 'figur', navId: true },
  location: { path: 'ort', navId: true },
  scene:    { path: 'szene', navId: true },
};

// Liefert den Deep-Link-Hash, wenn der Treffer aus einem anderen als dem
// gewählten Buch stammt (Scope «alle Bücher»), sonst null. Die Root-Methoden
// suchen nur im gewählten Buch und liefen ins Leere — der Hash wechselt das
// Buch, lädt es und öffnet dann das Ziel.
export function crossBookHash(hit, selectedBookId) {
  const seg = CROSS_BOOK_SEGMENT[hit?.kind];
  const hitBook = Number(hit?.book_id);
  if (!seg || !Number.isFinite(hitBook) || hitBook <= 0) return null;
  if (String(hitBook) === String(selectedBookId ?? '')) return null;
  const id = seg.navId ? (hit.nav_id ?? hit.entity_id) : hit.entity_id;
  return `#book/${hitBook}/${seg.path}/${encodeURIComponent(id)}`;
}

// Stufen-Plakette eines Treffers (`status` aus GET /search, lib/search/sort.js#
// attachStatus): `.stage-badge.stage--<stage>` mit dem Stufen-Label der Art,
// dazu `archived` für archivierte Recherche-Fundstücke. null = Art ohne Stufe.
// Einzige Zuordnung für Palette und Suchkarte.
const STAGE_LABEL_PREFIX = {
  idea: 'ideen.status.',
  research: 'recherche.status.',
  beat: 'plot.status.',
};
export function hitStage(hit) {
  const prefix = STAGE_LABEL_PREFIX[hit?.kind];
  if (!prefix || !hit.status) return null;
  return { stage: hit.status, labelKey: prefix + hit.status, archived: !!hit.archived };
}

// Kapitel eines Abschnitts-Treffers als Spec für `x-entity-ref`, null ohne Kapitel.
// Bei einem Treffer aus einem anderen Buch kennt der geladene Baum das Kapitel nicht:
// Name vom Server, Sprung über den Hash des fremden Buchs.
export function hitChapterRef(hit, selectedBookId) {
  if (hit?.kind !== 'page' || hit.chapter_id == null) return null;
  const spec = { type: 'kapitel', id: hit.chapter_id, name: hit.chapter };
  const hash = crossBookHash({ kind: 'chapter', entity_id: hit.chapter_id, book_id: hit.book_id }, selectedBookId);
  if (hash) spec.onOpen = () => { location.hash = hash; };
  return spec;
}

export async function activateSearchHit(root, hit) {
  if (!root || !hit) return;
  const nav = Alpine.store('nav');
  const crossHash = crossBookHash(hit, nav.selectedBookId);
  if (crossHash) {
    location.hash = crossHash;
    return;
  }
  switch (hit.kind) {
    // `jump`: Klartext-Fenster eines semantischen Treffers (routes/search.js) — der
    // escapte Anzeige-Ausschnitt mit «…» träfe die Stelle im Abschnitt nicht.
    // `viaSummary`: Treffer über die Inhaltsangabe — sie steht nicht wörtlich im
    // Abschnitt, darum ohne Sprungstelle öffnen.
    case 'page':
      return root.gotoPageById?.(hit.entity_id, hit.viaSummary ? {} : { snippet: hit.jump || hit.snippet });
    // Gleiches Ziel wie jede Kapitel-Referenz: Kapitelbewertung, ohne eine
    // solche der erste Abschnitt im Teilbaum.
    case 'chapter':
      return root.openChapterById?.(hit.entity_id);
    case 'book': {
      // selectedBookId ist immer ein String (Setter im nav-Store).
      const bid = hit.book_id != null ? String(hit.book_id) : '';
      if (bid && nav.selectedBookId !== bid) return root.chooseBook?.(bid);
      root.toggleBookOverviewCard?.();
      return;
    }
    // `nav_id`, nicht `entity_id`: Figuren/Schauplaetze werden ueber ihre
    // TEXT-ID adressiert (fig_id/loc_id), Index + Embedding-Chunks fuehren
    // den INTEGER-PK. Mit dem PK oeffnet die Karte zwar (und die URL sieht
    // richtig aus), die Zeile klappt aber nie auf.
    case 'figure':
      return root.openFigurById?.(hit.nav_id ?? hit.entity_id);
    case 'location':
      return root.openOrtById?.(hit.nav_id ?? hit.entity_id);
    case 'scene':
      return root.openSzeneById?.(hit.nav_id ?? hit.entity_id);
    case 'fact': {
      // Welt-Fakten haben keine Einzel-Ansicht: der Treffer oeffnet die
      // Welt-Fakten-Karte des Buches (Hash-Router #book/:id/fakten).
      const bid = Number(hit.book_id) || nav.selectedBookId;
      if (!bid) return;
      location.hash = `#book/${bid}/fakten`;
      return;
    }
    case 'research': {
      // Deep-Link-Hash als SSoT (analog reference-card#openRechercheItem):
      // der Hash-Router oeffnet die Karte, setzt Exklusivitaet und
      // fokussiert das Item.
      const bid = Number(hit.book_id) || nav.selectedBookId;
      if (!bid) return;
      location.hash = `#book/${bid}/recherche/${hit.entity_id}`;
      return;
    }
    case 'beat': {
      // Deep-Link-Hash wie Recherche: der Hash-Router öffnet die Plot-Werkstatt
      // (auch im fremden Buch) und fokussiert den Beat (EVT.PLOT_FOCUS_BEAT).
      const bid = Number(hit.book_id) || nav.selectedBookId;
      if (!bid) return;
      location.hash = `#book/${bid}/plot/${hit.entity_id}`;
      return;
    }
    case 'idea': {
      // Der Index fuehrt zur Idee weder Abschnitt noch Kapitel — das
      // Ideen-Board zeigt jede Idee (auch Buch-Ideen). Fremdes Buch: per
      // Hash, der wechselt das Buch mit.
      const bid = Number(hit.book_id);
      if (Number.isFinite(bid) && bid > 0 && String(bid) !== String(nav.selectedBookId ?? '')) {
        location.hash = `#book/${bid}/ideen`;
        return;
      }
      // Kein Toggle auf die offene Karte — der zweite Aufruf schloesse sie.
      if (!root.showIdeenBoardCard) return root.toggleIdeenBoardCard?.();
      claimNav(root);
      root._scrollToCardByKey?.('ideenBoard');
      return;
    }
  }
}

// Treffer desselben Eintrags zu einer Gruppe bündeln. Die sinngemässe Suche liefert
// je Eintrag mehrere getrennte Passagen (PASSAGES_PER_ENTITY); als eigene Zeilen
// sähen sie wie Dubletten aus. Die Gruppe steht am Platz ihrer besten Stelle, die
// Passagen behalten ihre Reihenfolge. Die Inhaltsangabe gehört zum Eintrag, nicht
// zur Stelle, und steht darum einmal an der Gruppe.
export function groupHits(hits) {
  const groups = new Map();
  for (const h of hits || []) {
    const key = h.kind + ':' + h.entity_id;
    let g = groups.get(key);
    if (!g) groups.set(key, g = { key, passages: [], inhalt: '', inhaltStale: false });
    g.passages.push(h);
    if (!g.inhalt && h.inhalt) { g.inhalt = h.inhalt; g.inhaltStale = !!h.inhaltStale; }
  }
  return [...groups.values()];
}
