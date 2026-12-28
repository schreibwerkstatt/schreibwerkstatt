'use strict';
// Umwandlung zwischen Blog-HTML und App-HTML für Jobs und Requests: dieselben
// Funktionen wie lib/wp-html.js und lib/hubspot-html.js, alle asynchron. Ein Post
// kommt von aussen, in beliebiger Länge und Verschachtelung; grosse oder dichte
// rechnet darum ein Worker (lib/worker-task.js, lib/CLAUDE.md «Server nie
// blockieren»). Out-Parameter `stats` werden wie bei der direkten Fassung befüllt.

const { runTask } = require('./worker-task');

const FNS = {
  wpToAppHtml: () => require('./wp-html').wpToAppHtml,
  wpLossyBlocks: () => require('./wp-html').wpLossyBlocks,
  hubspotToAppHtml: () => require('./hubspot-html').hubspotToAppHtml,
  appToHubspotHtml: () => require('./hubspot-html').appToHubspotHtml,
  hubspotLockedParts: () => require('./hubspot-html').hubspotLockedParts,
  hubspotPreservedTail: () => require('./hubspot-html').hubspotPreservedTail,
  hubspotImageSrcs: () => require('./hubspot-html').hubspotImageSrcs,
  hubspotEmbeddableCtaKeys: () => require('./hubspot-html').hubspotEmbeddableCtaKeys,
  hubspotCtaKeys: () => require('./hubspot-html/cta').hubspotCtaKeys,
};

// Ab hier lohnt der Worker-Start: Verschachtelung kostet je Ebene einen ganzen
// Durchgang, darum zählen Tags strenger als Zeichen.
const HEAVY_CHARS = 20000;
const HEAVY_TAGS = 600;
const TIMEOUT_MS = 60 * 1000;

function _isHeavy(html) {
  if (typeof html !== 'string') return false;
  if (html.length > HEAVY_CHARS) return true;
  let n = 0;
  for (let i = html.indexOf('<'); i !== -1; i = html.indexOf('<', i + 1)) if (++n > HEAVY_TAGS) return true;
  return false;
}

/** Aufgabe `blogHtml` (lib/worker-task/tasks.js): Ergebnis samt befülltem `stats`. */
async function convert(name, html, args, statsIn) {
  const stats = statsIn && { ...statsIn };
  const withStats = args.map((a) => (a === '__stats__' ? stats
    : a && typeof a === 'object' && a.stats === '__stats__' ? { ...a, stats } : a));
  return { value: await FNS[name]()(html, ...withStats), stats };
}

async function _call(name, html, args = [], stats = null) {
  const params = [name, html, args, stats];
  const res = _isHeavy(html)
    ? await runTask('blogHtml', params, { timeoutMs: TIMEOUT_MS })
    : await convert(...params);
  if (stats) Object.assign(stats, res.stats);
  return res.value;
}

const wpToAppHtml = (raw, stats = null, opts = {}) =>
  _call('wpToAppHtml', raw, [stats ? '__stats__' : null, opts], stats);
const hubspotToAppHtml = (raw, { stats = null, ...opts } = {}) =>
  _call('hubspotToAppHtml', raw, [{ ...opts, stats: stats ? '__stats__' : null }], stats);
const _plain = (name) => (html, ...args) => _call(name, html, args);

module.exports = {
  convert,
  wpToAppHtml,
  hubspotToAppHtml,
  wpLossyBlocks: _plain('wpLossyBlocks'),
  appToHubspotHtml: _plain('appToHubspotHtml'),
  hubspotLockedParts: _plain('hubspotLockedParts'),
  hubspotPreservedTail: _plain('hubspotPreservedTail'),
  hubspotImageSrcs: _plain('hubspotImageSrcs'),
  hubspotEmbeddableCtaKeys: _plain('hubspotEmbeddableCtaKeys'),
  hubspotCtaKeys: _plain('hubspotCtaKeys'),
};
