// BibTeX-/RIS-Parser (lib/bib-parse.js) gegen echte Export-Dateien.
//
// Gefahren, die die Fixtures abdecken — genau die, an denen ein handgeschriebener
// Parser gegen Fremd-Exporte scheitert:
//   - mehrere Eintraege in einer Datei, jeder mit anderen Feldern
//   - fehlende Felder (kein Titel, keine Person → der Aufrufer muss ablehnen)
//   - Zeilenumbrueche MITTEN im Wert (BibTeX-Klammerwert, RIS-Fortsetzungszeile)
//   - BOM + CRLF (endnote-export.ris ist genau so geschrieben)
//   - LaTeX-Akzente, Schutz-Klammern, Koerperschaft in doppelten Klammern
//   - `and others`, `@string`-Makro, Wert in Anfuehrungszeichen, Wert ohne Klammern
//
// Zusaetzlich gegated: jeder `csl_type`, den eine der Mapping-Tabellen ausgeben
// kann, existiert in db/sources.js#CSL_TYPES — sonst schreibt der Import
// stillschweigend 'book' (der Fallback in _values).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  parseBib, parseBibtex, parseRis, parsePersonName, decodeLatex,
  BIBTEX_TYPES, RIS_TYPES, BIB_FORMATS,
} = require('../../lib/bib-parse.js');
const { CSL_TYPES } = require('../../db/sources.js');

const FIX = (name) => readFileSync(
  fileURLToPath(new URL(`../fixtures/bib/${name}`, import.meta.url)), 'utf8'
);

const BIBTEX = FIX('zotero-export.bib');
const RIS = FIX('endnote-export.ris');

const byKey = (entries) => Object.fromEntries(entries.map(e => [e.citekey, e]));

// ── Mapping-Tabellen ─────────────────────────────────────────────────────────

test('jeder gemappte csl_type existiert in CSL_TYPES', () => {
  for (const [src, table] of [['BIBTEX_TYPES', BIBTEX_TYPES], ['RIS_TYPES', RIS_TYPES]]) {
    for (const [key, csl] of Object.entries(table)) {
      assert.ok(CSL_TYPES.includes(csl), `${src}.${key} → '${csl}' ist kein CSL_TYPES-Wert`);
    }
  }
});

test('unbekannter Eintragstyp faellt auf other', () => {
  const [e] = parseBibtex('@quatschtyp{x, title = {Titel}}');
  assert.equal(e.csl_type, 'other');
});

// ── LaTeX ────────────────────────────────────────────────────────────────────

test('decodeLatex loest Akzente, Ligaturen und Schutzklammern auf', () => {
  assert.equal(decodeLatex('M{\\"u}ller'), 'Müller');
  assert.equal(decodeLatex('M\\"uller'), 'Müller');
  assert.equal(decodeLatex('Wei{\\ss}'), 'Weiß');
  assert.equal(decodeLatex('Andr\\\'e'), 'André');
  assert.equal(decodeLatex('{\\c{c}}edille'), 'çedille');
  assert.equal(decodeLatex('Dvo{\\v{r}}{\\\'a}k'), 'Dvořák');
  assert.equal(decodeLatex('{DNA}-Analyse'), 'DNA-Analyse');
  assert.equal(decodeLatex('Meyer \\& S{\\"o}hne'), 'Meyer & Söhne');
  assert.equal(decodeLatex('112--131'), '112–131');
  assert.equal(decodeLatex('\\emph{Kursiv}'), 'Kursiv');
  assert.equal(decodeLatex('Zeile\n   umbruch   im  Wert'), 'Zeile umbruch im Wert');
});

// ── Personen ─────────────────────────────────────────────────────────────────

test('Komma-Form wird zu family/given', () => {
  assert.deepEqual(parsePersonName('Müller, Hans'), { family: 'Müller', given: 'Hans' });
  assert.deepEqual(parsePersonName('Müller'), { literal: 'Müller' });
  assert.deepEqual(parsePersonName('Müller', { natural: true }), { family: 'Müller' });
});

