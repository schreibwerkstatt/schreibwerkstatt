#!/bin/sh
# `npm run test:integration`. TEST_CONCURRENCY (Default 4): Worker-Zahl, CI setzt sie
# nach Kernzahl (deploy.yml). Gemeinsame DB (CI: DB_PATH): scripts/test-db-setup.js.
node scripts/test-db-setup.js && DB_FSYNC=off exec node --test --test-concurrency="${TEST_CONCURRENCY:-4}" "tests/integration/*.test.js" "$@"
