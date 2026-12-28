// Stilprofil im Lektorat (public/js/prompts/stilprofil.js#stilprofilLektoratBlock):
// was das Profil als Eigenheit beschreibt, ist gewollt und wird nicht gemeldet;
// echte Fehler bleiben voll meldepflichtig. Chat, Synonym-Suche und Bewertung
// behalten ihre eigene Rahmung.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(readFileSync(path.resolve(here, '..', '..', 'prompt-config.json'), 'utf8'));
const promptsUrl = new URL('../../public/js/prompts.js', import.meta.url).href;

async function promptsFor(provider, profil) {
  const mod = await import(`${promptsUrl}?t=${Date.now()}_${Math.random()}`);
  mod.configurePrompts(cfg, provider);
  return mod.getLocalePromptsForBook('de-CH', null, '', false, null, profil);
}

const PROFIL = 'STILMARKER_4711: gestelzte Wortwahl, lange Sätze mit Einschüben.';
const SCHUTZ = 'GEWOLLT, NICHT BEANSTANDEN';
// Nur der Profil-Teil des Prompts: die allgemeine Autorenstil-Regel steht davor.
const abProfil = (s) => s.slice(s.indexOf('ETABLIERTES STILPROFIL'));

for (const provider of ['claude', 'ollama']) {
  test(`Lektorat (${provider}): Eigenheiten des Stilprofils sind vom Befund ausgenommen`, async () => {
    const out = await promptsFor(provider, PROFIL);
    const teil = abProfil(out.SYSTEM_LEKTORAT);
    assert.ok(teil.includes(SCHUTZ), 'Schutz-Anweisung fehlt');
    assert.ok(teil.includes(PROFIL), 'Profil fehlt');
    assert.match(teil, /auch nicht unter einem anderen Typ/);
    assert.doesNotMatch(teil, /bleibt davon unberührt/, 'widerspräche dem Schutz');
    const blocks = out.SYSTEM_LEKTORAT_BLOCKS;
    assert.ok(blocks.some(b => b.text.includes(SCHUTZ)), 'Schutz fehlt in den Cache-Blöcken');
  });
}

test('Lektorat: echte Fehler bleiben trotz Stilprofil meldepflichtig', async () => {
  const teil = abProfil((await promptsFor('claude', PROFIL)).SYSTEM_LEKTORAT);
  const weiterhin = teil.slice(teil.indexOf('Weiterhin'), teil.indexOf(PROFIL));
  for (const w of ['Rechtschreibung', 'Grammatik', 'Zeichensetzung', 'Kollokation', 'unklarer Bezug', 'Widerspruch', 'nicht beschreibt']) {
    assert.ok(weiterhin.includes(w), `«${w}» fehlt in der Meldepflicht`);
  }
});

test('Schutz gilt nur im Lektorat, nicht in Chat, Synonym-Suche und Bewertung', async () => {
  const out = await promptsFor('claude', PROFIL);
  for (const key of ['SYSTEM_CHAT', 'SYSTEM_BOOK_CHAT', 'SYSTEM_SYNONYM', 'SYSTEM_BUCHBEWERTUNG', 'SYSTEM_KAPITELREVIEW']) {
    assert.ok(out[key].includes(PROFIL), `${key}: Profil fehlt`);
    assert.ok(!out[key].includes(SCHUTZ), `${key}: trägt die Lektorat-Rahmung`);
  }
});

test('Ohne Stilprofil kein Schutz-Block', async () => {
  for (const leer of [null, '', '   ']) {
    assert.ok(!(await promptsFor('claude', leer)).SYSTEM_LEKTORAT.includes(SCHUTZ));
  }
});