test('Koerperschaft in Klammern wird literal', () => {
  assert.deepEqual(parsePersonName('{Bundesamt f{\\"u}r Statistik}'), { literal: 'Bundesamt für Statistik' });
  // Ohne Klammern und ohne Komma: BibTeX-Reihenfolge nur bei natural:true,
  // RIS (natural:false) behandelt es als Koerperschaft.
  assert.deepEqual(parsePersonName('Bundesamt für Kultur'), { literal: 'Bundesamt für Kultur' });
});

test('natural order respektiert klein geschriebene Namenspartikel', () => {
  assert.deepEqual(
    parsePersonName('Ludwig van Beethoven', { natural: true }),
    { family: 'van Beethoven', given: 'Ludwig' }
  );
  assert.deepEqual(
    parsePersonName('Hans Peter Müller', { natural: true }),
    { family: 'Müller', given: 'Hans Peter' }
  );
});

test('Suffix geht nicht verloren', () => {
  assert.deepEqual(
    parsePersonName('King, Jr., Martin Luther'),
    { family: 'King', given: 'Jr. Martin Luther' }
  );
});

// ── BibTeX ───────────────────────────────────────────────────────────────────

test('BibTeX: alle Eintraege der Datei werden gelesen, @string nicht', () => {
  const entries = parseBibtex(BIBTEX);
  assert.equal(entries.length, 7);
  assert.deepEqual(
    entries.map(e => e.citekey),
    ['kafka1915', 'mueller2020', 'beethoven2019', 'bfs2024', 'weiss2018', 'ohnetitel', 'oecd2021']
  );
});

test('BibTeX: Buch mit vollen Feldern', () => {
  const e = byKey(parseBibtex(BIBTEX)).kafka1915;
  assert.equal(e.csl_type, 'book');
  assert.equal(e.title, 'Die Verwandlung');
  assert.deepEqual(e.authors, [{ family: 'Kafka', given: 'Franz' }]);
  assert.equal(e.year, '1915');
  assert.equal(e.publisher, 'Kurt Wolff Verlag');
  assert.equal(e.place, 'Leipzig');
  assert.equal(e.edition, '1');
  assert.equal(e.isbn, '978-3-15-009900-2');
  assert.equal(e.container_title, null);
});

test('BibTeX: Aufsatz — Zeilenumbruch im Titel, Akzente, "and others", number→issue', () => {
  const e = byKey(parseBibtex(BIBTEX)).mueller2020;
  assert.equal(e.csl_type, 'article');
  assert.equal(e.title, 'Zur DNA-Sequenzierung in der forensischen Praxis');
  assert.deepEqual(e.authors, [
    { family: 'Müller', given: 'Hans-Peter' },
    { family: 'Weber', given: 'Anna' },
  ]);
  assert.equal(e.container_title, 'Zeitschrift für Rechtsmedizin');
  assert.equal(e.volume, '44');
  assert.equal(e.issue, '3');
  assert.equal(e.pages, '112–131');
  assert.equal(e.doi, '10.1007/s00194-020-00412-8');
  assert.equal(e.issn, '0044-3433');
});

test('BibTeX: Beitrag — booktitle wird container, Herausgeber getrennt, date→year', () => {
  const e = byKey(parseBibtex(BIBTEX)).beethoven2019;
  assert.equal(e.csl_type, 'chapter');
  assert.equal(e.title, 'Briefe an die ferne Geliebte');
  assert.equal(e.container_title, 'Quellen zur Musikgeschichte');
  assert.deepEqual(e.authors, [{ family: 'van Beethoven', given: 'Ludwig' }]);
  assert.deepEqual(e.editors, [
    { family: 'Schmid', given: 'Elke' },
    { family: 'von Arnim', given: 'Bettina' },
  ]);
  assert.equal(e.year, '2019');
  assert.equal(e.pages, '88-104');
  // @string-Makro der Datei (`@string{springer = {Springer}}`) wird aufgeloest.
  assert.equal(e.publisher, 'Springer');
});

test('BibTeX: @online → website, Koerperschaft, urldate', () => {
  const e = byKey(parseBibtex(BIBTEX)).bfs2024;
  assert.equal(e.csl_type, 'website');
  assert.deepEqual(e.authors, [{ literal: 'Bundesamt für Statistik' }]);
  assert.equal(e.title, 'Ständige Wohnbevölkerung nach Kanton');
  assert.equal(e.url, 'https://www.bfs.admin.ch/bfs/de/home.html');
  assert.equal(e.accessed_at, '2024-11-03');
});

