'use strict';
// Figuren-Dedup der Komplettanalyse-Phase 2: rollierender Pre-Merge über die
// Phase-1-Chunks und zweistufiger Merge der konsolidierten Liste. Facade:
// ../figuren-merge.js.

const { normName: _normalizeName, nameTokens: _nameTokens, nameQualifier, stripNameQualifier } = require('../../../../lib/name-normalize');
const { words: textWords } = require('../../../../lib/text-search');
const { figureEvidence, figureDistinctive, FIGURE_CONTRADICTION } = require('../../../../lib/entity-match');
const { unionKapitel, unionAbschnitte, fillEmpty, copyKap } = require('../../../../lib/entity-match/merge-fields');
const { nameKey } = require('../../../../public/js/shared/fold-sharp-s.js');

// Katalog-Anker (`katalog_id`): die Extraktion meldet, welche Bestandsfigur sie meint.
// Zwei Einträge mit VERSCHIEDENEM Anker sind zwei Figuren, egal wie ähnlich die Namen
// sind; gleicher Anker ist dieselbe Figur, egal wie verschieden die Namen sind.
function _anchor(f) { const k = f?.katalog_id; return k == null || k === '' ? null : String(k); }
function _anchorConflict(a, b) { const x = _anchor(a), y = _anchor(b); return !!(x && y && x !== y); }
// Gleicher Anker trägt den Merge nur ohne harten Widerspruch (Geschlecht, Geburtsjahr,
// Anrede — `figureEvidence` ≤ FIGURE_CONTRADICTION). Bewusst nicht der Beruf: dieselbe
// Figur heisst in einem Kapitel «Kräuterkundige», im nächsten «Kennerin asiatischer
// Medizin», und eine Hauptfigur wechselt ihn im Lauf des Buchs.
function _anchorRefused(canon, f, opts) {
  return _indicatorScore(canon, f, opts) <= FIGURE_CONTRADICTION;
}

/** Mergt duplizierte Figuren anhand des normalisierten Namens (case-insensitive).
 *  Fängt Fälle ab, in denen kleine Modelle (Ollama/llama) die Dedup-Regel in
 *  Phase 2 nicht befolgen. Verschmilzt Kapitel, Eigenschaften und Beziehungen.
 *  Remappt beziehungen.figur_id auf die kanonische ID und entfernt Selbst-Referenzen.
 *  Zweistufig:
 *    Stufe 1: exakter normalisierter Name (titel-/whitespace-bereinigt) — AUSSER die
 *             Indizien widersprechen (≤ FIGURE_CONTRADICTION: Geburtsjahr, Geschlecht,
 *             Anrede «Herr»/«Frau»). Der Schlüssel ist ohne Anrede gebildet und darum
 *             allein kein Beweis: «Herr Brunner» und «Frau Brunner» bleiben zwei Figuren.
 *    Stufe 2: Teilname-Match (ein Name ist Teilmenge des anderen) plus mind. 2 Indizien
 *             (Beruf, Geburtsjahr, gemeinsames Kapitel, gleiches Geschlecht, geteilte Beziehung).
 *             Strenger Schutz: verschiedene Vornamen mit gleichem Nachnamen («Paul Schmidt»
 *             vs. «Marta Schmidt») werden NICHT zusammengeführt.
 *    Stufe 3: Rest-Eintrag «X» neben ≥ 2 Namensvettern «X (…)» geht in die passendste
 *             Variante auf (`_mergeQualifierResidue`); zählt in `stage2Saved` mit.
 *  Vorab Stufe 0: gleicher Katalog-Anker, ausser bei hartem Widerspruch (`_anchorRefused`).
 *  Namens-Normalisierung (_normalizeName/_nameTokens) kommt aus lib/name-normalize. */

function _arcWeight(a) {
  if (!a || typeof a !== 'object') return 0;
  return (a.anfang ? 1 : 0) + (a.ende ? 1 : 0) + (Array.isArray(a.wendepunkte) ? a.wendepunkte.length : 0);
}

// Felder, die beim Verschmelzen aus dem Partner gefüllt werden, wenn sie leer sind.
const FILL_FIELDS = ['kurzname', 'typ', 'geburtstag', 'geschlecht', 'beruf', 'wohnadresse', 'sozialschicht',
  'aeusseres', 'stimme', 'hintergrund',
  'rolle', 'motivation', 'konflikt', 'entwicklung', 'erste_erwaehnung', 'praesenz', 'beschreibung'];

