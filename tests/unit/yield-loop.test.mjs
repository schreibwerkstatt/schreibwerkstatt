// lib/yield-loop.js: gleichzeitige Läufe teilen sich den Event-Loop, und ein Ablauf
// als Generator liefert am Stück und in Scheiben dasselbe. Dazu die Verbindungsfrist
// (lib/net-defaults.js), die eine Blockade überstehen muss.

import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { once } from 'node:events';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createPacer, runSteps, runStepsPaced } = require('../../lib/yield-loop.js');

test('mehrere Läufe zugleich: je Runde des Event-Loops kommt nur einer dran', async () => {
  let round = 0;
  let open = true;
  const tick = () => { round++; if (open) setImmediate(tick); };
  setImmediate(tick);
  const perRound = new Map();
  const lauf = async () => {
    const pace = createPacer(0); // jede Scheibe ist sofort abgelaufen
    for (let i = 0; i < 5; i++) { await pace(); perRound.set(round, (perRound.get(round) || 0) + 1); }
  };
  await Promise.all(Array.from({ length: 8 }, lauf));
  open = false;
  assert.equal([...perRound.values()].reduce((a, b) => a + b, 0), 40);
  assert.equal(Math.max(...perRound.values()), 1);
});

test('runSteps und runStepsPaced: gleiches Ergebnis, Fehler kommen durch', async () => {
  function* steps(n) { let s = 0; for (let i = 1; i <= n; i++) { yield; s += i; } return s; }
  assert.equal(runSteps(steps(10)), 55);
  assert.equal(await runStepsPaced(steps(10), 0), 55);
  // eslint-disable-next-line require-yield
  function* kaputt() { throw new Error('x'); }
  assert.throws(() => runSteps(kaputt()), /x/);
  await assert.rejects(runStepsPaced(kaputt()), /x/);
});

// Ohne die längere Frist läuft der Timer der ersten Adresse während der Blockade ab,
// und die zweite (IPv6 ohne Route) scheitert.
test('Verbindungsaufbau übersteht eine Blockade von 700 ms', async () => {
  const before = net.getDefaultAutoSelectFamilyAttemptTimeout();
  require('../../lib/net-defaults.js').applyNetDefaults();
  const server = net.createServer((s) => s.end()).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    for (let i = 0; i < 2; i++) {
      const socket = net.connect({
        host: 'zwei-adressen.test', port: server.address().port, autoSelectFamily: true,
        lookup: (_h, _o, cb) => process.nextTick(() => {
          cb(null, [{ address: '127.0.0.1', family: 4 }, { address: '100::1', family: 6 }]);
          const until = Date.now() + 700;
          while (Date.now() < until) { /* Event-Loop blockieren */ }
        }),
      });
      await once(socket, 'connect'); // wirft bei 'error'
      socket.destroy();
    }
  } finally {
    server.close();
    net.setDefaultAutoSelectFamilyAttemptTimeout(before);
  }
});

test('server.js setzt die Verbindungsfrist vor allem anderen Netzverkehr', async () => {
  const { readFile } = await import('node:fs/promises');
  const src = await readFile(new URL('../../server.js', import.meta.url), 'utf8');
  const at = src.indexOf("require('./lib/net-defaults').applyNetDefaults()");
  assert.ok(at > 0 && at < src.indexOf("require('express')"));
});