test('BibTeX: Werte in Anfuehrungszeichen und ohne Klammern', () => {
  const e = byKey(parseBibtex(BIBTEX)).weiss2018;
  assert.equal(e.csl_type, 'thesis');
  assert.deepEqual(e.authors, [{ family: 'Weiß', given: 'Katharina' }]);
  assert.equal(e.title, 'Erzählstimmen im Spätwerk');
  assert.equal(e.publisher, 'Universität Zürich');   // school → publisher
  assert.equal(e.year, '2018');                      // year = 2018 ohne Klammern
});

test('BibTeX: fehlende Felder ergeben null, kein Absturz', () => {
  const e = byKey(parseBibtex(BIBTEX)).ohnetitel;
  assert.equal(e.title, null);
  assert.deepEqual(e.authors, []);
  assert.deepEqual(e.editors, []);
  assert.equal(e.year, null);
  assert.ok(e.note);
});

test('BibTeX: techreport → report, institution → publisher, DOI-URL bleibt URL', () => {
  const e = byKey(parseBibtex(BIBTEX)).oecd2021;
  assert.equal(e.csl_type, 'report');
  assert.equal(e.publisher, 'OECD Publishing');
  assert.deepEqual(e.authors, [{ literal: 'OECD' }]);
  assert.equal(e.issue, '2021/4');
  assert.equal(e.url, 'https://doi.org/10.1787/b35a14e5-en');
});

test('BibTeX: BOM und CRLF aendern das Ergebnis nicht', () => {
  const plain = parseBibtex(BIBTEX);
  const crlf = parseBibtex('﻿' + BIBTEX.replace(/\n/g, '\r\n'));
  assert.deepEqual(crlf, plain);
});

test('BibTeX: Runde Klammern als Eintragsbegrenzer', () => {
  const [e] = parseBibtex('@book(paren1, title = {Mit runden Klammern}, year = {2001})');
  assert.equal(e.citekey, 'paren1');
  assert.equal(e.title, 'Mit runden Klammern');
  assert.equal(e.year, '2001');
});

test('BibTeX: nicht-http-URL wird verworfen', () => {
  const [e] = parseBibtex('@misc{x, title = {T}, url = {ftp://example.org/datei}}');
  assert.equal(e.url, null);
});

test('BibTeX: leerer und wirrer Text ergibt keine Eintraege', () => {
  assert.deepEqual(parseBibtex(''), []);
  assert.deepEqual(parseBibtex('nur Prosa, kein Eintrag'), []);
  assert.deepEqual(parseBibtex(null), []);
});

test('BibTeX: unbalancierte Klammer beendet die Datei statt zu haengen', () => {
  const entries = parseBibtex('@book{a, title = {Erster}}\n@book{b, title = {Offen');
  assert.equal(entries.length, 2);
  assert.equal(entries[0].title, 'Erster');
  assert.equal(entries[1].title, 'Offen');
});

// ── RIS ──────────────────────────────────────────────────────────────────────

test('RIS: alle Datensaetze der BOM+CRLF-Datei werden gelesen', () => {
  const entries = parseRis(RIS);
  assert.equal(entries.length, 5);
  assert.deepEqual(entries.map(e => e.csl_type), ['article', 'book', 'chapter', 'website', 'other']);
});

test('RIS: Aufsatz — Fortsetzungszeile, SP/EP, SN als ISSN, Y2 als Abrufdatum', () => {
  const e = parseRis(RIS)[0];
  assert.equal(e.title, 'Narrative Ambiguität in der Gegenwartsprosa: eine korpusgestützte Annäherung');
  assert.deepEqual(e.authors, [
    { family: 'Berger', given: 'David' },
    { family: 'Kübler', given: 'Marie-Louise' },
  ]);
  assert.deepEqual(e.editors, [{ family: 'Hofmann', given: 'Ruth' }]);
  assert.equal(e.container_title, 'Deutsche Vierteljahrsschrift für Literaturwissenschaft');
  assert.equal(e.volume, '97');
  assert.equal(e.issue, '2');
  assert.equal(e.pages, '201-228');
  assert.equal(e.year, '2023');
  assert.equal(e.doi, '10.1007/s41245-023-00188-2');
  assert.equal(e.issn, '0012-0936');
  assert.equal(e.isbn, null);
  assert.equal(e.accessed_at, '2024-11-03');
  assert.equal(e.citekey, 'berger2023');
});

