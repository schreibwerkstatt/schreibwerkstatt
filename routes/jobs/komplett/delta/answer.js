'use strict';
// Antwort eines Delta-Blocks prüfen und in Schreibaufträge übersetzen (ohne DB-Zugriff).
//
// Das Modell nennt Kennungen (Schema: public/js/prompts/komplett/delta.js). Gültig ist nur,
// was der Block gezeigt hat: ändern und wegfallen darf ein Eintrag seines Bestands, neu
// entstehen darf etwas nur in einem seiner Abschnitte. Alles andere wird verworfen und
// gezählt — ein verworfener Eintrag kostet Vollständigkeit, ein falsch zugeordneter
// verändert still einen fremden Abschnitt. Was der Volllauf aussortiert (Pseudo-Figuren,
// unbelegte Zitate, Platzhalter-Songs), fällt auch hier, mit denselben Funktionen.
const { i18nError } = require('../../shared');
const { dropPseudoFiguren, verifySchluesselzitate } = require('../figuren-merge');
const { dropPlaceholderSongs } = require('../phases/orte/songs-merge');
const { landCode } = require('../../../../lib/coerce');

// Spiegel von DELTA_FIGUR_FELDER / DELTA_ORT_FELDER (Browser-ESM, hier kein Import);
// gegated in tests/unit/komplett-delta-prompt.test.mjs.
const FIGUR_FELDER = ['beruf', 'wohnadresse', 'geburtstag', 'aeusseres', 'stimme', 'hintergrund',
  'rolle', 'motivation', 'konflikt', 'beschreibung', 'sozialschicht', 'name'];
const ORT_FELDER = ['beschreibung', 'stimmung', 'land'];
const WERTUNGEN = new Set(['stark', 'mittel', 'schwach']);

const _s = (v) => (typeof v === 'string' ? v.trim() : '');

const DATUM_FELDER = ['datum', 'datum_label', 'datum_year', 'datum_month', 'datum_day',
  'datum_ende_year', 'datum_ende_month', 'datum_ende_day', 'story_tag', 'datum_unsicher'];

/** Eine Änderung nennt mitunter nur, was sich geändert hat: Fehlendes gilt wie im Bestand
 *  (Pflichtfelder sind schon vor der Prüfung ergänzt), ausdrücklich Leeres leert. Das Datum
 *  ist eine Angabe aus mehreren Feldern — nennt die Antwort eines davon, ersetzt sie das ganze. */
function _ereignisMitBestand(ev, alt) {
  const nenntDatum = ev.datum !== undefined || ev.datum_label !== undefined
    || DATUM_FELDER.some(k => k !== 'datum_unsicher' && ev[k] != null);
  return { ...ev, typ: ev.typ || alt.typ, subtyp: ev.subtyp || alt.subtyp,
    ...(nenntDatum ? null : Object.fromEntries(DATUM_FELDER.map(k => [k, alt[k]]))) };
}
const _faktMitBestand = (e, alt) => ({ fakt: alt.fakt, ...e, kategorie: e.kategorie || alt.kategorie,
  subjekt: e.subjekt === undefined ? alt.subjekt : e.subjekt });

function _kennung(raw, prefix) {
  const m = new RegExp(`^${prefix}(\\d+)$`).exec(_s(raw));
  return m ? Number(m[1]) : null;
}

function _requireShape(raw) {
  const lists = (o, keys) => !!o && keys.every(k => Array.isArray(o[k]));
  if (!lists(raw?.neu, ['figuren', 'orte', 'songs', 'szenen', 'ereignisse', 'fakten', 'beziehungen'])
    || !lists(raw.geaendert, ['figuren', 'orte', 'szenen', 'ereignisse', 'fakten', 'beziehungen'])
    || !Array.isArray(raw.weg)) throw i18nError('job.error.komplettDeltaMissing');
}

/**
 * @param {object} raw      Antwort des Modells
 * @param {number[]} p.pageIds  Abschnitte des Blocks
 * @param {object} p.bestand    db/komplett-delta-bestand.js#loadDeltaBestand
 * @param {string} p.text       Text der Abschnitte: ein neuer Figurenname muss darin stehen
 * @param {Set}    p.figIds     figures.id des Katalogs · p.ortIds: locations.id
 * @returns {{ neu, geaendert, weg: { szenen, ereignisse, fakten }, songsImText, verworfen: [{ bereich, id, grund }] }}
 *   `songsImText`: bekannte Songs im gezeigten Text, null wenn die Antwort die Liste nicht führt.
 *   Verweise auf Bestehendes sind Zahlen, auf Neues die Kennung der Antwort (`fig_1`).
 *   `ereignisse` tragen alle Zeilen-ids der Gruppe (`ids`).
 */