// Arc, Zitate, Eigenschaften, Kapitel — geteilt von Vorab-Merge und Varianten-Merge.
// `sum`: Kapitel-Häufigkeiten addieren (nur über Phase-1-Chunks, siehe unionKapitel).
function _mergeFigurFields(canon, other, { sum }) {
  fillEmpty(canon, other, FILL_FIELDS);
  // Arc: reichere Variante (mehr belegte Stationen) gewinnt.
  if (_arcWeight(other.arc) > _arcWeight(canon.arc)) canon.arc = other.arc;
  const zit = new Set([...(canon.schluesselzitate || []), ...(other.schluesselzitate || [])]);
  canon.schluesselzitate = [...zit].slice(0, 5);
  const eig = new Set([...(canon.eigenschaften || []), ...(other.eigenschaften || [])]);
  canon.eigenschaften = [...eig];
  // Rufnamen beider Varianten; die Erzählstimme bleibt es, wenn eine Variante sie trägt.
  const wn = [...(canon.weitere_namen || []), ...(other.weitere_namen || [])].filter(n => typeof n === 'string' && n.trim());
  if (wn.length) canon.weitere_namen = [...new Map(wn.map(n => [nameKey(n), n.trim()])).values()];
  if (other.ist_erzaehler === true) canon.ist_erzaehler = true;
  // Namenlos bleibt nur, wer in beiden Varianten keinen Namen hat; die Abschnitte gelten weiter.
  if (canon.namenlos !== other.namenlos) {
    if ([canon.namenlos, other.namenlos].includes(false)) canon.namenlos = false; else delete canon.namenlos;
  }
  if (other.abschnitte?.length) canon.abschnitte = unionAbschnitte(canon.abschnitte, other.abschnitte);
  canon.kapitel = (canon.kapitel || []).map(copyKap);
  unionKapitel(canon, other.kapitel, { sum, fallback: 1 });
}

/** Fasst zwei Figuren zu einer kanonischen Figur zusammen (`canon` wird mutiert, idRemap
 *  pflegt der Caller). Varianten-Merge NACH der Konsolidierung: beide Einträge beschreiben
 *  dieselben Nennungen unter zwei Namen, darum je Kapitel die höhere Häufigkeit.
 *  `onDrop(canon, bz, da)`: Beziehung zu einem Ziel, das `canon` mit anderem Typ schon hat. */
function _mergeFigurInto(canon, other, onDrop) {
  if (!_anchor(canon) && _anchor(other)) canon.katalog_id = other.katalog_id;
  _mergeFigurFields(canon, other, { sum: false });
  const bzByFig = new Map();
  for (const b of (canon.beziehungen || [])) bzByFig.set(b.figur_id, b);
  for (const b of (other.beziehungen || [])) {
    const da = bzByFig.get(b.figur_id);
    if (!da) bzByFig.set(b.figur_id, b); else if (da.typ !== b.typ) onDrop(canon, b, da);
  }
  canon.beziehungen = [...bzByFig.values()];
}

/** Indizienpunkte für zwei Figuren. Rechnet `figureEvidence` (SSoT
 *  lib/entity-match.js, geteilt mit dem Cross-Run-Matching) auf der Analyse-Form:
 *  Kapitel liegen hier als [{ name }] vor, Beziehungen als [{ figur_id, name }].
 *  Negativ bei widersprüchlichem Geburtsjahr oder Geschlecht (auch über die Anrede
 *  «Herr»/«Frau» im Namen).
 *
 *  `relationsByName`: Beziehungs-Ziele über den angereicherten Zielnamen (`bz.name`)
 *  vergleichen statt über `figur_id`. Pflicht, sobald die beiden Figuren aus
 *  VERSCHIEDENEN Phase-1-Chunks stammen können (Pre-Merge): dort ist `figur_id`
 *  chunk-lokal, und jedes Chunk beginnt bei fig_1 — ein gemeinsames «fig_2» wäre ein
 *  Zufallstreffer, der mit +2 allein die Merge-Schwelle erreicht. Ohne Namen zählt
 *  die Beziehung dann gar nicht. */
