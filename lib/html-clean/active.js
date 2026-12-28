'use strict';
// Aktive Inhalte (Skripte, Handler, Script-URLs), erste Stufe von
// lib/html-clean.js#cleanPageHtml.

const { _parseFragment, _serialize } = require('./dom');

// Aktive Inhalte aus Page-HTML entfernen: `<script>`-Elemente, Event-Handler-
// Attribute (`onerror`, `onclick`, …) und Script-URLs in Link-/Quell-Attributen.
//
// Why: Seiten-HTML wird an mehreren Stellen unescaped in eine Seite gerendert —
// am kritischsten `content_html` in der öffentlichen SSR-Leseansicht des
// Share-Links ([routes/share/reader.js]). Dass daraus bisher kein Stored XSS
// wird, hängt allein an der CSP ohne `'unsafe-inline'` im `script-src`
// ([lib/csp.js]#buildCspHeader) — eine einzige Direktive als einzige Schicht.
// Der Editor selbst kann nichts davon erzeugen; die Schreibwege sind aber offen
// (`POST /content/…`, Blog-Import, Migration-Bundle, Fassungs-Restore), und HTML
// aus fremder Quelle darf nicht darauf angewiesen sein, dass eine Header-Zeile
// stimmt.
//
// Bewusst KEIN Tag-Allowlist-Sanitizer: `iframe`/`object` (WordPress-Embeds in
// Blog-Büchern), `style`-Blöcke, `data:`-Bild-URIs (Fassungs-Export) und die
// Marker-Spans der Quellen-/Querverweis-SSoT müssen durchgehen. Entfernt wird
// nur, was Skript AUSFÜHRT — nicht, was Inhalt darstellt.
// Der Vorab-Test läuft auf der von Whitespace/Steuerzeichen befreiten Fassung,
// nicht auf dem Rohstring: `java\tscript:` navigiert im Browser, würde aber an
// einem Muster mit `javascript` vorbeilaufen und damit den Fast-Path nehmen.
// Falsch-Positive (Prosa über „JavaScript", ein Attribut wie `data-position=`)
// kosten nur einen Parse in einer Pipeline, die ohnehin mehrfach parst.
// Zeichenreferenzen dekodiert der Browser im Attributwert (`javascript&#58;`,
// `&#106;avascript:`, `java&Tab;script&colon;`) — der Vorab-Test sieht sie also
// dekodiert, sonst nähme genau dieses Markup den Fast-Path ungeparst. Grob
// reicht: der Test muss nur eine Obermenge treffen, das Strippen selbst macht
// der Parser mit vollständiger Dekodierung.
// `on…=` wird vom `=` aus rueckwaerts geprueft: vorwaerts liefe `on[a-z]+=` von jedem
// `on` eines Buchstabenlaufs bis an dessen Ende (quadratisch).
const _ACTIVE_PROBE = /<script|(?<=on[a-z]+)=|javascript:|vbscript:|data:text\/html/i;
const _PROBE_ENTITIES = { colon: ':', tab: '', newline: '' };

function _decodeForProbe(html) {
  return html
    .replace(/&#x([0-9a-f]+);?/gi, (_, h) => String.fromCodePoint(Math.min(parseInt(h, 16), 0x10ffff)))
    .replace(/&#(\d+);?/g, (_, d) => String.fromCodePoint(Math.min(parseInt(d, 10), 0x10ffff)))
    .replace(/&(colon|tab|newline);/gi, (_, n) => _PROBE_ENTITIES[n.toLowerCase()]);
}

function _mayContainActive(html) {
  const ws = /[\u0000-\u0020]+/g;
  const flat = html.replace(ws, '');
  if (_ACTIVE_PROBE.test(flat)) return true;
  return html.includes('&') && _ACTIVE_PROBE.test(_decodeForProbe(html).replace(ws, ''));
}

// Attribute, deren Wert der Browser als URL lädt bzw. navigiert.
const _URL_ATTRS = new Set(['href', 'src', 'action', 'formaction', 'poster', 'data', 'xlink:href']);

// SVG-Animation setzt Attribute zur Laufzeit: `<animate attributeName="href"
// to="javascript:…">` bzw. `<set>` schreibt die Script-URL erst nach dem
// Sanitizer ans `<a>`. Die Wert-Attribute (`values` ist eine `;`-Liste) werden
// darum wie URL-Attribute geprüft, und ein Animations-Element, das ein
// URL-Attribut als Ziel hat, fällt ganz.
const _ANIM_VALUE_ATTRS = new Set(['to', 'from', 'by', 'values']);
const _ANIM_TAGS = new Set(['ANIMATE', 'SET', 'ANIMATEMOTION', 'ANIMATETRANSFORM', 'ANIMATECOLOR']);

function _isUrlAnimation(el) {
  if (!_ANIM_TAGS.has(String(el.tagName || '').toUpperCase())) return false;
  const target = String(el.getAttribute('attributeName') || el.getAttribute('attributename') || '')
    .replace(/[\u0000-\u0020]+/g, '').toLowerCase();
  return _URL_ATTRS.has(target) || target === 'href' || target.endsWith(':href');
}

function _isScriptAnimValue(value) {
  return String(value || '').split(';').some(_isScriptUrl);
}

// Whitespace und Steuerzeichen fallen bei der Scheme-Erkennung des Browsers weg
// (`java\tscript:` navigiert) — für den Vergleich also erst wegräumen. Der Wert
// selbst wird nicht umgeschrieben, nur das Attribut ganz entfernt oder behalten.
function _isScriptUrl(value) {
  const v = String(value || '').replace(/[\u0000-\u0020]+/g, '').toLowerCase();
  return v.startsWith('javascript:') || v.startsWith('vbscript:') || v.startsWith('data:text/html');
}

function stripActiveContent(html) {
  if (!html) return html;
  if (!_mayContainActive(html)) return html; // Fast-Path: der Normalfall parst nicht
  const root = _parseFragment(html);
  if (!root) return html;
  root.querySelectorAll('script').forEach(el => el.remove());
  for (const el of root.querySelectorAll('*')) {
    if (_isUrlAnimation(el)) { el.remove(); continue; }
    for (const attr of Array.from(el.attributes)) {
      const name = String(attr.name || '').toLowerCase();
      if (name.startsWith('on')) { el.removeAttribute(attr.name); continue; }
      if (_URL_ATTRS.has(name) && _isScriptUrl(attr.value)) { el.removeAttribute(attr.name); continue; }
      if (_ANIM_VALUE_ATTRS.has(name) && _isScriptAnimValue(attr.value)) el.removeAttribute(attr.name);
    }
  }
  return _serialize(root);
}

module.exports = { stripActiveContent };
