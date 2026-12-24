'use strict';
// BibTeX-/RIS-Parser fuer den Quellen-Import. REINE Funktionen: kein KI-Call,
// kein Netz, kein DB-Zugriff. Eingabe ist Text, Ausgabe sind Quellen-Entwuerfe
// in `sources`-Form — dieselben Feldnamen wie db/sources.js#TEXT_FIELDS plus
// `csl_type`/`authors`/`editors`. Was daraus angelegt wird, entscheidet der
// Aufrufer (routes/sources.js); dieses Modul speichert nichts.
//
// Warum ein eigener Parser statt einer Lib: die beiden Formate interessieren
// hier nur so weit, wie Zotero/Citavi/EndNote/JabRef sie tatsaechlich schreiben,
// und das Ergebnis muss exakt auf unsere elf `csl_type`-Werte und die
// Spalten von `sources` fallen. Eine generische BibTeX-Lib liefert AST-Knoten,
// die vollstaendig umgeschrieben werden muessten — die Mapping-Tabellen sind der
// eigentliche Inhalt, das Tokenizing ist der kleine Teil.
//
// Robustheit vor Strenge: ein Eintrag, den der Parser nicht versteht, wird
// uebersprungen, nicht als Fehler des ganzen Imports behandelt. Fremd-Exporte
// sind chronisch unsauber (fehlende Felder, Zeilenumbrueche mitten im Wert, BOM,
// CRLF, `@string`-Makros, `and others`) — der Import soll trotzdem das liefern,
// was lesbar war.

const { parseIssuedDate } = require('./issued-date');
// LaTeX-Dekodierung und Personen-/Schlagwort-Lesen liegen in lib/bib-parse/;
// diese Datei traegt die beiden Formate und den Dispatcher.
const { decodeLatex, plainValue } = require('./bib-parse/latex');
const {
  parsePersonName, parseBibPersons, parseRisPersons,
  bibPersons: _bibPersons, risPersons: _risPersons, tags: _tags,
} = require('./bib-parse/persons');


function _text(raw) {
  const s = decodeLatex(raw);
  return s || null;
}

// Erste plausible Jahreszahl. `date = {2020-03-12}`, `PY = 2020/// `, `[2019]`
// und `2018a` liefern alle das Jahr; `n.d.` liefert null.
function _year(raw) {
  const m = /\b(1[0-9]{3}|2[0-9]{3})\b/.exec(String(raw ?? ''));
  return m ? m[1] : null;
}

// http(s)-URL aus einem Feldwert ziehen. Deckt `\url{…}` und `howpublished`-
// Werte mit Fliesstext ab; alles ohne http(s) ergibt null (kein `mailto:`,
// kein `file:` — der Wert landet spaeter in einem :href-Binding).
function _url(raw) {
  const s = String(raw ?? '').replace(/\\url\s*\{([^}]*)\}/g, '$1');
  const m = /https?:\/\/[^\s{}"\\]+/i.exec(s.replace(/[{}]/g, ''));
  return m ? _trimUrlTail(m[0]) : null;
}

// Komma und Klammern gehoeren zur Adresse (`…/Mercury_(planet)`,
// `…/maps/@47.3,8.5,12z`); erst am ENDE sind sie Satzzeichen des umgebenden
// Texts. Eine schliessende Klammer faellt nur, wenn sie keine offene in der
// Adresse schliesst.
function _trimUrlTail(url) {
  let u = url;
  for (;;) {
    const before = u;
    u = u.replace(/[.,;:!?]+$/, '');
    if (u.endsWith(')') && (u.match(/\(/g) || []).length < (u.match(/\)/g) || []).length) u = u.slice(0, -1);
    if (u === before) return u;
  }
}

// RIS-Werte sind Klartext: anders als BibTeX tragen sie keine LaTeX-Notation,
// `{I}`, `~` und `\\` stehen woertlich im Titel. Nur Whitespace normalisieren.
function _risText(raw) {
  const s = String(raw ?? '').replace(/\s+/g, ' ').trim();
  return s || null;
}

