'use strict';
// Header/Footer-Stempler. Wird im zweiten Pass nach Body-Render über
// bufferedPageRange auf jede Body-Page angewandt. Token-Replacement für
// {title}/{author}/{chapter}/{pageTitle}/{page}/{pages}.

// Tokens für Header/Footer:
//   {title}     – Buchtitel (book.name)
//   {author}    – Autorname
//   {chapter}   – Aktueller Kapitelname (textuell)
//   {pageTitle} – Aktueller Seitenname (textuell), Fallback Kapitel
//   {page}      – Aktuelle Seitenzahl (Zahl, ab pageNumberStart)
//   {pages}     – Gesamtanzahl Body-Seiten (Zahl)
// Ein Durchgang mit Replacer-FUNKTION, nie Ersetzungs-Strings: Titel sind
// User-Text, und in einem Ersetzungs-String liest String#replace `$$`, `$&`,
// `$'`, `` $` `` und `$1` als Muster («Mehr $$ verdienen» → «Mehr $ verdienen»).
// Ein Durchgang zudem, damit ein Titel, der selbst «{page}» enthält, nicht vom
// nächsten Token-Schritt erneut ersetzt wird.
function _replaceTokens(s, ctx) {
  const value = {
    title: () => ctx.title || '',
    author: () => ctx.author || '',
    chapter: () => ctx.chapter || '',
    pageTitle: () => ctx.pageTitle || ctx.chapter || '',
    page: () => (ctx.page != null ? String(ctx.page) : ''),
    pages: () => (ctx.pages != null ? String(ctx.pages) : ''),
  };
  return String(s || '').replace(/\{(title|author|chapter|pageTitle|pages|page)\}/g, (_, k) => value[k]());
}

