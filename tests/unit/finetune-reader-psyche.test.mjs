// Unit: Innenleben-Belegstellen (samples/reader/psyche.js) — ohne Kapitel
// steht «Im Buch», nie der Abschnittstitel (Werkstatt-Gliederung).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { buildPsycheSamples } = require('../../routes/jobs/finetune-export/samples/reader/psyche.js');

test('Psyche-Beleg: Abschnittstitel nie in der Antwort', () => {
  for (const langIsEn of [false, true]) {
    const out = [];
    const rf = { key: 'a', name: 'Anna', notes: {}, occByKern: { want: [
      { id: 1, chapter_name: null, page_name: 'Szene 3 (Entwurf)', snippet: 'Sie wollte weg.' },
      { id: 2, chapter_name: 'Der Aufbruch', page_name: 'Szene 4', snippet: 'Sie ging.' },
    ] } };
    buildPsycheSamples({ langIsEn }, [rf], (s) => out.push(s));
    const answers = out.map(s => s.turns[0][1]);
    assert.ok(answers.length === 2, JSON.stringify(answers));
    assert.ok(!answers.some(a => /Szene/.test(a)), JSON.stringify(answers));
    assert.ok(answers.includes(langIsEn ? 'In the book: «Sie wollte weg.»' : 'Im Buch: «Sie wollte weg.»'));
    assert.ok(answers.some(a => a.startsWith('In «Der Aufbruch»')));
  }
});