test('RIS: Monographie — BT ist der Titel, SN ist die ISBN', () => {
  const e = parseRis(RIS)[1];
  assert.equal(e.csl_type, 'book');
  assert.equal(e.title, 'Handbuch Erzählanalyse');
  assert.equal(e.container_title, null);
  assert.equal(e.publisher, 'Metzler');
  assert.equal(e.place, 'Stuttgart');
  assert.equal(e.edition, '3');
  assert.equal(e.isbn, '9783476026123');
  assert.equal(e.issn, null);
});

test('RIS: Beitrag — T2 ist der Sammelband, Koerperschaft ohne Komma bleibt literal', () => {
  const e = parseRis(RIS)[2];
  assert.equal(e.csl_type, 'chapter');
  assert.equal(e.title, 'Fokalisierung und Distanz');
  assert.equal(e.container_title, 'Handbuch Erzählanalyse');
  assert.deepEqual(e.authors, [{ literal: 'Bundesamt für Kultur' }]);
  assert.deepEqual(e.editors, [{ family: 'Schulze', given: 'Gerd' }]);
  assert.equal(e.pages, '45-63');
});

test('RIS: ELEC → website, rein numerische ID ist kein Zitierschluessel', () => {
  const e = parseRis(RIS)[3];
  assert.equal(e.csl_type, 'website');
  assert.equal(e.url, 'https://www.example.ch/leitfaden');
  assert.equal(e.accessed_at, '2025-01-17');
  assert.equal(e.citekey, null);
});

test('RIS: Datensatz ohne Titel und Person liefert leere Felder', () => {
  const e = parseRis(RIS)[4];
  assert.equal(e.title, null);
  assert.deepEqual(e.authors, []);
  assert.ok(e.note);
});

test('RIS: fehlendes ER am Dateiende verliert den letzten Datensatz nicht', () => {
  const entries = parseRis('TY  - BOOK\nTI  - Erster\nER  - \nTY  - BOOK\nTI  - Ohne Ende\n');
  assert.equal(entries.length, 2);
  assert.equal(entries[1].title, 'Ohne Ende');
});

test('RIS: LF ohne BOM aendert das Ergebnis nicht', () => {
  const stripped = RIS.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  assert.deepEqual(parseRis(stripped), parseRis(RIS));
});

test('RIS: leerer Text ergibt keine Datensaetze', () => {
  assert.deepEqual(parseRis(''), []);
  assert.deepEqual(parseRis('irgendwas ohne Tags'), []);
});

// ── Dispatcher ───────────────────────────────────────────────────────────────

test('parseBib waehlt nach Format und verwirft Unbekanntes', () => {
  assert.deepEqual(BIB_FORMATS, ['bibtex', 'ris']);
  assert.equal(parseBib('bibtex', BIBTEX).length, 7);
  assert.equal(parseBib('ris', RIS).length, 5);
  assert.deepEqual(parseBib('endnote-xml', BIBTEX), []);
});

// Der Import legt die Entwuerfe ueber db/sources.js#createSource an — dessen
// Normalisierung erwartet genau diese Feldform.
test('Entwurf traegt alle Spalten von sources und nur CSL-Personenformen', () => {
  const expected = [
    'csl_type', 'citekey', 'authors', 'editors', 'title', 'container_title',
    'publisher', 'place', 'year', 'issued_date', 'edition', 'volume', 'issue', 'pages',
    'doi', 'isbn', 'issn', 'url', 'accessed_at', 'note', 'tags',
    'authors_et_al', 'editors_et_al',
  ].sort();
  for (const entry of [...parseBibtex(BIBTEX), ...parseRis(RIS)]) {
    assert.deepEqual(Object.keys(entry).sort(), expected);
    for (const p of [...entry.authors, ...entry.editors]) {
      const keys = Object.keys(p).sort().join(',');
      assert.ok(['family', 'family,given', 'literal'].includes(keys), `Personenform '${keys}'`);
    }
  }
});