function _relKeys(f, byName) {
  return (f.beziehungen || [])
    .map(x => (byName ? _normalizeName(x?.name) : x?.figur_id))
    .filter(Boolean);
}
function _view(f, relationsByName) {
  return { ...f, chapters: (f.kapitel || []).map(k => k?.name ?? k), relations: _relKeys(f, relationsByName) };
}
function _indicatorScore(a, b, { relationsByName = false } = {}) {
  if (_anchorConflict(a, b)) return FIGURE_CONTRADICTION - 1;
  return figureEvidence(_view(a, relationsByName), _view(b, relationsByName));
}
/** Darf ein Teilnamen-Treffer verschmelzen? Typ, Geschlecht und gemeinsames Kapitel sind
 *  fast immer gesetzt — sie tragen den Merge nur zusammen mit einem unterscheidenden
 *  Indiz (Beruf, Geburtsjahr, Beziehung) oder zwei geteilten Namens-Token. */
function _partialMergeOk(a, b, opts = {}) {
  if (_indicatorScore(a, b, opts) < 2) return false;
  const shared = _nameTokens(a.name).filter(t => _nameTokens(b.name).includes(t)).length;
  return shared >= 2 || figureDistinctive(_view(a, opts.relationsByName), _view(b, opts.relationsByName)) >= 1;
}

/** Merkt sich einen aufgegangenen Namen am Kanon (`__aliasNamen`), damit Beziehungs-
 *  Ziele (`rebindBeziehungenByName`) und Szenen/Events (`buildFigNameLookup`), die
 *  noch den alten Namen tragen, weiter auflösen. Ist noch kein `kurzname` gesetzt und
 *  der Alias kürzer (weniger Namens-Token), wird er der Kurzname. */
function _addAlias(canon, aliasName) {
  const key = _normalizeName(aliasName);
  if (!key || key === _normalizeName(canon.name)) return;
  const list = Array.isArray(canon.__aliasNamen) ? canon.__aliasNamen : [];
  if (!list.some(n => _normalizeName(n) === key)) list.push(aliasName);
  canon.__aliasNamen = list;
  if (!canon.kurzname && _nameTokens(aliasName).length < _nameTokens(canon.name).length) {
    canon.kurzname = aliasName;
  }
}

/** Trägt die Beziehungen einer entfernten Kapitel-Dublette an den Kanon (Pre-Merge).
 *  Die `figur_id` der Dublette gehört zu IHREM Chunk und bedeutet im Chunk des Kanons
 *  etwas anderes — mitgenommen wird darum nur, was einen Zielnamen trägt
 *  (`annotateBeziehungenNames`), und zwar mit `figur_id: null`: der Konsolidierungs-
 *  Prompt zeigt dann den Namen, der Fallback bindet über `rebindBeziehungenByName`.
 *  Dedup über den Zielnamen; Selbst-Bezüge fallen weg. Verlorenes kommt in `abgelehnt`. */
function _carryRelations(canon, other, abgelehnt) {
  const have = new Map(); // Zielname → Typ
  for (const b of (canon.beziehungen || [])) {
    const k = _normalizeName(b?.name);
    if (k && !have.has(k)) have.set(k, b.typ);
  }
  const ablehnen = (b, grund) => { abgelehnt.push({ von: canon.name, zu: b?.name, typ: b?.typ, grund }); };
  const self = new Set([_normalizeName(canon.name), _normalizeName(other.name)]);
  const add = [];
  for (const b of (other.beziehungen || [])) {
    const k = _normalizeName(b?.name);
    if (!k) { ablehnen(b, 'Ziel ohne Namen'); continue; }
    if (self.has(k)) { ablehnen(b, 'dieselbe Figur'); continue; }
    if (have.has(k)) {
      if (have.get(k) !== b.typ) ablehnen(b, `Paar schon verbunden: ${have.get(k)}`);
      continue;
    }
    have.set(k, b.typ);
    add.push({ ...b, figur_id: null });
  }
  if (add.length) canon.beziehungen = [...(canon.beziehungen || []), ...add];
}