// RIS-Datumsangaben (`2020/03/12/`, `2020///`) und ISO (`2020-03-12`, auch
// als Zeitstempel `2020-03-12T10:15:00Z` — so schreiben Zotero und andere
// Werkzeuge das Abrufdatum) → ISO-nahe Kurzform. Freitext bleibt Freitext:
// `accessed_at` ist eine Anzeige-Spalte, kein Datumstyp.
function _risDate(raw) {
  const s = plainValue(raw);
  if (!s) return null;
  const m = /^(\d{4})(?:[/-](\d{1,2}))?(?:[/-](\d{1,2}))?(?=$|[/T\s])/.exec(s);
  if (!m || (m[2] && +m[2] > 12) || (m[3] && +m[3] > 31)) return s;
  const parts = [m[1]];
  if (m[2]) parts.push(String(m[2]).padStart(2, '0'));
  if (m[3]) parts.push(String(m[3]).padStart(2, '0'));
  return parts.join('-');
}

// Erscheinungsdatum → ISO-partiell, NUR mit Monat: ein blosses Jahr steht schon
// in `year`, und ein `issued_date` = „2020" daneben waere ein zweiter Ort fuer
// dieselbe Angabe.
function _issued(raw) {
  const iso = parseIssuedDate(plainValue(raw));
  return iso && iso.length > 4 ? iso : null;
}

// RIS-Datumsform `YYYY/MM/DD/other`: das vierte Feld ist Freitext («Spring»,
// «Fall Semester») und gehoert nicht zum Datum.
function _risDa(raw) {
  const s = plainValue(raw);
  return s ? s.replace(/^(\d{4}\/\d{0,2}\/\d{0,2}\/).+$/, '$1') : s;
}

// BibTeX: biblatex `date` (ISO, auch als Bereich „2024-03-12/2024-03-14" — der
// Beginn zaehlt) oder klassisch `year` + `month` (+ `day`); `month` darf „mar",
// „3" oder „{März}" sein.
function _bibIssued(fields) {
  const date = plainValue(_pick(fields, 'date', 'issued'));
  if (date) return _issued(date.split('/')[0]);
  const year = _year(_pick(fields, 'year'));
  const month = plainValue(_pick(fields, 'month'));
  if (!year || !month) return null;
  const day = plainValue(_pick(fields, 'day'));
  return /^\d{1,2}$/.test(month)
    ? _issued(`${year}-${month}${day ? `-${day}` : ''}`)
    : _issued(`${day ? `${day} ` : ''}${month} ${year}`);
}

// ── BibTeX ───────────────────────────────────────────────────────────────────

// Eintragstyp → `csl_type`. Nur Werte aus db/sources.js#CSL_TYPES sind erlaubt;
// alles Unbekannte faellt auf 'other' (gegated durch tests/unit/bib-parse.test.mjs).
const BIBTEX_TYPES = {
  book: 'book', mvbook: 'book', booklet: 'book', collection: 'book',
  mvcollection: 'book', proceedings: 'book', mvproceedings: 'book', periodical: 'book',
  // Zeitungs-/Magazinartikel sind in biblatex `@article` mit
  // `entrysubtype = {newspaper|magazine}` — der Subtyp entscheidet in _bibEntry.
  article: 'article', suppperiodical: 'article',
  incollection: 'chapter', inbook: 'chapter', bookinbook: 'chapter', suppbook: 'chapter',
  inproceedings: 'chapter', conference: 'chapter', inreference: 'chapter',
  phdthesis: 'thesis', mastersthesis: 'thesis', thesis: 'thesis',
  techreport: 'report', report: 'report', manual: 'report', standard: 'report',
  online: 'website', electronic: 'website', www: 'website',
  dataset: 'dataset',
  movie: 'film', video: 'film', audio: 'film', music: 'film',
  jurisdiction: 'legal', legislation: 'legal', legal: 'legal',
  misc: 'other', unpublished: 'other', software: 'other',
};

// Eintragstypen, die selbst kein Werk sind (`@string`, `@preamble`, `@comment`).
const BIBTEX_META_TYPES = new Set(['string', 'preamble', 'comment']);

