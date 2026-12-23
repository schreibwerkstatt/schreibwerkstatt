// Zitat-Statistik der Quellen-Karte: Zahlen folgen localeTag(uiLocale), also
// auch der in den Einstellungen gewaehlten Region — nicht fest de-CH/en-US.

import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis.window || {};
window.__app = { t: (k) => k };
window.Alpine = { store: (n) => (n === 'shell' ? { uiLocale: 'de' } : { selectedBookId: 1 }) };

const { configureLocaleRegion } = await import('../../public/js/utils/format.js');
const { sourcesMethods: sourcesManageMethods } = await import('../../public/js/sources/manage.js');

test('Zitatanteil und Zaehler folgen der eingestellten Region', () => {
  configureLocaleRegion('DE');
  try {
    const card = { ...sourcesManageMethods, quoteStats: { stat_pages: 3, quote_share: 0.125 } };
    assert.equal(card.quoteSharePercent(), `${new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(12.5)} %`);
    assert.equal(card.srcNum(12345), new Intl.NumberFormat('de-DE').format(12345));
    assert.equal(card.srcNum(null), '0');
  } finally {
    configureLocaleRegion('');
  }
});