/** Stufe 2: Teilnamens-Fusion. Nur wenn ein Name Teilmenge des anderen ist
 *  (nach Token-Normalisierung) UND die Indizien ≥ 2 sind. Verschiedene Vornamen mit
 *  gleichem Nachnamen → disjunkte Tokens → keine Fusion.
 *
 *  **Mehrdeutiger Kurzname fusioniert nicht:** passt «Anna» als Teilmenge zu zwei
 *  Vollnamen, die einander NICHT enthalten («Anna Weber», «Anna Schmid»), ist offen,
 *  wen sie meint — sie bleibt eigenständig (gleiche Haltung wie das Cross-Run-
 *  Matching: Ambiguität ⇒ kein Merge). Sonst verschmölze der Kurzname transitiv zwei
 *  verschiedene Personen.
 *
 *  Gruppen über Union-Find, Indizien paarweise auf den Ausgangsfiguren (nicht auf dem
 *  wachsenden Kanon) → das Ergebnis hängt nicht von der Array-Reihenfolge ab. Kanon
 *  ist der vollste Name (meiste Token), dann die längere Beschreibung, dann die erste
 *  Position; aufgegangene Namen bleiben als Alias/Kurzname erhalten. */
function _mergeByPartialName(figuren, idRemap, onDrop) {
  const n = figuren.length;
  const tokens = figuren.map(f => _nameTokens(f.name));
  const isSub = (a, b) => a.length > 0 && a.every(t => b.includes(t));
  const strictSub = (i, j) => isSub(tokens[i], tokens[j]) && !isSub(tokens[j], tokens[i]);

  // Mehrdeutige Kurznamen: echte Teilmenge von ≥ 2 untereinander unverträglichen Namen.
  const ambiguous = new Set();
  for (let s = 0; s < n; s++) {
    if (!tokens[s].length) continue;
    const supers = [];
    for (let j = 0; j < n; j++) if (j !== s && strictSub(s, j)) supers.push(j);
    outer: for (let a = 0; a < supers.length; a++) {
      for (let b = a + 1; b < supers.length; b++) {
        const p = supers[a], q = supers[b];
        if (!isSub(tokens[p], tokens[q]) && !isSub(tokens[q], tokens[p])) { ambiguous.add(s); break outer; }
      }
    }
  }

  const parent = figuren.map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  for (let i = 0; i < n; i++) {
    if (!tokens[i].length) continue;
    for (let j = i + 1; j < n; j++) {
      if (!tokens[j].length) continue;
      const iInJ = isSub(tokens[i], tokens[j]);
      const jInI = isSub(tokens[j], tokens[i]);
      if (!iInJ && !jInI) continue;
      // Der kürzere Partner einer echten Teilmenge darf nicht mehrdeutig sein.
      if (iInJ && !jInI && ambiguous.has(i)) continue;
      if (jInI && !iInJ && ambiguous.has(j)) continue;
      if (!_partialMergeOk(figuren[i], figuren[j])) continue;
      const ri = find(i), rj = find(j);
      if (ri !== rj) parent[Math.max(ri, rj)] = Math.min(ri, rj);
    }
  }

  const groups = new Map(); // root → [indices] (aufsteigend)
  for (let i = 0; i < n; i++) {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(i);
  }
  const merged = [];
  for (const idxs of [...groups.values()].sort((a, b) => a[0] - b[0])) {
    if (idxs.length === 1) { merged.push(figuren[idxs[0]]); continue; }
    const canonIdx = [...idxs].sort((a, b) =>
      (tokens[b].length - tokens[a].length)
      || ((figuren[b].beschreibung?.length || 0) - (figuren[a].beschreibung?.length || 0))
      || (a - b))[0];
    const canon = { ...figuren[canonIdx] };
    for (const i of idxs) {
      if (i === canonIdx) continue;
      const other = figuren[i];
      idRemap[other.id] = canon.id;
      _mergeFigurInto(canon, other, onDrop);
      _addAlias(canon, other.name);
      for (const a of (other.__aliasNamen || [])) _addAlias(canon, a);
    }
    merged.push(canon);
  }
  return merged;
}

/** Stufe 3: Rest-Eintrag ohne Zusatz. Trennt die Konsolidierung Namensvettern
 *  («Herr Koch (Primarlehrer)», «Herr Koch (Frohheim)»), bleibt der Ausgangseintrag
 *  «Herr Koch» oft als dritte Figur stehen, meist mit dem Katalog-Anker. Er geht in die
 *  Variante auf, mit der er die meisten Inhaltswörter (Beschreibung, Beruf, Rolle) und
 *  Kapitel teilt — nur bei ≥ 2 Varianten mit Zusatz, ohne harten Widerspruch oder
 *  fremden Anker und mit eindeutigem Spitzenreiter; sonst bleibt er stehen. Kein Alias:
 *  der Rohname bleibt mehrdeutig und soll nicht auf eine Variante auflösen. */
