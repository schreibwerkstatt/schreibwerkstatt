'use strict';
// Aus einem Worker (lib/worker-task.js) einen Dienst des Hauptprozesses rufen —
// für Betriebsmittel, die es nur einmal geben soll (das Chromium der Diagramme).
// Erlaubte Namen: lib/worker-task.js#MAIN_CALLS.

const { parentPort, isMainThread } = require('node:worker_threads');
const { reviveBuffers } = require('./wire');

const _pending = new Map();
let _seq = 0;

const inWorker = () => !isMainThread && !!parentPort;

function callMain(name, ...args) {
  return new Promise((resolve, reject) => {
    const id = ++_seq;
    _pending.set(id, { resolve, reject });
    parentPort.postMessage({ type: 'call', id, name, args });
  });
}

function onReply(msg) {
  const p = _pending.get(msg.id);
  if (!p) return;
  _pending.delete(msg.id);
  if (msg.error) p.reject(new Error(msg.error)); else p.resolve(reviveBuffers(msg.value));
}

module.exports = { callMain, onReply, inWorker };
