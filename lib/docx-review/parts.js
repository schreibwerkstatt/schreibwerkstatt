'use strict';
// Teile einer DOCX-Datei finden. Verbindlich sind die Relationships: Word nennt
// den Hauptteil nach einer Reparatur `document2.xml`, andere Software legt
// Kommentare unter eigenen Namen ab. Fehlt der Eintrag, gilt der übliche Name.

const posix = require('node:path').posix;
const { DOMParser } = require('linkedom');

const parseXml = (xml) => new DOMParser().parseFromString(String(xml || ''), 'text/xml');
const attr = (n, name) => (n && n.getAttribute ? n.getAttribute(name) : null);

const relsPathOf = (part) => posix.join(posix.dirname(part), '_rels', `${posix.basename(part)}.rels`);

/** Relationships eines Teils: Typ (letztes Pfadstück, gleich für Transitional und Strict) → Zielpfade. */
async function relationsOf(z, part) {
  const out = new Map();
  const xml = await z.read(part ? relsPathOf(part) : '_rels/.rels', 'string');
  if (!xml) return out;
  for (const r of [...parseXml(xml).getElementsByTagName('Relationship')]) {
    const target = attr(r, 'Target');
    if (!target || attr(r, 'TargetMode') === 'External') continue;
    const type = String(attr(r, 'Type') || '').split('/').pop();
    const path = target.startsWith('/') ? target.slice(1) : posix.join(part ? posix.dirname(part) : '', target);
    if (!out.has(type)) out.set(type, []);
    out.get(type).push(path);
  }
  return out;
}

/**
 * @param {Awaited<ReturnType<typeof import('../zip-limits').openCappedZip>>} z
 * @returns {Promise<Record<string, string|null> & { notes: string[], headerFooter: string[] }>}  XML je Teil
 */
async function readParts(z) {
  const root = await relationsOf(z, '');
  const pick = (rels, type, fallback) => (rels.get(type) || []).find(p => z.file(p)) || fallback;
  const main = pick(root, 'officeDocument', 'word/document.xml');
  const rels = await relationsOf(z, main);
  const one = (type) => z.read(pick(rels, type, `word/${type}.xml`), 'string');
  const all = async (...types) => {
    const out = [];
    for (const p of new Set(types.flatMap(t => rels.get(t) || []))) out.push(await z.read(p, 'string'));
    return out.filter(Boolean);
  };
  return {
    document: await z.read(main, 'string'),
    comments: await one('comments'),
    commentsExtended: await one('commentsExtended'),
    commentsIds: await one('commentsIds'),
    commentsExtensible: await one('commentsExtensible'),
    custom: await z.read(pick(root, 'custom-properties', 'docProps/custom.xml'), 'string'),
    notes: await all('footnotes', 'endnotes'),
    headerFooter: await all('header', 'footer'),
  };
}

module.exports = { readParts, parseXml, attr };
