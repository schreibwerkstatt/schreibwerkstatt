// Bibliografische Suche (lib/source-lookup.js#searchWork und ihre reinen
// Bausteine). Getestet wird vor allem das ABLEHNEN: die Suche bekommt keinen
// eindeutigen Schluessel, sondern einen Titel, wie ihn ein Fliesstext nennt
// (Job `source-detect`). Ein danebengegriffener Treffer waere schlimmer als
// keiner — er traegt fremde Metadaten mit dem Anschein von Registerdaten in die
// Bibliothek. Kein Netz: die Mapper und die Annahmeregel sind bewusst von
// `fetch` getrennt.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  titleTokens, titleMatch, acceptMatch, mapOpenLibrarySearchDoc, searchWork,
  createRegisterStatus, REGISTER_TRIP,
} = require('../../lib/source-lookup.js');
const { CSL_TYPES } = require('../../db/sources.js');

// ── Titel-Tokenisierung ──────────────────────────────────────────────────────

test('Tokenisierung wirft Fuellwoerter, Satzzeichen und Diakritika weg', () => {
  assert.deepEqual([...titleTokens('Die Struktur wissenschaftlicher Revolutionen')],
    ['struktur', 'wissenschaftlicher', 'revolutionen']);
  assert.deepEqual([...titleTokens('  ')], []);
});

test('scharfes S zerreisst das Wort nicht', () => {
  // Alte Rechtschreibung im Manuskript, neue im Register (und umgekehrt) —
  // ohne die Ersetzung blieben davon zwei verschiedene Tokens uebrig.
  assert.deepEqual([...titleTokens('Über den Prozeß!')], ['uber', 'prozess']);
  assert.equal(titleMatch('Der Prozeß', 'Der Prozess').sim, 1);
});

test('Untertitel kippt die Aehnlichkeit nicht', () => {
  const { sim, shared } = titleMatch(
    'Die Struktur wissenschaftlicher Revolutionen',
    'Die Struktur wissenschaftlicher Revolutionen. Mit einem Postskriptum von 1969',
  );
  assert.equal(shared, 3);
  assert.equal(sim, 1);   // alle Tokens des kuerzeren stecken im laengeren
});

test('ein gemeinsames Wort ist keine Uebereinstimmung', () => {
  const { sim, shared } = titleMatch('Faust', 'Faust und die Welt');
  assert.equal(sim, 1);      // Containment allein wuerde das durchwinken …
  assert.equal(shared, 1);   // … deshalb zaehlt acceptMatch die Tokens mit
});

// ── Annahmeregel ─────────────────────────────────────────────────────────────

const KUHN = { title: 'Die Struktur wissenschaftlicher Revolutionen', authors: ['Thomas Kuhn'], year: '1962' };

test('Treffer mit Autor und passendem Jahr wird angenommen', () => {
  const v = acceptMatch(KUHN, {
    title: 'Die Struktur wissenschaftlicher Revolutionen',
    authors: [{ family: 'Kuhn', given: 'Thomas S.' }],
    year: '1962',
  });
  assert.equal(v.ok, true);
  assert.equal(v.authorHit, true);
});

test('Auflage zwei Jahre spaeter zaehlt noch als dasselbe Werk', () => {
  const v = acceptMatch(KUHN, {
    title: 'Die Struktur wissenschaftlicher Revolutionen',
    authors: [{ family: 'Kuhn' }], year: '1964',
  });
  assert.equal(v.ok, true);
});

test('anderes Jahrzehnt ist ein anderes Werk', () => {
  const v = acceptMatch(KUHN, {
    title: 'Die Struktur wissenschaftlicher Revolutionen',
    authors: [{ family: 'Kuhn' }], year: '1995',
  });
  assert.equal(v.ok, false);
});

test('Ein-Wort-Titel traegt die Entscheidung nicht allein', () => {
  // „Faust" steckt vollstaendig in „Faust und die Welt" — ohne uebereinstimmenden
  // Nachnamen ist das trotzdem kein Treffer.
  const gesucht = { title: 'Faust', authors: ['Johann Wolfgang von Goethe'] };
  assert.equal(acceptMatch(gesucht, { title: 'Faust und die Welt', authors: [{ family: 'Schmidt' }] }).ok, false);
  assert.equal(acceptMatch(gesucht, { title: 'Faust und die Welt', authors: [] }).ok, false);
});