/** BOM weg, Zeilenenden auf `\n` (CRLF und CR-only). */
function _prepare(text) {
  return String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

// Index der schliessenden Klammer des Eintrags. Klammer-Tiefe zaehlt, auch
// innerhalb eines "…"-Werts. Ein `"` schaltet den Anfuehrungszeichen-Modus nur
// auf Klammer-Tiefe 0 um (BibTeX-Semantik): in `{M"uller}` (babel-Kurzform)
// oder `{12" Single}` ist es ein gewoehnliches Zeichen — sonst verschluckte es
// den Rest der Datei.
function _findEntryEnd(src, from, close) {
  let depth = 0, inQuote = false;
  for (let i = from; i < src.length; i++) {
    const ch = src[i];
    if (ch === '\\') { i++; continue; }
    if (ch === '"' && depth === 0) { inQuote = !inQuote; continue; }
    if (ch === '{') { depth++; continue; }
    if (ch === '}') {
      if (depth === 0) { if (!inQuote && close === '}') return i; continue; }
      depth--;
      continue;
    }
    if (ch === close && depth === 0 && !inQuote) return i;
  }
  return src.length;
}

// Auf `sep` trennen, aber nur am Top-Level (Klammer-Tiefe 0, nicht in "…").
function _splitTop(str, sep) {
  const parts = [];
  let depth = 0, inQuote = false, start = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '\\') { i++; continue; }
    if (ch === '"' && depth === 0) { inQuote = !inQuote; continue; }   // wie _findEntryEnd
    if (ch === '{') depth++;
    else if (ch === '}') depth = Math.max(0, depth - 1);
    else if (ch === sep && depth === 0 && !inQuote) { parts.push(str.slice(start, i)); start = i + 1; }
  }
  parts.push(str.slice(start));
  return parts;
}

// Deckel gegen `@string`-Bomben: Makros duerfen frueher definierte Makros per
// `#` verketten, eine Verdopplungskette waechst also exponentiell (unter 1 KB
// Datei → Hunderte Millionen Zeichen). Ein einzelner Wert ueber
// MAX_VALUE_CHARS (ein langes Abstract hat wenige KB) oder mehr als
// MAX_EXPANDED_CHARS aus Makros eingesetzter Text in der ganzen Datei bricht den Import
// mit IMPORT_EXPANSION_TOO_LARGE ab — eine solche Datei ist kein Export, den
// ein Literaturprogramm schreibt, und ein stilles Verwerfen liesse Felder
// unbemerkt leer.
const MAX_VALUE_CHARS = 64 * 1024;
const MAX_EXPANDED_CHARS = 4_000_000;

function _expansionError() {
  const err = new Error('BibTeX-Makro-Expansion zu gross');
  err.code = 'IMPORT_EXPANSION_TOO_LARGE';
  return err;
}

// Rohen Feldwert entpacken: `{…}`, `"…"`, blosses Token (Zahl oder `@string`-
// Makro, aufgeloest ueber `macros`; ein unbekanntes Makro bleibt als Text
// stehen) und `#`-Konkatenation. `budget.left` zaehlt den Rest des
// Makro-Budgets der Datei herunter; die Laenge wird VOR dem `join` geprueft,
// damit der zu grosse String gar nicht erst entsteht.
function _unwrapValue(raw, macros = null, budget = null) {
  let expanded = 0;
  const parts = _splitTop(String(raw ?? '').trim(), '#').map((chunk) => {
    const s = chunk.trim();
    if (s.length >= 2 && s.startsWith('{') && s.endsWith('}')) return s.slice(1, -1);
    if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) return s.slice(1, -1);
    const macro = macros?.get(s.toLowerCase());
    if (macro == null) return s;
    expanded += macro.length;
    return macro;
  });
  // Nur Werte mit Makro-Anteil sind gedeckelt: ein woertlicher Wert ist durch
  // die Dateigroesse (IMPORT_MAX_CHARS der Route) schon begrenzt.
  if (expanded > 0) {
    let len = 0;
    for (const p of parts) len += p.length;
    if (len > MAX_VALUE_CHARS) throw _expansionError();
    if (budget) {
      budget.left -= expanded;
      if (budget.left < 0) throw _expansionError();
    }
  }
  return parts.join('');
}

// `@string{name = wert}` → Makro-Tabelle. BibTeX verlangt die Definition vor
// der Verwendung; ein Makro darf frueher definierte Makros verketten.
function _readStringMacro(body, macros, budget = null) {
  const eq = body.indexOf('=');
  if (eq < 0) return;
  const name = body.slice(0, eq).trim().toLowerCase();
  if (!/^[a-z][a-z0-9_:+-]*$/.test(name)) return;
  macros.set(name, _unwrapValue(body.slice(eq + 1), macros, budget));
}

function _pick(fields, ...names) {
  for (const n of names) {
    const v = fields[n];
    if (v != null && String(v).trim() !== '') return v;
  }
  return null;
}

