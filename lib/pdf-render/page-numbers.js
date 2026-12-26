'use strict';
// Reine Berechnungspässe über die gepufferte Seitenfolge (kein Zeichnen):
//  - bodyPageStates: wem gehört eine Body-Seite (Kapitel + Abschnitt an ihrem
//    Kopf) — SSoT für Zähler-Skip, {chapter} und {pageTitle}
//  - computePageNumbers: Body-pageIdx → sichtbare Seitenzahl (null = aus der
//    Zählung genommen: leere Verso/Impressum-Seiten, Counter-Skip-Kapitel/-Pages)
//  - computeChapterEndSet / chapterStartSet: Kapitelgrenzen im Seitenbild,
//    abgeleitet aus bodyPageStates

// pageCountMode='physical': alle physischen Seiten zählen mit → gedruckte Zahl =
// PDF-Seite. Die Titelei (alles vor bodyStartPageIdx) fliesst als Offset in den
// Body-Zähler ein; Body-Leerseiten zählen ebenfalls mit. Titelei + Leerseiten
// kriegen selbst keinen Footer, verbrauchen aber je einen Zählschritt, damit die
// Nummerierung lückenlos der Blattfolge folgt.
// pageCountMode='body': die Titelei zählt nicht mit, Leerseiten im Body schon —
// ohne sichtbare Zahl. Sonst kippt nach jeder eingeschobenen Rückseite die
// Parität, und rechte Seiten tragen gerade Zahlen. Ausgenommen sind Leerseiten,
// die zu einem übersprungenen Kapitel/Abschnitt gehören: der zählt als Ganzes
// nicht. {pages} liest nur vergebene Zahlen — Leer- und Anhangseiten am
// Buchende treiben es nicht hoch.
//
// Eine Seite gehört dem Eintrag, der an ihrem KOPF gilt: dem Kapitel bzw.
// Abschnitt, der oben auf ihr beginnt (`atTop`, body.js), sonst dem, der von der
// Vorseite herüberläuft. Ein Eintrag, der erst mitten auf der Seite beginnt,
// gilt ab der Folgeseite. Daran hängen Zähler-Skip, `{chapter}` und
// `{pageTitle}` — computePageNumbers und stampHeaderFooter lesen beide hier,
// damit Seitenzahl und Kolumnentitel nie verschiedenen Einträgen folgen.
//
// Ein Kapitelwechsel setzt den Abschnitt zurück; der nächste Abschnitts-Anker
// setzt ihn neu. Die Anker beider Listen werden in Body-Reihenfolge verschränkt
// (`seq`, vom Body vergeben); ohne `seq` gilt Seite, dann Kapitel vor Abschnitt.
// Fehlt `atTop`, steht ein Kapitel mit `opensPage` oben, ein Abschnitt nicht.
//
// Zusätzlich je Seite, für Kolumnentitel-Unterdrückung und Kapitel-Endseiten:
//  - `opens`: seit der Vorseite hat ein seiteneröffnender Eintrag (`opensPage`)
//    begonnen — hier beginnt im Seitenbild ein neuer Kapitelabschnitt, die
//    Vorseite (bzw. die letzte nicht-leere davor) beendet den alten. Bei
//    breakBefore='none' ist das die Seite NACH dem Kapitelwechsel mitten im Text.
//  - `chapterStart`: ein seiteneröffnender Eintrag steht OBEN auf dieser Seite
//    (`atTop`) — nur dort ist ein Kapitelanfang im Seitenbild.
//
// @returns {Array<{pageIdx:number, chapter:object|null, page:object|null, opens:boolean, chapterStart:boolean}>}
function bodyPageStates({ range, bodyStartPageIdx = range.start, chapterFirstPage = [], pageTitleFirstPage = [] }) {
  const events = [
    ...chapterFirstPage.map((e, k) => ({ chapter: true, e, k })),
    ...pageTitleFirstPage.map((e, k) => ({ chapter: false, e, k })),
  ];
  const allSeq = events.every(ev => Number.isFinite(ev.e.seq));
  events.sort((a, b) => (allSeq
    ? a.e.seq - b.e.seq
    : (a.e.pageIdx - b.e.pageIdx) || (Number(b.chapter) - Number(a.chapter)) || (a.k - b.k)));
  const atTop = (ev) => (ev.e.atTop != null ? !!ev.e.atTop : (ev.chapter && ev.e.opensPage !== false));
  const opener = (ev) => ev.chapter && ev.e.opensPage !== false;
  let cur = { chapter: null, page: null };
  let opens = false;
  let chapterStart = false;
  const apply = (ev, top) => {
    cur = ev.chapter ? { chapter: ev.e, page: null } : { chapter: cur.chapter, page: ev.e };
    if (opener(ev)) { opens = true; if (top) chapterStart = true; }
  };
  const out = [];
  let ei = 0;
  for (let i = bodyStartPageIdx; i < range.start + range.count; i++) {
    opens = false;
    chapterStart = false;
    while (ei < events.length && events[ei].e.pageIdx < i) apply(events[ei++], false);
    while (ei < events.length && events[ei].e.pageIdx === i && atTop(events[ei])) apply(events[ei++], true);
    out.push({ pageIdx: i, chapter: cur.chapter, page: cur.page, opens, chapterStart });
  }
  return out;
}