// Der Parser laeuft synchron im Request-Handler (POST /sources/import, Deckel
// 2 Mio. Zeichen). Ein quadratischer Pfad dort haelt den ganzen Server an —
// jede dieser Eingaben brauchte vorher Minuten.
test('Laufzeit: pathologische Eingaben in voller Importgroesse bleiben linear', () => {
  const N = 2_000_000;
  const sp = ' '.repeat(N - 100);
  const cases = [
    ['bibtex', `@book{k, author={A${sp}B}, title={T}}`],
    ['bibtex', `@book{k, author={A${' \t'.repeat(N / 2 - 100)}x and B}}`],
    ['ris', `TY  - JOUR\nTI  - A${sp}x\nER  - \n`],
    ['ris', `TY  - JOUR\nTI  - A\n${'x\n'.repeat(N / 2 - 100)}ER  - \n`],
  ];
  for (const [fmt, text] of cases) {
    const t = Date.now();
    parseBib(fmt, text);
    const ms = Date.now() - t;
    assert.ok(ms < 3000, `${fmt} ${text.slice(0, 30).replace(/\s+/g, ' ')}…: ${ms} ms`);
  }
});

test('RIS: viele Fortsetzungszeilen werden mit Leerzeichen an den Wert gehaengt', () => {
  const [r] = parseRis('TY  - JOUR\nTI  -  Ein\n  langer \n\nTitel\nAU  - Muster, Max\nER  - \n');
  assert.equal(r.title, 'Ein langer Titel');
});

test('BibTeX: `"` innerhalb von Klammern ist ein Zeichen, kein Zitat — keine verschluckten Eintraege', () => {
  const r = parseBibtex(`@book{a, author={M"uller, Hans}, title={Eins}}
@book{b, title={12" Record}, author={X, Y}}
@book{c, title="Ein {"} Zeichen", author={Z, W}}
@book{d, title = "Zwei, drei" # { und {vier}}, author={A, B}}`);
  assert.deepEqual(r.map(x => x.title), ['Eins', '12" Record', 'Ein " Zeichen', 'Zwei, drei und vier']);
  assert.equal(r[0].authors[0].family, 'Müller');
  assert.equal(r[0].authors[0].given, 'Hans');
});

test('decodeLatex: babel-Kurzform nur nach einem Buchstaben', () => {
  assert.equal(decodeLatex('Gr"o"se Stra"se'), 'Größe Straße');
  assert.equal(decodeLatex('He said "Over the top"'), 'He said "Over the top"');
});

// ── Datum, Container, Schlagworte, «and others», dotless i ──────────────────

test('RIS: Y2 im ISO-Format behaelt das volle Abrufdatum, auch als Zeitstempel', () => {
  const [a, b, c] = parseRis([
    'TY  - ELEC', 'TI  - A', 'Y2  - 2024-03-12', 'ER  - ',
    'TY  - ELEC', 'TI  - B', 'Y2  - 2024-03-12T10:15:00Z', 'ER  - ',
    'TY  - ELEC', 'TI  - C', 'Y2  - 2024/3/2/', 'ER  - ',
  ].join('\n'));
  assert.equal(a.accessed_at, '2024-03-12');
  assert.equal(b.accessed_at, '2024-03-12');
  assert.equal(c.accessed_at, '2024-03-02');
});

test('RIS: T2 ist bei Website und Sonstigem das uebergeordnete Werk', () => {
  const [w, o, b] = parseRis([
    'TY  - ELEC', 'TI  - Seite', 'T2  - Blog X', 'ER  - ',
    'TY  - GEN', 'TI  - Ding', 'T2  - Sammlung Y', 'ER  - ',
    'TY  - BOOK', 'TI  - Buch', 'T2  - Reihe Z', 'ER  - ',
  ].join('\n'));
  assert.equal(w.container_title, 'Blog X');
  assert.equal(o.container_title, 'Sammlung Y');
  // Beim Buch ist T2 die Reihe — kein uebergeordnetes Werk.
  assert.equal(b.container_title, null);
});

