'use strict';
// Entwürfe des Readers (Composer je Anker, Antwort je Thread): eine Map im
// Speicher, gespiegelt in sessionStorage je Link-Token und Bereich. So
// überlebt ein halb getippter Beitrag Schliessen, Re-Render und Reload im
// selben Tab; erfolgreiches Senden löscht ihn. Werte sind JSON-fähig.

const MAX_ENTRIES = 50;

export function createDraftStore(token, area) {
  const KEY = `sw_share_drafts_${area}_${token}`;
  const map = new Map();
  try {
    const raw = JSON.parse(sessionStorage.getItem(KEY) || '[]');
    if (Array.isArray(raw)) for (const [k, v] of raw) map.set(String(k), v);
  } catch { /* kaputt oder gesperrt: leer starten */ }

  function persist() {
    try {
      if (!map.size) sessionStorage.removeItem(KEY);
      else sessionStorage.setItem(KEY, JSON.stringify([...map].slice(-MAX_ENTRIES)));
    } catch { /* Quota/Privatmodus: Entwurf lebt nur im Speicher */ }
  }

  return {
    get: (k) => map.get(String(k)),
    has: (k) => map.has(String(k)),
    keys: () => [...map.keys()],
    set(k, v) { map.delete(String(k)); map.set(String(k), v); persist(); },
    delete(k) { if (map.delete(String(k))) persist(); },
  };
}
