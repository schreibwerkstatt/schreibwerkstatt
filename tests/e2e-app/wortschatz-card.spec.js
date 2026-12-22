// Wortschatz-Karte gegen die ECHTE App (playwright.app.config.js).
//
// Warum diese Schicht und nicht ein Fixture-Harness: die drei Ranglisten liegen in
// einem `<template x-if="wortschatzHasResult">` und kommen ueber den String-Include
// (`<!-- @include wortschatz-terms -->`) herein. Beides wird erst mit ECHTEN Daten
// wirklich ausgefuehrt — der Smoke oeffnet die Karte, sieht aber nur den
// Leer-Hinweis, weil es fuer das Seed-Buch noch keine Analyse gibt. Ein Tippfehler
// in einer Expression der Fragmente faende dort niemand.
//
// Der Test loest den Scan ueber die App selbst aus (Knopf → Job → Polling) und
// prueft danach jeden der vier Reiter. Die Wortwolke braucht diese Schicht
// zusaetzlich, weil d3-cloud jedes Wort auf einem Canvas misst.

const { test, expect } = require('@playwright/test');
const { attachConsoleGuard } = require('../e2e/_helpers/console-guard');
const { bootApp, selectSeededBook } = require('./_helpers/app');

test.describe.configure({ mode: 'serial' });