test('Schlagworte: RIS KW und BibTeX keywords werden zu tags', () => {
  const [r] = parseRis('TY  - BOOK\nTI  - T\nKW  - Agil\nKW  - Führung\nER  - ');
  assert.deepEqual(r.tags, ['Agil', 'Führung']);
  const [b] = parseBibtex('@book{k, title={T}, keywords={Agil, F{\\"u}hrung; Scrum}}');
  assert.deepEqual(b.tags, ['Agil', 'Führung', 'Scrum']);
  assert.deepEqual(parseBibtex('@book{k, title={T}}')[0].tags, []);
});

test('BibTeX: «and others» geht nicht still verloren — Flag am Entwurf', () => {
  const [e] = parseBibtex('@book{k, title={T}, author={Meier, Anna and others}, editor={Wolff, Kurt}}');
  assert.deepEqual(e.authors, [{ family: 'Meier', given: 'Anna' }]);
  assert.equal(e.authors_et_al, true);
  assert.equal(e.editors_et_al, false);
  const [r] = parseRis('TY  - BOOK\nTI  - T\nAU  - Meier, Anna\nAU  - et al.\nER  - ');
  assert.equal(r.authors_et_al, true);
});

test('decodeLatex: Akzent auf punktlosem i/j', () => {
  assert.equal(decodeLatex("Mar{\\'\\i}a"), 'María');
  assert.equal(decodeLatex("Mar\\'{\\i}a"), 'María');
  assert.equal(decodeLatex('Ha\\"{\\i}ti'), 'Haïti');
  // Das freistehende \i bleibt das punktlose i.
  assert.equal(decodeLatex('{\\i}'), 'ı');
});

test('decodeLatex: escapte Sonderzeichen ueberleben, auch Klammern, Tilde, Zirkumflex, Backslash', () => {
  assert.equal(decodeLatex('A \\& B 50\\% \\$5 \\#1 a\\_b \\{x\\}'), 'A & B 50% $5 #1 a_b {x}');
  assert.equal(decodeLatex('a\\textasciitilde{}b\\textasciicircum{}c\\textbackslash{}d'), 'a~b^c\\d');
});

test('RIS: Koerperschaft mit Komma in Klammern bleibt literal', () => {
  const [r] = parseRis('TY  - RPRT\nTI  - T\nAU  - {University of California, Berkeley}\nER  - ');
  assert.deepEqual(r.authors, [{ literal: 'University of California, Berkeley' }]);
});

// ── URLs mit Komma und Klammern ──────────────────────────────────────────────

test('URL: Komma und schliessende Klammer gehoeren zur Adresse', () => {
  const wiki = 'https://en.wikipedia.org/wiki/Mercury_(planet)';
  const maps = 'https://www.google.com/maps/@47.3,8.5,12z';
  const [b] = parseBibtex(`@misc{a, title={T}, url={${wiki}}}`);
  assert.equal(b.url, wiki);
  const [r] = parseRis(`TY  - ELEC\nTI  - T\nUR  - ${maps}\nER  - \n`);
  assert.equal(r.url, maps);
});

test('URL: Satzzeichen hinter der Adresse im Fliesstext faellt weg', () => {
  const [b] = parseBibtex('@misc{a, title={T}, howpublished={Online unter https://example.org/x, abgerufen 2020.}}');
  assert.equal(b.url, 'https://example.org/x');
  const [c] = parseBibtex('@misc{a, title={T}, howpublished={(siehe https://example.org/y).}}');
  assert.equal(c.url, 'https://example.org/y');
});

// ── RIS ist Klartext, kein LaTeX ─────────────────────────────────────────────

test('RIS: Klammern, Tilde und Backslash im Text bleiben stehen', () => {
  const [r] = parseRis('TY  - BOOK\nTI  - Faust {I} ~ Teil \\ eins\nKW  - C{++}\nN1  - a ~b\nER  - \n');
  assert.equal(r.title, 'Faust {I} ~ Teil \\ eins');
  assert.deepEqual(r.tags, ['C{++}']);
  assert.equal(r.note, 'a ~b');
});

