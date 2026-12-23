// Genitiv-Regel (public/js/shared/dictionary-forms.js) — eine Regel für
// LanguageTool-Filter, Lektorat, Wortschatz, Heatmap und Stilmarkierungen.
// Invariante: jede erzeugte Form führt über genitiveStems auf ihren Stamm
// zurück, und die Matching-Regex des Lektorats deckt sie.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  genitiveForms, genitiveStems, genitiveSuffixSource, nameForms, withNameForms,
} from '../../public/js/shared/dictionary-forms.js';

test('genitiveForms ist die Umkehrung von genitiveStems und genitiveSuffixSource', () => {
  for (const stem of ['stefan', 'riggenbach', 'säliwald', 'hans', 'max', 'fritz', 'strauß']) {
    const re = new RegExp('^' + stem + genitiveSuffixSource(stem) + '$', 'u');
    for (const f of genitiveForms(stem)) {
      assert.ok(genitiveStems(f).includes(stem), `${f} → ${stem}`);
      assert.ok(re.test(f), `Regex deckt ${f}`);
    }
  }
  assert.deepEqual(genitiveForms('hans'), ['hanses', "hans'"], 'auf -s kein blosses -s');
});

test('nameForms: zusätzlich englischer Genitiv, nur für Namen', () => {
  assert.deepEqual(nameForms('stefan'), ['stefans', 'stefanes', "stefan's"]);
  assert.deepEqual([...withNameForms(['anna'])].sort(), ['anna', "anna's", 'annaes', 'annas']);
  // LanguageTool/Lektorat bleiben ohne «'s».
  assert.deepEqual(genitiveStems("stefan's"), ["stefan'"]);
});
