'use strict';
// Preload (`node -r`) für den Server von scripts/perf-server.js: nur Loopback ist
// erreichbar. Zweites Netz neben dem Entfernen der Zugangsdaten (prepare-db.js) —
// die Kopie trägt echte Buchtexte, und kein Messlauf darf KI, Blog oder LAN-Dienste
// anfragen. Worker-Threads erben das Preload über execArgv.

const net = require('net');

const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|::1|::ffff:127(\.\d{1,3}){3})$/i;

/** Ziel-Host eines `socket.connect(...)`; null = lokal (Unix-Socket, kein Host). */
function targetHost(args) {
  const a = Array.isArray(args[0]) ? args[0] : args; // net.connect reicht ein normalisiertes Array durch
  const first = a[0];
  if (first && typeof first === 'object') return first.path ? null : (first.host || null);
  if (typeof first === 'string' && !/^\d+$/.test(first)) return null; // Unix-Socket-Pfad
  return typeof a[1] === 'string' ? a[1] : null;
}

const isAllowed = (host) => host == null || LOOPBACK.test(host);

function install() {
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) {
    const host = targetHost(args);
    if (isAllowed(host)) return connect.apply(this, args);
    const err = Object.assign(new Error(`perf-server: Verbindung nach aussen gesperrt (${host})`), { code: 'ECONNREFUSED' });
    process.nextTick(() => this.destroy(err));
    return this;
  };
}

install();

module.exports = { targetHost, isAllowed };