function resolveDeltaAnswer(raw, { pageIds, bestand, figIds, ortIds, text = '' }) {
  _requireShape(raw);
  const pages = new Set(pageIds);
  const verworfen = [];
  const drop = (bereich, id, grund) => { verworfen.push({ bereich, id: _s(id) || null, grund }); };
  const clean = (list) => list.filter(x => x && typeof x === 'object');

  const pageOf = (e, bereich) => {
    const id = _kennung(e.abschnitt, 'A');
    if (id != null && pages.has(id)) return id;
    drop(bereich, e.id || e.abschnitt, 'Abschnitt nicht im Block');
    return null;
  };

  const neuKennungen = (list, bereich) => {
    const seen = new Map();
    for (const e of clean(list)) {
      const id = _s(e.id);
      if (!_s(e.name) || !id || seen.has(id)) { drop(bereich, id, 'ohne Name oder eindeutige Kennung'); continue; }
      seen.set(id, e);
    }
    return seen;
  };
  const neuFig = neuKennungen(raw.neu.figuren, 'neu.figuren');
  const neuOrt = neuKennungen(raw.neu.orte, 'neu.orte');
  const katalogRef = (e, prefix, ids) => { const id = _kennung(e.katalog_id, prefix); return id != null && ids.has(id) ? id : null; };
  // Verweise auf eine Pseudo-Figur meinen niemanden: sie zählen nicht als unbekannte Kennung.
  const pseudo = new Set();
  for (const [key, f] of neuFig) {
    if (katalogRef(f, 'K', figIds) == null && dropPseudoFiguren([f]).dropped) {
      pseudo.add(key); neuFig.delete(key); drop('neu.figuren', key, 'keine Person');
      continue;
    }
    const geprueft = { ...f };
    verifySchluesselzitate([geprueft], text);
    neuFig.set(key, geprueft);
  }

  const ref = (value, prefix, ids, neu) => {
    const id = _kennung(value, prefix);
    if (id != null) return ids.has(id) ? id : null;
    return neu.has(_s(value)) ? _s(value) : null;
  };
  const figRef = (v) => ref(v, 'K', figIds, neuFig);
  const ortRef = (v) => ref(v, 'O', ortIds, neuOrt);
  /** Liste auflösen; `offen` = mindestens eine Kennung unbekannt oder keine Liste genannt. */
  const refs = (list, one, bereich) => {
    const out = [];
    let offen = !Array.isArray(list);
    for (const v of offen ? [] : list) {
      if (pseudo.has(_s(v))) continue;
      const r = one(v);
      if (r == null) { offen = true; drop(bereich, v, 'unbekannte Kennung'); } else if (!out.includes(r)) out.push(r);
    }
    return { refs: out, offen };
  };

  const szene = (e, bereich) => {
    const pageId = pageOf(e, bereich);
    if (pageId == null) return null;
    if (!_s(e.titel)) { drop(bereich, e.id, 'ohne Titel'); return null; }
    return {
      pageId, titel: _s(e.titel), wertung: WERTUNGEN.has(e.wertung) ? e.wertung : null, kommentar: _s(e.kommentar) || null,
      figuren: refs(e.figuren, figRef, bereich), orte: refs(e.orte, ortRef, bereich),
    };
  };
  const ereignis = (e, bereich, alt = null) => {
    const pageId = pageOf(e, bereich);
    if (pageId == null) return null;
    const bedeutung = new Map();
    // Eine Änderung ohne Figurenliste meint die bisherigen Beteiligten.
    const list = clean(Array.isArray(e.figuren) ? e.figuren : (alt?.figuren || []).map(id => ({ id: `K${id}` })));
    const { refs: figuren, offen } = refs(list.map(f => f.id), figRef, bereich);
    for (const f of list) { const r = figRef(f.id); if (r != null && _s(f.bedeutung)) bedeutung.set(r, _s(f.bedeutung)); }
    if (!_s(e.ereignis) || !figuren.length) { drop(bereich, e.id, 'ohne Text oder bekannte Figur'); return null; }
    return { pageId, ev: { ...e, ereignis: _s(e.ereignis) }, figuren, offen, bedeutung };
  };
  const fakt = (e, bereich) => {
    const pageId = pageOf(e, bereich);
    if (pageId == null) return null;
    if (!_s(e.fakt)) { drop(bereich, e.id, 'ohne Aussage'); return null; }
    return { pageId, kategorie: e.kategorie, subjekt: _s(e.subjekt) || null, fakt: _s(e.fakt) };
  };

  const beziehung = (e, bereich) => {
    const pageId = pageOf(e, bereich);
    if (pageId == null) return null;
    const von = figRef(e.von), zu = figRef(e.zu);
    if (von == null || zu == null || von === zu || !_s(e.typ)) { drop(bereich, e.id || `${e.von}→${e.zu}`, 'unbekannte Kennung oder ohne Typ'); return null; }
    return { ...e, typ: _s(e.typ), pageId, von, zu };
  };

  // Bestand des Blocks: Kennung → Eintrag. Gepflegtes ist nicht dabei.
  const index = (list) => new Map(list.filter(x => !x.gepflegt).map(x => [x.id, x]));
  const da = {
    S: index(bestand.szenen), E: index(bestand.ereignisse), F: index(bestand.fakten),
    K: index(bestand.figuren), O: index(bestand.orte), B: index((bestand.beziehungen || []).filter(b => b.imBlock)),
  };
  const bekannt = (e, prefix, bereich) => {
    const id = _kennung(e.id, prefix);
    if (id != null && da[prefix].has(id)) return id;
    drop(bereich, e.id, 'nicht im Bestand des Blocks oder vom Autor gepflegt');
    return null;
  };

  const geaendertEintraege = (list, prefix, bereich, build) => {
    const seen = new Set(), out = [];
    for (const e of clean(list)) {
      const id = bekannt(e, prefix, bereich);
      if (id == null) continue;
      if (seen.has(id)) { drop(bereich, e.id, 'doppelt'); continue; }
      const b = build(e, bereich, da[prefix].get(id));
      if (!b) continue;
      seen.add(id);
      out.push({ ...b, id });
    }
    return out;
  };
  const geaendertFelder = (list, prefix, felder, bereich) => {
    const seen = new Set(), out = [];
    for (const e of clean(list)) {
      // Ein Name darf auch einer Figur gelten, die in diesen Abschnitten bisher fehlte: ob
      // sie gepflegt ist, prüft der Schreibpfad, ob er passt, die Dubletten-Prüfung.
      const kid = e.feld === 'name' ? _kennung(e.id, prefix) : null;
      const id = kid != null && figIds.has(kid) ? kid : bekannt(e, prefix, bereich);
      if (id == null) continue;
      if (da[prefix].get(id)?.geschuetzt?.includes(e.feld)) { drop(bereich, e.id, `${e.feld} vom Autor gepflegt`); continue; }
      let wert = _s(e.wert);
      if (e.feld === 'name' && !text.includes(wert)) wert = '';
      if (e.feld === 'land') wert = landCode(wert) || '';
      if (e.feld === 'sozialschicht' && !/^[a-z_]+$/.test(wert)) wert = '';
      // Ein leerer Wert ist kein Beleg gegen den bekannten (wie im Volllauf).
      if (!felder.includes(e.feld) || !wert || seen.has(`${id}|${e.feld}`)) { drop(bereich, e.id, 'Feld oder Wert ungültig'); continue; }
      seen.add(`${id}|${e.feld}`);
      out.push({ id, feld: e.feld, wert, grund: _s(e.grund) });
    }
    return out;
  };

  const geaendert = {
    figuren: geaendertFelder(raw.geaendert.figuren, 'K', FIGUR_FELDER, 'geaendert.figuren'),
    orte: geaendertFelder(raw.geaendert.orte, 'O', ORT_FELDER, 'geaendert.orte'),
    szenen: geaendertEintraege(raw.geaendert.szenen, 'S', 'geaendert.szenen', (e, bereich, alt) => szene({ titel: alt.titel, ...e }, bereich)),
    ereignisse: geaendertEintraege(raw.geaendert.ereignisse, 'E', 'geaendert.ereignisse', (e, bereich, alt) => ereignis({ ereignis: alt.ereignis, ...e }, bereich, alt))
      .map(e => ({ ...e, ev: _ereignisMitBestand(e.ev, da.E.get(e.id)), ids: da.E.get(e.id).ids })),
    fakten: geaendertEintraege(raw.geaendert.fakten, 'F', 'geaendert.fakten', (e, bereich, alt) => fakt(_faktMitBestand(e, alt), bereich)),
    beziehungen: geaendertEintraege(raw.geaendert.beziehungen, 'B', 'geaendert.beziehungen', (e, bereich, alt) => {
      const b = beziehung({ von: `K${alt.von}`, zu: `K${alt.zu}`, typ: alt.typ, ...e }, bereich);
      if (b && !((b.von === alt.von && b.zu === alt.zu) || (b.von === alt.zu && b.zu === alt.von))) { drop(bereich, e.id, 'anderes Paar'); return null; }
      return b;
    }),
  };

  const weg = { szenen: [], ereignisse: [], fakten: [] };
  // Widersprüchliche Antwort: «geändert» schlägt «weg».
  const behalten = { S: new Set(geaendert.szenen.map(e => e.id)), E: new Set(geaendert.ereignisse.map(e => e.id)), F: new Set(geaendert.fakten.map(e => e.id)) };
  const ziel = { S: weg.szenen, E: weg.ereignisse, F: weg.fakten };
  const wegSeen = new Set();
  for (const w of clean(raw.weg)) {
    const prefix = _s(w.id)[0];
    if (!ziel[prefix]) { drop('weg', w.id, 'keine Szene, kein Ereignis, kein Fakt'); continue; }
    const id = bekannt(w, prefix, 'weg');
    if (id == null || wegSeen.has(w.id)) continue;
    wegSeen.add(w.id);
    if (behalten[prefix].has(id)) { drop('weg', w.id, 'zugleich geändert'); continue; }
    if (prefix === 'E') ziel.E.push(...da.E.get(id).ids); else ziel[prefix].push(id);
  }

  // `key`: Platz in der Antwort — bleibt gleich, wenn beim zweiten Prüfen ein Eintrag wegfällt.
  const list = (l, bereich, build) => clean(l).map((e, key) => { const b = build(e, bereich); return b && { ...b, key, _raw: e }; }).filter(Boolean);
  const szenenIds = new Set(bestand.szenen.map(s => s.id));
  const neu = {
    figuren: [...neuFig].map(([key, f]) => ({ key, f, katalogId: katalogRef(f, 'K', figIds) })),
    orte: [...neuOrt].map(([key, o]) => ({ key, o, katalogId: katalogRef(o, 'O', ortIds), teilVon: ortRef(o.teil_von) })),
    songs: clean(raw.neu.songs).flatMap(s => {
      const { kept } = dropPlaceholderSongs([s]);
      if (!kept.length) drop('neu.songs', _s(s.titel) || s.id, 'kein konkretes Stück');
      return kept;
    }),
    szenen: list(raw.neu.szenen, 'neu.szenen', szene).map(({ _raw, ...s }) => {
      const nach = _kennung(_raw.nach, 'S');
      return { ...s, nach: szenenIds.has(nach) ? nach : null };
    }),
    ereignisse: list(raw.neu.ereignisse, 'neu.ereignisse', ereignis).map(({ _raw, ...e }) => e),
    fakten: list(raw.neu.fakten, 'neu.fakten', fakt).map(({ _raw, key, ...f }) => f),
    beziehungen: list(raw.neu.beziehungen, 'neu.beziehungen', beziehung).map(({ _raw, key, ...b }) => b),
  };
  const songIds = new Set((bestand.songs || []).map(s => s.id));
  const songsImText = !Array.isArray(raw.songs_im_text) ? null : clean(raw.songs_im_text).map(e => {
    const id = _kennung(e.id, 'M');
    if (id == null || !songIds.has(id)) { drop('songs_im_text', e.id, 'unbekannte Kennung'); return null; }
    const pageId = pageOf(e, 'songs_im_text');
    if (pageId == null) return null;
    return { id, pageId, figuren: clean(Array.isArray(e.figuren) ? e.figuren : []).map(f => ({ ref: figRef(f.id), rolle: f.rolle })).filter(f => f.ref != null) };
  }).filter(Boolean);
  return { neu, geaendert, weg, songsImText, verworfen };
}

module.exports = { resolveDeltaAnswer, FIGUR_FELDER, ORT_FELDER };
