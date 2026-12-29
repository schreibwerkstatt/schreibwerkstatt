'use strict';
// Delta-Lauf: Dubletten vor dem Speichern (docs/komplett.md «Dubletten vor dem Speichern»).
//
// Der Schreibpfad erkennt nur gleiche Namen und gleichen Wortlaut. Hier entstehen aus der
// Antwort eines Blocks wenige Verdachtspaare, über die das Modell urteilt. Die Regel wählt
// nur aus und entscheidet nie: ein Zelt auf dem Campingplatz ist nicht der Campingplatz.
// Ohne Urteil (kein Judge, Ausfall) bleibt jeder Eintrag stehen.
const { normLocName } = require('../../../../lib/entity-match');
const { normText } = require('../../../../db/write-helpers');
const { createPacer } = require('../../../../lib/yield-loop');
const { judgePairs } = require('../paar-urteil');
const { genderKey } = require('../namen');
const { kinOf, tokenize } = require('../../finetune-export/lib/relation-check/kin-names');

const PAARE_PRO_CALL = 60;
const MAX_CALLS = 5;
const FAKT_NAH = 0.5;    // gleicher Abschnitt oder gleiches Subjekt
const FAKT_FERN = 0.75;  // sonst
const NAME_MIN = 0.5;
const SZENE_MIN = 0.3;     // nur innerhalb eines Abschnitts
const EREIGNIS_NAH = 0.4;  // gleiche Figur, dazu gleicher Abschnitt oder gleiches Jahr
const EREIGNIS_FERN = 0.6; // gleiche Figur
const STOP = new Set(['der', 'die', 'das', 'des', 'dem', 'den', 'und', 'von', 'vom', 'bei', 'beim', 'zum', 'zur', 'für',
  'mit', 'auf', 'aus', 'ein', 'eine', 'einer', 'eines', 'ist', 'sind', 'war', 'hat', 'als', 'sich', 'nicht', 'nach']);

const _words = (...parts) => new Set((parts.filter(Boolean).join(' ').normalize('NFKC').toLowerCase().match(/[\p{L}\d]{3,}/gu) || [])
  .filter(w => !STOP.has(w)));
function _shared(a, b) {
  const [klein, gross] = a.size <= b.size ? [a, b] : [b, a];
  let n = 0;
  for (const w of klein) if (gross.has(w)) n++;
  return n;
}
const _anteil = (a, b) => _shared(a, b) / (Math.min(a.size, b.size) || 1);

/** Die `max` stärksten Kandidaten eines Eintrags; `score(c)` ≤ 0 heisst kein Verdacht. */
function _best(kandidaten, score, max) {
  return kandidaten.map(c => ({ c, s: score(c) })).filter(x => x.s > 0).sort((x, y) => y.s - x.s).slice(0, max);
}

/** `list.map(fn)` mit Atempausen: der Aufwand wächst mit neu × Bestand. */
async function _pacedMap(list, fn, pace) {
  const out = [];
  for (const x of list) { out.push(fn(x)); await pace(); }
  return out;
}

async function _faktPaare(ops, bestand, pace) {
  // Weggefallenes und die alte Fassung von Geändertem sind keine Dublette mehr.
  const ersetzt = new Set([...ops.weg.fakten, ...ops.geaendert.fakten.map(f => f.id)]);
  const prep = (f) => ({ f, w: _words(f.subjekt, f.fakt), subj: normText(f.subjekt), seiten: f.page_ids || [f.pageId] });
  const da = [
    ...await _pacedMap(bestand.fakten.filter(f => !ersetzt.has(f.id)), prep, pace),
    ...ops.geaendert.fakten.map(prep),
  ];
  const seite = (f) => ({ name: f.subjekt || 'ohne Subjekt', beschreibung: f.fakt });
  const paare = [];
  for (const [index, f] of ops.neu.fakten.entries()) {
    await pace();
    // `index` am Ziel: das Gegenstück ist selbst neu, sein Wortlaut steht erst nach den Urteilen fest.
    const neu = prep({ ...f, index });
    const score = (c) => {
      const n = _shared(neu.w, c.w), s = _anteil(neu.w, c.w);
      const nah = c.seiten.includes(f.pageId) || (neu.subj && c.subj === neu.subj);
      return n >= 3 && s >= (nah ? FAKT_NAH : FAKT_FERN) ? s : 0;
    };
    for (const { c, s } of _best(da, score, 2)) paare.push({ art: 'fakt', key: index, ziel: c.f, s, a: seite(f), b: seite(c.f) });
    da.push(neu);
  }
  return paare;
}

