'use strict';
// Block-Merge auf dem Server beim Stale-Write (`PUT /content/pages/:id` mit
// `base_html`, Client-Vertrag: contract/README.md, docs/clients.md → «Sync»).
//
// Ein nativer Client, dessen Push wegen eines fremden Stands in 409 liefe,
// schickt die Basis mit, auf der er geschrieben hat. Der Server mergt dann
// selbst — mit derselben Engine wie Notebook, Bucheditor und der Mac-Client
// (public/js/editor/shared/block-merge.js, via lib/esm-bridge.js) — statt dass
// jeder Client den Merge ein drittes Mal nachbaut. Kollisionsfrei → der
// gemergte Stand wird geschrieben; echte Block-Kollision → der Client bekommt
// den gewohnten 409 und löst in seiner Konflikt-Ansicht auf.
//
// Geparst wird mit linkedom: der Regex-Fallback der Engine (für Node ohne
// DOMParser) trennt verschachtelte Blöcke gleichen Tags falsch.

//
// Vorher werden die Block-IDs der drei Fassungen abgeglichen: ein Client klont
// `data-bid` beim Enter, und seine Basis kann der eigene gesendete Stand sein —
// noch ohne die IDs, die der Server beim Schreiben vergeben hat. Der Merge hält
// pro ID genau einen Block; ohne Abgleich fielen die übrigen still weg.

const { DOMParser } = require('linkedom');
const { blockMerge, blockIds } = require('./esm-bridge');

function _parseRoot(html) {
  const doc = new DOMParser().parseFromString(`<div id="r">${html || ''}</div>`, 'text/html');
  return doc.getElementById('r');
}

const _bid = (el) => el.getAttribute('data-bid');
const _bidSet = (root) => new Set([...root.children].map(_bid).filter(Boolean));

// Doppelte Top-Level-ID ab dem zweiten Vorkommen neu — für das, was
// `syncLiveBlockIds` nicht anfasst: Referenz ohne IDs, Blöcke ausserhalb seines
// Selektors.
function _dropDuplicates(root, newBid) {
  const seen = new Set();
  let changed = 0;
  for (const el of root.children) {
    const bid = _bid(el);
    if (!bid) continue;
    if (seen.has(bid)) { el.setAttribute('data-bid', newBid()); changed++; }
    seen.add(_bid(el));
  }
  return changed;
}

// Neue Top-Level-Blöcke (nicht in der Basis) samt der Lücke, in der sie stehen:
// der letzte Basis-Block davor.
function _newBlocks(root, baseBids) {
  const out = [];
  let gap = null;
  for (const el of root.children) {
    const bid = _bid(el);
    if (bid && baseBids.has(bid)) { gap = bid; continue; }
    out.push({ el, bid, gap, tag: el.tagName, text: (el.textContent || '').replace(/\s+/g, ' ').trim() });
  }
  return out;
}

// Ein früherer Push mit verlorener Antwort steht schon auf dem Server: seine
// neuen Absätze sind dort neu, hier auch — mit verschiedenen IDs stünden sie
// nach dem Merge doppelt. Nur in derselben Lücke zuordnen: ein gleichlautender
// Block anderswo (Szenentrenner «***») ist ein eigener.
function _adoptServerIds(local, remote, baseBids) {
  const used = _bidSet(local);
  const candidates = _newBlocks(remote, baseBids).filter((r) => r.bid && !used.has(r.bid));
  const remoteBids = _bidSet(remote);
  let changed = 0;
  for (const l of _newBlocks(local, baseBids)) {
    if (l.bid && remoteBids.has(l.bid)) continue;
    const i = candidates.findIndex((r) => r.gap === l.gap && r.tag === l.tag && r.text === l.text);
    if (i < 0) continue;
    l.el.setAttribute('data-bid', candidates.splice(i, 1)[0].bid);
    changed++;
  }
  return changed;
}

// Basis auf die Server-IDs, lokal auf die Basis, neue lokale Blöcke auf schon
// geschriebene. Eine Fassung, an der nichts zu tun war, bleibt zeichengleich.
function _alignBlockIds({ baseHtml, localHtml, remoteHtml }, { syncLiveBlockIds, newBid }) {
  const align = (root, html, refHtml, extra = () => 0) => {
    const changed = syncLiveBlockIds(root, refHtml, { parse: _parseRoot })
      + _dropDuplicates(root, newBid) + extra();
    return changed ? root.innerHTML : html;
  };
  const remote = _parseRoot(remoteHtml);
  const base = _parseRoot(baseHtml);
  const local = _parseRoot(localHtml);
  const outRemote = _dropDuplicates(remote, newBid) ? remote.innerHTML : remoteHtml;
  const outBase = align(base, baseHtml, outRemote);
  const outLocal = align(local, localHtml, outBase, () => _adoptServerIds(local, remote, _bidSet(base)));
  return { baseHtml: outBase, localHtml: outLocal, remoteHtml: outRemote };
}

/**
 * Drei-Wege-Merge `base` → `local` gegen den aktuellen Server-Stand `remote`.
 * Liefert `{ html, conflicts }`: `html` ist nur bei `conflicts.length === 0`
 * zum Schreiben bestimmt; `conflicts` sind die `data-bid` der Blöcke, die beide
 * Seiten verschieden geändert haben (nach dem ID-Abgleich).
 */
async function mergeAgainstServer(versions) {
  const [m, ids] = await Promise.all([blockMerge(), blockIds()]);
  const { baseHtml, localHtml, remoteHtml } = _alignBlockIds(versions, ids);
  const res = m.mergeBlocks(baseHtml, localHtml, remoteHtml, { DOMParser });
  return {
    html: m.mergedToHtml(res.merged),
    conflicts: res.conflicts.map((c) => c.bid),
  };
}

module.exports = { mergeAgainstServer };
