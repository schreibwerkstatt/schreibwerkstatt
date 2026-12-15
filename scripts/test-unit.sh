#!/bin/sh
# `npm run test:unit`: je Checkout laeuft die Unit-Suite nur einmal gleichzeitig.
# Zwei Laeufe pruefen denselben Tree und bringen keine neue Information, kosten
# aber je vier Worker auf einem Gast, den sich mehrere Sitzungen teilen.
#
# Ein zweiter Aufruf wartet, bis der laufende fertig ist, und faehrt dann selbst
# (sein Ergebnis gilt fuer den Tree zu diesem Zeitpunkt). Der Stop-Hook setzt
# UNIT_LOCK_NOWAIT=1: dann kein Warten, sondern Exit 75 — die laufende Suite
# prueft schon denselben Tree.
#
# TEST_CONCURRENCY (Default 4): Worker-Zahl. CI setzt sie nach Kernzahl hoeher
# (deploy.yml); lokal bleibt 4, weil sich mehrere Sitzungen den Gast teilen.
#
# Fester Pfad unter /tmp statt $TMPDIR: Sitzungen koennen verschiedene TMPDIR
# haben und saehen die Sperre der anderen sonst nicht.
LOCK="/tmp/$(basename "$PWD")-unit-tests.lock"

if [ -n "$UNIT_LOCK_NOWAIT" ]; then
  WAIT="-n -E 75"
else
  WAIT=""
  flock -n "$LOCK" true || echo "[test:unit] Unit-Suite laeuft bereits (andere Sitzung) — warte auf deren Ende." >&2
fi

# Gemeinsame DB (CI: DB_PATH) vorab anlegen + migrieren — scripts/test-db-setup.js.
# shellcheck disable=SC2086
exec flock $WAIT "$LOCK" sh -c 'node scripts/test-db-setup.js && exec "$@"' setup env DB_FSYNC=off NODE_OPTIONS=--max-old-space-size=4096 \
  node --test --test-concurrency="${TEST_CONCURRENCY:-4}" "tests/unit/**/*.test.js" "tests/unit/**/*.test.mjs" "$@"
