const { cleanPageHtml } = require('./html-clean');
// Chip-Selektoren kommen aus der SSoT public/js/sources/cite-html.js (ESM, per
// lib/esm-bridge.js) — deshalb ist wpToAppHtml async. Bewusst KEINE
// Selektor-Kopie hier: sie waere eine weitere Driftstelle, und der Import-Weg
// ist auf dem Server frei (das Modul muss nur im Browser pre-auth-tauglich
// bleiben, nicht hier).
const { citeHtml: _citeModule, figureHtml: _figureModule } = require('./esm-bridge');
const {
  BIBLIOGRAPHY_MARKER_CLASS, BIBLIOGRAPHY_MARKER_SEL,
  bibliographyVisible, bibliographySectionHtml,
} = require('./bibliography');
const { leadHtml, LEAD_CLASS } = require('./headline-render');
const { resolveImagesInTree } = require('./sync/image-resolver');
const { stripImgPlaceholderLabels } = require('./sync/img-placeholder');
// Teilmodule (lib/wp-html/): geteilte DOM-Bausteine, Absatzbildung fuer
// Classic-Posts, Push-Sperre. Diese Datei bleibt die Facade fuer alle Aufrufer.
const {
  WP_COMMENT_RE, DROP_EMBEDS: _DROP_EMBEDS, parseRoot: _parseRoot, isAppClass: _isAppClass, hasBlockComments,
} = require('./wp-html/dom');
const { wpautop } = require('./wp-html/autop');
const { wpLossyBlocks } = require('./wp-html/lossy');

// Lead aus der Titel-Werkstatt: steht in WordPress als erster Block direkt unter
// dem Post-Titel, in einem `wp:group` mit dieser Marker-Klasse. Wie das
// Quellenverzeichnis ein Render-Artefakt: der Pull schneidet ihn wieder heraus
// und meldet seinen Text zurueck (`stats.lead`), damit er in `page_headline`
// landet statt als erster Absatz im Manuskript — sonst stuende er nach einem
// Zyklus doppelt da. Die Dachzeile geht bewusst NICHT mit: WordPress setzt den
// Post-Titel ueber den Inhalt, eine Dachzeile im Inhalt stuende also UNTER der
// Schlagzeile.
const HEADLINE_MARKER_CLASS = 'sw-headline';

// Auf `<img>` erhaltene Attribute (Rest wird gestrippt: srcset/sizes/width/height/
// loading/decoding/style… bleiben WP ueberlassen).
const _IMG_KEEP_ATTRS = new Set(['src', 'alt', 'class']);

const { escAttr: _escAttr } = require('./esm-bridge').escapeSync();

// HTML-Anker (`id`) eines Blocks. Gutenberg liest den Anker (`supports.anchor`)
// aus dem `id`-Attribut des gespeicherten HTML, nicht aus dem Block-Kommentar —
// das Attribut allein genuegt. Der Pull behaelt `id`; ohne diesen Weg zurueck
// verloere jeder Push die Sprungziele (`#abschnitt`) im Blog. Wo der Push den
// Anker nicht tragen kann, sperrt die Push-Sperre (lossy.js, `format:anchor`).
function _idAttr(el) {
  const id = el && el.getAttribute && el.getAttribute('id');
  return id ? ` id="${_escAttr(id)}"` : '';
}

// Nummerierungsart einer `<ol>`: Gutenberg (core/list) fuehrt sie als
// Block-Attribut `type` im Kommentar und schreibt sie als
// `style="list-style-type:…"` ins `<ol>`; Classic-Posts und die App tragen das
// HTML-Attribut `type`. Der Pull hebt den Stil auf `type`, der Push schreibt ihn
// zurueck. `decimal` ist die Vorgabe und steht nirgends.
const { OL_TYPE_TO_STYLE, OL_STYLE_TO_TYPE } = require('./wp-html/lossy');

/** App-relevante Klassen eines Elements als String (leer = keine). */
function _appClasses(el) {
  return String((el.getAttribute && el.getAttribute('class')) || '')
    .split(/\s+/).filter(_isAppClass).join(' ');
}

// WP-Attachment-ID eines <img>: explizit via data-wp-id, sonst aus der
// `wp-image-<n>`-Klasse (bleibt beim Import erhalten, siehe _isAppClass).
function _imgId(img) {
  const explicit = img.getAttribute('data-wp-id');
  if (explicit && /^\d+$/.test(explicit)) return Number(explicit);
  const cls = img.getAttribute('class') || '';
  const m = /\bwp-image-(\d+)\b/.exec(cls);
  return m ? Number(m[1]) : null;
}

