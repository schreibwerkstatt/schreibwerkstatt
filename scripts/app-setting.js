'use strict';
// App-Setting von der Kommandozeile lesen oder setzen — über lib/app-settings, also
// mit Registry-Validierung und Zeile in `app_settings_audit`. Für Betriebseingriffe
// auf dem Server, wenn Admin → Einstellungen nicht zur Hand ist.
//
//   node scripts/app-setting.js <key>                         # Wert zeigen
//   node scripts/app-setting.js <key> <json-wert> --by <wer>  # setzen
//   node scripts/app-setting.js <key> --delete --by <wer>     # auf Default zurück
//
// Beispiel: node scripts/app-setting.js ai.claude.timeout_ms.tier.max 0 --by "claude-code (david)"
//
// WARUM es das gibt: ein rohes `sqlite3 UPDATE app_settings` umgeht Validierung und
// Audit — die Änderung steht dann nur noch als `updated_by` in der Zeile, ohne alten
// Wert. Der laufende Server cached Settings pro Prozess: ein Write von hier greift
// erst nach dem Neustart des Dienstes (das Skript sagt es dazu).
// Verschlüsselte Keys gibt das Skript nie im Klartext aus.

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const v = args[i + 1];
  args.splice(i, v && !v.startsWith('--') ? 2 : 1);
  return v && !v.startsWith('--') ? v : true;
};

const by = flag('--by');
const del = flag('--delete') === true;
const [key, rawValue] = args;

if (!key || args.length > 2) {
  console.error('Aufruf: node scripts/app-setting.js <key> [<json-wert> | --delete] [--by <wer>]');
  process.exit(2);
}

const settings = require('../lib/app-settings');
const { isEncryptedKey, isKnownKey } = settings;

const show = (v) => (isEncryptedKey(key) ? (v ? '«gesetzt, verschlüsselt»' : '«leer»') : JSON.stringify(v));

if (!isKnownKey(key)) {
  console.error(`Unbekannter Key: ${key} (nicht in der Setting-Registry).`);
  process.exit(2);
}

const before = settings.get(key);
const stored = settings.has(key);

if (rawValue === undefined && !del) {
  console.log(`${key} = ${show(before)}${stored ? '' : ' (Default)'}`);
  process.exit(0);
}

if (typeof by !== 'string' || !by.trim()) {
  console.error('Schreiben braucht --by <wer> (landet im Audit).');
  process.exit(2);
}

try {
  if (del) {
    settings.remove(key, { updatedBy: by });
  } else {
    let value;
    try { value = JSON.parse(rawValue); } catch { value = rawValue; }
    settings.set(key, value, { updatedBy: by });
  }
} catch (e) {
  console.error(`Nicht gesetzt: ${e.message}`);
  process.exit(1);
}

console.log(`${key}: ${show(before)}${stored ? '' : ' (Default)'} → ${show(settings.get(key))}${del ? ' (Default)' : ''}`);
console.log('Audit-Zeile geschrieben. Der laufende Dienst sieht den Wert erst nach einem Neustart.');
