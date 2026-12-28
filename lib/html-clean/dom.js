'use strict';
// Fragment ↔ linkedom-Baum für den Sanitizer (lib/html-clean.js).

const { parseHTML } = require('linkedom');

function _parseFragment(html) {
  const wrapped = '<!DOCTYPE html><html><body><div id="r">' + html + '</div></body></html>';
  const { document } = parseHTML(wrapped);
  return document.getElementById('r');
}

function _serialize(root) {
  let out = '';
  for (const child of root.childNodes) {
    out += child.nodeType === 3 ? child.textContent : (child.outerHTML || '');
  }
  return out;
}

module.exports = { _parseFragment, _serialize };