/** Quellen-Chip ohne `data-src` zu reinem Text degradieren.
 *
 *  WordPress' KSES entfernt `data-*`-Attribute, wenn der verbundene Benutzer die
 *  Capability `unfiltered_html` nicht hat (bei Multisite haben sie auch Admins
 *  nicht). Dann kommt vom Pull ein `<span class="cite">(Müller, 2020, S. 44)</span>`
 *  ohne Zeiger zurueck: eine Quellenangabe, die auf nichts zeigt.
 *
 *  Wir raten NIE auf eine Quelle — nicht ueber den Chip-Text, nicht ueber die
 *  Quellenliste des Buchs. Der Text ist ausdruecklich nur ein Cache
 *  (public/js/sources/cite-html.js), zwei Quellen desselben Autors im selben Jahr
 *  sind darin nicht unterscheidbar, und ein falscher Zeiger waere schlimmer als
 *  gar keiner: er landete unbemerkt im Verzeichnis. Also bleibt der lesbare Text
 *  als Klartext im Satz stehen und der Fall wird gezaehlt. */
async function _degradeCitesWithoutPointer(root, stats) {
  const { CITE_CLASS, CITE_ATTR_SRC, isCiteEl } = await _citeModule();
  let degraded = 0;
  for (const el of Array.from(root.querySelectorAll(`span.${CITE_CLASS}`))) {
    if (isCiteEl(el)) continue;              // Zeiger intakt — nichts zu tun.
    if (!el.hasAttribute(CITE_ATTR_SRC)) degraded++;
    el.replaceWith(...Array.from(el.childNodes));
  }
  if (degraded && stats && typeof stats === 'object') {
    stats.citesDegraded = (stats.citesDegraded || 0) + degraded;
  }
  return degraded;
}

/** Bildnachweis zurueck in seine Abbildung. Der Push schreibt ihn als eigenen
 *  Absatz-Block direkt hinter den `wp:image`-Block (ein `<p>` IN der Figur
 *  machte den Block ungueltig, siehe _imageBlock); hier wandert er wieder als
 *  Geschwister der Legende in die `<figure>` (Markup-SSoT
 *  public/js/figure/figure-html.js). Nur direkt hinter einer Abbildung mit Bild
 *  und ohne eigenen Nachweis — ein freistehender Absatz mit der Klasse bleibt. */
async function _reattachFigureCredits(root) {
  const { FIGURE_CREDIT_SEL } = await _figureModule();
  for (const p of Array.from(root.querySelectorAll(FIGURE_CREDIT_SEL))) {
    const fig = p.previousElementSibling;
    if (!fig || fig.tagName.toLowerCase() !== 'figure') continue;
    if (!fig.querySelector('img') || fig.querySelector(FIGURE_CREDIT_SEL)) continue;
    fig.appendChild(p);
  }
}

/** WordPress-Post-HTML → App-Seiten-HTML.
 *
 *  `stats` ist ein optionales Out-Objekt: `citesDegraded` zaehlt die Chips, die
 *  ohne Zeiger zurueckkamen (siehe _degradeCitesWithoutPointer). Der Pull-Job
 *  reicht es an den User weiter — stumm waere es die schlechteste Variante, weil
 *  der Verlust erst Wochen spaeter im Verzeichnis auffaellt. */
