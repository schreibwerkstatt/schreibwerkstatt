#!/usr/bin/env node
'use strict';
// Setup vor Unit- und Integration-Suite: ist DB_PATH gesetzt (CI: eine
// Wegwerf-DB auf /dev/shm fuer den ganzen Lauf), wird sie hier einmal angelegt
// und voll migriert, bevor `node --test` seine Worker startet. Die Worker finden
// dann eine fertige DB vor, statt gleichzeitig auf einer leeren Datei den
// Journal-Modus umzuschalten und das Schema anzulegen.
//
// Ohne DB_PATH nichts zu tun: dann bekommt jeder Testprozess seine eigene
// Wegwerf-DB (db/connection.js) bzw. die aus tests/unit/_helpers/tmp-db.js.
//
// Aufruf: scripts/test-unit.sh und `npm run test:integration`.

if (!process.env.DB_PATH) process.exit(0);

const t0 = Date.now();
const { runMigrations } = require('../db/migrations');
runMigrations();
require('../db/connection').db.close();
process.stdout.write(`[test-db-setup] ${process.env.DB_PATH} migriert (${Date.now() - t0} ms)\n`);