async function _ortPaare(ops, bestand, pace) {
  const byId = new Map(bestand.orte.map(o => [o.id, o]));
  const da = await _pacedMap(bestand.orte, o => ({ ref: o.id, name: o.name, typ: o.typ, beschreibung: o.beschreibung, parent: o.parent_id, w: _words(o.name), bw: _words(o.beschreibung) }), pace);
  const bekannt = new Set(bestand.orte.map(o => normLocName(o.name)));
  const neuParent = new Map(ops.neu.orte.map(o => [o.key, o.teilVon]));
  const istIn = (ref, oben) => {
    const seen = new Set();
    for (let r = ref; r != null && !seen.has(r); r = typeof r === 'number' ? byId.get(r)?.parent_id : neuParent.get(r)) {
      if (r === oben) return true;
      seen.add(r);
    }
    return false;
  };
  const seite = (o) => ({ name: o.name, typ: o.typ, beschreibung: String(o.beschreibung || '').slice(0, 220), oberort: typeof o.parent === 'number' ? byId.get(o.parent)?.name : null });
  const paare = [];
  for (const { key, o, katalogId, teilVon } of ops.neu.orte) {
    await pace();
    if (katalogId != null || bekannt.has(normLocName(o.name))) continue;
    const neu = { ref: key, name: o.name, typ: o.typ, beschreibung: o.beschreibung, parent: teilVon ?? null, w: _words(o.name), bw: _words(o.beschreibung) };
    const score = (c) => {
      if (istIn(neu.parent, c.ref) || istIn(c.parent, key)) return 0;
      const n = _shared(neu.w, c.w), s = _anteil(neu.w, c.w), b = _shared(neu.bw, c.bw);
      const geschwister = neu.parent != null && c.parent === neu.parent;
      if (geschwister ? !(n || b >= 2) : s < NAME_MIN) return 0;
      return s + Math.min(b, 5) / 10 + (geschwister ? 0.5 : 0);
    };
    for (const { c, s } of _best(da, score, 3)) paare.push({ art: 'ort', key, ziel: c.ref, s, a: seite(neu), b: seite(c) });
    da.push(neu);
  }
  return paare;
}

/** Wessen Elternteil eine Figur ist: Verweis → Set der Kinder, aus Bestand und Antwort.
 *  `typ` beschreibt die Rolle des Gegenübers (Prompt: neu.beziehungen). */
function _kinderVon(ops, bestand, fig) {
  const out = new Map();
  for (const { von, zu, typ } of [...(bestand.elternKanten || []), ...(ops.neu.beziehungen || [])]) {
    const t = normText(typ);
    if (t !== 'elternteil' && t !== 'kind') continue;
    const [kind, eltern] = (t === 'elternteil' ? [von, zu] : [zu, von]).map(fig.ref);
    if (!out.has(eltern)) out.set(eltern, new Set());
    out.get(eltern).add(kind);
  }
  return out;
}

/** Verdacht: ähnlicher Name, oder beide sind Vater (bzw. Mutter) derselben Person. Das
 *  zweite, weil «Adam» und «Lillis Vater» kein Wort teilen. */
