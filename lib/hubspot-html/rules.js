'use strict';
// Gemeinsame Regeln beider Haelften des HubSpot-HTML-Mappers
// (lib/hubspot-html.js: Konvertierung, ./lossy.js: Push-Sperre). Eine Stelle,
// damit Allowlist und Sperre dieselben Link-/Anker-Regeln sehen.

const { escHtml: escapeHtml, escAttr: escapeAttr } = require('../esm-bridge').escapeSync();

// Link-Ziele, die beide Richtungen behalten: Web, Mail, Telefon, Sprungmarke
// im Beitrag. Alles andere bleibt Text; ein relativer Pfad (Ziel im Blog, das
// die App nicht aufloesen kann) sperrt den Push (`link-relative`).
const LINK_OK_RE = /^(https?:\/\/|mailto:|tel:|#[A-Za-z][\w:.-]*$)/i;
const HAS_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;
// Sprungmarke an einer Ueberschrift: nur unverfaengliche ids.
const SAFE_ID_RE = /^[A-Za-z][\w:.-]*$/;

module.exports = { escapeHtml, escapeAttr, LINK_OK_RE, HAS_SCHEME_RE, SAFE_ID_RE };
