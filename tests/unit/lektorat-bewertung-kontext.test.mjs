// Kontext der Abschnitts-Bewertung im Lektorat («szenen»/«stilanalyse»/«fazit»).
//
// Prod-Beleg (21.12.2026): in «Der Amoklauf» laufen 62 von 73, in «Wer braucht denn
// schon Socken» 11 von 14 Abschnitten über die Stück-Schwelle — ihre Bewertung kommt
// aus dem eigenen Bewertungs-Pass, und der sah weder Figuren noch Schauplätze noch,
// was vorher im Buch geschah. Szenenkommentar dort: «Unklar bleibt, wer im Krankenhaus
// ist: Lotte oder Sarah.» — beide stehen mit Beschreibung im Figurenkatalog.
//
// Jetzt: der Bewertungs-Pass bekommt dieselben Stammdaten-Blöcke wie der Stil-Pass,
// und jeder Pass, der bewertet, bekommt «Bisher im Buch» (Inhaltsangaben der
// vorherigen Abschnitte, docs/inhaltsangaben.md). Befund-Pässe ohne Bewertung und
// lokale Provider bekommen den Verlauf nicht.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const require = createRequire(import.meta.url);
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'prompt-config.json'), 'utf8'));
const prompts = await import(pathToFileURL(path.join(ROOT, 'public', 'js', 'prompts.js')).href);
const { verlaufVorher } = require('../../routes/jobs/lektorat-context.js');

const SAMPLE = 'Es war ein warmer Tag. Sie ging zum Fluss.';
const FIGUREN = [{ name: 'Sarah', geschlecht: 'weiblich', beschreibung: 'Toms Schwester, tritt herzlich auf' }];
const ORTE = [{ name: 'Kantonsspital', typ: 'Spital' }];
const BEZ = [{ von: 'Sarah', zu: 'Tom', typ: 'Geschwister' }];
const MOTIVE = [{ name: 'Seifenblasen', beschreibung: 'Zugehörigkeit' }];
const BISHER = {
  items: [
    { page_id: 1, page_name: 'WG-Leben', path: ['Kapitel 1'], inhalt: 'Liliane lebt in einer WG in Luzern.', stale: false },
    { page_id: 2, page_name: 'Erstes Date', path: ['Kapitel 2'], inhalt: 'Lilli trifft Tom zum ersten Mal.', stale: true },
  ],
  missing: 1,
};

function cloud() { prompts.configurePrompts(cfg, 'claude'); }

test('Bewertungs-Pass trägt Figuren, Beziehungen, Schauplätze und Motive', () => {
  cloud();
  const p = prompts.buildBewertungLektoratPrompt(SAMPLE, {
    buchtyp: 'roman', figuren: FIGUREN, figurenBeziehungen: BEZ, orte: ORTE, motive: MOTIVE,
  });
  assert.ok(p.includes('Toms Schwester, tritt herzlich auf'), 'Figurenbeschreibung fehlt');
  assert.ok(p.includes('Sarah → Tom: Geschwister'), 'Beziehung fehlt');
  assert.ok(p.includes('Kantonsspital | Typ: Spital'), 'Schauplatz fehlt');
  assert.ok(p.includes('Seifenblasen'), 'Motiv fehlt');
  assert.ok(p.indexOf('Toms Schwester') < p.indexOf('<originaltext'), 'Stammdaten nach dem Text');
});

test('Bewertungs-Pass ohne Stammdaten bleibt ohne Stammdaten-Blöcke', () => {
  cloud();
  const p = prompts.buildBewertungLektoratPrompt(SAMPLE, { buchtyp: 'roman' });
  assert.ok(!p.includes('Bekannte Figuren'));
  assert.ok(!p.includes('Schauplätze in diesem Kapitel'));
  assert.ok(!p.includes('<bisher_im_buch>'));
});

test('Bewertungs-Pass trägt «Bisher im Buch» vor dem Text', () => {
  cloud();
  const p = prompts.buildBewertungLektoratPrompt(SAMPLE, { buchtyp: 'roman', bisher: BISHER });
  assert.ok(p.includes('<bisher_im_buch>'));
  assert.ok(p.includes('«WG-Leben»: Liliane lebt in einer WG in Luzern.'));
  assert.ok(p.includes('«Erstes Date»: (veraltet) Lilli trifft Tom'), 'veraltete Angabe nicht markiert');
  assert.ok(p.includes('[Kapitel 1]') && p.includes('[Kapitel 2]'), 'Kapitelpfad fehlt');
  assert.ok(p.includes('1 vorherige Abschnitte ohne Angabe'), 'fehlende Angaben nicht genannt');
  assert.ok(!p.includes('[1]'), 'Abschnitts-IDs gehören nicht in den Lektorat-Prompt');
  assert.ok(p.indexOf('</bisher_im_buch>') < p.indexOf('<originaltext'));
});