test('kurzer Titel mit Autoren-Treffer wird angenommen', () => {
  // Der haeufigste echte Fall: das Register haengt einen Untertitel an.
  const v = acceptMatch(
    { title: 'Der Prozess', authors: ['Franz Kafka'], year: '1925' },
    { title: 'Der Prozess: Roman', authors: [{ family: 'Kafka', given: 'Franz' }], year: '1925' },
  );
  assert.equal(v.ok, true);
});

test('ohne Autoren-Treffer muss der Titel praktisch stehen', () => {
  // Zwei von drei Tokens (sim 0.67) — reicht mit Autor, nicht ohne.
  const teil = { title: 'Struktur wissenschaftlicher Umbrueche', authors: [] };
  const hit = { title: 'Struktur wissenschaftlicher Revolutionen', authors: [{ family: 'Kuhn' }] };
  assert.equal(acceptMatch(teil, hit).ok, false);
  assert.equal(acceptMatch({ ...teil, authors: ['Thomas Kuhn'] }, hit).ok, true);
});

test('beide Seiten nennen Autoren, keiner passt → abgelehnt, auch bei gleichem Titel', () => {
  // Gleichlautende Titel verschiedener Autoren sind der Normalfall („Einfuehrung
  // in die Soziologie"); die Fast-Deckung ersetzt nur einen FEHLENDEN Autor.
  const v = acceptMatch(
    { title: 'Einfuehrung in die Soziologie', authors: ['Norbert Elias'] },
    { title: 'Einfuehrung in die Soziologie', authors: [{ family: 'Adorno', given: 'Theodor W.' }] },
  );
  assert.equal(v.ok, false);
  // Ohne Autor im Text traegt die Fast-Deckung weiter.
  assert.equal(acceptMatch(
    { title: 'Einfuehrung in die Soziologie', authors: [] },
    { title: 'Einfuehrung in die Soziologie', authors: [{ family: 'Adorno' }] },
  ).ok, true);
});

test('fehlendes Jahr auf einer Seite blockiert nicht', () => {
  assert.equal(acceptMatch({ ...KUHN, year: null }, {
    title: 'Die Struktur wissenschaftlicher Revolutionen',
    authors: [{ family: 'Kuhn' }], year: '1962',
  }).ok, true);
});

// ── OpenLibrary-Suchtreffer ──────────────────────────────────────────────────

test('search.json-Doc wird zum Entwurf, Untertitel angehaengt', () => {
  const d = mapOpenLibrarySearchDoc({
    title: 'Der Prozess', subtitle: 'Roman',
    author_name: ['Franz Kafka'], first_publish_year: 1925,
    publisher: ['Verlag Die Schmiede'], place: ['Berlin'], isbn: ['9783150094440'],
  });
  assert.equal(d.title, 'Der Prozess: Roman');
  assert.deepEqual(d.authors, [{ family: 'Kafka', given: 'Franz' }]);
  assert.equal(d.year, '1925');
  assert.ok(CSL_TYPES.includes(d.csl_type));
});

test('search.json-Doc traegt keine Ausgaben-Daten (ISBN, Verlag, Ort)', () => {
  // `isbn`/`publisher`/`place` sind in search.json Listen ueber ALLE Ausgaben,
  // das Jahr ist die Erstausgabe — zusammengesetzt ergaebe das eine Ausgabe,
  // die es nie gab, mit dem Anschein von Registerdaten.
  const d = mapOpenLibrarySearchDoc({
    title: 'Faust', author_name: ['Johann Wolfgang von Goethe'], first_publish_year: 1808,
    publisher: ['Reclam', 'Insel'], place: ['Stuttgart', 'Leipzig'], isbn: ['9783150000014', '3458'],
  });
  assert.equal(d.year, '1808');
  assert.equal(d.isbn, null);
  assert.equal(d.publisher, null);
  assert.equal(d.place, null);
});