async function wpToAppHtml(raw, stats = null, { baseUrl = null } = {}) {
  if (!raw || typeof raw !== 'string') return '';
  // Classic-Post (keine Block-Kommentare): Absaetze bilden wie WordPress beim
  // Rendern (lib/wp-html/autop.js) — sonst wird der ganze Text EIN Absatz.
  const source = hasBlockComments(raw) ? raw : wpautop(raw);
  // Samt dem Zeilenumbruch dahinter: Gutenberg schreibt `<li>A<!-- wp:list -->\n<ul>`
  // — ohne das stuende im Listenpunkt ein `\n`, das die App nie hatte.
  const html = source.replace(new RegExp(`${WP_COMMENT_RE.source}\\n?`, 'g'), '');
  const root = _parseRoot(html);
  if (!root) return '';

  // Ein vom Push angehaengtes Quellenverzeichnis ist ein Render-Artefakt und darf
  // NIE als Seitentext zurueckkommen (siehe BIBLIOGRAPHY_MARKER_CLASS): sonst
  // steht es nach dem Pull im Manuskript und der naechste Push haengt ein zweites
  // an. Muss vor dem Klassenfilter laufen, der `wp-block-group` entfernt — die
  // Marker-Klasse selbst ueberlebt ihn, aber die Reihenfolge soll nicht davon
  // abhaengen.
  root.querySelectorAll(BIBLIOGRAPHY_MARKER_SEL).forEach(n => n.remove());

  // Lead-Block (siehe HEADLINE_MARKER_CLASS): Text zurueckmelden, Block weg.
  // Nur ein VORHANDENER Block ist eine Aussage ueber den Lead — fehlt er, bleibt
  // `stats.lead` undefined und der Aufrufer laesst den Werkstatt-Stand stehen.
  const leadGroups = Array.from(root.querySelectorAll(`.${HEADLINE_MARKER_CLASS}`));
  if (leadGroups.length) {
    const text = leadGroups.map(n => n.textContent || '').join(' ').replace(/\s+/g, ' ').trim();
    if (stats && typeof stats === 'object') stats.lead = text;
    leadGroups.forEach(n => n.remove());
  }

  // Bildplatzhalter: das Label, das der Push vorangestellt hat, gehoert nicht
  // in den Abschnittstext (lib/sync/img-placeholder.js).
  stripImgPlaceholderLabels(root);

  await _degradeCitesWithoutPointer(root, stats);

  // TABELLEN ZURUECKHOLEN. Zwei Schritte, und die Reihenfolge ist kritisch:
  //
  //   1. Gutenberg verpackt seinen Tabellenblock in `<figure class=
  //      "wp-block-table">` und die Beschriftung in ein `<figcaption>`. Unser
  //      Markup traegt sie als `<caption>` IN der Tabelle. Ohne diesen Schritt
  //      faellt gleich unten die Regel „Figuren ohne Bild fallen weg" ueber den
  //      Wrapper — und LOESCHT die ganze Tabelle. Genau der Degradations-Weg, den
  //      der Pull nie nehmen darf: das Manuskript verliert bei jedem Abgleich
  //      Inhalt, den niemand geloescht hat.
  //   2. Die Ausrichtung liegt in WordPress als `has-text-align-*`-Klasse. Der
  //      Klassenfilter weiter unten wirft `has-`-Klassen weg (sie gehoeren dem
  //      Theme) — die Angabe muss also VORHER auf unser `data-align` gehoben
  //      werden. Der Push macht die Abbildung hinwaerts (siehe _wrapBlock).
  root.querySelectorAll('figure.wp-block-table').forEach((fig) => {
    const table = fig.querySelector('table');
    if (!table) return;
    const figcap = fig.querySelector('figcaption');
    if (figcap && !table.querySelector('caption')) {
      const cap = fig.ownerDocument.createElement('caption');
      cap.innerHTML = figcap.innerHTML;
      table.insertBefore(cap, table.firstChild);
    }
    // Der Anker eines Tabellenblocks steht an der Figur (siehe _idAttr).
    const figId = fig.getAttribute('id');
    if (figId && !table.getAttribute('id')) table.setAttribute('id', figId);
    fig.replaceWith(table);
  });
  // Nummerierungsart vor dem Stil-Strip auf `type` heben (siehe OL_TYPE_TO_STYLE).
  root.querySelectorAll('ol[style]').forEach((ol) => {
    const m = /list-style-type\s*:\s*([a-z-]+)/i.exec(ol.getAttribute('style') || '');
    const type = m && OL_STYLE_TO_TYPE[m[1].toLowerCase()];
    if (type && !ol.getAttribute('type')) ol.setAttribute('type', type);
  });
  root.querySelectorAll('th, td').forEach((cell) => {
    const cls = String(cell.getAttribute('class') || '');
    const m = /\bhas-text-align-(left|center|right)\b/.exec(cls);
    if (m && !cell.getAttribute('data-align')) cell.setAttribute('data-align', m[1]);
  });
  // `scope="col"` an den Kopfzellen wiederherstellen. WordPress kennt die Angabe
  // nicht und schickt sie nicht zurueck; unser Markup-Vertrag verlangt sie
  // (public/js/table/table-html.js — es ist die Angabe, aus der ein Screenreader
  // die Spaltenzuordnung liest). Beim Pull normalisieren statt darauf zu warten,
  // dass irgendwann der Dialog die Tabelle neu schreibt.
  root.querySelectorAll('thead th').forEach((th) => {
    if (!th.getAttribute('scope')) th.setAttribute('scope', 'col');
  });

  // Gutenbergs Codeblock traegt den Text in `<pre><code>`; die App kennt nur
  // `<pre>` (Codeblock, Diagramm `pre.mermaid`). Der Push setzt `<code>` wieder.
  root.querySelectorAll('pre').forEach((pre) => {
    const only = pre.children.length === 1 ? pre.children[0] : null;
    if (!only || only.tagName.toLowerCase() !== 'code') return;
    const loose = Array.from(pre.childNodes).some(n => n.nodeType === 3 && n.textContent.trim());
    if (!loose) only.replaceWith(...Array.from(only.childNodes));
  });

  root.querySelectorAll(_DROP_EMBEDS).forEach(n => n.remove());
  // Relative Bildadressen (`/wp-content/uploads/…`) gegen den Blog aufloesen:
  // in der App zeigten sie ins Leere, und der Push verwarf sie als „keine URL".
  if (baseUrl) {
    root.querySelectorAll('img[src]').forEach((img) => {
      const src = String(img.getAttribute('src') || '').trim();
      if (!src || /^[a-z][a-z0-9+.-]*:/i.test(src)) return;
      try { img.setAttribute('src', new URL(src, `${String(baseUrl).replace(/\/+$/, '')}/`).toString()); }
      catch { /* bleibt, wie es ist */ }
    });
  }
  // <img> auf ein schlankes Attribut-Set reduzieren (src/alt/class).
  root.querySelectorAll('img').forEach(img => {
    for (const attr of Array.from(img.attributes)) {
      if (!_IMG_KEEP_ATTRS.has(attr.name.toLowerCase())) img.removeAttribute(attr.name);
    }
  });
  // Figuren ohne Bild (z.B. ehemalige Video-/Embed-Wrapper) fallen weg.
  root.querySelectorAll('figure').forEach(fig => {
    if (!fig.querySelector('img')) fig.remove();
  });
  root.querySelectorAll('[style]').forEach(n => n.removeAttribute('style'));
  root.querySelectorAll('[class]').forEach(n => {
    const keep = _appClasses(n);
    if (keep) n.setAttribute('class', keep);
    else n.removeAttribute('class');
  });
  await _reattachFigureCredits(root);

  // Getrimmt: die entfernten Gutenberg-Kommentare und Marker-Bloecke (Lead vorn,
  // Verzeichnis hinten) hinterlassen Leerraum an den Raendern — ohne Trim haenge
  // der Seiteninhalt davon ab, ob der Post einen Lead-Block trug.
  return cleanPageHtml(root.innerHTML.trim());
}