async function _figurPaare(ops, bestand, fig, pace) {
  const kinder = _kinderVon(ops, bestand, fig);
  const da = await _pacedMap(bestand.figuren, f => ({ ref: f.id, f, w: _words(f.name) }), pace);
  const bekannt = new Set(bestand.figuren.map(f => normText(f.name)));
  const seite = ({ ref, f }, eltern) => ({ name: f.name, typ: f.typ, beruf: f.beruf, geburtstag: f.geburtstag,
    beschreibung: `${eltern ? `Elternteil von ${fig.namen([...kinder.get(ref)])}. ` : ''}${String(f.beschreibung || '').slice(0, 220)}` });
  const gleicheElternrolle = (a, b) => {
    const g = genderKey(a.f.geschlecht);
    return g != null && g === genderKey(b.f.geschlecht) && [...(kinder.get(a.ref) || [])].some(k => kinder.get(b.ref)?.has(k));
  };
  const paare = [];
  for (const { key, f, katalogId } of ops.neu.figuren) {
    await pace();
    if (katalogId != null || bekannt.has(normText(f.name))) continue;
    const neu = { ref: key, f, w: _words(f.name) };
    const score = (c) => { const s = gleicheElternrolle(neu, c) ? 1 : _anteil(neu.w, c.w); return s >= NAME_MIN ? s : 0; };
    for (const { c, s } of _best(da, score, 2)) {
      const eltern = gleicheElternrolle(neu, c);
      paare.push({ art: 'figur', key, ziel: c.ref, s, ...(eltern ? { eltern } : {}), a: seite(neu, eltern), b: seite(c, eltern) });
    }
    da.push(neu);
  }
  // Eine Rollenfigur («Barkeeper der Bar»), deren Namen der Text jetzt nennt.
  for (const g of ops.geaendert.figuren) {
    const f = g.feld === 'name' && bestand.figuren.find(x => x.id === g.id);
    if (f) paare.push({ art: 'name', key: g.id, ziel: g.wert, s: Infinity, a: seite({ f }), b: { name: g.wert, beschreibung: g.grund } });
  }
  return paare;
}

/** Figuren der Antwort auf Katalog-ids, dazu Namen je Verweis. Figurennamen stehen in fast
 *  jedem Titel und sagen nichts über die Gleichheit: sie zählen beim Wortvergleich nicht. */
function _figurenIndex(ops, bestand) {
  const name = new Map(bestand.figuren.map(f => [f.id, f.name]));
  const idOf = new Map(bestand.figuren.map(f => [normText(f.name), f.id]));
  const neu = new Map();
  for (const { key, f, katalogId } of ops.neu.figuren) {
    neu.set(key, katalogId ?? idOf.get(normText(f.name)) ?? key);
    if (!name.has(neu.get(key))) name.set(neu.get(key), f.name);
  }
  const alleNamen = _words(...name.values());
  return {
    ref: (r) => (typeof r === 'number' ? r : neu.get(r) ?? r),
    namen: (refs) => refs.map(r => name.get(r)).filter(Boolean).slice(0, 8).join(', '),
    words: (...parts) => new Set([..._words(...parts)].filter(w => !alleNamen.has(w))),
  };
}

/** Zwei Abschnitte erzählen nie dieselbe Szene: verglichen wird nur innerhalb eines. Kennt
 *  eine Szene des Bestands nur ihr Kapitel, zählt dieses. */
async function _szenenPaare(ops, bestand, fig, pace) {
  const seiten = new Set(ops.neu.szenen.map(s => s.pageId));
  const kapitelVon = bestand.kapitelVon || new Map();
  const kapitel = new Set([...seiten].map(id => kapitelVon.get(id)).filter(id => id != null));
  const imKapitel = (s) => s.page_id == null && kapitel.has(s.chapter_id);
  const ersetzt = new Set([...ops.weg.szenen, ...ops.geaendert.szenen.map(s => s.id)]);
  const prep = (ref, pageId, s, figuren = []) => ({ ref, pageId, chapterId: s.chapter_id ?? kapitelVon.get(pageId) ?? null, s, figuren, w: fig.words(s.titel, s.kommentar) });
  const da = [
    ...bestand.szenen.filter(s => (seiten.has(s.page_id) || imKapitel(s)) && !ersetzt.has(s.id)).map(s => prep(s.id, s.page_id, s)),
    ...ops.geaendert.szenen.map(s => prep(s.id, s.pageId, s, s.figuren.refs)),
  ];
  const seite = (c) => ({ name: c.s.titel, figuren: fig.namen(c.figuren.map(fig.ref)), beschreibung: c.s.kommentar });
  const paare = [];
  for (const s of ops.neu.szenen) {
    await pace();
    const neu = prep(`neu${s.key}`, s.pageId, s, s.figuren.refs);
    const score = (c) => {
      const n = _anteil(neu.w, c.w);
      const beisammen = c.pageId == null ? c.chapterId === neu.chapterId : c.pageId === s.pageId;
      return beisammen && _shared(neu.w, c.w) >= 2 && n >= SZENE_MIN ? n : 0;
    };
    for (const { c, s: st } of _best(da, score, 2)) paare.push({ art: 'szene', key: s.key, ziel: c.ref, s: st, a: seite(neu), b: seite(c) });
    da.push(neu);
  }
  return paare;
}

