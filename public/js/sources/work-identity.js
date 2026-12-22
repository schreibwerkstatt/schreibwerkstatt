// Werk-Identitaet eines Fundes der Quellen-Erkennung — fuer «Alle uebernehmen»
// (sources/detect.js#adoptAllDetected). Der Job dedupliziert seine Funde ueber
// Titel + Jahr; nennt der Text dasselbe Werk einmal mit und einmal ohne Jahr,
// kommen zwei Funde an, die der Register-Abgleich auf denselben Treffer
// aufloest. Uebernommen werden darf davon nur einer, sonst stehen zwei
// Pool-Eintraege fuer ein Werk in der Bibliothek.
//
// Schluessel: DOI, sonst ISBN, sonst Titel + Nachnamen (Jahr bewusst nicht).
// Pure, ohne DOM.

const _fold = (s) => String(s ?? '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/\u00df/g, 'ss')
  .replace(/[^a-z0-9]+/g, ' ').trim();

/** Vergleichsschluessel eines Fundes; '' ohne Titel und Person. */
export function workIdentityKey(v) {
  const doi = String(v?.doi ?? '').trim().toLowerCase()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//, '').replace(/^doi:\s*/, '');
  if (doi) return `doi:${doi}`;
  const isbn = String(v?.isbn ?? '').replace(/[\s-]/g, '').toUpperCase();
  if (isbn) return `isbn:${isbn}`;
  const title = _fold(v?.title);
  const names = (Array.isArray(v?.authors) ? v.authors : [])
    .map(p => _fold(p?.family || p?.literal || ''))
    .filter(Boolean).sort().join('+');
  if (!title && !names) return '';
  return `t:${title}|a:${names}`;
}

/** Erste Nennung je Werk behalten, die uebrigen als Dubletten zurueckgeben. */
export function dedupeByWork(list) {
  const seen = new Set();
  const unique = [];
  const duplicates = [];
  for (const v of list || []) {
    const key = workIdentityKey(v);
    if (key && seen.has(key)) { duplicates.push(v); continue; }
    if (key) seen.add(key);
    unique.push(v);
  }
  return { unique, duplicates };
}
