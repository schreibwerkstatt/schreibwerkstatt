// Verzeichnis-Export (public/js/sources/export.js): Lesefassungen im Stil,
// Linksammlung ohne Adresslose, und der Rundlauf der Austauschformate durch
// den eigenen Import (lib/bib-parse.js) — ein Export, den der Import nicht
// wieder auf dieselbe Quelle abbildet, waere fuer den Austausch wertlos.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { exportSources, exportFileMeta, EXPORT_FORMATS } from '../../public/js/sources/export.js';

const require = createRequire(import.meta.url);
const { parseBib } = require('../../lib/bib-parse.js');

const SOURCES = [
  {
    id: 1, csl_type: 'book', title: 'The Scrum Guide', year: '2020', url: 'https://scrumguides.org',
    authors: [{ family: 'Schwaber', given: 'Ken' }, { family: 'Sutherland', given: 'Jeff' }],
    publisher: 'Scrum.org', tags: ['ZHAW', 'CAS AITPM'],
  },
  {
    id: 2, csl_type: 'article', title: 'Agile Führung', year: '2021', doi: '10.1000/xyz',
    authors: [{ family: 'Müller', given: 'Anna' }], container_title: 'HBR',
    volume: '3', issue: '2', pages: '44-46', tags: [],
  },
  {
    id: 3, csl_type: 'report', title: 'IT-Report <2022>', year: '2022',
    authors: [{ literal: 'Bundesamt für Statistik' }], publisher: 'BFS', place: 'Neuchâtel',
  },
];

test('Liste: alphabetisch im Stil, HTML mit Kursiv, Links und escapetem Feldtext', () => {
  const r = exportSources(SOURCES, { format: 'list', style: 'apa7', lang: 'de' });
  assert.equal(r.count, 3);
  const lines = r.text.split('\n');
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^Bundesamt für Statistik/);
  assert.match(lines[2], /^Schwaber, K\., & Sutherland, J\. \(2020\)/);
  assert.match(r.html, /^<ul><li>/);
  assert.match(r.html, /<em>The Scrum Guide<\/em>/);
  assert.match(r.html, /<a href="https:\/\/doi\.org\/10\.1000\/xyz">/);
  assert.ok(r.html.includes('IT-Report &lt;2022&gt;'), 'Feldtext wird escapet');
  assert.ok(!r.html.includes('<2022>'));
});

test('Liste im numerischen Stil: nummeriert und als <ol>', () => {
  const r = exportSources(SOURCES, { format: 'list', style: 'numeric' });
  assert.match(r.text.split('\n')[0], /^\[1\] /);
  assert.match(r.html, /^<ol>/);
});

test('Markdown: Aufzaehlung, Kursiv als *…*, Adressen als Autolink', () => {
  const r = exportSources(SOURCES, { format: 'markdown' });
  const lines = r.text.split('\n');
  assert.ok(lines.every(l => l.startsWith('- ')));
  assert.ok(r.text.includes('*The Scrum Guide*'));
  assert.ok(r.text.includes('<https://scrumguides.org>'));
});

test('Linksammlung: nur Quellen mit DOI/URL, DOI vor URL, Rest als skipped', () => {
  const r = exportSources(SOURCES, { format: 'links' });
  assert.equal(r.count, 2);
  assert.equal(r.skipped, 1);
  assert.ok(r.text.includes('- Agile Führung (Müller, 2021): https://doi.org/10.1000/xyz'));
  assert.match(r.html, /<a href="https:\/\/scrumguides\.org">The Scrum Guide<\/a>/);
});

test('DOI und abweichende URL: Lesefassungen tragen beide Adressen, gleiche URL nur einmal', () => {
  const both = { ...SOURCES[1], url: 'https://hbr.org/agile' };
  const list = exportSources([both], { format: 'list', style: 'apa7' });
  assert.ok(list.text.endsWith('https://doi.org/10.1000/xyz https://hbr.org/agile'));
  assert.match(list.html, /<a href="https:\/\/hbr\.org\/agile">/);
  const md = exportSources([both], { format: 'markdown' });
  assert.ok(md.text.includes('<https://doi.org/10.1000/xyz> <https://hbr.org/agile>'));
  const links = exportSources([both], { format: 'links' });
  assert.ok(links.text.endsWith(': https://doi.org/10.1000/xyz · https://hbr.org/agile'));
  assert.match(links.html, / · <a href="https:\/\/hbr\.org\/agile">https:\/\/hbr\.org\/agile<\/a>/);
  const same = { ...SOURCES[1], url: 'https://doi.org/10.1000/xyz' };
  const once = exportSources([same], { format: 'list' }).text;
  assert.equal(once.split('https://doi.org/10.1000/xyz').length, 2, 'identische Adresse nicht doppelt');
});