function _serializeInline(node) {
  return node.innerHTML;
}

// Gutenberg-`wp:image`-Block aus einem <img> (evtl. in <figure> mit <figcaption>).
// Ein Link um das Bild (`<a href><img></a>`) bleibt erhalten. Der Bildnachweis
// (`p.figure-credit` in der Figur, Markup-SSoT public/js/figure/figure-html.js)
// steht als eigener Absatz-Block DAHINTER: ein `<p>` in der Figur macht den
// Bildblock im Block-Editor ungueltig. Der Pull haengt ihn wieder ein
// (_reattachFigureCredits). Ohne das fehlte der Nachweis im veroeffentlichten Blog.
function _imageBlock(img, caption, extras = [], fig = null) {
  const src = img && img.getAttribute('src');
  if (!src) return '';
  const id = _imgId(img);
  const alt = img.getAttribute('alt') || '';
  // Darstellung (figure--medium/--left …, Markup-SSoT figure-html.js): die
  // Ausrichtung als WordPress-`align`, damit das Theme sie setzt; die eigenen
  // Klassen als `className`, damit der Pull die Groesse zurueckliest
  // (`align*` filtert _isAppClass als WP-Utility weg).
  const appCls = fig ? _appClasses(fig) : '';
  const side = /\bfigure--(left|right)\b/.exec(appCls);
  const json = [id ? `"id":${id}` : '', id ? '"sizeSlug":"full"' : '', side ? `"align":"${side[1]}"` : '',
    appCls ? `"className":${JSON.stringify(appCls)}` : ''].filter(Boolean).join(',');
  const attrs = json ? ` {${json}}` : '';
  const figCls = ['wp-block-image', side ? `align${side[1]}` : '', 'size-full', appCls].filter(Boolean).join(' ');
  const imgClass = id ? ` class="wp-image-${id}"` : '';
  const cap = caption && caption.trim()
    ? `<figcaption class="wp-element-caption">${caption}</figcaption>`
    : '';
  let imgHtml = `<img src="${_escAttr(src)}" alt="${_escAttr(alt)}"${imgClass}/>`;
  const a = img.parentElement && img.parentElement.tagName.toLowerCase() === 'a' ? img.parentElement : null;
  const href = a && a.getAttribute('href');
  if (href) imgHtml = `<a href="${_escAttr(href)}">${imgHtml}</a>`;
  const block = `<!-- wp:image${attrs} -->\n<figure class="${_escAttr(figCls)}"${_idAttr(fig)}>${imgHtml}${cap}</figure>\n<!-- /wp:image -->`;
  return [block, ...extras.map(p => _paragraphBlock(p)).filter(Boolean)].join('\n\n');
}

// Gutenberg-`className` + passendes `class`-Attribut aus den App-Klassen eines
// Elements. Die Klassen wandern mit, weil der Pull zurueckliest: der
// Klassenfilter behaelt genau diese (_isAppClass), und das Manuskript bekommt
// seine Blockart zurueck (Todo-Liste, Bildnachweis, Zeilenarten …).
function _classAttrs(el, base = '') {
  const cls = _appClasses(el);
  const full = [base, cls].filter(Boolean).join(' ');
  return {
    json: cls ? `"className":${JSON.stringify(cls)}` : '',
    attr: full ? ` class="${_escAttr(full)}"` : '',
  };
}