// pdfkit prüft bei jedem text()-Call, ob `doc.y` ausserhalb der writable area
// (margins.top..page.height-margins.bottom) liegt; falls ja, wird automatisch
// eine neue Seite eingefügt. Header (im Top-Margin) und Footer (im
// Bottom-Margin) liegen genau dort. Lösung: Margins für die Header-/Footer-
// Phase auf 0 setzen, schreiben, dann zurücksetzen.
// fonts (optional): { header: { key, size, color }, footer: { key, size, color } }
// — Schriftbild pro Zeile. Fehlt es, gilt der Default (body-Font, 9pt, #666666).
// Kopf- und Fusszeile dürfen unterschiedliche Schrift/Grösse/Farbe tragen; die
// Breitenmessung (widthOfString) muss darum je Zeile die passende Font aktiv haben.
//
// Lage: Kopfzeile über, Fusszeile unter dem Satzspiegel, Abstand aus der
// Schriftgrösse abgeleitet (`hfRowY`). Reicht der Rand dafür nicht, wird die
// Zeile ins Endformat geklemmt (nie in Beschnitt oder Markenrand,
// `ctx.trimOffsetPt` = Abstand Medienkante → Endformat) —
// Rückgabe `true` heisst: geklemmt oder in den Satzspiegel gerückt
// (Befund `meta.headerFooterClamped`).
function _drawHeaderFooter(doc, layout, ctx, outerMargins, fonts) {
  const skipHeader = !!ctx.skipHeader;
  const skipFooter = !!ctx.skipFooter;
  if (skipHeader && skipFooter) return false;
  const DEFAULT_SPEC = { key: 'body', size: 9, color: '#666666' };
  const headerSpec = (fonts && fonts.header) || DEFAULT_SPEC;
  const footerSpec = (fonts && fonts.footer) || DEFAULT_SPEC;
  // Font-Variant je Slot: bold/italic wählen den vorregistrierten Variant-Key
  // (z.B. header-bolditalic). Fällt der Variant-Key mangels Registrierung aus,
  // regelt safeReg beim Font-Setup den Fallback auf die Basis-Familie.
  const variantKey = (baseKey, style) => {
    if (style.bold && style.italic) return `${baseKey}-bolditalic`;
    if (style.bold)   return `${baseKey}-bold`;
    if (style.italic) return `${baseKey}-italic`;
    return baseKey;
  };
  const applySlot = (spec, style) =>
    doc.font(variantKey(spec.key, style)).fontSize(spec.size).fillColor(spec.color);
  const { width } = doc.page;
  const pageW = width;
  // outerMargins beschreibt die Seitenränder OHNE Body-Inset, bereits nach der
  // Parität DIESER Seite gespiegelt (page-geometry.js#marginsFor). Header/Footer
  // muss am äusseren Rand stehen, auch wenn die Body-Page mit Inset-Margins
  // gerendert wurde. Danach werden die Ränder der Seite zurückgeschrieben, die
  // vorgefunden wurden — nicht die Aussenränder (sonst trüge eine Verso-Seite
  // hinterher die Recto-Ränder).
  const pageMargins = doc.page.margins;
  const origMargins = outerMargins ? { ...outerMargins } : { ...doc.page.margins };
  doc.save();
  doc.page.margins = { top: 0, right: origMargins.right, bottom: 0, left: origMargins.left };

  // Verso/Recto-Slot-Auflösung: bei isVerso & vorhandenem verso-Text diesen
  // verwenden, sonst Default (recto). Erlaubt unterschiedliche Inhalte pro
  // Seitenseite (klassisch: verso=Buchtitel, recto=Kapitel). Die Auszeichnung
  // (bold/italic/upper aus layout.hfStyle) folgt dem aufgelösten Slot: zeigt
  // eine Verso-Seite den Recto-Text, gilt auch die Recto-Auszeichnung.
  const isVerso = !!ctx.isVerso;
  const styleRoot = layout.hfStyle || {};
  const EMPTY_STYLE = { bold: false, italic: false, upper: false };
  // pos: 'Left' | 'Center' | 'Right'; zone: 'header' | 'footer'.
  const resolveSlot = (zone, pos) => {
    const rectoKey = zone + pos;              // headerLeft
    const versoKey = zone + 'Verso' + pos;    // headerVersoLeft
    const useVerso = isVerso && layout[versoKey] != null && String(layout[versoKey]).length > 0;
    const side = useVerso ? 'verso' : 'recto';
    const text = useVerso ? layout[versoKey] : layout[rectoKey];
    const style = (styleRoot[zone] && styleRoot[zone][side] && styleRoot[zone][side][pos.toLowerCase()]) || EMPTY_STYLE;
    return { text, style };
  };

  const innerW = pageW - origMargins.left - origMargins.right;
  const hdr = hfRowY('header', { size: headerSpec.size, margins: origMargins, pageH: doc.page.height, trimOffsetPt: ctx.trimOffsetPt || 0 });
  const ftr = hfRowY('footer', { size: footerSpec.size, margins: origMargins, pageH: doc.page.height, trimOffsetPt: ctx.trimOffsetPt || 0 });
  const headerY = hdr.y;
  const footerY = ftr.y;
  const clamped = (!skipHeader && hdr.clamped) || (!skipFooter && ftr.clamped);
  const GAP = 12;

  // Drei Slots auf EINER Zeile. Passen sie nicht nebeneinander, teilen sich die
  // langen den Platz (`_fairWidths`) und werden mit «…» gekürzt; der ungekürzte
  // Text geht nach `ctx.truncated` (Befund `meta.headerFooterTruncated`), einmal
  // je Text: Schlüssel ohne die Seitenzahl, sonst zählte jede Seite für sich.
  // Gesetzt wird ohne `width`: damit bräche pdfkit trotz `lineBreak: false` um,
  // und die Zeile liefe in den Satzspiegel.
  const writeRow = (zone, y, spec) => {
    // Token-Ersetzung + optionale Versalien pro Slot. Ein Umbruch im Titel wird
    // zum Leerzeichen — pdfkit setzte sonst eine zweite Zeile.
    const slots = ['Left', 'Center', 'Right'].map((pos) => {
      const { text, style } = resolveSlot(zone, pos);
      let txt = text ? _replaceTokens(text, ctx).replace(/\s*[\r\n]+\s*/g, ' ') : '';
      if (txt && style.upper) txt = txt.toUpperCase();
      if (!txt.trim()) return { txt: '', style, w: 0 };
      // Breite mit der zugehörigen Font-Variante messen.
      applySlot(spec, style);
      return { txt, style, w: doc.widthOfString(txt), key: _replaceTokens(text, { ...ctx, page: null }) };
    });
    const filled = slots.filter(s => s.txt);
    const avail = innerW - Math.max(0, filled.length - 1) * GAP;
    const widths = _fairWidths(filled.map(s => s.w), avail);
    filled.forEach((s, i) => {
      if (s.w <= widths[i]) return;
      if (ctx.truncated && !ctx.truncated.has(s.key)) ctx.truncated.set(s.key, s.txt.trim());
      applySlot(spec, s.style);
      s.txt = _truncateToWidth(doc, s.txt, widths[i]);
      s.w = doc.widthOfString(s.txt);
    });
    const [L, C, R] = slots;
    const put = (slot, x) => {
      if (!slot.txt) return;
      applySlot(spec, slot.style);
      doc.text(slot.txt, origMargins.left + x, y, { lineBreak: false });
    };
    put(L, 0);
    // Mittig, ausser ein langer Rand-Slot reicht bis dorthin: dann weicht die
    // Mitte aus.
    const min = L.txt ? L.w + GAP : 0;
    const max = innerW - C.w - (R.txt ? R.w + GAP : 0);
    put(C, Math.max(min, Math.min(max, (innerW - C.w) / 2)));
    put(R, innerW - R.w);
  };

  if (!skipHeader) writeRow('header', headerY, headerSpec);
  if (!skipFooter) writeRow('footer', footerY, footerSpec);

  if ((!skipHeader && layout.headerRule) || (!skipFooter && layout.footerRule)) {
    doc.save();
    doc.lineWidth(0.5).strokeColor('#999999');
    if (!skipHeader && layout.headerRule) {
      const y = headerY + hdr.lineH + headerSpec.size * 0.35;
      doc.moveTo(origMargins.left, y).lineTo(origMargins.left + innerW, y).stroke();
    }
    if (!skipFooter && layout.footerRule) {
      const y = footerY - 4;
      doc.moveTo(origMargins.left, y).lineTo(origMargins.left + innerW, y).stroke();
    }
    doc.restore();
  }

  doc.page.margins = pageMargins;
  doc.restore();
  return clamped;
}