function _bibEntry(type, body, macros = null, budget = null) {
  const chunks = _splitTop(body, ',');
  const citekey = plainValue(chunks.shift() || '');
  const fields = {};
  for (const chunk of chunks) {
    const eq = chunk.indexOf('=');
    if (eq < 0) continue;
    const name = chunk.slice(0, eq).trim().toLowerCase();
    if (!/^[a-z][a-z0-9_:+-]*$/.test(name)) continue;
    const value = _unwrapValue(chunk.slice(eq + 1), macros, budget);
    if (value.trim() === '') continue;
    fields[name] = value;
  }

  const subtype = String(plainValue(_pick(fields, 'entrysubtype')) || '').toLowerCase();
  const csl = type === 'article' && (subtype === 'newspaper' || subtype === 'magazine')
    ? 'newspaper'
    : (BIBTEX_TYPES[type] || 'other');
  // Uebergeordnetes Werk je Gattung: bei Aufsaetzen die Zeitschrift, bei
  // Beitraegen der Sammelband. `series` bleibt bewusst aussen vor — als
  // container_title wuerde eine Buchreihe im Verzeichnis wie ein Sammelband
  // erscheinen, in dem das Buch enthalten waere.
  const container = csl === 'article' || csl === 'newspaper'
    ? _pick(fields, 'journal', 'journaltitle', 'shortjournal', 'booktitle')
    : _pick(fields, 'booktitle', 'maintitle', 'journal', 'journaltitle');

  const authors = _bibPersons(_pick(fields, 'author'));
  const editors = _bibPersons(_pick(fields, 'editor'));
  const keywords = _pick(fields, 'keywords');

  return {
    csl_type: csl,
    citekey: citekey || null,
    authors: authors.persons,
    editors: editors.persons,
    authors_et_al: authors.etAl,
    editors_et_al: editors.etAl,
    title: _text(_pick(fields, 'title')),
    container_title: _text(container),
    publisher: _text(_pick(fields, 'publisher', 'school', 'institution', 'organization')),
    place: _text(_pick(fields, 'address', 'location')),
    year: _year(_pick(fields, 'year', 'date', 'issued')),
    issued_date: _bibIssued(fields),
    edition: _text(_pick(fields, 'edition')),
    volume: _text(_pick(fields, 'volume')),
    issue: _text(_pick(fields, 'number', 'issue')),
    pages: _text(_pick(fields, 'pages')),
    doi: plainValue(_pick(fields, 'doi')),
    isbn: plainValue(_pick(fields, 'isbn')),
    issn: plainValue(_pick(fields, 'issn')),
    url: _url(_pick(fields, 'url', 'howpublished')),
    accessed_at: _text(_pick(fields, 'urldate', 'accessed', 'lastaccessed')),
    note: _text(_pick(fields, 'note', 'annote')),
    tags: keywords ? _tags([keywords], { split: true }) : [],
  };
}

/**
 * BibTeX-Text → Array von Quellen-Entwuerfen. Nicht interpretierbare Eintraege
 * werden uebersprungen; `@string`/`@preamble`/`@comment` ebenso.
 * Wirft `err.code = 'IMPORT_EXPANSION_TOO_LARGE'`, wenn `@string`-Makros zu
 * lange Werte ergeben (siehe MAX_VALUE_CHARS).
 */