function _paragraphBlock(p) {
  if (!p) return '';
  const { json, attr } = _classAttrs(p);
  return `<!-- wp:paragraph${json ? ` {${json}}` : ''} -->\n<p${attr}${_idAttr(p)}>${_serializeInline(p)}</p>\n<!-- /wp:paragraph -->`;
}

function _headingBlock(el, level) {
  const { json, attr } = _classAttrs(el, 'wp-block-heading');
  // Ebene 2 ist Gutenbergs Vorgabe und steht darum nicht im Kommentar.
  const parts = [level !== 2 ? `"level":${level}` : '', json].filter(Boolean);
  return `<!-- wp:heading${parts.length ? ` {${parts.join(',')}}` : ''} -->\n<h${level}${attr}${_idAttr(el)}>${_serializeInline(el)}</h${level}>\n<!-- /wp:heading -->`;
}

// Liste als `wp:list` mit einem `wp:list-item` je Punkt. Eine verschachtelte
// Liste ist in Gutenberg ein eigener `wp:list`-Block IM Listenpunkt — als
// rohes `<ul>` im `<li>` meldete der Block-Editor „unerwarteter Inhalt".
function _listBlock(el) {
  const ordered = el.tagName.toLowerCase() === 'ol';
  const { json, attr } = _classAttrs(el);
  const olStyle = ordered ? OL_TYPE_TO_STYLE[String(el.getAttribute('type') || '')] : null;
  const parts = [ordered ? '"ordered":true' : '', olStyle ? `"type":"${olStyle}"` : '', json].filter(Boolean);
  const items = Array.from(el.children)
    .filter(c => c.tagName && c.tagName.toLowerCase() === 'li')
    .map((li) => {
      const li2 = _classAttrs(li);
      let inner = '';
      for (const n of Array.from(li.childNodes)) {
        const t = n.nodeType === 1 ? n.tagName.toLowerCase() : '';
        if (t === 'ul' || t === 'ol') inner += _listBlock(n);
        else if (n.nodeType === 1) inner += n.outerHTML;
        else if (n.nodeType === 3) inner += _escText(n.textContent);
      }
      return `<!-- wp:list-item${li2.json ? ` {${li2.json}}` : ''} -->\n<li${li2.attr}>${inner}</li>\n<!-- /wp:list-item -->`;
    })
    .join('\n');
  const tag = ordered ? 'ol' : 'ul';
  const styleAttr = olStyle ? ` style="list-style-type:${olStyle}"` : '';
  return `<!-- wp:list${parts.length ? ` {${parts.join(',')}}` : ''} -->\n<${tag}${attr}${_idAttr(el)}${styleAttr}>\n${items}\n</${tag}>\n<!-- /wp:list -->`;
}

const { escText: _escText } = require('./esm-bridge').escapeSync();

// Strukturelle Bloecke als `wp:group` mit einem Absatz-Block je Zeile:
// Nachrichtenverlauf (div.msg-thread, Markup-SSoT public/js/messages/msg-html.js)
// und Gedicht (div.poem). Die Klassen wandern als Gutenberg-`className` mit —
// nicht der Optik wegen, sondern weil der Pull zurückliest: der Klassenfilter
// behält App-Klassen (_isAppClass), aus der Gruppe wird wieder das `div`, aus
// den Absätzen wieder die Zeilenarten. Dieselbe Klassenliste wie
// lib/html-clean.js#_STRUCTURAL_DIV_CLASSES (dort bleibt das `div` erhalten).
const MSG_THREAD_CLASS = 'msg-thread';
const _GROUP_DIV_CLASSES = [MSG_THREAD_CLASS, 'poem'];

// Leer = kein Text und kein eingebetteter Inhalt — wie
// public/js/messages/msg-html.js#isEmptyMsgLine. Eine Zeile nur mit Bild ist
// eine Nachricht; fiele sie beim Push weg, verlöre der nächste Pull sie still.
const _LINE_CONTENT_SEL = 'img, hr, input, iframe, object, embed, video, audio, svg, canvas';
function _isEmptyLine(p) {
  if ((p.textContent || '').trim()) return false;
  return !p.querySelector(_LINE_CONTENT_SEL);
}

function _structuralGroupBlock(el, cls) {
  const rows = Array.from(el.children)
    .filter(c => c.tagName && c.tagName.toLowerCase() === 'p' && !_isEmptyLine(c))
    .map(_paragraphBlock);
  if (!rows.length) return '';
  return `<!-- wp:group {"className":"${cls}"} -->\n<div class="wp-block-group ${cls}">`
    + `${rows.join('\n')}</div>\n<!-- /wp:group -->`;
}

