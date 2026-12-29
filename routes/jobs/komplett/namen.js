'use strict';
// Klarnamen der KI-Antworten: auf blanke Strings bringen und gegen die konsolidierte
// Figurenliste auflösen. Rein, ohne DB und KI. Was danach unauflösbar bleibt: ./namen-rescue.js.
const { nameTokens, salutationGender } = require('../../../lib/name-normalize');
const { NamensKarte } = require('./namens-karte');

/** Reduziert KI-Ref (String oder {name,id,…}-Objekt) auf einen blanken Namen.
 *  KI liefert in figuren_namen/orte_namen/issue.figuren etc. gelegentlich Objekte
 *  statt Strings — ohne Normalisierung würde `[object Object]` durch die Pipeline
 *  laufen oder `n?.toLowerCase()` werfen. */
function _refToString(v) {
  if (v == null) return null;
  if (typeof v === 'string') return v.trim() || null;
  if (typeof v === 'number') return String(v);
  if (typeof v === 'object') {
    const s = v.name || v.titel || v.label || v.fig_id || v.loc_id || v.id;
    return s ? String(s).trim() || null : null;
  }
  return null;
}

/** Feld `geschlecht` als 'm' | 'f', sonst null (divers, unbekannt, leer). */
function genderKey(g) {
  const v = String(g || '').toLowerCase();
  if (/^(m|männlich|maennlich|male|mann)$/.test(v)) return 'm';
  if (/^(w|f|weiblich|female|frau)$/.test(v)) return 'f';
  return null;
}

/** Löst Klarnamen einer Entität (Song/Ort) gegen die kanonische Figurenliste zu fig_ids auf –
 *  über die Namens-Karte wie remapSzenen. Nicht auflösbare Namen werden verworfen. Ergebnis dedupliziert. Songs UND Orte referenzieren Figuren über
 *  Namen (nicht fig_id), weil der Extraktions-Pass A1s ID-Namespace nicht teilt. */
function _remapFigNames(names, figNamen) {
  const out = [];
  const seen = new Set();
  for (const n of (names || [])) {
    const name = _refToString(typeof n === 'object' && n ? (n.name ?? n) : n);
    if (!name) continue;
    const id = figNamen.finde(name);
    if (id && !seen.has(id)) { seen.add(id); out.push(id); }
  }
  return out;
}

/**
 * Baut die Namens-Karte der konsolidierten Figuren (./namens-karte.js).
 * Enthält kanonischen Namen, Kurznamen und Token-Fallback für Phase-1-Namen.
 * Wenn das Modell in Phase 1 einen anderen Namen verwendet als Phase 2
 * (z.B. nur Nachname, Titel+Name), wird per Token-Matching die eindeutig
 * passende Phase-2-Figur gesucht. Nur bei eindeutigem Match.
 */
function buildFigNameLookup(figuren, { chapterFiguren, chapterAssignments, chapterSzenen, aliasMap = null } = {}, log) {
  // Vollnamen zuerst und erste-gewinnt; Kurznamen und im Merge aufgegangene Namen
  // (`__aliasNamen`, figuren-merge/dedup.js) erst danach und nur, wo kein Vollname
  // steht — sonst überschriebe der Kurzname «Anna» von «Anna Weber» die eigenständige
  // Figur «Anna».
  const karte = new NamensKarte();
  for (const f of figuren) if (f.name) karte.ergaenze(f.name, f.id);
  for (const f of figuren) {
    // weitere_namen: Ruf-/Spitznamen aus der Extraktion («Lotti»), gleicher Rang wie der Kurzname.
    for (const alt of [f.kurzname, ...(f.__aliasNamen || []), ...(Array.isArray(f.weitere_namen) ? f.weitere_namen : [])]) {
      if (alt && alt !== f.name) karte.ergaenze(alt, f.id);
    }
  }
  // Alias-Cluster (F3): Namen, die auf einen kanonischen Namen vereinheitlicht wurden, weiter
  // auflösbar halten — sonst droppt eine Szene/Event, die noch den Alias-Namen trägt, im Remap.
  if (aliasMap) {
    for (const [aliasLower, canon] of Object.entries(aliasMap)) {
      const id = karte.finde(String(canon));
      if (id) karte.ergaenzeVariante(aliasLower, id);
    }
  }

  // Geschlecht je Figur (Feld, sonst Anrede im Namen) — der Token-Fallback darf
  // «Frau Weber» nicht an «Herrn Weber» oder an die Tochter «Anna Weber» (weiblich, aber
  // ohne Anrede-Beleg) binden, nur weil sie das einzige «weber» im Katalog ist.
  const genderById = new Map();
  for (const fig of figuren) genderById.set(fig.id, genderKey(fig.geschlecht) || salutationGender(fig.name) || null);

  function tryTokenFallback(name) {
    // KI liefert figur_name gelegentlich als Objekt statt String. Call-Sites
    // normalisieren via _refToString; dieser Guard macht den Helper zusätzlich
    // aufrufer-unabhängig robust (sonst würde name.toLowerCase() auf einem Objekt werfen
    // und den gesamten Job nach bereits gespeichertem Katalog killen).
    if (typeof name !== 'string') return;
    if (!name || karte.finde(name)) return;
    // Anrede/Titel zählen nicht als Namens-Token («Frau», «Herr», «Dr.»), sonst trüge
    // «Frau» allein einen Treffer. Die Anrede liefert stattdessen das Geschlecht.
    const tokens = new Set(nameTokens(name).filter(t => t.length > 2));
    if (!tokens.size) return;
    const wantGender = salutationGender(name);
    const seen = new Set();
    const matches = [];
    for (const [canon, fid] of karte.eintraege()) {
      if (seen.has(fid)) continue;
      const canonTokens = nameTokens(canon).filter(t => t.length > 2);
      const overlap = canonTokens.filter(t => tokens.has(t)).length;
      if (!overlap) continue;
      // Nur der Nachname gemeinsam und eine Anrede im Namen: das Geschlecht muss belegt
      // passen. Ein einzelnes geteiltes Token ohne Anrede bindet nur, wenn es der ganze
      // gesuchte Name ist (Kurzform «Weber» → «Anna Weber»), nicht ein Teil davon.
      if (wantGender) {
        const g = genderById.get(fid);
        if (g !== wantGender) continue;
      } else if (overlap < 2 && tokens.size > 1) {
        continue;
      }
      seen.add(fid); matches.push(fid);
    }
    if (matches.length === 1) {
      karte.ergaenze(name, matches[0]);
      log.info(`Phase-1-Name «${name}» → ${matches[0]} (Token-Fallback)`);
    }
  }

  for (const { figuren: chFigs } of (chapterFiguren || []))
    for (const f1 of (chFigs || [])) tryTokenFallback(f1.name);
  for (const { assignments: chAss } of (chapterAssignments || []))
    for (const a of (chAss || [])) tryTokenFallback(_refToString(a?.figur_name));
  // Szenen-Namen ebenfalls einbeziehen: eine Szenenfigur «Gerold», die nur als
  // Teilname zu «Gerold Brunner» existiert, soll im Remap auflösen statt droppen.
  for (const { szenen: chSz } of (chapterSzenen || []))
    for (const s of (chSz || []))
      for (const n of (s?.figuren_namen || [])) tryTokenFallback(_refToString(n));

  return karte;
}

module.exports = {
  _refToString, _remapFigNames, buildFigNameLookup, genderKey,
};
