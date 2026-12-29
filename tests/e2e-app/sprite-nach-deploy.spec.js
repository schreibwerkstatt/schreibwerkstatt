// Erster Reload nach einem Deploy, der ein neues Icon mitbringt, in einem Tab
// OHNE Service Worker: der Sprite liegt mit `stale-while-revalidate` im
// HTTP-Cache (offline-icons-uncontrolled.spec.js). Ohne js/sprite-fresh.js nimmt
// der Browser die alte Kopie, und das neue Icon bleibt bis zum übernächsten Load
// leer.
//
// Der Deploy läuft über einen Proxy vor dem App-Server: er liefert erst einen
// Sprite ohne die Prüf-Icons, danach den echten. `page.route` geht hier nicht —
// es schaltet den HTTP-Cache ab, um den es geht.
const http = require('node:http');
const { test, expect } = require('@playwright/test');

// Eines aus einem Partial (Seitenleiste), eines fest in index.html.
const NEU = ['chevron-up', 'circle-help'];

function deployProxy(target) {
  const state = { alt: true, spriteStatus: [] };
  const server = http.createServer((req, res) => {
    const isSprite = req.url === '/icons.svg';
    const headers = { ...req.headers, host: target.host };
    if (isSprite) delete headers['if-none-match'];
    if (isSprite) delete headers['if-modified-since'];
    if (isSprite) headers['accept-encoding'] = 'identity';
    const up = http.request({ hostname: target.hostname, port: target.port, path: req.url, method: req.method, headers }, (r) => {
      if (!isSprite) { res.writeHead(r.statusCode, r.headers); r.pipe(res); return; }
      let body = '';
      r.setEncoding('utf8');
      r.on('data', (c) => { body += c; });
      r.on('end', () => {
        if (state.alt) for (const id of NEU) body = body.replace(`id="${id}"`, `id="${id}-fehlt"`);
        const h = { ...r.headers, etag: state.alt ? '"alt"' : '"neu"' };
        delete h['content-length'];
        delete h['last-modified'];
        // Wie der echte Server: unverändert = 304. Ein 200 auf jede Rückfrage lässt
        // Chromium den Sprite im Speicher behalten und über den Reload mitnehmen.
        if (req.headers['if-none-match'] === h.etag) { res.writeHead(304, h); res.end(); return; }
        // Spürbare Laufzeit: das Partial darf nicht vor dem frischen Sprite stehen.
        setTimeout(() => { res.writeHead(r.statusCode, h); res.end(body); }, 400);
      });
    });
    up.on('error', () => res.destroy());
    req.pipe(up);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    state, url: `http://localhost:${server.address().port}/`,
    close: () => { server.closeAllConnections(); server.close(); },
  })));
}

const booted = (page) => page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId, null, { timeout: 60000 });
const iconWidths = (page) => page.evaluate((ids) => ids.map((id) => {
  const uses = [...document.querySelectorAll(`use[href="/icons.svg#${id}"]`)].filter((u) => u.closest('svg').getClientRects().length);
  return uses.length ? Math.max(...uses.map((u) => u.getBBox().width)) : -1;
}), NEU);

test('neues Icon steht beim ersten Reload nach dem Deploy (Tab ohne SW)', async ({ page, baseURL }) => {
  test.setTimeout(120000);
  const proxy = await deployProxy(new URL(baseURL));
  try {
    await page.goto(proxy.url);
    await booted(page);
    expect(await page.evaluate(() => !!navigator.serviceWorker?.controller), 'Test braucht einen ungesteuerten Tab').toBe(false);
    // Vorbedingung: beide Icons sind da, aber leer.
    await expect.poll(() => iconWidths(page), { timeout: 20000 }).toEqual([0, 0]);
    // Der Tab steht vor dem Reload eine Weile offen: die Rückfragen sind beantwortet.
    await page.waitForTimeout(1500);

    proxy.state.alt = false;
    await page.reload();
    await booted(page);
    await expect.poll(async () => (await iconWidths(page)).every((w) => w > 0), { timeout: 8000 }).toBe(true);
  } finally {
    await page.goto('about:blank').catch(() => {});
    proxy.close();
  }
});
