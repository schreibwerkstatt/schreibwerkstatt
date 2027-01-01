// Parser des latest-GitHub-Release für die Downloads unter /me (Android-App und
// Chrome-Erweiterung), ohne Netz: Asset-Auswahl, Version, Fälle ohne Download.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

for (const [mod, key] of [['androidclient-release', 'apk'], ['extension-release', 'zip']]) {
  const { _parseRelease } = require(`../../lib/${mod}.js`);
  const name = `schreibwerkstatt-v0.2.0.${key}`;

  test(`${mod}: wählt das .${key}-Asset, strippt führendes v`, () => {
    const rel = _parseRelease({
      tag_name: 'v0.2.0', body: 'Notizen', published_at: '2026-06-26T10:00:00Z',
      assets: [
        { name: 'checksums.txt', size: 10, browser_download_url: 'https://x/checksums.txt' },
        { name, size: 12_582_912, browser_download_url: 'https://x/datei' },
      ],
    });
    assert.equal(rel.available, true);
    assert.equal(rel.version, '0.2.0');
    assert.equal(rel.notes, 'Notizen');
    assert.equal(rel.publishedAt, '2026-06-26T10:00:00Z');
    assert.deepEqual(rel[key], { name, sizeBytes: 12_582_912, downloadUrl: 'https://x/datei' });
  });

  test(`${mod}: Endung in Grossbuchstaben zählt auch`, () => {
    const gross = `App.${key.toUpperCase()}`;
    const rel = _parseRelease({ tag_name: '0.3.0', assets: [{ name: gross, size: 5, browser_download_url: 'https://x/a' }] });
    assert.equal(rel.available, true);
    assert.equal(rel[key].name, gross);
  });

  test(`${mod}: ohne passendes Asset oder leer → { available:false }`, () => {
    const fremd = { tag_name: 'v2.0', assets: [{ name: 'app.dmg', size: 1, browser_download_url: 'https://x/app.dmg' }] };
    for (const r of [fremd, null, {}]) assert.deepEqual(_parseRelease(r), { available: false });
  });
}
