// Figuren-Graph: die reine Positionslogik der Kapitel-Swimlane.
import { test, describe } from 'node:test';
import assert from 'node:assert';

import {
  computeSwimlaneLayout, figureInfo, columnWidth, importanceBorderWidth, presenceAlpha, headerHitColumn,
  headerStep, isHeaderLabeled, HEADER_TOP,
  TIER_ORDER, ROW_H, MIN_DX,
} from '../../public/js/graph/layout.js';
import { fitLabel } from '../../public/js/graph/canvas-labels.js';

const fig = (id, typ, kapitel = [], name = id) => ({ id, name, typ, kapitel });
// Kapitel-ID = Name (die Achse vergleicht IDs als String, chapter-filter.js).
const kap = (name, haeufigkeit = 1) => ({ chapter_id: name, name, haeufigkeit });
const axis = (names) => names.map(n => ({ value: n, label: n }));

describe('columnWidth', () => {
  test('klemmt nach unten (viele Kapitel → keine Riesen-Canvas)', () => {
    assert.strictEqual(columnWidth(900, 37), 160);
  });
  test('klemmt nach oben (wenige Kapitel → keine Endlos-Spalte)', () => {
    assert.strictEqual(columnWidth(4000, 1), 440);
  });
  test('rechnet dazwischen linear, mit Mindest-Divisor 4', () => {
    assert.strictEqual(columnWidth(800, 4), 200);
    assert.strictEqual(columnWidth(800, 2), 200); // Divisor bleibt 4
  });
});

describe('figureInfo (X-Achse = gewichteter Kapitel-Schwerpunkt)', () => {
  const order = axis(['K1', 'K2', 'K3']);

  test('eine Figur in genau einem Kapitel sitzt auf dessen Index', () => {
    const info = figureInfo([fig('a', 'hauptfigur', [kap('K3')])], order);
    assert.strictEqual(info.a.xIdx, 2);
    assert.strictEqual(info.a.firstCh, 2);
  });

  test('gleichgewichtige Kapitel → arithmetische Mitte', () => {
    const info = figureInfo([fig('a', 'hauptfigur', [kap('K1'), kap('K3')])], order);
    assert.strictEqual(info.a.xIdx, 1);
  });

  test('Häufigkeit zieht überlinear (nicht bloss linear gemittelt)', () => {
    const info = figureInfo([fig('a', 'hauptfigur', [kap('K1', 1), kap('K3', 3)])], order);
    // linear gewichtet wäre (0·1 + 2·3)/4 = 1.5; die ^1.5-Gewichtung zieht weiter nach rechts
    assert.ok(info.a.xIdx > 1.5, `xIdx war ${info.a.xIdx}`);
    assert.ok(info.a.xIdx < 2, 'aber nie über das stärkste Kapitel hinaus');
  });

  test('Figur ohne verortbares Kapitel landet in der Achsenmitte', () => {
    const info = figureInfo([fig('a', 'nebenfigur', [kap('Unbekannt')])], order);
    assert.strictEqual(info.a.xIdx, 1);
    assert.strictEqual(info.a.firstCh, Number.POSITIVE_INFINITY);
  });

  test('unbekannter Typ fällt auf "andere"', () => {
    const info = figureInfo([fig('a', 'phantasietyp', [kap('K1')])], order);
    assert.strictEqual(info.a.tier, 'andere');
  });

  test('importance = Summe der Häufigkeiten, auch über nicht gelistete Kapitel', () => {
    const info = figureInfo([fig('a', 'hauptfigur', [kap('K1', 2), kap('Weg', 5)])], order);
    assert.strictEqual(info.a.importance, 7);
  });
});

test('figureInfo: gleichnamige Kapitel sind getrennte Spalten', () => {
  const dup = [{ value: 1, label: 'Einleitung' }, { value: 2, label: 'Einleitung' }];
  const info = figureInfo([fig('a', 'hauptfigur', [{ chapter_id: 2, name: 'Einleitung', haeufigkeit: 1 }])], dup);
  assert.strictEqual(info.a.xIdx, 1);
});

