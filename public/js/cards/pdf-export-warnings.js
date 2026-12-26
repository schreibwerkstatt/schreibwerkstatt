// Befunde eines PDF-Exports als Liste — statt eines einzelnen 8-s-Toasts, der
// nur den ersten Befund zeigte und verschwand, bevor man ihn lesen konnte.
//
// Eingang ist das Job-Result von /jobs/pdf-export (routes/jobs/pdf-export.js):
// `renderWarnings` (Renderer-Befunde) plus die Norm-Felder `pdfa`/`pdfx` und die
// älteren Top-Level-Felder (`lowResImages`, `hyphenationDisabled`,
// `coverInInterior`), die ältere Server-Stände noch allein liefern. Jede Form
// wird toleriert (Zahl ODER Array, Bool ODER Familienliste), damit Server und
// Client nicht im Gleichschritt deployt werden müssen.
//
// Reine Funktion, keine Alpine-Bindung. Texte kommen ausschliesslich über `t`
// und werden im Partial per x-text gerendert (kein x-html-Sink). Zähl-Texte
// wählen ihre Form über `pluralKey` (`<key>` / `<key>One`, docs/i18n.md).

import { pluralKey } from '../i18n.js';

// Schriftrolle → Label. Der Renderer meldet Satz-Schlüssel
// (lib/pdf-render/fonts.js: `body-italic`, `toc-title`, `heading-number`,
// `footnote-bolditalic` …), das Profil camelCase-Rollen (`tocTitle`). Der
// Schnitt-Suffix wird abgetrennt und getrennt benannt; unbekannte Rollen
// fallen auf das Formular-Label, sonst auf den Rollennamen selbst.
const _CUTS = ['bolditalic', 'bold', 'italic'];
export function fontRoleParts(role) {
  let base = String(role || '');
  let cut = null;
  for (const c of _CUTS) {
    if (base.endsWith('-' + c)) { cut = c; base = base.slice(0, -(c.length + 1)); break; }
  }
  base = base.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
  return { base, cut };
}
export function fontRoleLabel(t, role) {
  const { base } = fontRoleParts(role);
  if (!base) return '?';
  for (const key of ['pdfExport.fontRole.' + base, 'pdfExport.font.' + base]) {
    const label = t(key);
    if (label !== key) return label;
  }
  return base;
}

