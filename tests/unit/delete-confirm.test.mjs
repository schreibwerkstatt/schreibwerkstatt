// Lösch-Rückfrage mit Leser-Links (public/js/app/app-view/delete-confirm.js):
// nennt Links + Kommentare, unterscheidet Abschnitt (kommt zurück) und Kapitel
// (endgültig) und fragt auch dann, wenn die Zahlen nicht zu holen sind.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deleteConfirmMethods } from '../../public/js/app/app-view/delete-confirm.js';

const de = JSON.parse(readFileSync(new URL('../../public/js/i18n/de.json', import.meta.url), 'utf8'));
const fill = (s, p = {}) => s.replace(/\{(\w+)\}/g, (m, k) => (k in p ? p[k] : m));

function root(usage) {
  const seen = { urls: [], message: null };
  globalThis.fetch = async (url) => {
    seen.urls.push(String(url));
    const kind = new URL(url, 'http://x').searchParams.get('kind');
    const u = typeof usage === 'function' ? usage(kind) : usage;
    if (!u) return new Response('{}', { status: 500 });
    return new Response(JSON.stringify(u), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  return {
    seen,
    ...deleteConfirmMethods,
    t: (k, p) => fill(de[k] ?? k, p),
    tn: (k, n) => fill(de[n === 1 ? k + 'One' : k] ?? k, { n }),
    appConfirm: async ({ message }) => { seen.message = message; return true; },
  };
}

test('Abschnitt mit Leser-Link: Zahl und «kommt zurück»', async () => {
  const r = root({ links: 1, comments: 3 });
  assert.equal(await r.confirmDeletePage('Ankunft', 12), true);
  assert.deepEqual(r.seen.urls, ['/share/api/usage?kind=page&id=12']);
  assert.match(r.seen.message, /Ankunft/);
  assert.match(r.seen.message, /1 Link für Leser mit 3 Kommentaren/);
  assert.match(r.seen.message, /kommt beides zurück/);
});

test('ohne Link und bei Fehler bleibt die normale Rückfrage', async () => {
  for (const usage of [{ links: 0, comments: 0 }, null]) {
    const r = root(usage);
    await r.confirmDeletePage('Ankunft', 12);
    assert.equal(r.seen.message, fill(de['bookOrganizer.confirmDeletePage'], { name: 'Ankunft' }));
  }
});

test('Kapitel mit einem Abschnitt: beide Ziele, Kapitel-Link ist endgültig weg', async () => {
  const r = root((kind) => (kind === 'chapter' ? { links: 1, comments: 1 } : { links: 0, comments: 0 }));
  await r.confirmDeleteSingleChapter('Eins', { chapterId: 5, pageId: 12 });
  assert.equal(r.seen.urls.length, 2);
  assert.match(r.seen.message, /1 Link für Leser mit 1 Kommentar\. Beides ist mit dem Kapitel endgültig weg/);
});

test('temporärer Abschnitt (offline angelegt) fragt den Server nicht', async () => {
  const r = root({ links: 1, comments: 1 });
  await r.confirmDeletePage('Neu', 'tmp-1');
  assert.deepEqual(r.seen.urls, []);
});