function _residueWords(f) {
  const text = [f.beschreibung, f.beruf, f.rolle].filter(Boolean).join(' ');
  const words = new Set(textWords(text).filter(w => w.length >= 5));
  for (const k of (f.kapitel || [])) if (k?.name) words.add('kap:' + k.name);
  return words;
}
function _mergeQualifierResidue(figuren, idRemap, onDrop) {
  const variantsByBase = new Map();
  for (const f of figuren) {
    if (!nameQualifier(f.name)) continue;
    const base = _normalizeName(stripNameQualifier(f.name));
    if (!variantsByBase.has(base)) variantsByBase.set(base, []);
    variantsByBase.get(base).push(f);
  }
  const absorbed = new Set();
  for (const f of figuren) {
    if (nameQualifier(f.name)) continue;
    const variants = variantsByBase.get(_normalizeName(f.name)) || [];
    // Vorab getrennte Namensvettern (../namensvettern.js): der Eintrag ohne Zusatz ist hier die
    // Hauptfigur, kein übrig gebliebener Rest.
    if (variants.length < 2 || variants.some(v => v.__namensvetter)) continue;
    const own = _residueWords(f);
    const scored = variants
      .filter(v => _indicatorScore(v, f) > FIGURE_CONTRADICTION)
      .map(v => ({ v, n: [..._residueWords(v)].filter(w => own.has(w)).length }))
      .sort((a, b) => b.n - a.n);
    if (!scored.length || scored[0].n === 0 || (scored[1] && scored[1].n === scored[0].n)) continue;
    const target = scored[0].v;
    idRemap[f.id] = target.id;
    _mergeFigurInto(target, f, onDrop);
    absorbed.add(f);
  }
  return absorbed.size ? figuren.filter(f => !absorbed.has(f)) : figuren;
}

/** Kandidat mit gleichem Namensschlüssel für `f`: keiner, der widerspricht. Bleibt genau
 *  einer übrig, ist er es. Bleiben mehrere (untereinander unverträgliche, sonst wären
 *  sie verschmolzen), entscheidet nur ein eindeutiger Indizien-Spitzenreiter mit ≥ 2. */
function _pickUnambiguous(cands, f, opts) {
  const scored = cands.map(c => ({ c, s: _indicatorScore(c, f, opts) }))
    .filter(x => x.s > FIGURE_CONTRADICTION);
  if (scored.length <= 1) return scored[0]?.c || null;
  scored.sort((x, y) => y.s - x.s);
  return (scored[0].s >= 2 && scored[0].s > scored[1].s) ? scored[0].c : null;
}

/** Rollierender Dedup VOR Phase 2: geht chapterFiguren in Reihenfolge durch,
 *  baut eine kanonische Map (normalisierter Name → Figur) auf und entfernt
 *  Duplikate aus folgenden Kapiteln. Kapitel-Einträge werden aggregiert,
 *  Eigenschaften verschmolzen. Die Beziehungen der Dublette wandern über ihren
 *  Zielnamen an den Kanon (`_carryRelations`) — eine Beziehung, die erst in einem
 *  späteren Kapitel entsteht, steht nur in der Dublette. Läuft darum NACH
 *  `annotateBeziehungenNames`. Bei einem Teilnamen-Treffer wird der vollere Name
 *  Kanon, der kürzere Alias. Liefert Kopien; die Eingabe bleibt unverändert.
 *  Reduziert die Eingabegrösse für den Phase-2-Konsolidierungs-Call und fängt
 *  Fälle ab, in denen Phase 2 trotz Hinweis Duplikate stehen lässt. */
