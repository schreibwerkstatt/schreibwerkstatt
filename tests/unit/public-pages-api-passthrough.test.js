'use strict';
// Themenseiten (routes/public-pages.js) liegen vor dem Auth-Guard auf Top-Level-
// Pfaden. Teilt ein Pfad seinen Namen mit einem API-Präfix (heute `/plot` →
// Plot-Board-Router), darf die Themenseite nur die Browser-Navigation bedienen;
// ein Fetch der App (`GET /plot?book_id=…`) muss zur API durchgereicht werden.

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('public-pages-api');

require('../../db/migrations');
const publicPages = require('../../routes/public-pages');

const express = require('express');
const app = express();
app.use(publicPages);
for (const key of publicPages.TOPIC_KEYS) {
  app.get(`/${key}`, (req, res) => res.json({ api: key }));
}
const server = app.listen(0);
const port = server.address().port;
test.after(() => server.close());

function _get(urlPath, headers = {}) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: urlPath, headers }, (res) => {
      let raw = '';
      res.on('data', c => { raw += c; });
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'] || '', body: raw }));
    }).on('error', reject);
  });
}

test('App-Fetch auf einen Themenpfad erreicht die API (Fetch-Metadata)', async () => {
  for (const key of publicPages.TOPIC_KEYS) {
    const r = await _get(`/${key}?book_id=1`, { 'sec-fetch-mode': 'cors', accept: '*/*' });
    assert.match(r.type, /json/, `/${key}: ${r.type}`);
    assert.deepEqual(JSON.parse(r.body), { api: key });
  }
});

test('JSON-Client ohne Fetch-Metadata (native Clients) erreicht die API', async () => {
  const r = await _get('/plot?book_id=1', { accept: 'application/json' });
  assert.deepEqual(JSON.parse(r.body), { api: 'plot' });
});

test('book_id in der Query erreicht die API auch ohne Fetch-Metadata', async () => {
  const r = await _get('/plot?book_id=1', { accept: '*/*' });
  assert.deepEqual(JSON.parse(r.body), { api: 'plot' });
});

test('Tracking-Parameter lassen die Themenseite stehen', async () => {
  const r = await _get('/plot?utm_source=x&lang=en', { accept: 'text/html' });
  assert.match(r.type, /html/);
});

test('Browser-Navigation bekommt die Themenseite', async () => {
  const nav = await _get('/plot', { 'sec-fetch-mode': 'navigate', accept: 'text/html' });
  assert.match(nav.type, /html/);
  // Crawler/curl ohne Header: weiterhin die Seite (SEO).
  const bare = await _get('/plot');
  assert.match(bare.type, /html/);
});