// Neuer Block hier ⇒ in lib/wp-html/lossy.js#ROUND_TRIP_BLOCKS eintragen, sonst
// sperrt der eigene Push sich selbst.
function _wrapBlock(el) {
  const tag = el.tagName ? el.tagName.toLowerCase() : '';
  if (tag === 'div') {
    const own = _appClasses(el).split(' ');
    const cls = _GROUP_DIV_CLASSES.find(c => own.includes(c));
    if (cls) return _structuralGroupBlock(el, cls);
  }
  switch (tag) {
    case 'p':
      return _paragraphBlock(el);
    case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6':
      return _headingBlock(el, Number(tag[1]));
    case 'ul':
    case 'ol':
      return _listBlock(el);
    case 'blockquote': {
      // `data-src` (belegtes Blockzitat, Markup-SSoT public/js/sources/cite-html.js)
      // wandert mit in den Gutenberg-Block. Nicht der Optik wegen — WordPress
      // stylet nach eigenem Theme —, sondern weil der Blog-Sync zurueckliest
      // (LWW-Pull): ohne den Zeiger im Post-HTML verliert das Blockzitat beim
      // naechsten Pull seine Quelle und faellt aus dem Zitat-Anteil heraus.
      const src = el.getAttribute('data-src');
      const srcAttr = /^\d+$/.test(String(src || '')) ? ` data-src="${src}"` : '';
      return `<!-- wp:quote -->\n<blockquote class="wp-block-quote"${_idAttr(el)}${srcAttr}>${el.innerHTML}</blockquote>\n<!-- /wp:quote -->`;
    }
    case 'pre': {
      // Die App-Klassen des `<pre>` wandern als Gutenberg-`className` mit (das
      // ist die vorgesehene Form; Gutenberg serialisiert sie selbst hinter die
      // Block-Klasse). Nicht der Optik wegen — WordPress stylet nach eigenem
      // Theme —, sondern weil der Blog-Sync zurueckliest (LWW-Pull) und der
      // Klassenfilter dort genau diese Klassen behaelt (_isAppClass).
      //
      // Konkret betroffen ist das Diagramm (`<pre class="mermaid">`, Markup-SSoT
      // public/js/diagram/mermaid-html.js): ohne die Klasse im Post-HTML kaeme
      // vom naechsten Pull ein klassenloses `<pre>` zurueck und wuerde den
      // Diagramm-Block im Manuskript dauerhaft zum gewoehnlichen Codeblock
      // machen — derselbe Verlust-Mechanismus wie beim Quellen-Chip ohne
      // `data-src`, nur ohne Rettungsanker.
      const extra = _appClasses(el);
      const attrs = extra ? ` {"className":${JSON.stringify(extra)}}` : '';
      const cls = extra ? `wp-block-code ${extra}` : 'wp-block-code';
      // Gutenbergs `core/code` liest den Text aus `<code>` im `<pre>` — ohne ihn
      // meldet der Block-Editor „unerwarteter Inhalt" (der Pull nimmt ihn wieder ab).
      const only = el.children.length === 1 && el.children[0].tagName.toLowerCase() === 'code' ? el.children[0] : null;
      const inner = only && !Array.from(el.childNodes).some(n => n.nodeType === 3 && n.textContent.trim())
        ? only.innerHTML : _serializeInline(el);
      return `<!-- wp:code${attrs} -->\n<pre class="${_escAttr(cls)}"${_idAttr(el)}><code>${inner}</code></pre>\n<!-- /wp:code -->`;
    }
    case 'table': {
      // Gutenberg-Tabellenblock. Der `<figure class="wp-block-table">`-Wrapper
      // ist Pflicht — ohne ihn zeigt der Block-Editor die Tabelle als
      // „unerwarteten Inhalt" und bietet an, sie in HTML umzuwandeln.
      //
      // Die Ausrichtung wird auf Gutenbergs eigene Klassen abgebildet
      // (`has-text-align-right`): unser `data-align` versteht das WP-Theme nicht,
      // und eine im Block-Editor geoeffnete Tabelle zeigte alle Spalten
      // linksbuendig. Der Pull macht die Abbildung rueckwaerts — beide
      // Richtungen stehen darum hier nebeneinander.
      //
      // `colspan`/`rowspan` und Zeilenkoepfe (`<th scope="row">`) kennt Gutenbergs
      // Tabellenblock als Zell-Attribute, die Fusszeile als eigenen Abschnitt.
      const cellsOf = (row) => Array.from(row.children || []).filter(c => c.tagName === 'TD' || c.tagName === 'TH');
      const sectionOf = (row) => String(row.parentNode?.tagName || '').toUpperCase();
      const cells = (row, head) => cellsOf(row)
        .map((c) => {
          const tag = head ? 'th' : c.tagName.toLowerCase();
          const a = String(c.getAttribute('data-align') || '').toLowerCase();
          const cls = ['left', 'center', 'right'].includes(a) && a !== 'left'
            ? ` class="has-text-align-${a}" data-align="${a}"` : '';
          const scope = !head && tag === 'th' ? String(c.getAttribute('scope') || '').toLowerCase() : '';
          const scopeAttr = /^(row|col|rowgroup|colgroup)$/.test(scope) ? ` scope="${scope}"` : '';
          const span = ['colspan', 'rowspan'].map((name) => {
            const n = parseInt(c.getAttribute(name) || '', 10);
            return n > 1 ? ` ${name}="${n}"` : '';
          }).join('');
          return `<${tag}${cls}${scopeAttr}${span}>${_serializeInline(c)}</${tag}>`;
        }).join('');
      const trs = Array.from(el.querySelectorAll('tr'));
      let headRows = trs.filter(r => sectionOf(r) === 'THEAD');
      if (!headRows.length && trs[0] && cellsOf(trs[0]).length && cellsOf(trs[0]).every(c => c.tagName === 'TH')) headRows = [trs[0]];
      const footRows = trs.filter(r => sectionOf(r) === 'TFOOT');
      const rowsHtml = (rows, head) => rows.map(r => `<tr>${cells(r, head)}</tr>`).join('');
      const head = headRows.length ? `<thead>${rowsHtml(headRows, true)}</thead>` : '';
      const foot = footRows.length ? `<tfoot>${rowsHtml(footRows, false)}</tfoot>` : '';
      const body = rowsHtml(trs.filter(r => !headRows.includes(r) && !footRows.includes(r)), false);
      const capEl = el.querySelector('caption');
      const cap = capEl ? `<figcaption class="wp-element-caption">${_serializeInline(capEl)}</figcaption>` : '';
      return `<!-- wp:table -->\n<figure class="wp-block-table"${_idAttr(el)}><table>${head}<tbody>${body}</tbody>${foot}</table>${cap}</figure>\n<!-- /wp:table -->`;
    }
    case 'hr':
      return `<!-- wp:separator -->\n<hr class="wp-block-separator has-alpha-channel-opacity"/>\n<!-- /wp:separator -->`;
    case 'figure': {
      // Verschachtelte Figuren (eine frueher importierte Galerie): jedes Bild
      // als eigener Bildblock — sonst kaeme nur das erste im Blog an.
      const kids = Array.from(el.children);
      const nested = kids.filter(c => c.tagName.toLowerCase() === 'figure');
      if (nested.length) return nested.map(_wrapBlock).filter(Boolean).join('\n\n');
      const img = el.querySelector('img');
      const figcap = el.querySelector('figcaption');
      const extras = kids.filter(c => c.tagName.toLowerCase() === 'p');
      return _imageBlock(img, figcap ? figcap.innerHTML : '', extras, el);
    }
    case 'img':
      return _imageBlock(el, '');
    case 'video':
    case 'audio':
    case 'iframe':
    case 'embed':
    case 'object':
    case 'picture':
      return '';
    default: {
      // Wrapper mit Bloecken darin (ein loses `<div>`, `<section>` …): die
      // Kinder als eigene Bloecke. In einen Absatz gesteckt ergaebe das
      // `<p><p>…</p></p>` — ungueltiges HTML, das der Browser auseinanderreisst.
      // VOR der Text-Pruefung: ein Wrapper nur mit einer Abbildung hat keinen
      // Text, sein Bild fiele sonst still aus dem Post.
      if (el.querySelector(_BLOCK_CHILD_SEL)) return _emitBlocks(el);
      const text = (el.textContent || '').trim();
      if (!text) return el.querySelector('img') ? _emitBlocks(el) : '';
      return `<!-- wp:paragraph -->\n<p>${_serializeInline(el)}</p>\n<!-- /wp:paragraph -->`;
    }
  }
}