describe('computeSwimlaneLayout', () => {
  const order = axis(['K1', 'K2', 'K3', 'K4']);

  test('nur belegte Tiers werden gerendert, in fester Reihenfolge', () => {
    const figuren = [
      fig('n', 'nebenfigur', [kap('K1')]),
      fig('h', 'hauptfigur', [kap('K1')]),
    ];
    const { tiersUsed, tierY } = computeSwimlaneLayout(figuren, order, 900);
    assert.deepStrictEqual(tiersUsed, ['hauptfigur', 'nebenfigur']);
    assert.strictEqual(tierY.hauptfigur, 0);
    assert.ok(tierY.nebenfigur > 0);
    assert.strictEqual(tierY.antagonist, undefined);
  });

  test('TIER_ORDER deckt jeden gerenderten Tier-Schlüssel ab', () => {
    const figuren = TIER_ORDER.map((t, i) => fig('f' + i, t, [kap('K1')]));
    const { tiersUsed } = computeSwimlaneLayout(figuren, order, 900);
    assert.deepStrictEqual(tiersUsed, TIER_ORDER);
  });

  test('zu nahe Figuren desselben Tiers stapeln in die nächste Zeile', () => {
    const figuren = [
      fig('a', 'hauptfigur', [kap('K1')]),
      fig('b', 'hauptfigur', [kap('K1')]),
      fig('c', 'hauptfigur', [kap('K1')]),
    ];
    const { layoutPerTier, nodePositions } = computeSwimlaneLayout(figuren, order, 900);
    assert.strictEqual(layoutPerTier.hauptfigur.maxRows, 3);
    assert.deepStrictEqual(nodePositions.map(n => n.y), [0, ROW_H, 2 * ROW_H]);
  });

  test('weit auseinanderliegende Figuren bleiben in einer Zeile', () => {
    const figuren = [
      fig('a', 'hauptfigur', [kap('K1')]),
      fig('b', 'hauptfigur', [kap('K4')]),
    ];
    const { COL_W, layoutPerTier } = computeSwimlaneLayout(figuren, order, 900);
    assert.ok(3 * COL_W >= MIN_DX, 'Testannahme: die zwei liegen weiter als MIN_DX auseinander');
    assert.strictEqual(layoutPerTier.hauptfigur.maxRows, 1);
  });

  test('ein Stapel schiebt das nächste Tier nach unten (kein Überlappen)', () => {
    const stacked = [
      fig('a', 'hauptfigur', [kap('K1')]),
      fig('b', 'hauptfigur', [kap('K1')]),
      fig('c', 'hauptfigur', [kap('K1')]),
      fig('n', 'nebenfigur', [kap('K1')]),
    ];
    const flat = [
      fig('a', 'hauptfigur', [kap('K1')]),
      fig('n', 'nebenfigur', [kap('K1')]),
    ];
    const withStack = computeSwimlaneLayout(stacked, order, 900);
    const withoutStack = computeSwimlaneLayout(flat, order, 900);
    assert.ok(withStack.tierY.nebenfigur > withoutStack.tierY.nebenfigur);
    const lowestHaupt = Math.max(...withStack.layoutPerTier.hauptfigur.items.map(i => i.row)) * ROW_H;
    assert.ok(withStack.tierY.nebenfigur > lowestHaupt);
  });

  test('deterministisch: gleiche Eingabe → identische Positionen', () => {
    const figuren = [
      fig('b', 'hauptfigur', [kap('K2')]),
      fig('a', 'hauptfigur', [kap('K2')]),
      fig('c', 'antagonist', [kap('K3', 4)]),
    ];
    const a = computeSwimlaneLayout(figuren, order, 900);
    const b = computeSwimlaneLayout(figuren, order, 900);
    assert.deepStrictEqual(
      a.nodePositions.map(n => [n.f.id, n.x, n.y]),
      b.nodePositions.map(n => [n.f.id, n.x, n.y]),
    );
  });

  test('leere Figurenliste → leeres, aber wohlgeformtes Layout', () => {
    const out = computeSwimlaneLayout([], order, 900);
    assert.deepStrictEqual(out.tiersUsed, []);
    assert.deepStrictEqual(out.nodePositions, []);
    assert.strictEqual(out.lastTierY, 0);
  });
});