/** Dasselbe Ereignis kann in mehreren Abschnitten vorkommen: verglichen wird buchweit, aber
 *  nur bei mindestens einer gemeinsamen Figur und ohne widersprechendes Jahr. */
async function _ereignisPaare(ops, bestand, fig, pace) {
  if (!ops.neu.ereignisse.length) return [];
  const ersetzt = new Set([...ops.weg.ereignisse, ...ops.geaendert.ereignisse.flatMap(e => e.ids)]);
  const prep = (ref, pageId, ev, figuren) => ({ ref, pageId, ev, figuren: new Set(figuren.map(fig.ref)), w: fig.words(ev.ereignis),
    jahr: Number(ev.datum_year) || null, sicher: !ev.datum_unsicher });
  const da = [
    ...await _pacedMap(bestand.ereignisse.filter(e => !e.ids.some(id => ersetzt.has(id))), e => prep(e.ids, e.page_id, e, e.figuren), pace),
    ...ops.geaendert.ereignisse.map(e => prep(e.ids, e.pageId, e.ev, e.figuren)),
  ];
  const seite = (c) => ({ name: c.ev.ereignis, figuren: fig.namen([...c.figuren]), beschreibung: `Datum: ${c.ev.datum_label || c.ev.datum || 'unbekannt'}` });
  const paare = [];
  for (const e of ops.neu.ereignisse) {
    await pace();
    const neu = prep(`neu${e.key}`, e.pageId, e.ev, e.figuren);
    const score = (c) => {
      if (![...neu.figuren].some(f => c.figuren.has(f))) return 0;
      const gleichesJahr = neu.jahr != null && neu.jahr === c.jahr;
      if (neu.jahr && c.jahr && !gleichesJahr && neu.sicher && c.sicher) return 0;
      const n = _anteil(neu.w, c.w);
      return _shared(neu.w, c.w) >= 2 && n >= (gleichesJahr || c.pageId === e.pageId ? EREIGNIS_NAH : EREIGNIS_FERN) ? n : 0;
    };
    for (const { c, s } of _best(da, score, 2)) paare.push({ art: 'ereignis', key: e.key, ziel: c.ref, s, a: seite(neu), b: seite(c) });
    da.push(neu);
  }
  return paare;
}

/** Verdachtspaare eines Blocks, stärkste zuerst. Ändert nichts, rechnet in Zeitscheiben.
 *  @param {object} ops      delta/answer.js#resolveDeltaAnswer
 *  @param {object} bestand  db/komplett-delta-bestand.js#loadDublettenBestand
 *  @returns {Promise<Array<{ nr, art, key, ziel, a, b }>>} `a` neu, `b` Gegenstück */
async function dublettenPaare(ops, bestand) {
  const pace = createPacer();
  const fig = _figurenIndex(ops, bestand);
  return [...await _figurPaare(ops, bestand, fig, pace), ...await _ortPaare(ops, bestand, pace), ...await _faktPaare(ops, bestand, pace),
    ...await _szenenPaare(ops, bestand, fig, pace), ...await _ereignisPaare(ops, bestand, fig, pace)]
    .sort((x, y) => y.s - x.s).map((p, i) => ({ ...p, nr: i + 1 }));
}

