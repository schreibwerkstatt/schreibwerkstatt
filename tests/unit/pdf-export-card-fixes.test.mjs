// PDF-Export-Karte: Befundtexte (Schriftrollen, ISBN, Kopf/Fuss-Klemme,
// konkrete Bild-/Verweisliste), KDP-Prüfung (Schnittmarken nur mit Beschnitt,
// gezählte Seitenzahl aus book_publication), Seitenzahl-Schätzung (Ausschluss,
// Abschnittsumbrüche, Verzeichnis-Einträge, Spanne) und die Rennen der Karte
// (Speichern/Upload bei Profilwechsel, Buchwechsel während des Exports,
// Import-Fehlertext).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { defaultConfig } = require('../../lib/pdf-export-defaults');
const de = JSON.parse(readFileSync(new URL('../../public/js/i18n/de.json', import.meta.url), 'utf8'));
const en = JSON.parse(readFileSync(new URL('../../public/js/i18n/en.json', import.meta.url), 'utf8'));

const t = (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key);
// Wie t, kennt aber die Keys aus de.json (unbekannt → Key zurück, wie i18n.js).
const tDe = (key, params) => (de[key] ? (params ? `${key} ${JSON.stringify(params)}` : `L:${key}`) : key);

const nav = { selectedBookId: 7, tree: [], pages: [] };
globalThis.window = globalThis.window || {};
let factory = null;
window.Alpine = { data: (name, f) => { if (name === 'pdfExportCard') factory = f; }, store: (n) => (n === 'nav' ? nav : { uiLocale: 'de' }) };
window.__app = { t };
globalThis.Alpine = window.Alpine;
globalThis.document = { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };

const geo = await import('../../public/js/cards/pdf-export-geometry.js');
const presets = await import('../../public/js/cards/pdf-export-presets.js');
const { buildRenderWarnings, fontRoleLabel } = await import('../../public/js/cards/pdf-export-warnings.js');
const { registerPdfExportCard } = await import('../../public/js/cards/pdf-export-card.js');
registerPdfExportCard();

// ── B: Schriftrollen des Renderers ──────────────────────────────────────────
test('fontFallback: Renderer-Rollen mit Schnitt-Suffix werden übersetzt, kein roher Key', () => {
  const w = buildRenderWarnings({ renderWarnings: { fontFallbacks: [
    { role: 'body-italic', requested: 'X', used: 'Y' },
    { role: 'toc-title', requested: 'X', used: 'Y' },
    { role: 'heading-number', requested: 'X', used: 'Y' },
    { role: 'footnote-bolditalic', requested: 'X', used: 'Y' },
  ] } }, tDe);
  assert.ok(w[0].text.includes('pdfExport.fontRole.body') && w[0].text.includes('pdfExport.fontCut.italic'), w[0].text);
  assert.ok(w[1].text.includes('pdfExport.fontRole.tocTitle'), w[1].text);
  assert.ok(w[2].text.includes('pdfExport.fontRole.headingNumber'), w[2].text);
  assert.ok(w[3].text.includes('pdfExport.fontRole.footnote') && w[3].text.includes('pdfExport.fontCut.bolditalic'), w[3].text);
  for (const x of w) assert.ok(!x.text.includes('pdfExport.font.'), x.text);
});

