// Szenen-Regeln der Komplettanalyse: Single-Pass, Multi-Pass (grosse Bücher) und Delta-Lauf
// schneiden Szenen nach derselben Regel, und der Volllauf bekommt die erfassten Szenen mit
// Kennung. Sonst schneidet jeder Lauf neu, und Szenen verlieren mit ihrer Zeile die
// Verknüpfungen (Motive, Recherche).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const prompts = await import('../../public/js/prompts.js');
const cfg = JSON.parse(fs.readFileSync(new URL('../../prompt-config.json', import.meta.url), 'utf8'));

const VOLLLAUF = {
  'Multi-Pass': 'SYSTEM_KOMPLETT_EXTRAKTION_BLOCKS',
  'Single-Pass B': 'SYSTEM_KOMPLETT_ORTE_PASS_BLOCKS',
};
const text = (key) => [].concat(prompts.getLocalePromptsForBook('de-CH', null, '')[key])
  .map(b => (typeof b === 'string' ? b : b.text)).join('\n');

function regeln(key) {
  const t = text(key), i = t.indexOf('Szenen-Regeln:');
  assert.ok(i >= 0, `${key} hat Szenen-Regeln`);
  assert.equal(t.indexOf('Szenen-Regeln:', i + 1), -1, `${key}: genau eine Fassung`);
  const out = [];
  for (const l of t.slice(i).split('\n').slice(1)) { if (!l.startsWith('- ')) break; out.push(l); }
  return out;
}

test('Volllauf: Single-Pass und Multi-Pass tragen dieselben Szenen-Regeln', () => {
  prompts.configurePrompts(cfg, 'claude');
  const [multi, single] = Object.values(VOLLLAUF).map(regeln);
  assert.ok(multi.length >= 9, `${multi.length} Regeln`);
  assert.deepEqual(single, multi);
});

test('Delta-Lauf und Volllauf: gleiche Definition, gleiche Regeln für Titel, Kommentar und Wertung', () => {
  prompts.configurePrompts(cfg, 'claude');
  const delta = regeln('SYSTEM_KOMPLETT_DELTA_BLOCKS');
  for (const [name, key] of Object.entries(VOLLLAUF)) {
    const voll = regeln(key);
    assert.ok(voll.includes(delta[0]), `${name}: Definition`);
    assert.match(delta[0], /Pro Abschnitt mit Handlung mindestens eine Szene/);
    for (const feld of ['- titel:', '- kommentar:']) {
      assert.equal(voll.find(l => l.startsWith(feld)), delta.find(l => l.startsWith(feld)), `${name}: ${feld}`);
    }
    const wertung = voll.find(l => l.startsWith('- wertung:'));
    assert.ok(wertung && delta.find(l => l.startsWith('- wertung:')).startsWith(wertung), `${name}: wertung`);
  }
});