test('Koerperschaft als OpenLibrary-Autor bleibt literal', () => {
  const d = mapOpenLibrarySearchDoc({ title: 'Statistisches Jahrbuch', author_name: ['Bundesamt für Statistik'] });
  assert.deepEqual(d.authors, [{ literal: 'Bundesamt für Statistik' }]);
});

test('Doc ohne Titel und Person ist kein Entwurf', () => {
  assert.equal(mapOpenLibrarySearchDoc({ first_publish_year: 1925 }), null);
  assert.equal(mapOpenLibrarySearchDoc(null), null);
});

// ── searchWork ───────────────────────────────────────────────────────────────

function withFetch(impl, fn) {
  const orig = globalThis.fetch;
  globalThis.fetch = impl;
  return Promise.resolve().then(fn).finally(() => { globalThis.fetch = orig; });
}

const json = (body) => new Response(JSON.stringify(body), {
  status: 200, headers: { 'Content-Type': 'application/json' },
});

test('ohne Titel wird gar nicht erst gefragt', async () => {
  let calls = 0;
  await withFetch(async () => { calls++; return json({}); }, async () => {
    assert.equal(await searchWork({ title: '', authors: ['Kafka'], csl_type: 'book' }), null);
  });
  assert.equal(calls, 0);
});

test('Buch fragt zuerst OpenLibrary und liefert den bestaetigten Entwurf', async () => {
  const urls = [];
  const hit = await withFetch(async (url) => {
    urls.push(String(url));
    return json({ docs: [{ title: 'Der Prozess', author_name: ['Franz Kafka'], first_publish_year: 1925 }] });
  }, () => searchWork({ title: 'Der Prozess', authors: ['Franz Kafka'], year: '1925', csl_type: 'book' }));

  assert.equal(urls.length, 1);                       // Treffer → kein zweites Register
  assert.match(urls[0], /^https:\/\/openlibrary\.org\/search\.json\?/);
  assert.equal(hit.register, 'openlibrary');
  assert.equal(hit.draft.title, 'Der Prozess');
  assert.equal(hit.authorHit, true);
});

test('kein brauchbarer Treffer → beide Register befragt, dann null', async () => {
  const urls = [];
  const hit = await withFetch(async (url) => {
    urls.push(String(url));
    // Beide Register antworten mit einem Werk, das nicht passt.
    return json({
      docs: [{ title: 'Ganz anderes Buch', author_name: ['Jemand Anders'] }],
      message: { items: [{ title: ['Ganz anderes Buch'], author: [{ family: 'Anders' }], type: 'book' }] },
    });
  }, () => searchWork({ title: 'Der Prozess', authors: ['Franz Kafka'], csl_type: 'book' }));

  assert.equal(hit, null);
  assert.equal(urls.length, 2);
  assert.match(urls[1], /^https:\/\/api\.crossref\.org\/works\?/);
});

test('ausgefallenes Register reisst das andere nicht mit', async () => {
  const hit = await withFetch(async (url) => {
    if (String(url).includes('openlibrary')) throw new Error('Netz weg');
    return json({ message: { items: [{
      title: ['Die Struktur wissenschaftlicher Revolutionen'],
      author: [{ family: 'Kuhn', given: 'Thomas S.' }],
      issued: { 'date-parts': [[1962]] },
      type: 'book',
      DOI: '10.7208/chicago/9780226458144.001.0001',
    }] } });
  }, () => searchWork(KUHN));

  assert.equal(hit.register, 'crossref');
  assert.equal(hit.draft.doi, '10.7208/chicago/9780226458144.001.0001');
});

