'use strict';
// Entwürfe des Readers (Composer je Anker, Antwort je Thread): eine Map im
// Speicher, gespiegelt je Link-Token und Bereich. So überlebt ein halb getippter
// Beitrag Schliessen, Re-Render und Reload; erfolgreiches Senden löscht ihn.
// Werte sind JSON-fähig.
//
// Ablage: sessionStorage (nur dieser Tab). Am Review-Link (`keep`) localStorage:
// wer gegenliest, unterbricht über Tage, der Entwurf muss das Schliessen des
// Tabs überstehen. Dort teilen sich mehrere Tabs den Eintrag, darum wird nur die
// eigene Änderung in den aktuellen Stand eingetragen, nie die ganze Map.

const MAX_ENTRIES = 50;

export function createDraftStore(token, area, { keep = false } = {}) {
  const KEY = `sw_share_drafts_${area}_${token}`;
  const storage = () => (keep ? localStorage : sessionStorage);
  function load() {
    const out = new Map();
    try {
      const raw = JSON.parse(storage().getItem(KEY) || '[]');
      if (Array.isArray(raw)) for (const [k, v] of raw) out.set(String(k), v);
    } catch { /* kaputt oder gesperrt: leer */ }
    return out;
  }
  const map = load();

  function persist(change) {
    let next = map;
    if (keep) { next = load(); change(next); }
    try {
      if (!next.size) storage().removeItem(KEY);
      else storage().setItem(KEY, JSON.stringify([...next].slice(-MAX_ENTRIES)));
    } catch { /* Quota/Privatmodus: Entwurf lebt nur im Speicher */ }
  }

  return {
    get: (k) => map.get(String(k)),
    has: (k) => map.has(String(k)),
    keys: () => [...map.keys()],
    set(k, v) {
      const put = (m) => { m.delete(String(k)); m.set(String(k), v); };
      put(map);
      persist(put);
    },
    delete(k) { if (map.delete(String(k))) persist((m) => m.delete(String(k))); },
  };
}