function preMergeChapterFiguren(chapterFiguren) {
  // normalisierter Name → [Kanon-Figuren]: mehrere, wenn gleichnamige Einträge sich
  // widersprechen («Herr Brunner» / «Frau Brunner», verschiedene Geburtsjahre).
  const canonical = new Map();
  const addCanon = (k, fig) => {
    if (!canonical.has(k)) canonical.set(k, []);
    const list = canonical.get(k);
    if (!list.includes(fig)) list.push(fig);
  };
  const canonicalList = [];
  const merged = chapterFiguren.map(c => ({ kapitel: c.kapitel, figuren: [] }));
  let dupesRemoved = 0;
  const abgelehnteBeziehungen = []; // fürs Log

  for (let ci = 0; ci < chapterFiguren.length; ci++) {
    for (const f of (chapterFiguren[ci].figuren || [])) {
      const key = _normalizeName(f.name);
      if (!key) continue;
      // Gleicher Schlüssel genügt nur ohne Widerspruch der Indizien — und nur, wenn er
      // eindeutig ist: passt «Dr. Brunner» zu «Herr Brunner» UND «Frau Brunner», bleibt
      // er eigenständig (Ambiguität ⇒ kein Merge), es sei denn, die Indizien zeichnen
      // genau einen Kandidaten mit ≥ 2 Punkten aus.
      // Gleicher Katalog-Anker: dieselbe Figur, auch unter anderem Namen.
      let anchor = _anchor(f);
      let canon = anchor ? (canonicalList.find(e => _anchor(e.figur) === anchor)?.figur || null) : null;
      // Gleicher Anker, aber harter Widerspruch (Geschlecht, Geburtsjahr, Anrede): die
      // Extraktion hat den Bestandseintrag zwei Personen gegeben. Der Anker bleibt beim
      // ersten, dieser Eintrag läuft ohne ihn weiter (`_anchorRefused`).
      if (canon && _anchorRefused(canon, f, { relationsByName: true })) { canon = null; anchor = null; }
      let partial = !!canon && _normalizeName(canon.name) !== key;
      if (!canon) canon = _pickUnambiguous(canonical.get(key) || [], f, { relationsByName: true });

      if (!canon) {
        const tokA = _nameTokens(f.name);
        if (tokA.length) {
          // Alle passenden Kanon-Einträge sammeln: passt «Anna» zu «Anna Weber» UND
          // «Anna Schmid», ist offen, wen sie meint → kein Merge (wie _mergeByPartialName).
          const hits = [];
          for (const entry of canonicalList) {
            if (entry.normKey === key) continue; // gleicher Schlüssel: oben entschieden
            const tokB = _nameTokens(entry.figur.name);
            if (!tokB.length) continue;
            const aInB = tokA.every(t => tokB.includes(t));
            const bInA = tokB.every(t => tokA.includes(t));
            if (!aInB && !bInA) continue;
            // Beziehungen über Zielnamen: `figur_id` ist chunk-lokal (siehe _indicatorScore).
            if (_partialMergeOk(entry.figur, f, { relationsByName: true })) hits.push(entry.figur);
          }
          if (hits.length === 1) { canon = hits[0]; partial = true; }
        }
      }

      if (canon) {
        if (!_anchor(canon) && anchor) canon.katalog_id = f.katalog_id;
        // Über Chunks hinweg: ein grosses Kapitel liegt in mehreren Chunks gleichen Namens,
        // jeder zählt nur seine Abschnitte → Summe.
        _mergeFigurFields(canon, f, { sum: true });
        _carryRelations(canon, f, abgelehnteBeziehungen);
        if (partial) {
          // Der vollere Name wird Kanon; der kürzere bleibt als Alias/Kurzname.
          if (_nameTokens(f.name).length > _nameTokens(canon.name).length) {
            const alt = canon.name;
            canon.name = f.name;
            addCanon(key, canon);
            _addAlias(canon, alt);
          } else {
            _addAlias(canon, f.name);
          }
        }
        dupesRemoved++;
      } else {
        // Kopie: der Pre-Merge reichert den Kanon an (Felder, Beziehungen, Name) —
        // die rohen Phase-1-Daten bleiben für Mode-Vote und Namens-Lookup unverändert.
        const copy = { ...f };
        if (!anchor && _anchor(f)) copy.katalog_id = null;
        merged[ci].figuren.push(copy);
        addCanon(key, copy);
        canonicalList.push({ normKey: key, figur: copy });
      }
    }
  }

  return { chapterFiguren: merged, dupesRemoved, abgelehnteBeziehungen };
}

