'use strict';
// Standard-CTA einer HubSpot-Verbindung (`hubspot_connections.default_cta`):
// jeder neu angelegte Post bekommt sie am Ende. Danach gehoert sie dem Post —
// ein Re-Push erhaelt sie als Rand am Ende bzw. als CTA-Platzhalter
// (lib/hubspot-html/cta.js), eine spaetere Aenderung der Standard-CTA fasst
// bestehende Posts nicht an.
//
// Erlaubt ist nur, was lib/hubspot-html/cta.js#isCtaOnlyHtml als reine CTA
// erkennt (HubL `{{ cta('…') }}` oder ein gerenderter CTA-Wrapper) — sonst
// waere das Feld ein Weg, beliebiges Markup in jeden Post zu schreiben.

const { isCtaOnlyHtml, ctaKey, hubspotCtaKeys } = require('../../../hubspot-html/cta');

/** Normalisierte Standard-CTA ('' = keine) oder null, wenn ungueltig. HubL
 *  ohne umschliessendes Element bekommt einen Absatz (so steht eine CTA im
 *  HubSpot-Editor). */
function normalizeDefaultCta(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (s.length > 4000 || !isCtaOnlyHtml(s)) return null;
  return s.startsWith('<') ? s : `<p>${s}</p>`;
}

/** Push-Body eines neuen Posts mit Standard-CTA am Ende — nur, wenn sie gueltig
 *  ist und der Body dieselbe CTA nicht schon traegt (Platzhalter im Abschnitt). */
function withDefaultCta(body, cta) {
  const c = normalizeDefaultCta(cta);
  if (!c) return body;
  if (hubspotCtaKeys(body || '').has(ctaKey(c))) return body;
  return `${body || ''}${c}`;
}

module.exports = { normalizeDefaultCta, withDefaultCta };