function computePageNumbers({ layout, range, bodyStartPageIdx, chapterFirstPage, pageTitleFirstPage, blankPageIdxs, skipPageIdSet }) {
  const pageNumByIdx = new Map();
  const physical = layout.pageCountMode === 'physical';
  const frontMatterPages = physical ? (bodyStartPageIdx - range.start) : 0;
  let cnt = layout.pageNumberStart - 1 + frontMatterPages;
  for (const st of bodyPageStates({ range, bodyStartPageIdx, chapterFirstPage, pageTitleFirstPage })) {
    const i = st.pageIdx;
    const pageId = st.page?.pageId ?? null;
    const isSkipped = !!st.chapter?.skipPageCounter || (pageId != null && skipPageIdSet.has(pageId));
    if (blankPageIdxs.has(i)) {
      if (physical || !isSkipped) cnt += 1;
      pageNumByIdx.set(i, physical ? cnt : null);
      continue;
    }
    if (isSkipped) {
      pageNumByIdx.set(i, null);
    } else {
      cnt += 1;
      pageNumByIdx.set(i, cnt);
    }
  }
  // {pages} = höchste vergebene Seitenzahl (nicht nur Anzahl gezählter Seiten),
  // damit „Seite X von Y" mit pageNumberStart-/pageCountMode-Offset stimmt.
  const counted = Array.from(pageNumByIdx.values()).filter(v => v != null);
  const totalBodyPages = counted.length ? Math.max(...counted) : 0;
  return { pageNumByIdx, totalBodyPages };
}

// Kapitel-Endseiten: je Kapitelabschnitt im Seitenbild die letzte nicht-leere
// Body-Seite (rückwärts gesucht, damit leere Verso-/Impressum-Seiten
// übersprungen werden). Grenzen aus `bodyPageStates` (`opens`) — derselbe
// Seiteneigentümer wie Seitenzahl und Kolumnentitel: ein Sub-Kapitel mitten auf
// der Seite ist keine Grenze, ein Top-Level-Kapitel mitten auf der Seite
// beendet seinen Vorgänger auf DIESER Seite (sein Text steht dort noch).
function computeChapterEndSet({ chapterFirstPage, pageTitleFirstPage = [], range, bodyStartPageIdx = range.start, blankPageIdxs }) {
  const chapterEndSet = new Set();
  const states = bodyPageStates({ range, bodyStartPageIdx, chapterFirstPage, pageTitleFirstPage });
  const starts = states.filter(st => st.opens).map(st => st.pageIdx);
  const lastBodyIdx = range.start + range.count - 1;
  for (let k = 0; k < starts.length; k++) {
    const rangeEnd = (k + 1 < starts.length) ? starts[k + 1] - 1 : lastBodyIdx;
    for (let i = rangeEnd; i >= starts[k]; i--) {
      if (!blankPageIdxs.has(i)) { chapterEndSet.add(i); break; }
    }
  }
  return chapterEndSet;
}

// Kapitelanfänge im Seitenbild: Seiten, auf deren Kopf ein seiteneröffnender
// Eintrag steht (Kolumnentitel-Unterdrückung, stamp.js).
function chapterStartSet({ chapterFirstPage, pageTitleFirstPage = [], range, bodyStartPageIdx = range.start }) {
  return new Set(bodyPageStates({ range, bodyStartPageIdx, chapterFirstPage, pageTitleFirstPage })
    .filter(st => st.chapterStart).map(st => st.pageIdx));
}

module.exports = { bodyPageStates, computePageNumbers, computeChapterEndSet, chapterStartSet };