test('BibTeX-Rundlauf durch den Import: Felder, Personen, Gattung, eindeutige Schluessel', () => {
  const twin = { ...SOURCES[1], id: 4, title: 'Agile Führung II' };   // gleicher Autor + Jahr
  const r = exportSources([...SOURCES, twin], { format: 'bibtex' });
  assert.ok(r.text.includes('keywords = {ZHAW, CAS AITPM}'));
  const back = parseBib('bibtex', r.text);
  assert.equal(back.length, 4);
  const keys = back.map(b => b.citekey);
  assert.equal(new Set(keys).size, 4, 'Schluessel innerhalb der Datei eindeutig');

  const scrum = back.find(b => b.title === 'The Scrum Guide');
  assert.equal(scrum.csl_type, 'book');
  assert.deepEqual(scrum.authors, [{ family: 'Schwaber', given: 'Ken' }, { family: 'Sutherland', given: 'Jeff' }]);
  assert.equal(scrum.url, 'https://scrumguides.org');
  const art = back.find(b => b.title === 'Agile Führung');
  assert.equal(art.csl_type, 'article');
  assert.equal(art.container_title, 'HBR');
  assert.equal(art.doi, '10.1000/xyz');
  const bfs = back.find(b => b.csl_type === 'report');
  assert.deepEqual(bfs.authors, [{ literal: 'Bundesamt für Statistik' }]);
  assert.equal(bfs.place, 'Neuchâtel');
});

test('RIS-Rundlauf durch den Import', () => {
  const r = exportSources(SOURCES, { format: 'ris' });
  assert.ok(r.text.includes('KW  - ZHAW'));
  const back = parseBib('ris', r.text);
  assert.equal(back.length, 3);
  const art = back.find(b => b.csl_type === 'article');
  assert.equal(art.container_title, 'HBR');
  assert.equal(art.pages, '44-46');
  assert.equal(art.volume, '3');
  const scrum = back.find(b => b.title === 'The Scrum Guide');
  assert.equal(scrum.publisher, 'Scrum.org');
});

test('CSL-JSON: gueltiges JSON, CSL-Typen, Jahr als date-parts, Schlagworte als keyword', () => {
  const items = JSON.parse(exportSources(SOURCES, { format: 'csl-json' }).text);
  const art = items.find(i => i.title === 'Agile Führung');
  assert.equal(art.type, 'article-journal');
  assert.deepEqual(art.issued, { 'date-parts': [[2021]] });
  assert.equal(items.find(i => i.title === 'The Scrum Guide').keyword, 'ZHAW, CAS AITPM');
});

test('Leere Auswahl liefert leeren Text, jedes Format hat Datei-Metadaten', () => {
  for (const format of EXPORT_FORMATS) {
    const r = exportSources([], { format });
    assert.equal(r.count, 0);
    assert.ok(exportFileMeta(format).ext, format);
  }
});

// Zeitungsartikel mit Datum: Gattung UND Tagesdatum muessen jeden Rundlauf
// ueberleben — sonst wird aus dem Artikel nach einem Austausch ein Fachaufsatz
// mit Jahreszahl, und das Datum im Verzeichnis ist weg.
const NEWS = {
  id: 9, csl_type: 'newspaper', title: 'Die Stadt wächst', year: '2024', issued_date: '2024-03-12',
  authors: [{ family: 'Meier', given: 'Anna' }], container_title: 'Neue Zürcher Zeitung', pages: '5',
  url: 'https://www.nzz.ch/stadt', tags: [],
};

test('Zeitungsartikel: BibTeX- und RIS-Rundlauf behalten Gattung und Datum', () => {
  for (const format of ['bibtex', 'ris']) {
    const text = exportSources([NEWS, SOURCES[1]], { format }).text;
    const back = parseBib(format, text);
    const n = back.find(b => b.title === 'Die Stadt wächst');
    assert.equal(n.csl_type, 'newspaper', format);
    assert.equal(n.issued_date, '2024-03-12', format);
    assert.equal(n.year, '2024', format);
    assert.equal(n.container_title, 'Neue Zürcher Zeitung', format);
    // Der Fachaufsatz daneben bekommt kein Datum angedichtet.
    assert.equal(back.find(b => b.title === 'Agile Führung').issued_date, null, format);
  }
});

test('Zeitungsartikel: CSL-JSON article-newspaper mit vollem Datum', () => {
  const [item] = JSON.parse(exportSources([NEWS], { format: 'csl-json' }).text);
  assert.equal(item.type, 'article-newspaper');
  assert.deepEqual(item.issued, { 'date-parts': [[2024, 3, 12]] });
});

// ── Austausch: LaTeX-Sonderzeichen, Namensformen, Koerperschaften ────────────

const TRICKY = {
  id: 20, csl_type: 'book', title: 'R&D: 50% mehr #Ertrag für $5 mit a_b {x} ~ ^ \\ Ende',
  year: '2020', publisher: 'Müller & Söhne',
  authors: [
    { family: 'De la Cruz' },
    { family: 'van Beethoven', given: 'Ludwig' },
    { literal: 'University of California, Berkeley' },
    { literal: 'Meier and Sons' },
  ],
  tags: ['F&E', 'Zukunft'],
};

