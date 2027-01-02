'use strict';
// Frist je Adresse beim Verbindungsaufbau (Node «Happy Eyeballs»), für alle
// ausgehenden Verbindungen des Prozesses. Hat ein Host eine IPv4- und eine
// IPv6-Adresse, probiert Node sie nacheinander und bricht jeden Versuch nach
// dieser Frist ab (Node-Default 250–500 ms).
//
// Why 5 s: die Frist läuft auch, während der Event-Loop blockiert ist. Danach
// kommt der Timer vor dem fertigen Connect dran, Node verwirft die stehende
// IPv4-Verbindung, und die nächste Adresse (IPv6, im Container ohne Route)
// scheitert sofort — gemeldet als UND_ERR_CONNECT_TIMEOUT nach unter 1 s. Unter
// den 10 s, nach denen fetch den Aufbau ganz aufgibt, bleibt Zeit für die zweite Adresse.

const net = require('net');

const ATTEMPT_TIMEOUT_MS = 5000;

function applyNetDefaults() {
  net.setDefaultAutoSelectFamilyAttemptTimeout(ATTEMPT_TIMEOUT_MS);
}

module.exports = { applyNetDefaults, ATTEMPT_TIMEOUT_MS };
