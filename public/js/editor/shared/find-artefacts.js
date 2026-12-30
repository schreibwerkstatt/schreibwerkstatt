// Anzeige-Artefakte im gerenderten Text und ihr Ausschluss aus der Suche.
// Geteilt von Bucheditor (inaktive Blöcke) und Notebook-Finder (Leseansicht).
//
// Gerenderter Text trägt mehr als Manuskript: das Mermaid-SVG und die
// Nummern-Badges der Beschriftungen. Treffer darin sind keine Treffer, und
// nichts davon darf über Replace ins gespeicherte HTML gelangen. Dazu der
// Diagramm-Quelltext, solange sein Bild steht: er ist dann ausgeblendet, ein
// Treffer darin zählte mit, wäre aber weder zu sehen noch anzuspringen. Beim
// Bearbeiten steht der Quelltext offen und wird gefunden.

import { collectTextNodes } from './text-find.js';
import { RENDERED_DIAGRAM_SEL } from '../../diagram/mermaid-view.js';
import { XREF_NUM_SEL } from '../../xrefs/caption-preview.js';

const ARTEFACT_SEL = `${RENDERED_DIAGRAM_SEL}, ${XREF_NUM_SEL}`;

export function isInRenderArtefact(node) {
  const el = node?.nodeType === 1 ? node : node?.parentElement;
  return !!el?.closest?.(ARTEFACT_SEL);
}

// Treffer eines Blocks gegen die Artefakte abgleichen. Liefert den Treffer
// (ggf. mit verschobenem Start) oder null, wenn er Artefakt-Text abdeckt.
//
// Sonderfall Grenze: das Offset-Mapping des geteilten Kerns legt einen Treffer,
// der genau hinter einem Text-Node beginnt, an das ENDE dieses Nodes. Direkt
// hinter einem Nummern-Badge („Abb. 1: |Legende") hiesse das: Start im Badge.
// Ein solcher Start deckt kein Badge-Zeichen ab und wird auf den Anfang des
// nächsten Text-Nodes gezogen — sonst landete das eingefügte Replace-Wort im
// Badge und fiele mit ihm weg.
export function filterArtefactMatch(m, root) {
  if (!m?.startNode || !m?.endNode) return null;
  let { startNode, startOffset } = m;
  if (isInRenderArtefact(startNode) && startOffset >= (startNode.nodeValue || '').length) {
    const nodes = collectTextNodes(root);
    const next = nodes[nodes.indexOf(startNode) + 1];
    if (!next) return null;
    startNode = next;
    startOffset = 0;
  }
  if (isInRenderArtefact(startNode) || isInRenderArtefact(m.endNode)) return null;
  return startNode === m.startNode ? m : { ...m, startNode, startOffset };
}
