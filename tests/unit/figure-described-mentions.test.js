'use strict';
// Umschriebene Figuren («Kellnerin im Rumpel») und Treffer ausserhalb der Kapitel, die die
// Analyse nennt: lib/figure-mentions.js#computeFigureMentions. Die Fälle stammen aus zwei
// echten Büchern: im einen waren fast alle Treffer ausserhalb falsch («Ernst des Lebens»),
// im anderen fast alle richtig («my friend Mel») — darum kein pauschaler Kapitelfilter.
const test = require('node:test');
const assert = require('node:assert/strict');
const { computeFigureMentions } = require('../../lib/figure-mentions');
const { senderMatcher, nameMatcher, figurePatterns } = require('../../lib/figure-name-patterns');

const hits = (text, figs, opts) => Object.fromEntries(computeFigureMentions(text, figs, opts).map(m => [m.figure_id, m.count]));
const outside = { chapterIds: [2] };
const fig = (name, extra = {}) => ({ id: 1, name, kapitel: '[1]', ...extra });

test('umschriebene Figur: weder Ort noch Rolle im Namen gelten allein als Nennung', () => {
  const f = fig('Kellnerin im Rumpel', { kurzname: 'Kellnerin' });
  assert.deepEqual(hits('Er trank auf dem Rumpel. Sie arbeitete als Kellnerin im Chöbu.', [f]), {});
  assert.deepEqual(hits('Die Kellnerin im Rumpel nickte.', [f]), { 1: 1 });
});

test('umschriebene Figuren ohne Verhältniswort: Genitiv und Eigenschaftswort', () => {
  const text = 'Die Mutter kam. Ein Mann ging. Der Kollege schwieg. Olten schlief. Eine Dame lachte.';
  for (const name of ["Tobias' Mutter", 'Retos Vater', 'Claudias Mann', 'Spanischer Kollege', 'Taffe Dame',
    'Die beiden Jungs aus Olten', 'Rektor der Kantonsschule Olten', 'Dorfpolizist von Olten', 'Junger Mann mit Metallflasche',
    'Älterer Bruder eines Freundes von Florian']) {
    assert.deepEqual(hits(text, [fig(name)]), {}, name);
  }
});

test('echte Namen werden weiter in ihre Teile zerlegt', () => {
  for (const [name, text] of [['Hans von Arx', 'Hans kam.'], ['Thomas Mann', 'Thomas kam.'], ['Klaus Mann', 'Klaus kam.'],
    ['Herr Gottfried', 'Gottfried kam.'], ['Anna Freund', 'Anna kam.'], ['Tom / Tobias', 'Tobias kam.'],
    ['Tante Erna', 'Erna kam.'], ['Karl der Grosse', 'Karl kam.'], ['Die Wirtin', 'Die Wirtin kam.']]) {
    assert.deepEqual(hits(text, [fig(name)]), { 1: 1 }, name);
  }
});

test('die Angabe der Analyse schlägt die Ableitung aus dem Namen', () => {
  assert.deepEqual(hits('Der Clown rief.', [fig('Ballonkünstler', { kurzname: 'Clown', namenlos: 1 })]), {});
  assert.deepEqual(hits('Rosa kam.', [fig('Rosa im Glück', { namenlos: 0 })]), { 1: 1 });
});

test('Absenderzeilen eines Verlaufs kennen den Rollennamen weiter', () => {
  const pats = figurePatterns(fig('Lillis Mutter', { kurzname: 'Mama' }));
  assert.equal(senderMatcher(pats)('mama'), true);
  assert.equal(nameMatcher(pats)('Danke, Mama!'), false);
});

test('ausserhalb der Kapitel: Redewendung, fremder Nachname und Artikel zählen nicht', () => {
  for (const [name, text] of [['Ernst', 'Nun drohte der Ernst des Lebens.'], ['Ernst', 'Ein neuer Ernst hatte sich durchgesetzt.'],
    ['Kurt', 'Zwar war Kurt Cobain gestorben.'], ['Thomas', 'Er las Thomas von Aquin.'], ['Beat', 'Es fehlt nur noch ein passender Beat.'],
    ['Herr Koch', 'Ich kenne einen berühmten Koch.']]) {
    assert.deepEqual(hits(text, [fig(name)], outside), {}, text);
    assert.notDeepEqual(hits(text, [fig(name)], { chapterIds: [1] }), {}, `im Kapitel zählt es: ${text}`);
  }
});

test('ausserhalb der Kapitel: eine normale Nennung zählt weiter', () => {
  for (const [name, text] of [['Mel', 'I texted my friend Mel for advice.'], ['Marie', 'Ich müsste Marie und Ivan fragen.'],
    ['Sarah', 'bis Sarah es mir verboten hat.'], ['Daniel Tannenberg', 'Mein Name ist Daniel Tannenberg.'],
    ['Marie', 'ihr was auf Maries Klavier vorspielen.'], ['Charlotte', 'And now, thank you, Charlotte.']]) {
    assert.deepEqual(hits(text, [fig(name)], outside), { 1: 1 }, text);
  }
});