const _BLOCK_CHILD_SEL = 'p, h1, h2, h3, h4, h5, h6, ul, ol, blockquote, pre, table, figure, hr, div';

// Quellenverzeichnis als Gutenberg-Blocks, umschlossen von einem `wp:group` mit
// der Marker-Klasse. Der Group-Wrapper ist der Anker fuer den Pull-Strip in
// wpToAppHtml — beides steht bewusst in DIESER Datei nebeneinander, damit die
// Akkumulations-Invariante nicht auf zwei Module verteilt ist.
//
// Gutenberg schreibt `className` in die Klassenliste des gerenderten `<div>`
// (`wp-block-group sw-bibliography`), sodass der Marker sowohl in `content.raw`
// als auch in `content.rendered` wiederzufinden ist.
//
// Ueberschrift und Eintraege kommen aus der geteilten SSoT
// (lib/bibliography.js#bibliographySectionHtml) und werden durch denselben
// Block-Emitter wie der Seitentext geschickt: h2 → wp:heading, ul → wp:list,
// p → wp:paragraph.
function _bibliographyBlocks(bib) {
  if (!bibliographyVisible(bib)) return '';
  const section = bibliographySectionHtml(bib, { list: true });
  const inner = _emitBlocks(_parseRoot(section));
  if (!inner) return '';
  return `<!-- wp:group {"className":"${BIBLIOGRAPHY_MARKER_CLASS}"} -->\n`
       + `<div class="wp-block-group ${BIBLIOGRAPHY_MARKER_CLASS}">\n${inner}\n</div>\n`
       + '<!-- /wp:group -->';
}