test('RIS: ISBN und ISSN in zwei SN-Zeilen kommen beide an', () => {
  const [r] = parseRis('TY  - BOOK\nTI  - T\nSN  - 9783150094440\nSN  - 0012-9682\nER  - \n');
  assert.equal(r.isbn, '9783150094440');
  assert.equal(r.issn, '0012-9682');
});

// ── Randfaelle aus Fremd-Exporten ────────────────────────────────────────────

test('BibTeX: unbekanntes Makro bleibt als Text stehen', () => {
  const [e] = parseBibtex('@book{a, title={T}, publisher = unbekannt}');
  assert.equal(e.publisher, 'unbekannt');
});

test('BibTeX: @string-Makros werden aufgeloest, auch mit #-Verkettung', () => {
  const [e] = parseBibtex(`@string{jams = "Journal of the AMS"}
@string{ed = {Second}}
@article{a, title={T}, journal = jams, edition = ed # " edition", year = 2001}`);
  assert.equal(e.container_title, 'Journal of the AMS');
  assert.equal(e.edition, 'Second edition');
  assert.equal(e.year, '2001');
});

test('BibTeX: Eintrag ohne schliessende Klammer verschluckt die folgenden nicht', () => {
  const entries = parseBibtex('@book{a, title={Eins}\n@book{b, title={Zwei}}\n@book{c, title={Drei}}\n');
  assert.deepEqual(entries.map(e => e.title), ['Eins', 'Zwei', 'Drei']);
});

test('RIS: Folgezeile eines verworfenen Doppel-Tags haengt nicht am ersten Wert', () => {
  const [r] = parseRis('TY  - BOOK\nTI  - Erster Titel\nTI  - Zweiter Titel\nFortsetzung zwei\nER  - \n');
  assert.equal(r.title, 'Erster Titel');
});

test('RIS: «EU - Kommission» in einer Folgezeile ist kein Tag', () => {
  const [r] = parseRis('TY  - RPRT\nTI  - Bericht\nAB  - Die Lage in Europa.\nEU - Kommission sagt mehr.\nER  - \n');
  assert.equal(r.note, 'Die Lage in Europa. EU - Kommission sagt mehr.');
});

test('RIS: bekannte Tags mit einem Leerzeichen werden weiter gelesen', () => {
  const [r] = parseRis('TY - BOOK\nTI - Ein Titel\nPY - 2020\nER - \n');
  assert.equal(r.title, 'Ein Titel');
  assert.equal(r.year, '2020');
});

test('RIS: DA mit «other info» hinter dem dritten Schraegstrich', () => {
  const [r] = parseRis('TY  - NEWS\nTI  - T\nDA  - 2020/03/12/Spring\nER  - \n');
  assert.equal(r.issued_date, '2020-03-12');
});

test('Personen: Namenszusatz Jr./Sr./III ist kein Nachname', () => {
  assert.deepEqual(parsePersonName('Martin Luther King Jr.', { natural: true }), { family: 'King', given: 'Martin Luther Jr.' });
  assert.deepEqual(parsePersonName('Henry Ford III', { natural: true }), { family: 'Ford', given: 'Henry III' });
});

test('BibTeX: sich verdoppelnde @string-Kette wirft IMPORT_EXPANSION_TOO_LARGE statt den Speicher zu sprengen', () => {
  let src = '@string{a0 = "xxxxxxxx"}\n';
  for (let i = 1; i <= 28; i++) src += `@string{a${i} = a${i - 1} # a${i - 1}}\n`;
  src += '@book{k, title = a28}\n';
  assert.ok(src.length < 1000);
  assert.throws(() => parseBibtex(src), (e) => e.code === 'IMPORT_EXPANSION_TOO_LARGE');
});

test('BibTeX: viele Felder auf ein grosses Makro sprengen das Gesamtbudget', () => {
  let src = `@string{big = "${'y'.repeat(30_000)}"}\n`;
  for (let i = 0; i < 400; i++) src += `@book{k${i}, title = big, note = big}\n`;
  assert.throws(() => parseBibtex(src), (e) => e.code === 'IMPORT_EXPANSION_TOO_LARGE');
});