/** Bestätigte Paare. Aufteilung, Ausfall und Warnung: ../paar-urteil.js. */
async function beurteileDubletten(paare, judge, log, warnings = null) {
  if (!judge || !paare.length) return [];
  const { bestaetigt, vorgelegt, ausgefallen } = await judgePairs(paare, {
    frage: judge, proCall: PAARE_PRO_CALL, maxCalls: MAX_CALLS, log, warnings, name: 'Dubletten-Prüfung',
  });
  if (ausgefallen) return [];
  // Je Eintrag gilt das stärkste bestätigte Paar.
  const seen = new Set();
  const treffer = bestaetigt.filter(p => {
    const k = `${p.art}|${p.key}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  log.info(`Dubletten-Prüfung: ${treffer.length} von ${vorgelegt} Verdachtspaaren bestätigt${treffer.length
    ? ` (${treffer.map(p => `${p.art} «${String(p.a.name).slice(0, 50)}» → «${String(p.b.name).slice(0, 50)}»`).join(', ')})` : ''}.`);
  return treffer;
}

/** Szenen/Ereignisse: `gleich` verweist auf den Bestand (Szene: id, Ereignis: ids der Gruppe).
 *  Zwei gleiche der Antwort werden zu einem Eintrag mit den Beteiligten beider. */
function _legeZusammen(list, ziele, ergaenze) {
  const byKey = new Map(list.map(e => [`neu${e.key}`, e]));
  const wurzel = new Map(); // Ziele zeigen nur auf frühere Einträge, eine Runde genügt
  return list.filter(e => {
    const z = ziele.get(e.key);
    if (z == null) return true;
    if (typeof z !== 'string') { e.gleich = z; return true; }
    const ziel = wurzel.get(z) || byKey.get(z);
    if (!ziel) return true;
    wurzel.set(`neu${e.key}`, ziel);
    ergaenze(ziel, e);
    return false;
  });
}
const _dazu = (ziel, refs) => { for (const r of refs) if (!ziel.includes(r)) ziel.push(r); };

/** Urteile in die (frisch geprüften) Schreibaufträge eintragen. Der Schreibpfad führt sie
 *  aus: `katalogId`/`gleich` verweist auf den bestehenden Eintrag, ein Fakt übernimmt den
 *  Wortlaut seines Gegenstücks und findet es so über den Aussage-Schlüssel. */
function wendeUrteileAn(ops, treffer, { figIds, ortIds }) {
  const von = (art) => new Map(treffer.filter(t => t.art === art).map(t => [t.key, t.ziel]));
  const verweis = (list, ziele, ids) => {
    for (const e of list) {
      const z = ziele.get(e.key);
      if (typeof z === 'number') { if (ids.has(z)) e.katalogId = z; } else if (z != null) e.gleich = z;
    }
  };
  verweis(ops.neu.figuren, von('figur'), figIds);
  // Über die Elternrolle gefunden: die Namen haben nichts gemein, der zweite ginge sonst verloren.
  // Ist das Gegenstück nur eine Rolle («Lillis Vater») und der neue ein Name, heisst die Figur neu so.
  const ueberEltern = new Map(treffer.filter(t => t.art === 'figur' && t.eltern).map(t => [t.key, t]));
  const istRolle = (name) => tokenize(name).some(kinOf);
  for (const e of ops.neu.figuren) {
    const t = ueberEltern.get(e.key);
    if (!t) continue;
    e.alsAlias = true;
    if (istRolle(t.b.name) && !istRolle(e.f.name)) e.stattRolle = t.b.name;
  }
  verweis(ops.neu.orte, von('ort'), ortIds);
  const fakten = ops.neu.fakten, faktZiele = von('fakt');
  for (const [i, f] of fakten.entries()) {
    // Ziele zeigen nur auf frühere Einträge: deren Wortlaut ist hier schon der endgültige.
    const z = faktZiele.get(i), q = z && (fakten[z.index] || z);
    if (q) Object.assign(f, { subjekt: q.subjekt, fakt: q.fakt });
  }
  ops.neu.szenen = _legeZusammen(ops.neu.szenen, von('szene'), (ziel, s) => {
    _dazu(ziel.figuren.refs, s.figuren.refs);
    _dazu(ziel.orte.refs, s.orte.refs);
  });
  ops.neu.ereignisse = _legeZusammen(ops.neu.ereignisse, von('ereignis'), (ziel, e) => {
    _dazu(ziel.figuren, e.figuren);
    for (const [r, b] of e.bedeutung) if (!ziel.bedeutung.has(r)) ziel.bedeutung.set(r, b);
  });
  const namen = von('name');
  ops.geaendert.figuren = ops.geaendert.figuren.filter(g => g.feld !== 'name' || namen.get(g.id) === g.wert);
  return ops;
}

module.exports = { dublettenPaare, beurteileDubletten, wendeUrteileAn, PAARE_PRO_CALL, MAX_CALLS };