test('BibTeX: LaTeX-Sonderzeichen escapt, Rundlauf ergibt denselben Text', () => {
  const text = exportSources([TRICKY], { format: 'bibtex' }).text;
  assert.match(text, /title = \{R\\&D: 50\\% mehr \\#Ertrag für \\\$5 mit a\\_b \\\{x\\\} \\textasciitilde\{\} \\textasciicircum\{\} \\textbackslash\{\} Ende\}/);
  assert.match(text, /publisher = \{Müller \\& Söhne\}/);
  const [back] = parseBib('bibtex', text);
  assert.equal(back.title, TRICKY.title);
  assert.equal(back.publisher, TRICKY.publisher);
  assert.deepEqual(back.tags, ['F&E', 'Zukunft']);
});

test('BibTeX: Namen ohne Vornamen und Koerperschaften werden nicht zerteilt', () => {
  const text = exportSources([TRICKY], { format: 'bibtex' }).text;
  assert.match(text, /author = \{\{De la Cruz\} and van Beethoven, Ludwig and \{University of California, Berkeley\} and \{Meier and Sons\}\}/);
  const [back] = parseBib('bibtex', text);
  assert.deepEqual(back.authors.map(p => p.family || p.literal), [
    'De la Cruz', 'van Beethoven', 'University of California, Berkeley', 'Meier and Sons',
  ]);
  assert.equal(back.authors[1].given, 'Ludwig');
});

test('RIS: Koerperschaft mit Komma reist in Klammern und bleibt literal', () => {
  const text = exportSources([TRICKY], { format: 'ris' }).text;
  assert.ok(text.includes('AU  - {University of California, Berkeley}'));
  // Ohne Komma bleibt die Zotero-Form (Einfeldname ohne Klammern).
  assert.ok(text.includes('AU  - Meier and Sons'));
  const [back] = parseBib('ris', text);
  assert.deepEqual(back.authors[2], { literal: 'University of California, Berkeley' });
  assert.deepEqual(back.authors[1], { family: 'van Beethoven', given: 'Ludwig' });
  assert.deepEqual(back.tags, ['F&E', 'Zukunft']);
});

test('Linksammlung: nur http(s)-Adressen werden zum Link', () => {
  const list = [
    { id: 30, csl_type: 'website', title: 'Sicher', year: '2020', url: 'https://ok.example' },
    { id: 31, csl_type: 'website', title: 'Boese', year: '2020', url: 'javascript:alert(1)' },
    { id: 32, csl_type: 'website', title: 'Ohne Schema', year: '2020', doi: '10.1/x', url: 'www.example.org' },
  ];
  const r = exportSources(list, { format: 'links' });
  assert.match(r.html, /<a href="https:\/\/ok\.example">Sicher<\/a>/);
  assert.equal(r.html.includes('href="javascript:'), false);
  assert.match(r.html, /<li>Boese \(2020\): javascript:alert\(1\)<\/li>/);
  // Die zweite Adresse ohne Schema steht als Text, nicht als Link.
  assert.equal(r.html.includes('href="www.example.org"'), false);
  assert.match(r.html, /· www\.example\.org/);
});

test('BibTeX: «and others» reist mit und kommt im Import als authors_et_al zurueck', () => {
  const s = {
    id: 9, csl_type: 'book', title: 'Viele', year: '2020',
    authors: [{ family: 'Kafka', given: 'Franz' }], authors_et_al: true,
    editors: [{ family: 'Wolff', given: 'Kurt' }], editors_et_al: true,
  };
  const r = exportSources([s], { format: 'bibtex' });
  assert.ok(r.text.includes('author = {Kafka, Franz and others}'), r.text);
  assert.ok(r.text.includes('editor = {Wolff, Kurt and others}'), r.text);
  const [back] = parseBib('bibtex', r.text);
  assert.equal(back.authors_et_al, true);
  assert.equal(back.editors_et_al, true);
  assert.deepEqual(back.authors, [{ family: 'Kafka', given: 'Franz' }]);
  // RIS kennt kein «und andere»: nur die genannten Personen, kein Platzhalter-AU.
  const ris = exportSources([s], { format: 'ris' }).text;
  assert.equal((ris.match(/^AU {2}- /gm) || []).length, 1, ris);
});

test('RIS-Rundlauf: ISBN und ISSN gehen beide mit', () => {
  const src = [{ id: 9, csl_type: 'book', title: 'Reihenband', year: '2020', isbn: '9783150094440', issn: '0012-9682' }];
  const [back] = parseBib('ris', exportSources(src, { format: 'ris' }).text);
  assert.equal(back.isbn, '9783150094440');
  assert.equal(back.issn, '0012-9682');
});
