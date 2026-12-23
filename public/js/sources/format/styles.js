// Die drei Zitierstile als Voll-Eintrag (Verzeichniszeile).
//
// Jeder Stil baut eine Liste von Teilen (jeweils Run-Arrays) und laesst
// joinParts/terminate die Punktuation setzen. So bleibt pro Stil genau eine
// Formatier-Stelle, und Klartext- wie HTML-Ausgabe entstehen aus demselben
// Ergebnis (siehe runs.js).
//
// csl_type wird auf fuenf Satzfamilien reduziert, weil sich die Stilregeln genau
// daran unterscheiden — nicht an den zwoelf Typen einzeln:
//   article  → Zeitschriftenaufsatz (container + volume/issue/pages)
//   newspaper → Zeitungs-/Magazinartikel (container + volles Erscheinungsdatum)
//   chapter  → Beitrag in Sammelband (Herausgeber + container + pages)
//   website  → Online-Ressource (container + url + Abrufdatum)
//   bookish  → alles uebrige (place/publisher); thesis/report/legal/interview/
//              film/dataset laufen bewusst hier mit. Typspezifische Zusaetze
//              (APA-Klammern wie "[Doctoral dissertation]") sind v1 nicht drin.
//              Band (`volume`) steht hinter der Auflage; `legal`/`other` tragen
//              zusaetzlich ein uebergeordnetes Werk samt Seiten (CONTAINED_TYPES).
//
// Jedes Feld, das das Formular fuer einen Typ anbietet (public/js/sources/
// fields.js#TYPE_FIELDS), erscheint in jedem Stil — sonst fehlt eine Angabe im
// Verzeichnis, ohne dass der Autor es merkt.
//
// Das volle Erscheinungsdatum (`issued_date`) setzen nur die Typen in
// DATED_TYPES — beim Fachaufsatz und beim Buch nennen alle drei Stile nur das
// Jahr, auch wenn ein Import ein Datum mitgebracht hat.

import {
  txt, it, urlRun, joinParts, terminate, quoted, pageLabel, enDashRange, locatorUrl,
} from './runs.js';
import {
  apaAuthorList, chicagoAuthorList, numericAuthorList,
  apaEditorList, editedByList,
  apaEditorHead, chicagoEditorHead, numericEditorHead,
} from './persons.js';
import { parseIssuedDate, issuedParts } from '../issued-date.js';

function family(cslType) {
  if (cslType === 'article') return 'article';
  if (cslType === 'newspaper') return 'newspaper';
  if (cslType === 'chapter') return 'chapter';
  if (cslType === 'website') return 'website';
  return 'bookish';
}

/** Typen, bei denen ein gesetztes Erscheinungsdatum im Eintrag erscheint. */
const DATED_TYPES = new Set(['newspaper', 'website', 'report', 'other']);

/** bookish-Typen, deren Formular ein uebergeordnetes Werk anbietet. Beim Buch
 *  ist `container_title` (aus Importen) ein Reihen-/Gesamttitel und bleibt
 *  aussen vor. */
const CONTAINED_TYPES = new Set(['legal', 'other']);

function _container(src) {
  if (!CONTAINED_TYPES.has(src.csl_type)) return '';
  return src.container_title ? String(src.container_title).trim() : '';
}

function _title(src, labels) {
  const t = src.title ? String(src.title).trim() : '';
  return t || labels.noTitle;
}

function _year(src, labels) {
  const y = src.year ? String(src.year).trim() : '';
  return y || labels.noYear;
}

