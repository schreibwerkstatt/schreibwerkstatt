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

// Plausibilitätsprüfung (kein RFC-Vollparser): ein @, ein Punkt in der Domain,
// kein Whitespace. Ob die Adresse existiert, zeigt erst die Mail. Konsumenten:
// Registrierung, Leser-Adresse im Share-Reader, Selbst-Einladung; das
// Freigabe-Formular im Browser (book-settings/access.js) prüft mit demselben Muster vor.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// RFC 5321: höchstens 320 Zeichen.
const EMAIL_MAX = 320;

/** @param {unknown} email @returns {boolean} */
function isPlausibleEmail(email) {
  return typeof email === 'string' && email.length <= EMAIL_MAX && EMAIL_RE.test(email);
}

module.exports = { normEmail, isPlausibleEmail, EMAIL_RE, EMAIL_MAX };