describe('importanceBorderWidth', () => {
  test('1 ohne Auftritt, 4 für die wichtigste Figur des Buchs', () => {
    assert.strictEqual(importanceBorderWidth(0, 48), 1);
    assert.strictEqual(importanceBorderWidth(48, 48), 4);
    assert.strictEqual(importanceBorderWidth(0, 0), 1);
  });
  test('Szenenzahlen einer Haupt- und einer Nebenfigur bleiben unterscheidbar', () => {
    const w = [1, 9, 23, 48].map(n => importanceBorderWidth(n, 48));
    for (let i = 1; i < w.length; i++) assert.ok(w[i] - w[i - 1] >= 0.5, w.join(', '));
  });
});

describe('presenceAlpha', () => {
  test('relativ zum stärksten Kapitel des Buchs, ein einzelner Auftritt bleibt sichtbar', () => {
    assert.strictEqual(presenceAlpha(48, 48), 1);
    assert.ok(presenceAlpha(1, 48) >= 0.3);
    assert.ok(presenceAlpha(48, 48) - presenceAlpha(8, 48) > 0.2);
  });
});

describe('headerHitColumn', () => {
  test('trifft die Kopfzeile in Bildschirm-Koordinaten, unabhängig vom Zoom', () => {
    // Spalte 2 bei COL_W 200, Klick auf das Label.
    assert.strictEqual(headerHitColumn(HEADER_TOP + 2, 410, 200, 5, 14), 2);
  });
  test('Klick unterhalb der Kopfzeile ist kein Kapitel-Klick', () => {
    assert.strictEqual(headerHitColumn(HEADER_TOP + 40, 410, 200, 5, 14), -1);
  });
  test('Klick im Streifen der Graph-Steuerung darüber ist kein Kapitel-Klick', () => {
    assert.strictEqual(headerHitColumn(10, 410, 200, 5, 14), -1);
  });
  test('ausserhalb der Kapitelachse → -1', () => {
    assert.strictEqual(headerHitColumn(HEADER_TOP + 2, -300, 200, 5, 14), -1);
    assert.strictEqual(headerHitColumn(HEADER_TOP + 2, 1200, 200, 5, 14), -1);
  });
});

describe('headerHitColumn mit Label-Schritt', () => {
  test('nur beschriftete Spalten sind klickbar', () => {
    // step 3: Labels über 0, 3, 6 und der letzten (9).
    assert.strictEqual(headerHitColumn(HEADER_TOP + 2, 600, 200, 10, 14, 3), 3);
    assert.strictEqual(headerHitColumn(HEADER_TOP + 2, 400, 200, 10, 14, 3), -1);
    assert.strictEqual(headerHitColumn(HEADER_TOP + 2, 1800, 200, 10, 14, 3), 9);
  });
  test('Schritt aus der Spaltenbreite: mindestens 70 px je Label', () => {
    assert.strictEqual(headerStep(200), 1);
    assert.strictEqual(headerStep(30), 3);
    assert.strictEqual(isHeaderLabeled(4, 5, 3), true);
  });
});

describe('Kopfzeilen-Labels laufen nicht ineinander', () => {
  test('beschriftete Spalten liegen mindestens einen Schritt auseinander, die letzte ist dabei', () => {
    for (let n = 1; n <= 40; n++) for (let step = 1; step <= 6; step++) {
      const cols = Array.from({ length: n }, (_, i) => i).filter(i => isHeaderLabeled(i, n, step));
      assert.strictEqual(cols.at(-1), n - 1);
      cols.slice(1).forEach((c, k) => assert.ok(c - cols[k] >= step, `n=${n} step=${step}: ${cols}`));
    }
  });
  test('fitLabel kürzt auf die Breite und lässt Passendes ganz', () => {
    const measure = (t) => t.length * 10;
    assert.strictEqual(fitLabel('1. Der Vater', 120, measure), '1. Der Vater');
    assert.strictEqual(fitLabel('4. Der Unauffällige', 120, measure), '4. Der Unau…');
    assert.strictEqual(fitLabel('4. Der Unauffällige', 80, measure), '4. Der…');
    assert.strictEqual(fitLabel('Lang', 5, measure), '');
  });
});
