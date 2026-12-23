// Kontaktdaten der Autorin / des Autors für Einreichungen (docs/einreichungen.md
// «Kontaktdaten»): eine Angabe je Konto, nicht je Buch — dieselbe Person reicht
// alle ihre Bücher mit derselben Adresse ein. Gespeichert in
// app_users.contact_json, gepflegt unter «Profil & Einstellungen».
//
// Eine Regel für Browser und Server (Server lädt das Modul über esmSync):
// Normalisierung beim Speichern und die Zeilen, die Titelseite, Exposé und
// Anschreiben setzen. Pur, ohne DOM.

/** Felder in Anzeige-Reihenfolge mit Längendeckel. `address` ist mehrzeilig. */
export const CONTACT_FIELDS = Object.freeze([
  { key: 'name',    max: 120 },
  { key: 'address', max: 400 },
  { key: 'email',   max: 200 },
  { key: 'phone',   max: 60 },
  { key: 'website', max: 200 },
]);

const _clean = (v, max, multiline) => {
  let s = String(v ?? '').replace(/\r\n?/g, '\n');
  s = multiline
    ? s.split('\n').map(l => l.trim()).filter(Boolean).join('\n')
    : s.replace(/\s+/g, ' ').trim();
  return s.slice(0, max);
};

/** Normalisiertes Kontakt-Objekt: alle Felder als String (leer = nicht gesetzt). */
export function normalizeContact(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const out = {};
  for (const { key, max } of CONTACT_FIELDS) out[key] = _clean(src[key], max, key === 'address');
  return out;
}

/** true, wenn mindestens ein Feld gefüllt ist. */
export function hasContact(contact) {
  const c = normalizeContact(contact);
  return CONTACT_FIELDS.some(({ key }) => c[key]);
}

/**
 * Zeilen des Kontaktblocks in der üblichen Briefkopf-Reihenfolge: Name,
 * Adresse (je Zeile), E-Mail, Telefon, Website. `fallbackName` (Autorname des
 * Buchs) springt ein, wenn kein bürgerlicher Name gepflegt ist.
 */
export function contactLines(contact, { fallbackName = '' } = {}) {
  const c = normalizeContact(contact);
  const name = c.name || String(fallbackName || '').trim();
  if (!hasContact(c)) return [];
  return [
    name,
    ...(c.address ? c.address.split('\n') : []),
    c.email, c.phone, c.website,
  ].filter(Boolean);
}