function mergeDuplicateFiguren(figurenIn) {
  const idRemap = {};
  // Verlorene Beziehungen mit Namen, fürs Log; gleicher Typ nochmals verliert nichts.
  const abgelehnteBeziehungen = [];
  const nameOf = new Map(figurenIn.map(f => [f.id, f.name]));
  const ablehnen = (f, b, grund) => {
    abgelehnteBeziehungen.push({ von: f.name, zu: nameOf.get(b.figur_id) || b.name || b.figur_id, typ: b.typ, grund });
  };
  const onDrop = (f, b, da) => ablehnen(f, b, `Paar schon verbunden: ${da.typ}`);
  // Stufe 0: gleicher Katalog-Anker ⇒ dieselbe Figur (auch bei verschiedenen Namen).
  const byAnchor = new Map();
  const figuren = [];
  for (const f of figurenIn) {
    const a = _anchor(f);
    if (!a) { figuren.push(f); continue; }
    const canon = byAnchor.get(a);
    if (!canon) { const c = { ...f }; byAnchor.set(a, c); figuren.push(c); continue; }
    if (_anchorRefused(canon, f)) { figuren.push({ ...f, katalog_id: null }); continue; }
    idRemap[f.id] = canon.id;
    _mergeFigurInto(canon, f, onDrop);
    _addAlias(canon, f.name);
  }
  const stage0Saved = figurenIn.length - figuren.length;
  const groups = new Map();
  for (const f of figuren) {
    const key = _normalizeName(f.name);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(f);
  }

  let stage1 = [];
  // Figuren ohne verwertbaren Namen bleiben unverändert stehen (nicht still verwerfen).
  for (const f of figuren) if (!_normalizeName(f.name)) stage1.push(f);
  for (const group of groups.values()) {
    if (group.length === 1) { stage1.push(group[0]); continue; }
    group.sort((a, b) => (b.beschreibung?.length || 0) - (a.beschreibung?.length || 0));
    // Gleicher Schlüssel, aber widersprüchliche Indizien → eigene Untergruppe. Paarweise
    // auf den Ausgangsfiguren geprüft (nicht auf dem wachsenden Kanon, der nach dem
    // ersten Merge Felder des Partners trägt).
    // Passt eine Figur zu mehreren Untergruppen («Brunner» ohne Anrede neben «Herr …»
    // und «Frau …»), ist offen, wen sie meint → eigene Untergruppe (wie _mergeByPartialName).
    const subgroups = [];
    for (const f of group) {
      const fits = subgroups.filter(members =>
        members.every(m => _indicatorScore(m, f) > FIGURE_CONTRADICTION));
      if (fits.length === 1) fits[0].push(f); else subgroups.push([f]);
    }
    for (const members of subgroups) {
      if (members.length === 1) { stage1.push(members[0]); continue; }
      const canon = { ...members[0] };
      for (const other of members.slice(1)) {
        idRemap[other.id] = canon.id;
        _mergeFigurInto(canon, other, onDrop);
      }
      stage1.push(canon);
    }
  }
  const stage1Saved = stage0Saved + figuren.length - stage1.length;

  const stage2 = _mergeQualifierResidue(_mergeByPartialName(stage1, idRemap, onDrop), idRemap, onDrop);
  const stage2Saved = stage1.length - stage2.length;

  // Ketten auflösen: Stufe 1 bildet fig_7 → fig_3 ab, Stufe 2 danach fig_3 → fig_1.
  // Ein einstufiger Lookup landete auf fig_3, das es nicht mehr gibt — die Kante fiele.
  const resolve = (id) => {
    let cur = id;
    const seen = new Set();
    while (cur != null && idRemap[cur] != null && !seen.has(cur)) { seen.add(cur); cur = idRemap[cur]; }
    return cur;
  };
  for (const k of Object.keys(idRemap)) idRemap[k] = resolve(k);

  const validIds = new Set(stage2.map(f => f.id));
  for (const f of stage2) {
    const seen = new Map();
    for (const b of (f.beziehungen || [])) {
      const mappedId = resolve(b.figur_id);
      if (mappedId === f.id) { ablehnen(f, b, 'dieselbe Figur'); continue; }
      if (!validIds.has(mappedId)) { ablehnen(f, b, 'Figur unbekannt'); continue; }
      const da = seen.get(mappedId);
      if (!da) seen.set(mappedId, { ...b, figur_id: mappedId });
      else if (da.typ !== b.typ) onDrop(f, b, da);
    }
    f.beziehungen = [...seen.values()];
  }

  return { figuren: stage2, mergedCount: stage1Saved + stage2Saved, stage1Saved, stage2Saved, idRemap, abgelehnteBeziehungen };
}

module.exports = { preMergeChapterFiguren, mergeDuplicateFiguren };
