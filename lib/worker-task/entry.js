'use strict';
// Rahmen des Workers von lib/worker-task.js: nimmt eine Aufgabe nach der anderen,
// führt sie aus und schickt Ergebnis oder Fehler zurück.

const { parentPort } = require('node:worker_threads');
const { TASKS } = require('./tasks');
const { packError, reviveBuffers, transferables } = require('./wire');
const { onReply } = require('./call-main');

parentPort.on('message', async (msg) => {
  if (msg.type === 'reply') return onReply(msg);
  if (msg.type !== 'run') return;
  const { id, name, args } = msg;
  try {
    const onProgress = (value) => parentPort.postMessage({ type: 'progress', id, value });
    const value = await TASKS[name].run(...args.map(reviveBuffers), { signal: null, onProgress });
    parentPort.postMessage({ type: 'result', id, value }, [...transferables(value)]);
  } catch (e) {
    parentPort.postMessage({ type: 'error', id, error: packError(e) });
  }
});
