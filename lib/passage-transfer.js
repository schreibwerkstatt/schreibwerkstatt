'use strict';
// Passage in ein anderes Buch übernehmen (Ablage, docs/ablage.md): Verweise, die
// am alten Buch hängen, lösen.
//   - Querverweise zeigen auf Kapitel/Abbildungen des alten Buchs → ihr Text bleibt.
//   - Quellenangaben bleiben, wenn die Quelle im Zielbuch zugeordnet ist oder dem
//     User gehört (dann wird sie zugeordnet — dieselbe Regel wie
//     POST /sources/:id/link); sonst bleibt der Text der Angabe.
// Bilder kopiert db/book-stash.js#createStashEntry beim Anlegen.

const { getSource, isSourceLinked } = require('../db/sources');
const { createBookLinker } = require('./source-link');
const { XREF_HINT } = require('./xref-index');
const { xrefModules, citeHtml } = require('./esm-bridge');
const { isDense } = require('./clean-page-body');
const { runTask } = require('./worker-task');

/** Querverweise auspacken, Quellenangaben ausserhalb von `keep` (Quellen-IDs) auch. */
async function detachPassageRefs(html, keep = []) {
  const [{ XREF_SEL }, { CITE_SEL, CITED_QUOTE_SEL, CITE_ATTR_SRC }] = await Promise.all([xrefModules({ withRender: false }), citeHtml()]);
  const { parseHTML } = require('linkedom');
  const { document } = parseHTML(`<!doctype html><html><body><div id="r">${html}</div></body></html>`);
  const root = document.getElementById('r');
  const kept = new Set(keep.map(Number));
  const foreign = (el) => !kept.has(Number(el.getAttribute(CITE_ATTR_SRC)));
  const drop = [...root.querySelectorAll(XREF_SEL), ...[...root.querySelectorAll(CITE_SEL)].filter(foreign)];
  for (const el of drop) el.replaceWith(...el.childNodes);
  for (const el of root.querySelectorAll(CITED_QUOTE_SEL)) if (foreign(el)) el.removeAttribute(CITE_ATTR_SRC);
  return root.innerHTML;
}

/** → `{ html, linked }`; `linked` = Zahl der neu zugeordneten Quellen. */
async function transferPassage(html, { targetBookId, userEmail }) {
  const { CITE_ATTR_SRC } = await citeHtml();
  const ids = [...new Set([...html.matchAll(new RegExp(`\\b${CITE_ATTR_SRC}="(\\d+)"`, 'g'))].map((m) => Number(m[1])))];
  if (!ids.length && !html.includes(XREF_HINT)) return { html, linked: 0 };
  const linker = createBookLinker(targetBookId, userEmail);
  let linked = 0;
  const keep = ids.filter((id) => {
    if (isSourceLinked(targetBookId, id)) return true;
    if (!userEmail || getSource(id)?.owner_email !== userEmail) return false;
    if (linker.link(id)) linked++;
    return true;
  });
  await linker.flush();
  const out = isDense(html) ? await runTask('detachPassageRefs', [html, keep]) : await detachPassageRefs(html, keep);
  return { html: out, linked };
}

module.exports = { transferPassage, detachPassageRefs };
