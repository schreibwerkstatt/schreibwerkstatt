const { test, expect } = require('./_helpers/fixtures');

// Diagramm-Rückfall der Leseansicht (public/js/share-reader/diagrams.js): ein
// im Browser gerendertes Diagramm folgt einem Themewechsel des Lesers.
const URL = '/tests/fixtures/share-diagrams-harness.html';

test('Themewechsel zeichnet das Rückfall-Diagramm im neuen Theme', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.mermaid-render svg')).toHaveAttribute('data-theme', 'light');
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  await expect(page.locator('.mermaid-render svg')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('.mermaid-render')).toHaveCount(1);
});

test('Systemwechsel (Theme «auto») zeichnet ebenfalls neu', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.mermaid-render svg')).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('.mermaid-render svg')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('.mermaid-render')).toHaveCount(1);
});