test('Wortschatz: Scan laeuft, alle Reiter rendern mit Daten', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  await selectSeededBook(page);

  await page.evaluate(() => window.__app.toggleWortschatzCard());
  const card = page.locator('.card--wortschatz');
  await expect(card).toBeVisible();

  // Scan anstossen und auf das Ergebnis warten. Der Job ist reine Arithmetik ohne
  // KI-Call — er braucht fuer das Seed-Buch Bruchteile einer Sekunde, das Polling
  // der Karte laeuft im Sekundentakt.
  await card.getByRole('button', { name: /Analysieren|Analyse/i }).click();
  await page.waitForFunction(
    () => !!window.Alpine.$data(document.querySelector('.card--wortschatz')).wortschatzData?.stats,
    null,
    { timeout: 60000 },
  );

  // Reiter 1: Lieblingswoerter. Das Seed-Buch hat keine Vergleichsbuecher desselben
  // Besitzers, also gibt es kein Referenzkorpus — die Keyness-Spalte bleibt
  // ausgeblendet und es kann keine 'key'-Zeile geben. Genau der Zustand, den die
  // Karte aushalten muss (eine Spalte voller „–" waere Rauschen).
  const termRows = card.locator('div[x-show="wortschatzTab === \'terms\'"] tbody tr');
  await expect.poll(() => termRows.count()).toBeGreaterThan(0);

  // Reiter 2: Wendungen.
  await card.getByRole('tab', { name: /Wendungen/ }).click();
  const phraseRows = card.getByRole('tabpanel').locator('tbody tr');
  await expect.poll(() => phraseRows.count()).toBeGreaterThan(0);

  // Reiter 3: Einmalwoerter — in der Reihenfolge der Auswahl (Rang-Spalte). Ohne
  // Referenzkorpus gibt es kein „sonst nie", die Auswahl ist dann: laengstes zuerst.
  await card.getByRole('tab', { name: /Einmalwörter/ }).click();
  const hapaxRows = card.getByRole('tabpanel').locator('tbody tr');
  await expect.poll(() => hapaxRows.count()).toBeGreaterThan(0);
  const hapax = await hapaxRows.evaluateAll(
    (rows) => rows.map((r) => ({
      rank: Number(r.querySelector('td').textContent.trim()),
      len: r.querySelector('td.wortschatz-term span').textContent.trim().length,
    })),
  );
  expect(hapax[0].rank).toBe(1);
  expect(hapax[0].len).toBeGreaterThanOrEqual(hapax[hapax.length - 1].len);
  await expect(card.getByRole('tabpanel').locator('.wortschatz-kind:visible')).toHaveCount(0);

  // Reiter 5 + 6: Kapitel-Band und Figuren-Idiolekt rendern (Figuren darf leer sein —
  // dann steht der Hinweis mit der Mindestmenge da, keine leere Tabelle).
  await card.getByRole('tab', { name: /^Kapitel \(/ }).click();
  const chapterRows = card.locator('div[x-show="wortschatzTab === \'chapters\'"] tbody tr');
  await expect.poll(() => chapterRows.count()).toBeGreaterThan(0);
  await card.getByRole('tab', { name: /^Figuren \(/ }).click();
  const figPane = card.locator('div[x-show="wortschatzTab === \'figures\'"]');
  await expect(figPane).toBeVisible();
  await expect.poll(async () => (await figPane.locator('tbody tr').count())
    + (await figPane.locator('.muted-msg:visible').count())).toBeGreaterThan(0);

  // Reiter 4: Wortwolke. Braucht die echte App, weil d3-cloud jedes Wort auf
  // einem Canvas misst — im Fixture-Harness gaebe es nichts zu messen. Der
  // Keyness-Modus ist hier gesperrt (kein Referenzkorpus, siehe oben) und muss
  // sichtbar bleiben statt zu verschwinden.
  await card.getByRole('tab', { name: /^Wolke$/ }).click();
  const words = card.locator('.wortschatz-cloud .wortschatz-cloud-word');
  await expect.poll(() => words.count(), { timeout: 30000 }).toBeGreaterThan(0);
  await expect(card.getByRole('button', { name: /Auffälligkeit/ })).toBeDisabled();

  // Deterministisch: derselbe Datenstand muss dieselbe Anordnung ergeben, sonst
  // sind zwei Scans nicht vergleichbar.
  const first = await words.evaluateAll(
    (els) => els.map((e) => `${e.textContent}@${e.getAttribute('transform')}`),
  );
  await page.evaluate(() => {
    window.Alpine.$data(document.querySelector('.card--wortschatz')).wsBuildCloud();
  });
  await expect.poll(() => words.count(), { timeout: 30000 }).toBe(first.length);
  const second = await words.evaluateAll(
    (els) => els.map((e) => `${e.textContent}@${e.getAttribute('transform')}`),
  );
  expect(second).toEqual(first);

  // Reiterwechsel melden das Nutzungs-Event `wortschatz.tab` (Katalog-Allowlist:
  // ein unbekanntes Event verwürfe der Server still).
  const tabEvent = page.waitForRequest((r) => r.url().endsWith('/usage/event')
    && r.method() === 'POST' && (r.postData() || '').includes('"wortschatz.tab"'));
  await card.getByRole('tab', { name: /Wendungen/ }).click();
  expect(JSON.parse((await tabEvent).postData()).meta).toEqual({ tab: 'phrases' });

  // Selbst auffrischen: meldet der Lesepfad, dass der Text seit dem Scan geändert
  // wurde (`outdated`), misst die Karte ohne Klick neu — und nur einmal.
  let scans = 0;
  page.on('request', (r) => { if (r.url().endsWith('/jobs/lexicon-scan') && r.method() === 'POST') scans++; });
  await page.route(/\/lexicon\/\d+$/, async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    await route.fulfill({ response: res, json: { ...json, outdated: true } });
  }, { times: 1 });
  await page.evaluate(() => window.Alpine.$data(document.querySelector('.card--wortschatz')).loadWortschatz());
  await expect.poll(() => scans, { timeout: 10000 }).toBe(1);
  await page.waitForFunction(
    () => !window.Alpine.$data(document.querySelector('.card--wortschatz')).wortschatzLoading,
    null,
    { timeout: 60000 },
  );
  await expect(card.locator('.tag:visible')).toHaveCount(0);
  expect(scans).toBe(1);

  guard.assertClean('Wortschatz-Karte mit Analyse');
});
