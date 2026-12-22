'use strict';
// Server-Zugang zum Regex-Escape. Original: public/js/utils/escape.js#escapeRegex.

const { escapeSync } = require('./esm-bridge');

module.exports = { escapeRegex: escapeSync().escapeRegex };