test('Anrede als Rufname («Mami») zählt nur in den eigenen Kapiteln', () => {
  const f = fig('Gisela', { weitere_namen: '["Mami"]' });
  assert.deepEqual(hits('Danke, Mami.', [f], outside), {});
  assert.deepEqual(hits('Danke, Mami.', [f], { chapterIds: [1] }), { 1: 1 });
});

test('«Andreas Zustand»: das Kapitel entscheidet zwischen Andrea und Andreas', () => {
  const figs = [{ id: 1, name: 'Andrea', kapitel: '[2]' }, { id: 2, name: 'Andreas', kapitel: '[1]' }];
  assert.deepEqual(hits('Sie bemerkte Andreas zustand.', figs, { chapterIds: [2] }), { 1: 1 });
  assert.deepEqual(hits('Sie sah Andreas.', figs, { chapterIds: [1] }), { 2: 1 });
});

test('ohne bekannte Kapitel (Figur oder Abschnitt) wird nichts verworfen', () => {
  assert.deepEqual(hits('Der Ernst kam.', [{ id: 1, name: 'Ernst' }], outside), { 1: 1 });
  assert.deepEqual(hits('Der Ernst kam.', [fig('Ernst')]), { 1: 1 });
});

test('ein bestätigter Name einer namenlosen Figur zählt im Fliesstext', () => {
  const f = { kurzname: 'Rosa', aliases: '["Rosa"]', namenlos: 1 };
  assert.deepEqual(hits('Rosa kam.', [fig('Kellnerin im Rumpel', f)]), { 1: 1 }, 'Alias gewinnt gegen den gleichen Rufnamen');
  // Vom Autor eingetragen: «ohne Eigennamen» ist aufgehoben (patchFigure), der Name bleibt eine Umschreibung.
  assert.deepEqual(hits('Rosa kam. Die Kellnerin ging.', [fig('Kellnerin im Rumpel', { kurzname: 'Rosa', namenlos: null })]), { 1: 1 });
  assert.deepEqual(hits('Keller lachte.', [fig('Kellnerin im Rumpel', { kurzname: 'Rosa Keller', namenlos: null })]), { 1: 1 });
});

test('echte Namen ohne Angabe der Analyse gelten nicht als Umschreibung', () => {
  for (const [name, text] of [['Peter Kellner', 'Peter kam.'], ['Anna Schüler', 'Anna kam.'], ['Lucas Bauer', 'Lucas kam.'],
    ['Ines Koch', 'Ines kam.'], ['Sandra aus Basel', 'Sandra kam.'], ['Marco mit der Gitarre', 'Marco kam.'],
    ['Frau Koch vom Kiosk', 'Frau Koch kam.'], ['Anna & Tom', 'Anna kam.']]) {
    assert.notDeepEqual(hits(text, [fig(name)]), {}, name);
  }
  for (const name of ['Mitschüler von Tobias', 'Frau aus dem Zug', 'Oberkellner im Rumpel', 'Taffer Kellner']) {
    assert.deepEqual(hits('Tobias kam. Ein Kellner im Zug. Der Rumpel.', [fig(name)]), {}, name);
  }
});

test('ausserhalb der Kapitel: ein Substantiv vor dem Namen ist kein Eigenschaftswort', () => {
  assert.deepEqual(hits('Sie rief den Bruder Thomas.', [fig('Thomas')], outside), { 1: 1 });
  assert.deepEqual(hits('Im Sommer Marie zu treffen, war schön.', [fig('Marie')], outside), { 1: 1 });
  assert.deepEqual(hits('Der Ernst des Lebens.', [fig('Ernst')], outside), {});
});

test('Zusatz in Klammern aus mehreren Wörtern oder einer Rolle wird nicht zerlegt', () => {
  for (const name of ['Thomas (Die Stadt Olten brennt)', 'Thomas (Vater von Tobias)', 'Thomas (Primarlehrer)']) {
    assert.deepEqual(hits('Die Stadt Olten. Tobias kam. Der Primarlehrer auch.', [fig(name)]), {}, name);
    assert.deepEqual(hits('Thomas kam.', [fig(name)]), { 1: 1 }, name);
  }
});

test('Vornamen auf -s und Rollen als Nachnamen gelten nicht als Umschreibung', () => {
  for (const name of ['Mathis Koch', 'Darius Mann', 'Loris Bauer', 'Elvis Richter', 'Andrés Wirt', 'Peter Vater', 'Anna Bruder', 'Rolf Schwager', 'Tim Fahrer', 'Eva Enkel']) {
    const [vor] = name.split(' ');
    assert.deepEqual(hits(`${vor} kam.`, [fig(name)]), { 1: 1 }, name);
  }
  for (const name of ['Retos Vater', 'Mein Bruder', 'Verstorbener Vater', 'Claras Enkel', 'Annas Doktorvater', 'Alter Busfahrer']) {
    assert.deepEqual(hits('Der Vater kam. Reto auch, Clara, Anna.', [fig(name)]), {}, name);
  }
});
