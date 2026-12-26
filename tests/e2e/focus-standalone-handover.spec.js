// Übergaben des Standalone-Focus-Editors in Chromium (Android-WebView). Die
// Kompositions-Prüfung läuft nur hier: sie braucht CDP (`Input.imeSetComposition`).
const { test, expect } = require('./_helpers/fixtures');
const { registerHandover, caretAt, save, merge, block } = require('./_helpers/focus-standalone-handover');

registerHandover();

test('replaceContent lehnt während einer offenen Komposition ab, danach nicht mehr', async ({ page }) => {
  await caretAt(page, 'a');
  await page.keyboard.type(' ');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.imeSetComposition', { text: 'schreib', selectionStart: 7, selectionEnd: 7 });
  await save(page);
  expect(await merge(page)).toBe(false);
  await cdp.send('Input.insertText', { text: 'schreibe' });
  expect(await block(page, 'a')).toBe('Hallo schreibe');
  await save(page);
  expect(await merge(page)).toBe(true);
  expect(await block(page, 'c')).toBe('Ende fremd');
});
