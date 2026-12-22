'use strict';
// Konto-Schlüssel normalisieren — einziger Ort dafür im Server-Code.
//
// `app_users.email` und alle `*_email`-Spalten speichern die getrimmte
// Kleinschreibung; ein Vergleich oder Lookup mit anders normalisierter Eingabe
// findet das Konto nicht. null/undefined → ''.
//
// Konsumenten: db/ (Freigaben, Registrierung, Verzeichnis, Credentials, Sitzungen,
// Share-Links), Anmeldung, Admin-Routen, Konto-Löschung, Demo-Konto, Sentry-User-Zuordnung.

/** @param {unknown} email @returns {string} */
function normEmail(email) {
  return String(email ?? '').trim().toLowerCase();
}

module.exports = { normEmail };
