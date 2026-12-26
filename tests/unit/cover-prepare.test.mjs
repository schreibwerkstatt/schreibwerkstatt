// lib/cover-prepare.js: Pixel-Deckel gegen Dekompressionsbomben.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const sharp = require('sharp');
const { prepareCover, preparePrintCover, prepareCoverPortrait, MAX_INPUT_PIXELS } = require('../../lib/cover-prepare');

async function png(width, height) {
  return sharp({ create: { width, height, channels: 3, background: '#ffffff' } }).png().toBuffer();
}

test('Bild ueber dem Pixel-Deckel → cover-too-many-pixels (klein in Bytes, gross in Pixeln)', async () => {
  const side = Math.ceil(Math.sqrt(MAX_INPUT_PIXELS)) + 100;
  const bomb = await png(side, side);
  assert.ok(bomb.length < 2 * 1024 * 1024, 'Testbild soll in Bytes klein sein');
  await assert.rejects(prepareCover(bomb), (e) => e.message === 'cover-too-many-pixels' && e.code === 'cover-too-many-pixels');
  await assert.rejects(prepareCoverPortrait(bomb), { message: 'cover-too-many-pixels' });
});

test('normales Bild geht durch', async () => {
  const r = await prepareCover(await png(300, 200));
  assert.equal(r.mime, 'image/jpeg');
  assert.equal(r.width, 300);
});

test('hochkant fotografiert (EXIF-Drehung): Laengsseite bleibt bei 2400 px', async () => {
  const jpg = await sharp({ create: { width: 3200, height: 2400, channels: 3, background: '#336699' } })
    .jpeg().withMetadata({ orientation: 6 }).toBuffer();
  const r = await prepareCover(jpg);
  assert.deepEqual([r.width, r.height], [1800, 2400]);
});

test('Druckcover behält genug Pixel für 300 dpi auf A4, andere Bilder bleiben bei 2400 px', async () => {
  const big = await png(3000, 4500);
  const print = await preparePrintCover(big);
  assert.deepEqual([print.width, print.height], [2400, 3600]);
  const plain = await prepareCover(big);
  assert.deepEqual([plain.width, plain.height], [1600, 2400]);
});