// Erste Einträge einer Befundliste als eine Zeile, Rest als «und N weitere».
const DETAIL_MAX = 5;
function _detail(items, t) {
  const list = items.filter(Boolean);
  if (!list.length) return '';
  const head = list.slice(0, DETAIL_MAX).join(', ');
  const rest = list.length - DETAIL_MAX;
  return rest > 0 ? `${head} ${t('pdfExport.warn.andMore', { n: rest })}` : head;
}
// Bildquelle kurz: Dateiname statt ganzer URL, eingebettete Daten nur als Hinweis.
function _imageName(src, t) {
  const s = String(src || '');
  if (!s) return '';
  if (/^data:/i.test(s)) return t('pdfExport.warn.embeddedImage');
  const path = s.split(/[?#]/)[0];
  const name = path.slice(path.lastIndexOf('/') + 1) || path;
  return name.length > 40 ? name.slice(0, 39) + '…' : name;
}

const _count = (v) => (Array.isArray(v) ? v.length : (Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : 0));

const titles = (v) => (Array.isArray(v) ? v.map(s => String(s || '').trim()).filter(Boolean) : []);

/** @returns {{ id: string, level: 'warn'|'info', text: string, detail?: string }[]} */
export function buildRenderWarnings(result, t) {
  const r = result || {};
  const rw = r.renderWarnings || {};
  const out = [];
  const push = (id, level, key, params, detail = '') => out.push({ id, level, text: t(key, params), ...(detail ? { detail } : {}) });
  // Zähl-Befund: Form nach Anzahl, Zahl als {n}.
  const pushN = (id, level, key, n, params, detail) => push(id, level, pluralKey(key, n), { ...params, n }, detail);

  // ── Norm ───────────────────────────────────────────────────────────────
  if (r.pdfa?.requested) {
    // Prüfung lief, scheiterte aber technisch: gewichtiger als «kein Validator».
    if (r.pdfa.checkFailed) push('pdfaCheckFailed', 'warn', 'pdfExport.warn.pdfaCheckFailed');
    else if (!r.pdfa.validatorAvailable) push('pdfaNoValidator', 'info', 'pdfExport.warn.pdfaNoValidator');
    else if (r.pdfa.passed === false) push('pdfaFailed', 'warn', 'pdfExport.warn.pdfaFailed');
  }
  if (r.pdfx?.requested && !r.pdfx.applied) push('pdfxNotApplied', 'warn', 'pdfExport.warn.pdfxNotApplied');

  // ── Satz ───────────────────────────────────────────────────────────────
  // Silbentrennung: neue Form Bool, alte Form Familienliste (Top-Level).
  const hyphFams = Array.isArray(r.hyphenationDisabled) ? r.hyphenationDisabled
    : (Array.isArray(rw.hyphenationDisabled) ? rw.hyphenationDisabled : []);
  if (hyphFams.length) push('hyphenation', 'warn', 'pdfExport.warn.hyphenationFonts', { fonts: hyphFams.join(', ') });
  else if (rw.hyphenationDisabled === true) push('hyphenation', 'warn', 'pdfExport.warn.hyphenation');

  const fallbacks = Array.isArray(rw.fontFallbacks) ? rw.fontFallbacks : [];
  for (const [i, f] of fallbacks.entries()) {
    const { cut } = fontRoleParts(f?.role);
    const params = {
      role: f?.role ? fontRoleLabel(t, f.role) : '?',
      requested: f?.requested || '?',
      used: f?.used || '?',
    };
    if (cut) push('fontFallback' + i, 'warn', 'pdfExport.warn.fontFallbackCut', { ...params, cut: t('pdfExport.fontCut.' + cut) });
    else push('fontFallback' + i, 'warn', 'pdfExport.warn.fontFallback', params);
  }

  if (rw.footnoteFallback) push('footnoteFallback', 'warn', 'pdfExport.warn.footnoteFallback');
  const fnOver = _count(rw.footnoteOverflowPages);
  if (fnOver) pushN('footnoteOverflow', 'warn', 'pdfExport.warn.footnoteOverflow', fnOver);

  const xref = _count(rw.xrefUnresolved);
  if (xref) {
    const targets = Array.isArray(rw.xrefUnresolved)
      ? rw.xrefUnresolved.map(x => (x && typeof x === 'object' ? (x.text || x.target || '') : String(x || ''))).map(s => String(s).trim())
      : [];
    pushN('xrefUnresolved', 'warn', 'pdfExport.warn.xrefUnresolved', xref, undefined, _detail(targets, t));
  }

  // Zeichen, die keine Schrift der Kette führt (Array einzelner Zeichen).
  const glyphs = Array.isArray(rw.missingGlyphs) ? rw.missingGlyphs.filter(c => typeof c === 'string' && c) : [];
  if (glyphs.length) push('missingGlyphs', 'warn', 'pdfExport.warn.missingGlyphs', { chars: glyphs.join(' ') });

  // ── Bilder ─────────────────────────────────────────────────────────────
  const lowRes = rw.dpiWarnings != null ? _count(rw.dpiWarnings) : _count(r.lowResImages);
  if (lowRes) {
    const imgs = Array.isArray(rw.dpiWarnings)
      ? rw.dpiWarnings.map(d => {
        const name = d?.role ? t('pdfExport.warn.imageRole.' + d.role) : _imageName(d?.src, t);
        return name && Number.isFinite(Number(d?.dpi)) ? t('pdfExport.warn.imageDpi', { name, dpi: Math.round(Number(d.dpi)) }) : name;
      })
      : [];
    pushN('lowRes', 'warn', 'pdfExport.warn.lowRes', lowRes, { dpi: r.dpiThreshold || 300 }, _detail(imgs, t));
  }
  const oversize = _count(rw.oversizeImages);
  if (oversize) pushN('oversizeImages', 'info', 'pdfExport.warn.oversizeImages', oversize);
  const missingImg = _count(rw.missingImages);
  if (missingImg) pushN('missingImages', 'warn', 'pdfExport.warn.missingImages', missingImg);

  // ── Druck ──────────────────────────────────────────────────────────────
  if (r.coverInInterior) push('coverInInterior', 'info', 'pdfExport.warn.coverInInterior');
  // Kopf-/Fusszeile an den Satzspiegel geklemmt: die Ränder sind zu schmal für
  // den Abstand, den die Zeile sonst hält.
  if (rw.headerFooterClamped) push('headerFooterClamped', 'warn', 'pdfExport.warn.headerFooterClamped');

  // Texte, die nebeneinander nicht auf die Zeile passten und mit «…» enden.
  const cutTexts = titles(rw.headerFooterTruncated);
  if (cutTexts.length) push('headerFooterTruncated', 'warn', 'pdfExport.warn.headerFooterTruncated', undefined, _detail(cutTexts, t));

  // ── Kapitel ────────────────────────────────────────────────────────────
  const double = titles(rw.doubleNumbered);
  if (double.length) pushN('doubleNumbered', 'warn', 'pdfExport.warn.doubleNumbered', double.length, undefined, _detail(double, t));
  const empty = titles(rw.emptyChapters);
  if (empty.length) pushN('emptyChapters', 'warn', 'pdfExport.warn.emptyChapters', empty.length, undefined, _detail(empty, t));

  // ── Umschlag ───────────────────────────────────────────────────────────
  // Rückenbreite aus einer Seitenzahl, die mit anderem Satz gezählt wurde.
  if (rw.pageCountOtherSetup > 0) push('pageCountOtherSetup', 'warn', 'pdfExport.warn.pageCountOtherSetup', { n: rw.pageCountOtherSetup });
  // Klappentext eingepasst (lib/pdf-cover-render.js): gekürzt wiegt schwerer
  // als nur verkleinert, beide können zusammen auftreten.
  const shrunk = Number(rw.blurbShrunkPt);
  if (rw.blurbShrunkPt != null && Number.isFinite(shrunk) && shrunk > 0) push('blurbShrunk', 'info', 'pdfExport.warn.blurbShrunk', { size: shrunk });
  if (rw.blurbTruncated) push('blurbTruncated', 'warn', 'pdfExport.warn.blurbTruncated');
  // Barcode an, aber keine gültige ISBN: Barcode entfällt. '' = keine ISBN.
  if (typeof rw.isbnInvalid === 'string') {
    if (rw.isbnInvalid.trim()) push('isbnInvalid', 'warn', 'pdfExport.warn.isbnInvalid', { isbn: rw.isbnInvalid.trim() });
    else push('isbnMissing', 'warn', 'pdfExport.warn.isbnMissing');
  }

  return out;
}