// Englische Ordnungszahl fuer Auflagen ("2nd ed." statt "2 ed."). Nur fuer
// reine Zahlen; alles andere (z.B. "Zweite, ueberarbeitete") bleibt wie getippt.
function _ordinalEn(n) {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  const suffix = { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th';
  return `${n}${suffix}`;
}

function _edition(src, labels) {
  const raw = src.edition ? String(src.edition).trim() : '';
  if (!raw) return '';
  const num = /^(\d+)\.?$/.exec(raw);
  if (!num) return raw;                       // Freitext-Auflage unveraendert
  const n = parseInt(num[1], 10);
  return labels.lang === 'en'
    ? `${_ordinalEn(n)} ${labels.editionSuffix}`
    : `${n}. ${labels.editionSuffix}`;
}

// Bandangabe: „2" → „Bd. 2" / „Vol. 2"; schon qualifiziert („Teilband 2")
// bleibt wie getippt. Roemische Zahl zaehlt wie eine Ziffer.
function _volume(src, labels) {
  const raw = src.volume ? String(src.volume).trim() : '';
  if (!raw) return '';
  return /^(\d|[IVXLC]+\b)/.test(raw) ? `${labels.volumeAbbrev} ${raw}` : raw;
}

// Verlag/Betreiber einer Website, wenn er nicht schon als Seitenname dasteht.
function _sitePublisher(src) {
  const p = src.publisher ? String(src.publisher).trim() : '';
  const c = src.container_title ? String(src.container_title).trim() : '';
  return p && p.toLowerCase() !== c.toLowerCase() ? p : '';
}

// "Leipzig: Kurt Wolff" — fehlt eines von beiden, bleibt das andere allein.
function _placePublisher(src) {
  const place = src.place ? String(src.place).trim() : '';
  const publisher = src.publisher ? String(src.publisher).trim() : '';
  if (place && publisher) return `${place}: ${publisher}`;
  return publisher || place;
}

// Erscheinungsdatum mit Monat (ein blosses Jahr steckt schon in `year`).
// Die Eingabe kann aus der Live-Vorschau noch roh sein („12.3.2024").
function _issued(src) {
  if (!DATED_TYPES.has(src.csl_type)) return null;
  const p = issuedParts(parseIssuedDate(src.issued_date));
  return p?.month ? p : null;
}

/** „12. März 2024" / „March 12, 2024" (ohne Tag: „März 2024"). */
function _longDate(p, labels) {
  if (!p) return '';
  const month = labels.months[p.month - 1];
  if (labels.lang === 'en') return p.day ? `${month} ${p.day}, ${p.year}` : `${month} ${p.year}`;
  return p.day ? `${p.day}. ${month} ${p.year}` : `${month} ${p.year}`;
}

/** APA-Klammer hinter dem Jahr: „(2024, 12. März)" / „(2024, March 12)". */
function _apaMonthDay(p, labels) {
  if (!p) return '';
  const month = labels.months[p.month - 1];
  if (!p.day) return month;
  return labels.lang === 'en' ? `${month} ${p.day}` : `${p.day}. ${month}`;
}

function _accessed(src, labels) {
  const a = src.accessed_at ? String(src.accessed_at).trim() : '';
  return a ? `${labels.accessed} ${a}` : '';
}

// ── APA 7 ────────────────────────────────────────────────────────────────────
// Kopf ist immer "<Urheber>. (<Jahr>)." — ohne Urheber ruecken Titel und Jahr
// vor (APA: title-first-Eintrag). `place` wird bewusst ignoriert: APA 7 hat den
// Verlagsort abgeschafft.
function apa7(src, labels) {
  const fam = family(src.csl_type);
  const authors = apaAuthorList(src.authors, labels, { etAl: !!src.authors_et_al });
  const head = authors || apaEditorHead(src.editors, labels, { etAl: !!src.editors_et_al });
  const md = _apaMonthDay(_issued(src), labels);
  const year = `(${_year(src, labels)}${md ? `, ${md}` : ''})`;
  const title = _title(src, labels);
  const edition = _edition(src, labels);
  const url = locatorUrl(src);
  const parts = [];

  if (head) { parts.push(txt(head)); parts.push(txt(year)); }

  if (fam === 'article') {
    if (!head) { parts.push(txt(title)); parts.push(txt(year)); }
    else parts.push(txt(title));
    // Zeitschriftenname UND Bandzahl kursiv, Heftnummer und Seiten aufrecht.
    const journal = joinParts([
      it(src.container_title),
      joinParts([it(src.volume), txt(src.issue ? `(${src.issue})` : '')], ''),
    ], ', ');
    parts.push(joinParts([journal, txt(enDashRange(src.pages))], ', '));
  } else if (fam === 'newspaper') {
    // APA 7: Titel aufrecht, Zeitung kursiv, Seite(n) dahinter — das Datum
    // steht schon in der Klammer.
    if (!head) { parts.push(txt(title)); parts.push(txt(year)); }
    else parts.push(txt(title));
    parts.push(joinParts([it(src.container_title), txt(enDashRange(src.pages))], ', '));
  } else if (fam === 'chapter') {
    if (!head) { parts.push(txt(title)); parts.push(txt(year)); }
    else parts.push(txt(title));
    const eds = apaEditorList(src.editors, labels, { etAl: !!src.editors_et_al });
    // APA 7: Auflage und Seiten in EINER Klammer hinter dem Sammelband.
    const inParens = [edition, pageLabel(src.pages, labels)].filter(Boolean).join(', ');
    const container = joinParts([
      it(src.container_title),
      txt(inParens ? `(${inParens})` : ''),
    ], ' ');
    parts.push(joinParts([txt(`${labels.inWord}${eds ? ` ${eds},` : ''}`), container], ' '));
    parts.push(txt(src.publisher));
  } else if (_container(src)) {
    // legal/other in einem uebergeordneten Werk: Titel aufrecht, Werk kursiv
    // mit Seiten — Form wie beim Zeitungsartikel.
    if (!head) { parts.push(txt(title)); parts.push(txt(year)); }
    else parts.push(txt(title));
    parts.push(joinParts([it(_container(src)), txt(enDashRange(src.pages))], ', '));
    parts.push(txt(src.publisher));
  } else {
    // bookish + website: Titel kursiv, Auflage und Band in Klammern dahinter.
    const extra = [edition, _volume(src, labels)].filter(Boolean).join(', ');
    const titled = joinParts([it(title), txt(extra ? `(${extra})` : '')], ' ');
    if (!head) { parts.push(titled); parts.push(txt(year)); }
    else parts.push(titled);
    if (fam === 'website') {
      parts.push(txt(src.container_title));
      parts.push(txt(_sitePublisher(src)));
    } else {
      parts.push(txt(src.publisher));
    }
  }

  parts.push(txt(_accessed(src, labels)));
  parts.push(urlRun(url));
  return terminate(joinParts(parts, '. '));
}

// ── Chicago Author-Date ──────────────────────────────────────────────────────
// Jahr steht ohne Klammer direkt hinter dem Urheber; Aufsatz-/Kapiteltitel in
// Anfuehrungszeichen der Buchsprache, Werk-/Zeitschriftentitel kursiv.
function chicagoAd(src, labels) {
  const fam = family(src.csl_type);
  const authors = chicagoAuthorList(src.authors, labels, { etAl: !!src.authors_et_al });
  const head = authors || chicagoEditorHead(src.editors, labels, { etAl: !!src.editors_et_al });
  const year = _year(src, labels);
  const title = _title(src, labels);
  const edition = _edition(src, labels);
  const url = locatorUrl(src);
  // CMOS Author-Date: Jahr hinter dem Urheber, volles Datum hinter der Zeitung
  // bzw. Website („New York Times, March 8, 2017").
  const longDate = _longDate(_issued(src), labels);
  const parts = [];

  if (head) { parts.push(txt(head)); parts.push(txt(year)); }

  if (fam === 'newspaper') {
    if (!head) { parts.push(quoted(title, labels)); parts.push(txt(year)); }
    else parts.push(quoted(title, labels));
    parts.push(joinParts([it(src.container_title), txt(longDate), txt(enDashRange(src.pages))], ', '));
  } else if (fam === 'article') {
    if (!head) { parts.push(quoted(title, labels)); parts.push(txt(year)); }
    else parts.push(quoted(title, labels));
    // "Zeitschrift 12 (3): 45–67"
    const vol = joinParts([it(src.container_title), txt(src.volume)], ' ');
    const issue = joinParts([vol, txt(src.issue ? `(${src.issue})` : '')], ' ');
    parts.push(joinParts([issue, txt(enDashRange(src.pages))], ': '));
  } else if (fam === 'chapter') {
    if (!head) { parts.push(quoted(title, labels)); parts.push(txt(year)); }
    else parts.push(quoted(title, labels));
    // CMOS: Auflage hinter den Herausgebern, vor den Seiten.
    parts.push(joinParts([
      joinParts([txt(labels.inWord), it(src.container_title)], ' '),
      txt(editedByList(src.editors, labels, { etAl: !!src.editors_et_al })),
      txt(edition),
      txt(enDashRange(src.pages)),
    ], ', '));
    parts.push(txt(_placePublisher(src)));
  } else if (fam === 'website') {
    if (!head) { parts.push(quoted(title, labels)); parts.push(txt(year)); }
    else parts.push(quoted(title, labels));
    parts.push(joinParts([it(src.container_title), txt(_sitePublisher(src)), txt(longDate)], ', '));
  } else if (_container(src)) {
    if (!head) { parts.push(quoted(title, labels)); parts.push(txt(year)); }
    else parts.push(quoted(title, labels));
    parts.push(joinParts([it(_container(src)), txt(enDashRange(src.pages))], ', '));
    parts.push(joinParts([txt(_placePublisher(src)), txt(longDate)], ', '));
  } else {
    const titled = joinParts([it(title), txt(edition), txt(_volume(src, labels))], '. ');
    if (!head) { parts.push(titled); parts.push(txt(year)); }
    else parts.push(titled);
    parts.push(joinParts([txt(_placePublisher(src)), txt(longDate)], ', '));
  }

  parts.push(txt(_accessed(src, labels)));
  parts.push(urlRun(url));
  return terminate(joinParts(parts, '. '));
}

// ── Numerisch ────────────────────────────────────────────────────────────────
// Deutsche Verzeichniskonvention: "Nachname, Vorname: Titel. Ort: Verlag, Jahr."
// Die Nummer selbst gehoert nicht in den Eintrag — sie kommt aus der
// Erstzitat-Reihenfolge und wird vom Renderer als eigene Spalte gesetzt.
function numeric(src, labels) {
  const fam = family(src.csl_type);
  const authors = numericAuthorList(src.authors, labels, { etAl: !!src.authors_et_al });
  const head = authors || numericEditorHead(src.editors, labels, { etAl: !!src.editors_et_al });
  const year = _year(src, labels);
  const title = _title(src, labels);
  const edition = _edition(src, labels);
  const url = locatorUrl(src);
  // Zeitung/Web: das volle Datum ersetzt das Jahr („In: NZZ, 12. März 2024, S. 5").
  const dated = _longDate(_issued(src), labels) || year;
  const parts = [];

  if (fam === 'newspaper') {
    parts.push(joinParts([txt(head ? `${head}:` : ''), txt(title)], ' '));
    parts.push(joinParts([
      joinParts([txt(`${labels.inWord}:`), it(src.container_title)], ' '),
      txt(dated),
      txt(pageLabel(src.pages, labels)),
    ], ', '));
  } else if (fam === 'article') {
    parts.push(joinParts([txt(head ? `${head}:` : ''), txt(title)], ' '));
    const vol = joinParts([it(src.container_title), txt(src.volume)], ' ');
    const issue = joinParts([vol, txt(src.issue ? `(${src.issue})` : '')], ' ');
    parts.push(joinParts([
      joinParts([txt(`${labels.inWord}:`), issue], ' '),
      txt(pageLabel(src.pages, labels)),
      txt(year),
    ], ', '));
  } else if (fam === 'chapter') {
    parts.push(joinParts([txt(head ? `${head}:` : ''), txt(title)], ' '));
    parts.push(joinParts([
      joinParts([txt(`${labels.inWord}:`), it(src.container_title)], ' '),
      txt(editedByList(src.editors, labels, { etAl: !!src.editors_et_al })),
      txt(edition),
      txt(pageLabel(src.pages, labels)),
    ], ', '));
    parts.push(joinParts([txt(_placePublisher(src)), txt(year)], ', '));
  } else if (fam === 'website') {
    parts.push(joinParts([txt(head ? `${head}:` : ''), it(title)], ' '));
    parts.push(joinParts([txt(src.container_title), txt(_sitePublisher(src)), txt(dated)], ', '));
  } else if (_container(src)) {
    parts.push(joinParts([txt(head ? `${head}:` : ''), txt(title)], ' '));
    parts.push(joinParts([
      joinParts([txt(`${labels.inWord}:`), it(_container(src))], ' '),
      txt(pageLabel(src.pages, labels)),
    ], ', '));
    parts.push(joinParts([txt(_placePublisher(src)), txt(dated)], ', '));
  } else {
    parts.push(joinParts([txt(head ? `${head}:` : ''), it(title)], ' '));
    parts.push(txt(edition));
    parts.push(txt(_volume(src, labels)));
    parts.push(joinParts([txt(_placePublisher(src)), txt(dated)], ', '));
  }

  parts.push(txt(_accessed(src, labels)));
  parts.push(urlRun(url));
  return terminate(joinParts(parts, '. '));
}

export const STYLE_BUILDERS = {
  'apa7': apa7,
  'chicago-ad': chicagoAd,
  'numeric': numeric,
};