// Verteilt `avail` auf Slots mit den natürlichen Breiten `ws`: wer unter dem
// gleichen Anteil bleibt, behält seine Breite (die Seitenzahl neben einem langen
// Titel), den Rest teilen sich die längeren zu gleichen Teilen.
function _fairWidths(ws, avail) {
  const out = new Array(ws.length).fill(0);
  let rest = Math.max(0, avail), open = ws.length;
  for (const i of ws.map((_, k) => k).sort((a, b) => ws[a] - ws[b])) {
    out[i] = Math.min(ws[i], rest / open);
    rest -= out[i];
    open -= 1;
  }
  return out;
}

// Kürzt `text` mit «…» auf `maxW` (pt), gemessen mit der am `doc` aktiven Schrift.
function _truncateToWidth(doc, text, maxW) {
  const chars = Array.from(text);
  let lo = 0, hi = chars.length;
  const cut = (n) => chars.slice(0, n).join('').trimEnd() + '…';
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (doc.widthOfString(cut(mid)) <= maxW) lo = mid; else hi = mid - 1;
  }
  return cut(lo);
}

// Abstand Kopfzeile ↔ Satzspiegel bzw. Satzspiegel ↔ Fusszeile, relativ zur
// Zeilen-Schriftgrösse (bei 9 pt die klassischen ~11 pt bzw. ~10 pt).
const HF_GAP_EM = { header: 1.25, footer: 1.1 };
const HF_LINE_EM = 1.2;
// Sicherheitsabstand zur Schnittkante: Text näher als 3 mm am Beschnitt
// riskiert die Druckerei-Toleranz.
const HF_SAFE_PT = 3 * 72 / 25.4;

// Oberkante (pdfkit-y) einer Kopf- bzw. Fusszeile. Geklemmt in
// [Beschnitt + Sicherheitsabstand, Seitenhöhe − Beschnitt − Sicherheitsabstand];
// `clamped`, wenn die Zeile verschoben werden musste oder in den Satzspiegel
// ragt.
function hfRowY(zone, { size = 9, margins, pageH, trimOffsetPt = 0 }) {
  const lineH = size * HF_LINE_EM;
  const gap = Math.max(2, size * HF_GAP_EM[zone]);
  const minY = trimOffsetPt + HF_SAFE_PT;
  const maxY = pageH - trimOffsetPt - HF_SAFE_PT - lineH;
  let y = zone === 'header' ? margins.top - gap - lineH : pageH - margins.bottom + gap;
  let clamped = false;
  if (y < minY) { y = minY; clamped = true; }
  if (y > maxY) { y = maxY; clamped = true; }
  // In den Satzspiegel gerückt (Kollision mit dem Text)?
  if (zone === 'header' && y + lineH > margins.top) clamped = true;
  if (zone === 'footer' && y < pageH - margins.bottom) clamped = true;
  return { y, lineH, clamped };
}

// Schnittmarken im Markenrand ausserhalb der BleedBox (wie beim Umschlag,
// lib/pdf-cover-render.js): je Ecke eine Verlängerung der vertikalen und der
// horizontalen Trim-Linie, CROP_MARK_LEN_PT lang von der Medienkante nach
// innen — sie endet CROP_MARK_GAP_PT vor der BleedBox. Der Markenrand
// (CROP_SLUG_PT je Seite) existiert nur mit Schnittmarken.
const CROP_MARK_GAP_PT = 1 * 72 / 25.4;
const CROP_MARK_LEN_PT = 5 * 72 / 25.4;
const CROP_SLUG_PT = CROP_MARK_GAP_PT + CROP_MARK_LEN_PT;

// `trim` = Abstand Medienkante → Endformat (Beschnitt + Markenrand). pdfkit
// zeichnet mit Ursprung oben links.
function _drawCropMarks(doc, trim) {
  const w = doc.page.width, h = doc.page.height;
  const L = trim, T = trim, R = w - trim, B = h - trim;
  const len = CROP_MARK_LEN_PT;
  doc.save();
  doc.lineWidth(0.25).strokeColor('#000000').undash();
  const seg = (x1, y1, x2, y2) => doc.moveTo(x1, y1).lineTo(x2, y2).stroke();
  seg(L, 0, L, len);  seg(0, T, len, T);           // oben-links
  seg(R, 0, R, len);  seg(w - len, T, w, T);       // oben-rechts
  seg(L, h - len, L, h);  seg(0, B, len, B);       // unten-links
  seg(R, h - len, R, h);  seg(w - len, B, w, B);   // unten-rechts
  doc.restore();
}

module.exports = { _drawHeaderFooter, _replaceTokens, _drawCropMarks, hfRowY, CROP_SLUG_PT, CROP_MARK_GAP_PT, CROP_MARK_LEN_PT };