test('Stil-/Kombi-Pass mit Bewertung trägt den Verlauf, ohne Bewertung nicht', () => {
  cloud();
  const opts = { buchtyp: 'roman', bisher: BISHER };
  assert.ok(prompts.buildStilLektoratPrompt(SAMPLE, opts).includes('<bisher_im_buch>'), 'Stil-Pass mit Bewertung');
  assert.ok(prompts.buildLektoratPrompt(SAMPLE, opts).includes('<bisher_im_buch>'), 'Kombi mit Bewertung');
  assert.ok(!prompts.buildStilLektoratPrompt(SAMPLE, { ...opts, ohneBewertung: true }).includes('<bisher_im_buch>'), 'Stück-Pass');
  assert.ok(!prompts.buildLektoratPrompt(SAMPLE, { ...opts, ohneBewertung: true }).includes('<bisher_im_buch>'), 'Kombi-Stück');
  assert.ok(!prompts.buildObjektivLektoratPrompt(SAMPLE, opts).includes('<bisher_im_buch>'), 'Objektiv-Pass');
});

test('Lokale Provider bekommen keinen Verlauf', () => {
  prompts.configurePrompts(cfg, 'ollama');
  assert.ok(!prompts.buildLektoratPrompt(SAMPLE, { buchtyp: 'roman', bisher: BISHER }).includes('<bisher_im_buch>'));
  cloud();
});

test('Verlauf über dem Deckel: die nächstgelegenen Abschnitte bleiben, der Kopf sagt es', () => {
  cloud();
  const items = Array.from({ length: 60 }, (_, i) => ({
    page_id: i + 1, page_name: `A${i + 1}`, path: ['K'], inhalt: `Geschehen ${i + 1} `.padEnd(400, 'x'), stale: false,
  }));
  const p = prompts.buildBewertungLektoratPrompt(SAMPLE, { buchtyp: 'roman', bisher: { items, missing: 0 } });
  const block = p.slice(p.indexOf('<bisher_im_buch>'), p.indexOf('</bisher_im_buch>'));
  assert.ok(block.includes('«A60»'), 'direkt vorheriger Abschnitt fehlt');
  assert.ok(!block.includes('«A1»:'), 'erster Abschnitt trotz Deckel drin');
  assert.match(block, /nur die letzten \d+ von 60/);
  assert.ok(block.length < 12000, `Block zu gross: ${block.length}`);
});

test('verlaufVorher: nur Abschnitte vor dem Fokus, fehlende gezählt', () => {
  const verlauf = { items: [
    { page_id: 10, inhalt: 'a' }, { page_id: 11, inhalt: null }, { page_id: 12, inhalt: 'c' }, { page_id: 13, inhalt: 'd' },
  ] };
  assert.deepEqual(verlaufVorher(verlauf, 13), { items: [{ page_id: 10, inhalt: 'a' }, { page_id: 12, inhalt: 'c' }], missing: 1 });
  assert.equal(verlaufVorher(verlauf, 10), null, 'erster Abschnitt: kein Verlauf');
  assert.equal(verlaufVorher(verlauf, 99), null, 'unbekannter Abschnitt');
  assert.equal(verlaufVorher(null, 13), null);
  assert.equal(verlaufVorher({ items: [{ page_id: 1, inhalt: null }, { page_id: 2, inhalt: 'x' }] }, 2), null, 'nur fehlende davor');
});

test('bisherSignatur: nur die gezeigten Angaben zählen', () => {
  const mk = (first) => ({
    items: Array.from({ length: 60 }, (_, i) => ({
      page_id: i + 1, page_name: `A${i + 1}`, path: ['K'], stale: false,
      inhalt: (i === 0 ? first : `Geschehen ${i + 1} `).padEnd(400, 'x'),
    })),
    missing: 0,
  });
  const a = prompts.bisherSignatur(mk('alt'));
  assert.deepEqual(prompts.bisherSignatur(mk('neu')), a, 'weggelassene frühe Angabe bricht die Signatur');
  const spaet = mk('alt');
  spaet.items[59].inhalt = 'geändert';
  assert.notDeepEqual(prompts.bisherSignatur(spaet), a, 'gezeigte Angabe fehlt in der Signatur');
  assert.notDeepEqual(prompts.bisherSignatur({ ...mk('alt'), missing: 2 }), a, 'Kopf-Zähler fehlt');
  assert.equal(prompts.bisherSignatur(null), null);
});