function parseBibtex(text) {
  const src = _prepare(text);
  const out = [];
  const re = /@([a-zA-Z]+)[ \t\n]*([{(])/g;
  const macros = new Map();
  const budget = { left: MAX_EXPANDED_CHARS };
  let m;
  while ((m = re.exec(src))) {
    const type = m[1].toLowerCase();
    const close = m[2] === '{' ? '}' : ')';
    const bodyStart = m.index + m[0].length;
    let bodyEnd = _findEntryEnd(src, bodyStart, close);
    if (bodyEnd >= src.length) {
      // Keine schliessende Klammer: der Eintrag endet spaetestens dort, wo eine
      // Zeile den naechsten beginnt — sonst verschluckte er den Rest der Datei.
      const next = /\n[ \t]*@[a-zA-Z]+[ \t]*[{(]/g;
      next.lastIndex = bodyStart;
      const n = next.exec(src);
      if (n) bodyEnd = n.index;
    }
    re.lastIndex = Math.min(src.length, bodyEnd + 1);
    if (type === 'string') { _readStringMacro(src.slice(bodyStart, bodyEnd), macros, budget); continue; }
    if (BIBTEX_META_TYPES.has(type)) continue;
    const entry = _bibEntry(type, src.slice(bodyStart, bodyEnd), macros, budget);
    if (entry) out.push(entry);
  }
  return out;
}

// ── RIS ──────────────────────────────────────────────────────────────────────

// TY-Code → `csl_type`. Deckt die Codes ab, die Zotero/EndNote/Citavi ausgeben.
const RIS_TYPES = {
  BOOK: 'book', EBOOK: 'book', EDBOOK: 'book', SER: 'book',
  CHAP: 'chapter', ECHAP: 'chapter', CONF: 'chapter', CPAPER: 'chapter',
  JOUR: 'article', EJOUR: 'article', JFULL: 'article', ABST: 'article',
  NEWS: 'newspaper', MGZN: 'newspaper',
  ELEC: 'website', WEB: 'website', ICOMM: 'website', BLOG: 'website',
  THES: 'thesis',
  RPRT: 'report', GOVDOC: 'report', STAND: 'report',
  STAT: 'legal', CASE: 'legal', BILL: 'legal', LEGAL: 'legal', HEAR: 'legal',
  MPCT: 'film', VIDEO: 'film', SOUND: 'film', MUSIC: 'film', ADVS: 'film',
  DATA: 'dataset', DBASE: 'dataset',
  GEN: 'other', UNPB: 'other', COMP: 'other', PAT: 'other',
};

// Tags, die mehrfach vorkommen duerfen (je Zeile eine Person/ein Schlagwort).
const RIS_MULTI = new Set(['AU', 'A1', 'A2', 'A3', 'A4', 'ED', 'KW', 'UR', 'N1', 'SN']);
// Kanonisch sind zwei Leerzeichen vor dem Bindestrich. Manche Exporte schreiben
// eines — das gilt nur fuer Tags, die der Import kennt: sonst waere jede
// Folgezeile eines Abstracts, die mit «EU - …» beginnt, ein neuer Tag.
const _RE_RIS_TAG = /^([A-Z][A-Z0-9])( {1,2})-\s?(.*)$/;
const RIS_KNOWN = new Set([
  'TY', 'ER', 'ID', 'AU', 'A1', 'A2', 'A3', 'A4', 'ED', 'TI', 'T1', 'T2', 'T3', 'BT', 'CT',
  'JF', 'JO', 'J2', 'JA', 'PB', 'CY', 'PP', 'PY', 'Y1', 'Y2', 'DA', 'ET', 'VL', 'IS', 'SP', 'EP',
  'SN', 'DO', 'UR', 'L1', 'L2', 'N1', 'N2', 'AB', 'KW', 'LA', 'M1', 'M3', 'AN', 'DB', 'DP', 'ST',
]);

function _risRecord(f) {
  const ty = String(f.TY?.[0] || '').trim().toUpperCase();
  const csl = RIS_TYPES[ty] || 'other';
  const one = (...tags) => {
    for (const t of tags) {
      const v = f[t]?.[0];
      if (v != null && String(v).trim() !== '') return v;
    }
    return null;
  };
  const many = (...tags) => tags.flatMap(t => f[t] || []);

  // Bei einem Beitrag ist `BT`/`T2` der Sammelband, bei einer Monographie ist
  // `BT` der Titel selbst — dieselbe Zeile bedeutet je Gattung etwas anderes.
  const isContribution = csl === 'chapter';
  const title = one('TI', 'T1', ...(isContribution ? [] : ['BT', 'CT']));
  // Website/Sonstiges/…: `T2` ist das uebergeordnete Werk (so schreibt es auch
  // der eigene Export). Beim Buch ist `T2` die Reihe — die bleibt aussen vor,
  // wie `series` beim BibTeX-Import.
  const container = isContribution
    ? one('T2', 'BT', 'JF', 'JO')
    : (csl === 'article' || csl === 'newspaper'
      ? one('JO', 'JF', 'J2', 'T2')
      : (csl === 'book' ? one('JF', 'JO') : one('T2', 'JF', 'JO')));

  const sp = plainValue(one('SP'));
  const ep = plainValue(one('EP'));
  const pages = sp && ep && !sp.includes('-') ? `${sp}-${ep}` : (sp || ep);

  // RIS kennt nur `SN` fuer beide Nummern — je Zeile entscheidet die ISSN-Form.
  // Mehrere Zeilen (ISBN eines Reihenbands + ISSN der Reihe) liefern beide.
  const sns = many('SN').map(plainValue).filter(Boolean);
  const isIssn = (v) => /^\d{4}-?\d{3}[\dxX]$/.test(v.replace(/\s/g, ''));

  // `ID` ist bei Zotero oft eine laufende Nummer — als Zitierschluessel
  // unbrauchbar und ein Kollisions-Magnet. Nur woertliche Schluessel uebernehmen.
  const rawId = plainValue(one('ID'));
  const citekey = rawId && /[a-zA-Z]/.test(rawId) && !/\s/.test(rawId) ? rawId : null;

  const authors = _risPersons(many('AU', 'A1'));
  const editors = _risPersons(many('ED', 'A2'));

  return {
    csl_type: csl,
    citekey,
    authors: authors.persons,
    editors: editors.persons,
    authors_et_al: authors.etAl,
    editors_et_al: editors.etAl,
    title: _risText(title),
    container_title: _risText(container),
    publisher: _risText(one('PB')),
    place: _risText(one('CY', 'PP')),
    year: _year(one('PY', 'Y1', 'DA')),
    // DA traegt das volle Datum; aeltere Exporte schreiben es in PY/Y1.
    issued_date: _issued(_risDa(one('DA'))) || _issued(one('PY', 'Y1')),
    edition: _risText(one('ET')),
    volume: _risText(one('VL')),
    issue: _risText(one('IS')),
    pages: pages || null,
    doi: plainValue(one('DO')),
    isbn: sns.find(v => !isIssn(v)) || null,
    issn: sns.find(isIssn) || null,
    url: _url(one('UR', 'L1')),
    accessed_at: _risDate(one('Y2')),
    note: _risText(one('N1', 'AB')),
    tags: many('KW').map(_risText).filter(Boolean),
  };
}

/**
 * RIS-Text → Array von Quellen-Entwuerfen. `TY` beginnt einen Datensatz, `ER`
 * schliesst ihn; eine Zeile ohne Tag ist Fortsetzung des vorigen Werts
 * (Zeilenumbrueche mitten im Titel sind in RIS-Exporten die Regel).
 */
function parseRis(text) {
  const out = [];
  let cur = null;
  let lastTag = null;
  // Fortsetzungszeilen erst sammeln und beim naechsten Tag am Stueck anhaengen:
  // Zeile fuer Zeile an einen wachsenden String zu haengen (und ihn neu zu
  // trimmen) waere quadratisch in der Zahl der Fortsetzungszeilen.
  let contParts = [];

  const commitCont = () => {
    if (!contParts.length) return;
    const arr = cur[lastTag];
    arr[arr.length - 1] = `${arr[arr.length - 1]} ${contParts.join(' ')}`.trim();
    contParts = [];
  };
  const flush = () => {
    commitCont();
    if (cur && Object.keys(cur).length) out.push(_risRecord(cur));
    cur = null;
    lastTag = null;
  };

  for (const line of _prepare(text).split('\n')) {
    let m = _RE_RIS_TAG.exec(line.trimEnd());   // nicht /\s+$/: quadratisch bei langen Leerzeichen-Laeufen
    if (m && m[2] === ' ' && !RIS_KNOWN.has(m[1])) m = null;
    if (!m) {
      const cont = line.trim();
      if (cur && lastTag && cont) contParts.push(cont);
      continue;
    }
    commitCont();
    const [, tag, , value] = m;
    if (tag === 'TY') { flush(); cur = { TY: [value.trim()] }; lastTag = 'TY'; continue; }
    if (tag === 'ER') { flush(); continue; }
    if (!cur) cur = {};                       // Datensatz ohne TY: trotzdem lesen
    if (!cur[tag]) cur[tag] = [value];
    else if (RIS_MULTI.has(tag)) cur[tag].push(value);
    else {
      // Einwertiger Tag doppelt: der erste Wert gewinnt (sonst gewinnt bei
      // EndNote-Exporten eine Wiederholung am Dateiende) — und mit ihm auch
      // keine Folgezeile des verworfenen Werts.
      lastTag = null;
      continue;
    }
    lastTag = tag;
  }
  flush();
  return out;
}

// ── Dispatcher ───────────────────────────────────────────────────────────────

const BIB_FORMATS = ['bibtex', 'ris'];

/** `format` ('bibtex'|'ris') + Text → Quellen-Entwuerfe. Unbekanntes Format → []. */
function parseBib(format, text) {
  if (format === 'bibtex') return parseBibtex(text);
  if (format === 'ris') return parseRis(text);
  return [];
}

module.exports = {
  BIB_FORMATS, BIBTEX_TYPES, RIS_TYPES,
  parseBib, parseBibtex, parseRis,
  parsePersonName, parseBibPersons, parseRisPersons,
  decodeLatex, plainValue,
};