test('jede Grund-Rolle aus lib/pdf-render/fonts.js hat einen Label-Key in de + en', () => {
  const src = readFileSync(new URL('../../lib/pdf-render/fonts.js', import.meta.url), 'utf8');
  const keys = new Set();
  for (const m of src.matchAll(/\b(?:reg|safeReg)\('([a-zA-Z-]+)'/g)) keys.add(m[1]);
  for (const m of src.matchAll(/regVariants\('([a-zA-Z-]+)'/g)) keys.add(m[1]);
  assert.ok(keys.size >= 15, `zu wenige Rollen gefunden: ${[...keys]}`);
  for (const role of keys) {
    const base = role.replace(/-(bolditalic|bold|italic)$/, '').replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    assert.ok(de['pdfExport.fontRole.' + base], `Rolle ${role}: pdfExport.fontRole.${base} fehlt`);
    assert.equal(fontRoleLabel((k) => de[k] || k, role), de['pdfExport.fontRole.' + base]);
  }
  for (const k of Object.keys(de).filter(k => k.startsWith('pdfExport.fontRole.') || k.startsWith('pdfExport.fontCut.'))) {
    assert.ok(en[k], `${k} fehlt in en.json`);
  }
});

// ── C: neue Renderer-Befunde ────────────────────────────────────────────────
test('isbnInvalid und headerFooterClamped erscheinen in der Liste', () => {
  const ids = (rw) => buildRenderWarnings({ renderWarnings: rw }, t).map(w => w.id);
  assert.ok(ids({ isbnInvalid: '978-3-16-148410-1' }).includes('isbnInvalid'));
  assert.ok(ids({ isbnInvalid: '' }).includes('isbnMissing'));
  assert.ok(!ids({ isbnInvalid: null }).some(id => id.startsWith('isbn')));
  assert.ok(ids({ headerFooterClamped: true }).includes('headerFooterClamped'));
  assert.ok(!ids({ headerFooterTruncated: [] }).includes('headerFooterTruncated'));
  const cut = buildRenderWarnings({ renderWarnings: { headerFooterTruncated: ['Langer Titel'] } }, t).find(w => w.id === 'headerFooterTruncated');
  assert.equal(cut.detail, 'Langer Titel');
  const inv = buildRenderWarnings({ renderWarnings: { isbnInvalid: '978-3-16-148410-1' } }, t)[0].text;
  assert.ok(inv.includes('978-3-16-148410-1'), inv);
  for (const k of ['pdfExport.warn.isbnInvalid', 'pdfExport.warn.isbnMissing', 'pdfExport.warn.headerFooterClamped', 'pdfExport.warn.headerFooterTruncated']) {
    assert.ok(de[k] && en[k], `${k} fehlt`);
  }
});

// ── M: konkrete Befunde ─────────────────────────────────────────────────────
test('Bilder unter dpi und Verweise ohne Ziel nennen die ersten Einträge', () => {
  const w = buildRenderWarnings({ dpiThreshold: 300, renderWarnings: {
    dpiWarnings: [{ src: 'https://example.org/a/b/foto-1.jpg?x=1', dpi: 120 }, { src: 'data:image/png;base64,AAA', dpi: 90 }],
    xrefUnresolved: [{ kind: 'chapter', target: '12', text: 'Kapitel Zwölf' }, { kind: 'page', target: '99', text: '' }],
  } }, t);
  const by = Object.fromEntries(w.map(x => [x.id, x]));
  assert.ok(by.lowRes.detail.includes('foto-1.jpg') && by.lowRes.detail.includes('120'), by.lowRes.detail);
  assert.ok(!by.lowRes.detail.includes('base64'), 'data:-URI ungekürzt');
  assert.ok(by.xrefUnresolved.detail.includes('Kapitel Zwölf') && by.xrefUnresolved.detail.includes('99'), by.xrefUnresolved.detail);
  const many = buildRenderWarnings({ renderWarnings: { xrefUnresolved: Array.from({ length: 9 }, (_, i) => ({ target: 'z' + i })) } }, t)[0];
  assert.ok(many.detail.includes('z0') && !many.detail.includes('z8') && many.detail.includes('pdfExport.warn.andMore'), many.detail);
});

// ── D: KDP-Schnittmarken nur mit Beschnitt ──────────────────────────────────
test('KDP-Prüfung: Schnittmarken zählen nur mit Beschnitt', () => {
  const base = { layout: { mirrorMargins: true, marginsMm: { left: 15, right: 10, top: 10, bottom: 10 } } };
  const noBleed = presets.kdpMarginWarnings({ ...base, print: { cropMarks: true, bleedMm: 0 } }, t, { counted: 200 });
  assert.ok(!noBleed.some(w => w.text.includes('kdpWarnCropMarks')), 'Schnittmarken ohne Beschnitt gemeldet');
  const bleed = presets.kdpMarginWarnings({ ...base, print: { cropMarks: true, bleedMm: 3 } }, t, { counted: 200 });
  assert.ok(bleed.some(w => w.text.includes('kdpWarnCropMarks')));
});

test('KDP-Prüfung: gezählte Seitenzahl schlägt die Schätzung, Spanne prüft gegen das Maximum', () => {
  const cfg = { layout: { mirrorMargins: true, marginsMm: { left: 13, right: 10, top: 10, bottom: 10 } }, print: {} };
  const counted = presets.kdpMarginWarnings(cfg, t, { counted: 140, estimate: { min: 400, max: 460 } });
  assert.ok(counted.some(w => w.ok === true), 'gezählte 140 Seiten → 9.53 mm reichen');
  const est = presets.kdpMarginWarnings(cfg, t, { estimate: { min: 400, max: 460 } });
  assert.ok(est.some(w => w.ok === false && w.text.includes('kdpWarnGutter')), 'Maximum 460 → 15.88 mm');
  assert.ok(est.some(w => w.text.includes('pagesEstimatedRange')));
  const c2 = { ...cfg, layout: { ...cfg.layout, marginsMm: { left: 5, right: 10, top: 10, bottom: 10 } }, print: {}, extras: {} };
  presets.applyKdpPreset(c2, { counted: 400 });
  assert.equal(c2.layout.marginsMm.left, 15.88);
});

// ── E: Seitenzahl-Schätzung ─────────────────────────────────────────────────
function book() {
  const pg = (id) => ({ id });
  return {
    tree: [
      { type: 'chapter', id: 1, depth: 1, pages: [pg(11), pg(12), pg(13)] },
      { type: 'chapter', id: 2, depth: 1, excluded: true, pages: [pg(21)] },
      { type: 'chapter', id: 3, depth: 2, parent_id: 2, pages: [pg(31)] },
      { type: 'chapter', id: 4, depth: 1, pages: [pg(41)] },
    ],
    tokEsts: { 11: { chars: 10000 }, 12: { chars: 10000 }, 13: { chars: 10000 }, 21: { chars: 500000 }, 31: { chars: 500000 }, 41: { chars: 10000 } },
  };
}

test('estimateInputs: ausgeschlossene Kapitel (kaskadiert) zählen nicht, unvollständige Stats → null', () => {
  const cfg = defaultConfig();
  const { tree, tokEsts } = book();
  const inp = geo.estimateInputs(cfg, tree, tokEsts);
  assert.equal(inp.chars, 40000);
  assert.equal(inp.chapters, 2);
  assert.equal(inp.sections, 3, 'nur das Kapitel mit drei Abschnitten trägt Abschnittstitel');
  const partial = { ...tokEsts };
  delete partial[41];
  assert.equal(geo.estimateInputs(cfg, tree, partial), null);
});

test('Schätzung: Abschnittsumbrüche und Verzeichnis-Einträge der Abschnitte kosten Seiten', () => {
  const cfg = defaultConfig();
  cfg.print.padToEvenPages = false;
  cfg.toc.enabled = true;
  const inp = { chars: 300000, chapters: 10, sections: 60 };
  cfg.chapter.pageStructure = 'flatten';
  const flat = geo.estimatePageCount(cfg, inp);
  cfg.chapter.pageStructure = 'nested';
  cfg.chapter.pageBreakBetweenPages = false;
  const nestedNoBreak = geo.estimatePageCount(cfg, inp);
  cfg.chapter.pageBreakBetweenPages = true;
  const nested = geo.estimatePageCount(cfg, inp);
  assert.ok(nestedNoBreak > flat && nested > nestedNoBreak + 20, `${flat} / ${nestedNoBreak} / ${nested}`);
  cfg.toc.includePages = false;
  const noTocPages = geo.estimatePageCount(cfg, { chars: 300000, chapters: 10, sections: 120 });
  cfg.toc.includePages = true;
  assert.ok(geo.estimatePageCount(cfg, { chars: 300000, chapters: 10, sections: 120 }) > noTocPages);
});

test('estimatePageRange: Spanne um die Schätzung, gerade Grenzen bei padToEvenPages', () => {
  const cfg = defaultConfig();
  cfg.print.padToEvenPages = true;
  const r = geo.estimatePageRange(cfg, { chars: 500000, chapters: 20, sections: 0 });
  assert.ok(r.min < r.max && r.min % 2 === 0 && r.max % 2 === 0, JSON.stringify(r));
  assert.equal(geo.estimatePageRange(cfg, { chars: 0 }), null);
});

// ── Karte: Rennen ───────────────────────────────────────────────────────────
function card() {
  const c = factory();
  c.activeProfile = { id: 1, name: 'P', config: { coverSpec: {} } };
  c.profiles = [{ id: 1, name: 'P' }, { id: 2, name: 'Q' }];
  c._takeSnapshot = () => {};
  c._flashSaved = () => {};
  c.$nextTick = async () => {};
  return c;
}

test('F: Speichern-Antwort eines inzwischen abgewählten Profils überschreibt das aktive nicht', async () => {
  const c = card();
  let release;
  globalThis.fetch = (url, opts) => new Promise((res) => {
    release = () => res({ ok: true, json: async () => ({ id: 1, name: 'P', config: { coverSpec: {} } }) });
  });
  const p = c.saveActiveProfile();
  c.activeProfile = { id: 2, name: 'Q', config: { coverSpec: {} } };
  release();
  await p;
  assert.equal(c.activeProfile.id, 2);
});

test('F: Profilwechsel während des Speicherns wird abgewiesen', async () => {
  const c = card();
  c.saving = true;
  c.activeProfileId = 2;
  let selected = false;
  c.selectProfile = async () => { selected = true; };
  await c.onProfilePick(2);
  assert.equal(selected, false);
  assert.equal(c.activeProfileId, 1);
});

test('F: Upload-Antwort setzt das Flag nur am Profil, für das hochgeladen wurde', async () => {
  const c = card();
  let release;
  globalThis.fetch = () => new Promise((res) => { release = () => res({ ok: true, json: async () => ({}) }); });
  const p = c.uploadBackCover({ type: 'image/png' });
  c.activeProfile = { id: 2, name: 'Q', config: { coverSpec: {} } };
  release();
  await p;
  assert.ok(!c.activeProfile.has_back_cover);
});

test('G: Buchwechsel während des Job-Starts startet kein Polling und bricht den Job ab', async () => {
  const c = card();
  const calls = [];
  let release;
  globalThis.fetch = (url, opts = {}) => {
    calls.push(`${opts.method || 'GET'} ${url}`);
    if (url === '/jobs/pdf-export') return new Promise((res) => { release = () => res({ ok: true, json: async () => ({ jobId: 'j1' }) }); });
    return Promise.resolve({ ok: true, json: async () => ({}) });
  };
  let polled = false;
  c._startPoll = () => { polled = true; };
  nav.selectedBookId = 7;
  const p = c._runExportJob({ scope: 'book', entityId: 7 });
  nav.selectedBookId = 8;
  c._resetExportRun();
  release();
  await p;
  nav.selectedBookId = 7;
  assert.equal(polled, false);
  assert.equal(c.currentJobId, null);
  assert.ok(calls.includes('DELETE /jobs/j1'), calls.join(', '));
});

test('G: Buchwechsel räumt die Befundliste', () => {
  const c = card();
  c.exportWarnings = [{ id: 'x', level: 'warn', text: 'x' }];
  c._onBookChangedPdf();
  assert.deepEqual(c.exportWarnings, []);
});

test('K: Import-Fehler zeigt den Server-Code (Schrift + Rolle)', async () => {
  const c = card();
  const realT = (k, p) => (de[k] ? de[k].replace(/\{(\w+)\}/g, (_, n) => (p && p[n] != null ? p[n] : `{${n}}`)) : k);
  window.__app.t = realT;
  try {
    globalThis.fetch = async () => ({ ok: false, json: async () => ({ error_code: 'FONT_NOT_ALLOWED', params: { role: 'tocTitle', family: 'Comic', weight: 400 } }) });
    const file = { text: async () => JSON.stringify({ type: 'pdf-export-profile', name: 'X', config: {} }) };
    await c.importProfileConfig(file);
    assert.ok(c.exportError.includes('Comic'), c.exportError);
    assert.ok(!c.exportError.includes('tocTitle'), 'Rolle roh: ' + c.exportError);
  } finally {
    window.__app.t = t;
  }
});

test('J: Profil-Limit gilt pro Konto, nicht pro Buch', () => {
  assert.ok(!/pro Buch/.test(de['pdfExport.error.PROFILE_LIMIT_REACHED']));
  assert.ok(!/per book/i.test(en['pdfExport.error.PROFILE_LIMIT_REACHED']));
});

test('H: Einfach-Modus meldet wirksame ausgeblendete Werte, Verso-Zeile sichtbar wenn abweichend', () => {
  const c = card();
  const cfg = defaultConfig();
  c.activeProfile = { id: 1, name: 'P', config: cfg };
  c.uiMode = 'simple';
  assert.deepEqual(c.hiddenExpertSettings(), []);
  cfg.cover.enabled = true;
  cfg.print.bleedMm = 3;
  cfg.print.cropMarks = true;
  assert.equal(c.hiddenExpertSettings().length, 3);
  c.uiMode = 'expert';
  assert.deepEqual(c.hiddenExpertSettings(), []);
  cfg.layout.headerCenter = '{chapter}';
  cfg.layout.headerVersoCenter = '';
  assert.equal(c.versoDiffers('header'), false, 'leere Verso-Zelle erbt Recto');
  cfg.layout.headerVersoCenter = '{title}';
  assert.equal(c.versoDiffers('header'), true);
});

test('A: Umschlag-Rücken lädt je Buch, offene Eingabe überlebt erneutes Öffnen', async () => {
  const c = card();
  nav.selectedBookId = 7;
  globalThis.fetch = async (url) => ({ ok: true, json: async () => ({ interior_page_count: 120, spine_text: 'R' }) });
  await c.loadCoverPub();
  assert.equal(c.coverPub.interior_page_count, 120);
  c.coverPub.spine_text = 'neu';
  assert.equal(c.coverPubDirty(), true);
  await c.loadCoverPub();
  assert.equal(c.coverPub.spine_text, 'neu');
  let body = null;
  globalThis.fetch = async (url, opts) => { body = JSON.parse(opts.body); return { ok: true, json: async () => body }; };
  assert.equal(await c.saveCoverPub(), true);
  assert.deepEqual(body, { interior_page_count: 120, spine_text: 'neu' });
  assert.equal(c.coverPubDirty(), false);
});

test('A: Publikation-Reiter und EPUB-Karte schreiben die Umschlag-Felder nicht zurück', async () => {
  const { withoutPdfCoverFields } = await import('../../public/js/book/publication-fields.js');
  assert.deepEqual(withoutPdfCoverFields({ isbn: '1', interior_page_count: 3, spine_text: 'x' }), { isbn: '1' });
  for (const f of ['public/js/book/book-settings/publication.js', 'public/js/cards/epub-export-card.js']) {
    const src = readFileSync(new URL('../../' + f, import.meta.url), 'utf8');
    assert.ok(src.includes('withoutPdfCoverFields('), `${f} schickt die volle Meta`);
  }
});

// ── Ohne Netz: jede Aktion meldet sich, keine wirft ──────────────────────────
test('ohne Netz: Speichern und Export melden den Fehler statt still zu scheitern', async () => {
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  const c = card();
  await c.saveActiveProfile();
  assert.equal(c.exportError, 'pdfExport.error.saveFailed');
  assert.equal(c.saving, false);
  const e = card();
  let started = false;
  e._runExportJob = async () => { started = true; };
  await e.exportPdf('interior');
  assert.equal(e.exportError, 'pdfExport.error.saveFailed');
  assert.equal(started, false, 'kein Export mit ungespeichertem Profil');
});

test('ohne Netz: Umschlag-Bilder und Profil-Aktionen melden den Fehler', async () => {
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  window.__app.appConfirm = async () => true;
  const c = card();
  for (const [name, run, field] of [
    ['uploadBackCover', () => c.uploadBackCover({ type: 'image/png' }), 'backCoverError'],
    ['removeBackCover', () => c.removeBackCover(), 'backCoverError'],
    ['uploadSpineImage', () => c.uploadSpineImage({ type: 'image/png' }), 'spineImageError'],
    ['removeSpineImage', () => c.removeSpineImage(), 'spineImageError'],
    ['createProfile', () => c._createProfileNamed('Neu'), 'exportError'],
    ['deleteProfile', () => c.deleteProfile(2), 'exportError'],
    ['setDefaultProfile', () => c.setDefaultProfile(2), 'exportError'],
  ]) {
    c[field] = '';
    await run();
    assert.ok(c[field], `${name} setzt ${field}`);
  }
  assert.equal(c.backCoverUploading, false);
  assert.equal(c.creating, false);
  assert.equal(c.profiles.length, 2);
});

test('neue Befunde: Umschlagbild, Seitenzahl aus anderem Satz, doppelte Nummern, leere Kapitel', () => {
  const w = buildRenderWarnings({ dpiThreshold: 300, renderWarnings: {
    dpiWarnings: [{ role: 'front', dpi: 168, px: 1024 }],
    pageCountOtherSetup: 1286,
    doubleNumbered: ['Kapitel 1'],
    emptyChapters: ['Eins', 'Zwei'],
  } }, t);
  const by = Object.fromEntries(w.map(x => [x.id, x]));
  assert.ok(by.lowRes.detail.includes('168') && by.lowRes.detail.includes('pdfExport.warn.imageRole.front'), by.lowRes.detail);
  assert.ok(by.pageCountOtherSetup.text.includes('1286'));
  assert.ok(by.doubleNumbered.text.includes('pdfExport.warn.doubleNumberedOne'));
  assert.equal(by.doubleNumbered.detail, 'Kapitel 1');
  assert.equal(by.emptyChapters.detail, 'Eins, Zwei');
  for (const k of ['imageRole.front', 'imageRole.back', 'imageRole.spine', 'pageCountOtherSetup', 'doubleNumbered', 'doubleNumberedOne', 'emptyChapters', 'emptyChaptersOne']) {
    assert.ok(de['pdfExport.warn.' + k] && en['pdfExport.warn.' + k], `${k} fehlt`);
  }
  assert.deepEqual(buildRenderWarnings({ renderWarnings: { pageCountOtherSetup: null, doubleNumbered: [], emptyChapters: [] } }, t), []);
});