function _withBibliography(blocks, bib) {
  const bibBlocks = _bibliographyBlocks(bib);
  if (!bibBlocks) return blocks;
  return blocks ? `${blocks}\n\n${bibBlocks}` : bibBlocks;
}

function _leadBlocks(lead) {
  const para = leadHtml({ hl: { lead } });
  if (!para) return '';
  return `<!-- wp:group {"className":"${HEADLINE_MARKER_CLASS}"} -->\n`
       + `<div class="wp-block-group ${HEADLINE_MARKER_CLASS}">\n`
       + `<!-- wp:paragraph {"className":"${LEAD_CLASS}"} -->\n${para}\n<!-- /wp:paragraph -->\n`
       + '</div>\n<!-- /wp:group -->';
}

function _withLead(blocks, lead) {
  const leadBlocks = _leadBlocks(lead);
  if (!leadBlocks) return blocks;
  return blocks ? `${leadBlocks}\n\n${blocks}` : leadBlocks;
}

// Inline-Elemente, die neben losem Text zu EINEM Absatz gehoeren.
const _INLINE_TAGS = new Set(['a', 'abbr', 'b', 'br', 'cite', 'code', 'del', 'em', 'i', 'ins', 'kbd', 'mark',
  'q', 's', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u']);
const _isInlineRun = (n) => n.nodeType === 3
  || (n.nodeType === 1 && _INLINE_TAGS.has(n.tagName.toLowerCase()) && !n.querySelector(`${_BLOCK_CHILD_SEL}, img`));

function _emitBlocks(root) {
  const blocks = [];
  // Loser Text zwischen Bloecken (`<div>Text <p>…</p></div>`) wird ein eigener
  // Absatz — uebergangen fehlte er im Blog und nach dem naechsten Pull in der App.
  let run = [];
  const flush = () => {
    if (run.some(n => (n.textContent || '').trim())) {
      const inner = run.map(n => (n.nodeType === 3 ? _escText(n.textContent) : n.outerHTML)).join('').trim();
      blocks.push(`<!-- wp:paragraph -->\n<p>${inner}</p>\n<!-- /wp:paragraph -->`);
    }
    run = [];
  };
  for (const child of Array.from(root.childNodes)) {
    if (_isInlineRun(child)) { run.push(child); continue; }
    if (child.nodeType !== 1) continue;
    flush();
    const wrapped = _wrapBlock(child);
    if (wrapped) blocks.push(wrapped);
  }
  flush();
  return blocks.join('\n\n');
}

/** App-Seiten-HTML → Gutenberg-Blocks.
 *
 *  `bibliography` (Rueckgabe von buildBibliography, Einheit = diese eine Seite)
 *  haengt das Quellenverzeichnis als markierten Block an. Nur uebergeben, wenn
 *  `bibliography_enabled && bibliography_in_blog` gilt — die Sichtbarkeitspruefung
 *  auf leere Eintraege macht bibliographyVisible. */
function appToWpHtml(html, { bibliography = null, lead = null } = {}) {
  if (!html || typeof html !== 'string') return _withLead(_withBibliography('', bibliography), lead);
  const root = _parseRoot(html);
  if (!root) return _withLead(_withBibliography('', bibliography), lead);
  return _withLead(_withBibliography(_emitBlocks(root), bibliography), lead);
}

// Wie appToWpHtml, aber mit vorgelagertem async Media-Pass (geteilt mit dem
// HubSpot-Push, lib/sync/image-resolver.js#resolveImagesInTree): jedes <img>
// geht durch `resolveImage(src)`; die Attachment-ID landet als data-wp-id fuer den
// Block-Emitter, `null` entfernt das Bild (siehe lib/wp-media.js).
async function appToWpHtmlWithMedia(html, { resolveImage, bibliography = null, lead = null } = {}) {
  if (!html || typeof html !== 'string') return _withLead(_withBibliography('', bibliography), lead);
  const root = _parseRoot(html);
  if (!root) return _withLead(_withBibliography('', bibliography), lead);
  await resolveImagesInTree(root, resolveImage, { idAttr: 'data-wp-id' });
  return _withLead(_withBibliography(_emitBlocks(root), bibliography), lead);
}

module.exports = { wpToAppHtml, wpLossyBlocks, appToWpHtml, appToWpHtmlWithMedia, WP_COMMENT_RE, HEADLINE_MARKER_CLASS };
