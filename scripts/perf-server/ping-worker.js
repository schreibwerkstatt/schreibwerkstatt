'use strict';
// Fragt `GET /ping` ohne Unterlass ab, im eigenen Thread: so verfälscht das
// Entgegennehmen grosser Antworten im Hauptthread die Wartezeiten nicht.
// Nachricht 'take' → Wartezeiten (ms) seit dem letzten 'take'.

const http = require('http');
const { parentPort, workerData } = require('worker_threads');

const GAP_MS = 2;
const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
let samples = [];
let takeRequested = false;

function ping() {
  const t0 = performance.now();
  const next = (ms) => {
    samples.push(ms);
    // Erst nach der Antwort abgeben: eine noch hängende Anfrage gehört zur Aktion.
    if (takeRequested) { takeRequested = false; parentPort.postMessage(samples); samples = []; }
    setTimeout(ping, GAP_MS);
  };
  http.get({ host: '127.0.0.1', port: workerData.port, path: '/ping', agent }, (res) => {
    res.resume();
    res.on('end', () => next(performance.now() - t0));
  }).on('error', () => next(performance.now() - t0));
}

parentPort.on('message', () => { takeRequested = true; });
ping();