test('Abbruch des Aufrufers reisst die Suche ab, statt als Ausfall weiterzulaufen', async () => {
  const ctrl = new AbortController();
  ctrl.abort();
  let seen = null;
  await withFetch(async (_url, init) => {
    seen = init?.signal;
    if (init?.signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    return json({ docs: [] });
  }, async () => {
    await assert.rejects(searchWork(KUHN, { signal: ctrl.signal }), { name: 'AbortError' });
  });
  assert.ok(seen, 'signal erreicht fetch');
});

test('ohne Autoren-Treffer: ein laengerer Registertitel ist ein anderes Werk', () => {
  // Containment allein (sim 1) wuerde «Krieg und Frieden» in einer Ukraine-
  // Analyse wiederfinden — ohne Autor im Text muss der Titel beidseitig stehen.
  const krieg = { title: 'Krieg und Frieden' };
  assert.equal(acceptMatch(krieg, {
    title: 'Krieg und Frieden in der Ukraine: Eine Analyse',
    authors: [{ family: 'Müller' }], year: '2023',
  }).ok, false);
  assert.equal(acceptMatch({ title: 'Silent Spring' }, {
    title: 'Silent Spring Revisited', authors: [{ family: 'Conway' }],
  }).ok, false);
});

test('ohne Autoren-Treffer: nur ein angehaengter Untertitel kippt den Treffer nicht', () => {
  assert.equal(acceptMatch(
    { title: 'Die Struktur wissenschaftlicher Revolutionen', authors: [] },
    { title: 'Die Struktur wissenschaftlicher Revolutionen: Mit einem Postskriptum', authors: [{ family: 'Kuhn' }] },
  ).ok, true);
});

test('Nachnamen-Vergleich: Strauß und Strauss sind dieselbe Person', () => {
  const v = acceptMatch(
    { title: 'Leben und Werk eines Komponisten', authors: ['Richard Strauß'] },
    { title: 'Leben und Werk eines Komponisten', authors: [{ family: 'Strauss', given: 'Richard' }] },
  );
  assert.equal(v.authorHit, true);
  assert.equal(v.ok, true);
});

test('Nachnamen-Vergleich: «Jr.» im Klarnamen ist kein Nachname', () => {
  const v = acceptMatch(
    { title: 'Why We Can\'t Wait', authors: ['Martin Luther King Jr.'] },
    { title: 'Why We Can\'t Wait', authors: [{ family: 'King', given: 'Martin Luther' }] },
  );
  assert.equal(v.authorHit, true);
});

test('Stoppwort «für» zaehlt nicht als Titel-Token', () => {
  assert.deepEqual([...titleTokens('Handbuch für Soziologie')], ['handbuch', 'soziologie']);
});

// ── Register-Ausfall: zaehlen und abschalten ─────────────────────────────────

test('Register-Ausfall wird gezaehlt, statt wie «kein Treffer» auszusehen', async () => {
  const status = createRegisterStatus();
  const hit = await withFetch(async () => { throw new Error('Netz weg'); },
    () => searchWork(KUHN, { status }));
  assert.equal(hit, null);
  assert.equal(status.failed, 2);           // beide Register befragt, beide ausgefallen
  assert.equal(status.unavailable, false);  // ein Kandidat reisst den Schalter noch nicht
});

test('Schutzschalter: ein Register, das REGISTER_TRIP-mal in Folge scheitert, wird uebersprungen', async () => {
  const status = createRegisterStatus();
  const urls = [];
  await withFetch(async (url) => {
    urls.push(String(url));
    if (String(url).includes('crossref')) throw new Error('Timeout');
    return json({ docs: [] });
  }, async () => {
    for (let i = 0; i < REGISTER_TRIP + 2; i++) await searchWork(KUHN, { status });
  });
  const crossrefCalls = urls.filter(u => u.includes('crossref')).length;
  assert.equal(crossrefCalls, REGISTER_TRIP, 'nach dem Schalter kein Crossref-Request mehr');
  assert.equal(urls.filter(u => u.includes('openlibrary')).length, REGISTER_TRIP + 2);
  assert.equal(status.unavailable, true);
  assert.deepEqual(status.down, ['crossref']);
  assert.equal(status.failed, REGISTER_TRIP);
});

test('Schutzschalter: ein Erfolg setzt die Folge zurueck', async () => {
  const status = createRegisterStatus();
  let n = 0;
  await withFetch(async (url) => {
    if (String(url).includes('crossref')) {
      n++;
      if (n % REGISTER_TRIP === 0) return json({ message: { items: [] } });
      throw new Error('wackelt');
    }
    return json({ docs: [] });
  }, async () => {
    for (let i = 0; i < REGISTER_TRIP * 2; i++) await searchWork(KUHN, { status });
  });
  assert.equal(status.unavailable, false);
});
