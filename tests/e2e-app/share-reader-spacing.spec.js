// Satzbild der öffentlichen SHARE-LESEANSICHT (Buch-Share) mit echtem SSR und
// vollem CSS: dieselbe Gliederung wie im Bucheditor (book-editor-spacing.spec.js)
// — vor dem Titel mehr als danach, je höher die Ebene desto mehr. Am CSS-Text
// nicht ablesbar: die unlayered Überschriften-Regeln in share/content.css
// schlagen jede Layer-Regel aus components/manuscript-stream.css.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp } = require('./_helpers/app');

const P = '<p>In der Kindheit schienen sie unzertrennbar: Bäche stauen, Wälder erkunden, Hütten bauen.</p>';

test('Buch-Share: Abstände und Rangfolge der Titel', async ({ page, browser }) => {
  await bootApp(page);
  const { bookId, token } = await page.evaluate(async (p) => {
    const post = async (url, body) => {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (!r.ok) throw new Error(`${url} ${r.status} ${await r.text()}`);
      return r.json();
    };
    const { id } = await post('/content/books', { name: 'E2E Satzbild' });
    const chapter = async (name, parent) => (await post('/content/chapters', { book_id: id, name, parent_chapter_id: parent })).id;
    const section = (name, chapter_id, html = p + p) => post('/content/pages', { book_id: id, chapter_id, name, html });
    const vater = await chapter('Der Vater');
    await section('Die zweite Runde', vater);
    await section('Was macht Adrian?', vater);
    const brueder = await chapter('Die Brüder', vater);
    await section('Am Bach', brueder, `${p}<h2>Zwischentitel</h2>${p}`);
    await section('Am Steg', brueder);
    const wasser = await chapter('Am Wasser', brueder);
    await section('Das Wehr', wasser);
    await section('Die Schleuse', wasser);
    const kuenstler = await chapter('Der Künstler');
    await section('Der Künstler', kuenstler); // heisst wie das Kapitel → kein Titel
    await section('Das Atelier', kuenstler);
    const link = await post('/share/api/links', { kind: 'book', book_id: id });
    return { bookId: id, token: link.token };
  }, P);

  const ctx = await browser.newContext({ baseURL: new URL(page.url()).origin, viewport: { width: 1300, height: 900 } });
  try {
    const reader = await ctx.newPage();
    await reader.goto(`/share/${token}`);
    const m = await reader.locator('.share-content').evaluate((root) => {
      const out = {};
      let prev = null;
      let prevKey = null;
      for (const el of root.querySelectorAll('.ms-chapter, .ms-page__title, .ms-page__body > *')) {
        const box = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        const inner = parseFloat(cs.paddingBottom) + parseFloat(cs.borderBottomWidth);
        const key = el.tagName === 'P' ? 'text' : el.textContent;
        if (key !== 'text') {
          out[key] = {
            before: prev === null ? null : Math.round(box.top - prev),
            size: Math.round(parseFloat(cs.fontSize)), weight: cs.fontWeight, transform: cs.textTransform,
          };
        }
        if (prevKey && prevKey !== 'text') out[prevKey].after = Math.round(box.top - prev);
        prev = box.bottom - inner;
        prevKey = key;
      }
      return out;
    });
    if (process.env.SHOT) await reader.screenshot({ path: process.env.SHOT, fullPage: true });
    const gaps = Object.fromEntries(Object.entries(m).map(([k, v]) => [k, [v.before, v.after]]));
    expect(gaps).toMatchObject({
      'Der Vater': [null, 24],
      'Die zweite Runde': [24, 10],
      'Was macht Adrian?': [40, 10],
      'Die Brüder': [52, 16],
      'Am Wasser': [40, 12],
      'Der Künstler': [72, 24],
      'Das Atelier': [40, 10],
    });
    expect(['Der Vater', 'Die Brüder', 'Am Wasser', 'Am Bach', 'Zwischentitel'].map((k) => m[k].size)).toEqual([27, 23, 20, 18, 18]);
    for (const [k, v] of Object.entries(m)) expect([v.weight, v.transform], k).toEqual(['600', 'none']);
  } finally {
    await ctx.close();
    await page.evaluate((id) => fetch('/content/books/' + id, { method: 'DELETE' }), bookId);
  }
});