test('Volllauf: erfasste Szenen stehen mit Kennung im Prompt, der Schnitt gilt wie im Delta-Lauf', () => {
  prompts.configurePrompts(cfg, 'claude');
  const opts = { szenenBlock: 'S12: Teil 1 › Ankunft: Streit am Bahnhof' };
  const schnitt = regeln('SYSTEM_KOMPLETT_DELTA_BLOCKS').find(l => l.includes('Schnitt des Bestands')).replace(/^- /, '');
  for (const p of [
    prompts.buildExtraktionOrtePassPrompt('Gesamtbuch', 'B', 2, null, null, opts),
    prompts.buildExtraktionKomplettChapterPrompt('Teil 1', 'B', 2, 'Text', null, opts),
    prompts.buildTargetedSzenenPrompt('B', ['Teil 1'], [], opts),
  ]) {
    assert.match(p, /<szenen_bestand>\nS12: Teil 1 › Ankunft: Streit am Bahnhof\n<\/szenen_bestand>/);
    assert.ok(p.includes(schnitt), 'gleiche Schnitt-Regel');
    assert.match(p, /katalog_id/);
    assert.match(p, /auch wenn er in der Liste fehlt/, 'die Liste begrenzt die Erfassung nicht');
  }
  assert.ok(!/szenen_bestand/.test(prompts.buildExtraktionOrtePassPrompt('Gesamtbuch', 'B', 2, null, null, {})), 'ohne Bestand kein Block');
  for (const key of Object.values(VOLLLAUF)) assert.match(text(key), /"katalog_id": "ID aus <szenen_bestand>/);
  for (const s of [prompts.SCHEMA_KOMPLETT_EXTRAKTION, prompts.SCHEMA_KOMPLETT_ORTE_PASS]) {
    assert.ok(s.properties.szenen.items.required.includes('katalog_id'));
  }
});

test('Szenen-Backfill: mit Bestandsliste sagt der Auftrag nicht mehr, es sei bisher keine Szene erfasst', () => {
  prompts.configurePrompts(cfg, 'claude');
  const mit = prompts.buildTargetedSzenenPrompt('B', ['Teil 1'], [], { szenenBlock: 'S12: Teil 1 › Ankunft: Streit' });
  assert.ok(!/bisher KEINE Szene/.test(mit), 'widerspräche der Liste darunter');
  assert.match(mit, /in diesem Durchgang noch KEINE Szene erfasst/);
  const ohne = prompts.buildTargetedSzenenPrompt('B', ['Teil 1'], [], {});
  assert.match(ohne, /wurde bisher KEINE Szene erfasst/);
  assert.ok(!/szenen_bestand/.test(ohne));
});

test('Szenen-Nachsuche: die Bestandsliste ist nur zum Zuordnen da, nicht zum erneuten Erfassen', () => {
  prompts.configurePrompts(cfg, 'claude');
  const opts = { szenenBlock: 'S12: Teil 1 › Ankunft: Streit am Bahnhof' };
  const alle = (o) => [
    prompts.buildSzenenGapPrompt('B', ['Ankunft'], [], o),
    prompts.buildChunkGapPrompt('Teil 1', 'B', 2, 'Text', { szenen: ['Ankunft'] }, o),
  ];
  for (const p of alle(opts)) {
    assert.match(p, /<szenen_bestand>\nS12: Teil 1 › Ankunft: Streit am Bahnhof\n<\/szenen_bestand>/);
    assert.match(p, /katalog_id/);
    assert.match(p, /<bereits_erfasste_szenen> schon abdeckt/, 'keine Dublette zu einer schon erfassten Szene');
    assert.ok(!/jeden Handlungsabschnitt erfassen/.test(p), 'widerspräche «ausschliesslich fehlende»');
    assert.match(p, /1\. Zuerst die fehlenden Szenen, die in KEINER der beiden Listen stehen[\s\S]*2\. Danach die fehlenden Szenen aus <szenen_bestand>/, 'sonst sucht das Modell nur Bekanntes');
  }
  for (const p of alle({})) assert.ok(!/szenen_bestand/.test(p), 'ohne Bestand kein Block');
  for (const p of alle({})) assert.match(p, /Hinter «–» steht[^.]*was die erfasste Szene schon umfasst[^.]*\. [^.]*keine fehlende Szene/, 'Episode einer erfassten Szene');
});

test('lokale Modelle: Szenen ohne Bestandsliste und ohne Feld katalog_id', () => {
  prompts.configurePrompts(cfg, 'ollama');
  const p = prompts.buildExtraktionOrtePassPrompt('Kapitel 1', 'B', 2, 'Text', null, { szenenBlock: 'S12: x' });
  assert.ok(!/szenen_bestand/.test(p));
  for (const s of [prompts.SCHEMA_KOMPLETT_EXTRAKTION, prompts.SCHEMA_KOMPLETT_ORTE_PASS]) {
    assert.ok(!('katalog_id' in s.properties.szenen.items.properties));
  }
  for (const key of Object.values(VOLLLAUF)) assert.ok(!/szenen_bestand/.test(text(key)));
  prompts.configurePrompts(cfg, 'claude');
});

test('Katalog-Anker: bekannte Schauplätze behalten ihren Katalognamen, Figuren den Namen aus dem Text', () => {
  // Prod 29.12.2026: 38 von 68 Orten verloren im Folgelauf ihren Ortsbezug («Hotel in Berlin» → «Hotel»).
  const p = prompts.buildExtraktionOrtePassPrompt('Gesamtbuch', 'B', 2, null, 'Schauplätze:\nO7: Hotel in Berlin, gebaeude');
  const abgleich = p.slice(p.indexOf('Katalog-Abgleich:'));
  assert.match(abgleich, /bekannten Schauplätzen: den Namen aus <katalog> unverändert/);
  assert.match(abgleich, /auch wenn «teil_von» den umgebenden Ort schon nennt/);
  assert.match(abgleich, /«auch: …»/);
  assert.match(abgleich, /bei Figuren[^.]*wie er im Text steht/);
});
