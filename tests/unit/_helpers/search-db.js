'use strict';
// Frische SQLite mit allen Migrationen fuer die Volltextsuche (lib/search),
// je Test neu: DB_PATH umbiegen, db/- und lib/-Module aus dem require-Cache
// werfen, damit connection + search die neue Datei oeffnen.
//
//   const { bootstrapSearchDb } = require('./_helpers/search-db');   // CJS
//   import { bootstrapSearchDb } from './_helpers/search-db.js';      // ESM
//   const { db, search, teardown } = bootstrapSearchDb('search-index-');
//
// Anders als ./tmp-db.js (eine DB je Test-File) bekommt hier jeder Test eine
// leere DB — die Such-Tests zaehlen Treffer im ganzen Index und duerfen keine
// Zeilen eines Vorgaengers sehen.

const path = require('path');
const { rmSync } = require('fs');
const { makeTmpDir } = require('./tmp-dir');

function bootstrapSearchDb(prefix = 'search-db-') {
  const dir = makeTmpDir(prefix);
  process.env.DB_PATH = path.join(dir, 'test.db');
  process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test';
  for (const key of Object.keys(require.cache)) {
    if (key.includes('/db/') || key.includes('/lib/')) delete require.cache[key];
  }
  require('../../../db/connection');
  require('../../../db/migrations').runMigrations();
  return {
    dir,
    db: require('../../../db/connection').db,
    search: require('../../../lib/search'),
    teardown: () => { try { rmSync(dir, { recursive: true, force: true }); } catch (_e) { /* weg ist weg */ } },
  };
}

module.exports = { bootstrapSearchDb };
