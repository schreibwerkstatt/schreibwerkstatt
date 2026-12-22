// Bild-Vorabruf des PDF-Exports (lib/pdf-render/images.js#startImagePrefetch):
// alle <img src> des Buchs werden vor dem Satz mit begrenzter Parallelität in
// den Bild-Cache geholt, der Body wartet nur noch auf das jeweilige Bild. Ein
// Abbruch greift sofort, auch mitten in einem Remote-Abruf. SVG wird mit der
// Dichte der Zielauflösung gerastert, nicht in seiner Pixelgrösse.
//
// Lauf: `node --test tests/unit/pdf-image-prefetch.test.mjs`

import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.SSRF_SKIP_DNS_CHECK = '1';

const sharp = (await import('sharp')).default;
const { _fetchImage, _normalize, startImagePrefetch, collectImageSrcs } = await import('../../lib/pdf-render/images.js');

const PNG = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#336699' } }).png().toBuffer();
const realFetch = globalThis.fetch;

function okResponse(buf) {
  return {
    ok: true, status: 200,
    headers: { get: () => null },
    arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
  };
}

const blocksWith = (srcs) => [{ items: srcs.map(s => ({ html: `<p>x</p><p><img src="${s}" alt=""></p>` })) }];

test('collectImageSrcs: nur Remote- und Manuskript-Bilder, in Dokumentreihenfolge, ohne Dubletten', () => {
  const blocks = [
    { items: [{ html: '<p><img src="https://a.example.test/1.png"></p><img src=\'/content/page-image/7\'>' }] },
    { items: [{ html: '<img src="data:image/png;base64,AAAA"><img src="https://a.example.test/1.png"><img alt="x" src="https://a.example.test/q?a=1&amp;b=2">' }] },
  ];
  assert.deepEqual(collectImageSrcs(blocks), [
    'https://a.example.test/1.png',
    '/content/page-image/7',
    'https://a.example.test/q?a=1&b=2',
  ]);
});

test('Vorabruf: höchstens 4 gleichzeitig, Body-Abruf danach aus dem Cache', async () => {
  let active = 0, peak = 0, calls = 0;
  globalThis.fetch = async () => {
    calls++; active++; peak = Math.max(peak, active);
    await new Promise(r => setTimeout(r, 15));
    active--;
    return okResponse(PNG);
  };
  try {
    const srcs = Array.from({ length: 10 }, (_, i) => `https://img.example.test/${i}.png`);
    const cache = new Map();
    const pf = startImagePrefetch(blocksWith(srcs), cache, {}, null);
    await pf.done;
    assert.equal(calls, 10);
    assert.ok(peak <= 4 && peak >= 2, `Parallelität ${peak}`);
    const img = await _fetchImage(srcs[3], cache, { signal: pf.signal });
    assert.ok(img && img.buffer);
    assert.equal(calls, 10, 'kein zweiter Abruf');
    pf.stop();
  } finally { globalThis.fetch = realFetch; }
});

test('Body wartet auf den laufenden Vorabruf statt doppelt zu holen', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; await new Promise(r => setTimeout(r, 20)); return okResponse(PNG); };
  try {
    const cache = new Map();
    const pf = startImagePrefetch(blocksWith(['https://img.example.test/a.png']), cache, {}, null);
    const img = await _fetchImage('https://img.example.test/a.png', cache, { signal: pf.signal });
    assert.ok(img && img.buffer);
    assert.equal(calls, 1);
    pf.stop();
  } finally { globalThis.fetch = realFetch; }
});

test('Abbruch: laufender Remote-Abruf endet sofort mit AbortError, nichts wird als fehlend gecacht', async () => {
  globalThis.fetch = (url, opts) => new Promise((_, reject) => {
    opts.signal.addEventListener('abort', () => reject(opts.signal.reason), { once: true });
  });
  try {
    const ac = new AbortController();
    const cache = new Map();
    const pf = startImagePrefetch(blocksWith(['https://slow.example.test/a.png']), cache, {}, ac.signal);
    const p = _fetchImage('https://slow.example.test/a.png', cache, { signal: pf.signal });
    const t0 = Date.now();
    setTimeout(() => ac.abort(), 10);
    await assert.rejects(p, (e) => e.name === 'AbortError');
    assert.ok(Date.now() - t0 < 1000, 'sofort, nicht erst nach dem Timeout');
    assert.equal(cache.has('https://slow.example.test/a.png'), false);
    await pf.done;
    pf.stop();
  } finally { globalThis.fetch = realFetch; }
});

test('SVG wird mit der Dichte der Zielauflösung gerastert', async () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"><rect width="100" height="50" fill="#123456"/></svg>');
  const out = await _normalize(svg, { maxWidthPx: 2000, maxHeightPx: 2000 });
  // Druckgrösse wie bisher (100 px bei 150 dpi), Raster auf 300 dpi dafür.
  assert.ok(Math.abs(out.naturalWidthPt - 100 * 72 / 150) < 0.5, `naturalWidthPt ${out.naturalWidthPt}`);
  assert.ok(out.width >= 190, `Rasterbreite ${out.width}`);
});
