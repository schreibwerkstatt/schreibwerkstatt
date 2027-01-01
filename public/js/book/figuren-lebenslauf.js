// Lebenslauf der Figuren — sechster Reiter der Figuren-Karte.
//
// EINE MATRIX, kein zweiter Katalog: Zeilen sind Lebensphasen, Spalten die
// ausgewaehlten Figuren, Zellen deren datierte Lebensereignisse in dieser Phase.
// Damit beantwortet der Reiter die Frage, die eine Zeile-pro-Figur-Tabelle nicht
// beantworten kann: „wo stand die eine Figur, als die andere X erlebte".
//
// KEIN EIGENER JOB, KEIN EIGENER INDEX, KEINE EIGENE ROUTE. Die Ereignisse stehen
// mit `datum`, `subtyp`, `kapitel` und `page_id` bereits im Figuren-Katalog
// (GET /figures/:book_id → `lebensereignisse`, befuellt von der Komplettanalyse).
// Eine zweite Extraktion wuerde dieselbe Information ein zweites Mal erheben —
// und dann konkurrierend, mit zwei Wahrheiten ueber dasselbe Leben.
//
// DIE ZEILEN-ACHSE IST DAS ALTER, NICHT DAS JAHR. Zwei Figuren, ein Jahr
// auseinander geboren, gehen im selben Lebensabschnitt zur Schule, aber in
// verschiedenen Kalenderjahren. Nach Jahren sortiert stuenden sie versetzt und
// der Vergleich, um den es geht, waere zerschnitten.
//
// Gespreadet in cards/figuren-card.js; Root-Zugriffe via window.__app.

import { typRank, compareNames } from './figur-typen.js';
import { totAm } from './age-at.js';
import { stationenAlsEreignisse } from './figure-stationen.js';
import { rankByQuery } from '../search-rank.js';

// Wie viele Spalten die Tabelle von sich aus oeffnet. Mehr als eine Handvoll
// nebeneinander liest niemand mehr; der Rest wird zugeschaltet.
export const LEBENSLAUF_DEFAULT_SPALTEN = 3;
// Harte Obergrenze: darueber ist die Zeile breiter als jeder Bildschirm und die
// Matrix kippt in eine horizontale Schnitzeljagd.
export const LEBENSLAUF_MAX_SPALTEN = 6;

// Die Phasen-Schnitte liegen an den biografischen Naehten (Einschulung, Uebertritt
// in die Oberstufe, Volljaehrigkeit, Pensionierung) — nicht auf runden Zehnern.
// WHY: die Naht ist der Grund, warum zwei Figuren ueberhaupt in einer Zeile
// stehen. Ein Band 10–19 traefe den Uebertritt mit zwoelf in der Mitte und legte
// Primar- und Oberstufenzeit derselben Figur uebereinander.
// `bis: null` = offen nach oben, `von: null` = offen nach unten.
export const LEBENSPHASEN = [
  { key: 'vorgeschichte',  von: null, bis: -1 },
  { key: 'geburt',         von: 0,    bis: 0 },
  { key: 'kleinkind',      von: 1,    bis: 5 },
  { key: 'schulkind',      von: 6,    bis: 11 },
  { key: 'jugend',         von: 12,   bis: 17 },
  { key: 'jungerwachsen',  von: 18,   bis: 29 },
  { key: 'erwachsen',      von: 30,   bis: 49 },
  { key: 'reife',          von: 50,   bis: 64 },
  { key: 'hochalter',      von: 65,   bis: null },
];
// Sammelzeile fuer Ereignisse ohne Jahreszahl. Sie werden NICHT weggelassen:
// „steht nicht in der Matrix" hiesse sonst „gibt es nicht", und undatierte
// Ereignisse sind der Normalfall in Buechern ohne Kalender-Zeitlinie.
export const PHASE_UNDATIERT = 'undatiert';

/** Erste vierstellige Jahreszahl aus einem Datums-String („Frühling 1850" → 1850).
 *  Nur Rueckfall, wenn der Server kein Jahr liefert: Ereignisse ohne
 *  `datum_year` und Figuren ohne `geburtsjahr` aus `lib/figure-years.js` (Zeitlinie
 *  aus). Wo der Server ein Jahr hat, liest er das Datum vollstaendig
 *  (`lib/datum-parse.js`: `parseDatum` bzw. `steckbriefGeburtsjahr` mit «1950er»,
 *  «1.1.50»), und dessen Wert hat Vorrang (`ereignisJahr`, `figurGeburtsjahr`). */
export function jahrAusDatum(s) {
  if (!s) return null;
  const m = String(s).match(/\b(\d{4})\b/);
  return m ? parseInt(m[1], 10) : null;
}

/** Jahr eines Lebensereignisses. Vorrang hat die strukturierte Spalte
 *  (`figure_events.datum_year`, vom Schreibpfad normalisiert und seit jeher
 *  persistiert); der String-Parse ist nur noch der Rueckfall fuer Ereignisse
 *  ohne strukturiertes Datum. Ohne diesen Vorrang faellt jedes Ereignis aus der
 *  Matrix, dessen Datum NUR strukturiert vorliegt (leeres `datum`-Label) — und
 *  ein Jahr wie „2011" in „22.07.2011" haengt daran, dass der Freitext es
 *  ueberhaupt nennt. */
export function ereignisJahr(e) {
  const y = e?.datum_year;
  if (Number.isFinite(y) && y !== 0) return Math.trunc(y);
  return jahrAusDatum(e?.datum);
}

/** Map fig_id → { geburtsjahr } aus GET /figures/:id/alter. Massgeblich ist die
 *  Geburt, die der Server aufloest (`geburten`, lib/figure-birth.js: Steckbrief ›
 *  Geburts-Ereignis › Alters-Index) — mit ihr rechnen auch Klassenstufe, Stichtag
 *  und Chat. Das Jahr der Indexzeile ist der Stand des letzten Laufs. */
export function geburtenIndex(data) {
  const map = new Map((data?.figuren || []).map(r => [r.fig_id, r]));
  for (const [id, g] of Object.entries(data?.geburten || {})) {
    if (g?.y != null) map.set(id, { ...map.get(id), geburtsjahr: g.y });
  }
  return map;
}

/** Geburtsjahr einer Figur: Server-Geburt (`a` aus geburtenIndex) → Katalog-Wert
 *  aus dem konsolidierten Zeitstrahl → das Stammfeld selbst. */
export function figurGeburtsjahr(f, a) {
  return a?.geburtsjahr ?? f?.geburtsjahr ?? jahrAusDatum(f?.geburtstag);
}

/** Phase-Key zu einem Alter. `null` (kein Jahr im Ereignis) → Sammelzeile. */
export function phaseFuerAlter(alter) {
  if (alter == null || !Number.isFinite(alter)) return PHASE_UNDATIERT;
  for (const p of LEBENSPHASEN) {
    if ((p.von == null || alter >= p.von) && (p.bis == null || alter <= p.bis)) return p.key;
  }
  return PHASE_UNDATIERT;
}

/** Datierte Stationen einer Figur (Berufsweg + Hobbys) als Lebenslauf-Einträge.
 *  `stationen` = Map fig_id → { berufe, hobbys } (book/figuren-stationen.js). */
function _stationEvts(stationen, figId) {
  const e = stationen?.get?.(String(figId));
  if (!e) return [];
  return [...stationenAlsEreignisse('berufe', e.berufe), ...stationenAlsEreignisse('hobbys', e.hobbys)];
}

/** Figuren, die als Spalte taugen: nicht stale, mit Geburtsjahr, mit Ereignissen
 *  (Lebensereignisse oder datierte Stationen von Berufsweg und Hobbys).
 *  OHNE GEBURTSJAHR KEINE SPALTE — ohne Bezugspunkt liesse sich kein einziges
 *  Ereignis einer Lebensphase zuordnen, die ganze Spalte fiele in die
 *  Sammelzeile und taeuschte eine Aussage vor, die sie nicht macht. Wie viele
 *  Figuren das betrifft, meldet `computeLebenslaufKandidaten` als `ohneJahr`.
 *  `behalten` = gewaehlte Kennungen: sie bleiben trotz Suche und Typfilter in der
 *  Liste, sonst liesse sich eine Spalte beim Filtern nicht mehr abwaehlen. */
export function computeLebenslaufKandidaten(figuren, ages, { suche = '', typ = '', stationen = null, behalten = null } = {}) {
  const fest = new Set((behalten || []).map(String));
  const q = (suche || '').toLowerCase();
  const liste = [];
  let ohneJahr = 0;
  for (const f of (figuren || [])) {
    if (f.stale) continue;
    const evts = f.lebensereignisse || [];
    const nStationen = _stationEvts(stationen, f.id).length;
    if (!evts.length && !nStationen) continue;
    const gj = figurGeburtsjahr(f, ages?.get?.(f.id));
    if (gj == null) { ohneJahr++; continue; }
    if (!fest.has(String(f.id))) {
      if (typ && f.typ !== typ) continue;
      if (q && !(f.name || '').toLowerCase().includes(q)
            && !(f.kurzname || '').toLowerCase().includes(q)) continue;
    }
    liste.push({
      id: f.id,
      name: f.name,
      kurzname: f.kurzname || null,
      typ: f.typ || 'andere',
      geburtsjahr: gj,
      tod: f.tod || null,
      anzahl: evts.length + nStationen,
    });
  }
  // Zweitachse ist hier die Zahl der Ereignisse (die praesentesten stehen als
  // Spalten-Vorschlag oben) — darum nicht byTypDannName aus figur-typen.js.
  liste.sort((a, b) => {
    const t = typRank(a.typ) - typRank(b.typ);
    if (t) return t;
    if (a.anzahl !== b.anzahl) return b.anzahl - a.anzahl;
    return compareNames(a.name, b.name);
  });
  return { liste: rankByQuery(liste, suche, k => [[k.name, k.kurzname]]), ohneJahr };
}

/** Die Matrix. `ids` = ausgewaehlte Figuren-Kennungen (fig_id) in Klick-Reihenfolge;
 *  die Spalten stehen aber in Kandidaten-Reihenfolge, damit ein Umschalten die
 *  Tabelle nicht durchmischt.
 *  Liefert `{ spalten, zeilen }`; `zeilen` enthaelt nur Phasen, in denen
 *  ueberhaupt etwas passiert — leere Zwischenzeilen sind kein Befund, nur Luft. */
export function computeLebenslauf(figuren, ages, ids, stationen = null) {
  const wanted = new Set((ids || []).map(String));
  const byId = new Map((figuren || []).map(f => [String(f.id), f]));
  const { liste } = computeLebenslaufKandidaten(figuren, ages, { stationen });
  const spalten = liste.filter(k => wanted.has(String(k.id)));
  if (!spalten.length) return { spalten: [], zeilen: [] };

  // Phase-Key → Spaltenindex → Ereignisse.
  const buckets = new Map();
  const push = (key, si, evt) => {
    let row = buckets.get(key);
    if (!row) { row = spalten.map(() => []); buckets.set(key, row); }
    row[si].push(evt);
  };

  spalten.forEach((sp, si) => {
    const f = byId.get(String(sp.id));
    for (const e of (f?.lebensereignisse || [])) {
      const jahr = ereignisJahr(e);
      // Ein Ereignis VOR der Geburt ist kein Rechenfehler, sondern Vorgeschichte
      // (Herkunft, Elterngeneration) — darum eine eigene Phase statt eines Filters.
      const alter = jahr != null ? jahr - sp.geburtsjahr : null;
      push(phaseFuerAlter(alter), si, {
        jahr,
        // Monat nur aus dem strukturierten Datum: er entscheidet, in welchem
        // Schuljahr ein Ereignis liegt (Klassenstufe, book/figuren-schulweg.js).
        monat: Number.isInteger(e.datum_month) && e.datum_month >= 1 ? e.datum_month : null,
        tag: Number.isInteger(e.datum_day) && e.datum_day >= 1 ? e.datum_day : null,
        alter,
        // Nach dem Tod der Figur (Beerdigung, Erbe): die Marke zeigt nur das Jahr.
        tot: totAm(f.tod, { y: jahr, m: e.datum_month || null, d: e.datum_day || null }),
        datum: e.datum || e.datum_label || '',
        ereignis: e.ereignis || '',
        bedeutung: e.bedeutung || '',
        subtyp: e.subtyp || 'sonstiges',
        page_id: e.page_id ?? null,
        kapitel: e.kapitel || null,
        seite: e.seite || null,
      });
    }
    // Beginn/Ende einer Station steht wie ein Ereignis in der Zeile ihres Alters;
    // `station` + `phase` tragen das Badge statt eines Subtyps.
    for (const st of _stationEvts(stationen, sp.id)) {
      const alter = st.jahr - sp.geburtsjahr;
      push(phaseFuerAlter(alter), si, {
        jahr: st.jahr, monat: st.monat, alter, datum: '', ereignis: st.titel, bedeutung: '',
        subtyp: 'sonstiges', station: st.station, phase: st.phase,
        page_id: st.page_id, zitat: st.zitat, kapitel: null, seite: null,
      });
    }
  });

  const zeilen = [];
  for (const p of [...LEBENSPHASEN, { key: PHASE_UNDATIERT, von: null, bis: null }]) {
    const row = buckets.get(p.key);
    if (!row) continue;
    for (const zelle of row) {
      // Ein Datum ohne Monat steht vor den genauer datierten seines Jahres.
      zelle.sort((a, b) => (a.jahr ?? 0) - (b.jahr ?? 0) || (a.monat ?? 0) - (b.monat ?? 0) || (a.tag ?? 0) - (b.tag ?? 0));
    }
    zeilen.push({ key: p.key, von: p.von, bis: p.bis, zellen: row });
  }
  return { spalten, zeilen };
}

export const figurenLebenslaufMethods = {
  // ── Spaltenwahl ───────────────────────────────────────────────────────────
  // Kandidaten sind ungefiltert die Grundlage der Vorauswahl und gefiltert die
  // Grundlage der Chip-Liste — zwei Memo-Eintraege, weil die Vorauswahl nicht bei
  // jedem Tastendruck im Suchfeld umspringen darf.
  figurenLebenslaufKandidaten() {
    const figuren = Alpine.store('catalog').figuren;
    const data = this.figurenAlterData;
    const suche = this.figurenLebenslaufFilters?.suche ?? '';
    // Der Typ gilt in allen Reitern der Karte.
    const typ = Alpine.store('catalogUi').figurenFilters.typ ?? '';
    const stationen = this.figurenLebenslaufStationen();
    const ids = this.figurenLebenslaufIds;
    return this._memo('llKandidaten', [figuren, data, suche, typ, stationen, ids.join(',')], () =>
      computeLebenslaufKandidaten(figuren, this._figurenLebenslaufAges(), { suche, typ, stationen, behalten: ids }));
  },

  _figurenLebenslaufAges() {
    const data = this.figurenAlterData;
    return this._memo('llAges', [data], () => geburtenIndex(data));
  },

  // Erste Oeffnung: die praesentesten Figuren stehen schon da. Eine leere Matrix
  // mit der Aufforderung, erst Spalten zu waehlen, waere ein Formular, kein Befund.
  figurenLebenslaufEnsureAuswahl() {
    if (this.figurenLebenslaufAuswahl().length) return;
    const figuren = Alpine.store('catalog').figuren;
    const { liste } = computeLebenslaufKandidaten(figuren, this._figurenLebenslaufAges(), { stationen: this.figurenLebenslaufStationen() });
    this.figurenLebenslaufIds = liste.slice(0, LEBENSLAUF_DEFAULT_SPALTEN).map(k => k.id);
  },

  // Gewählte Figuren, die noch Kandidat sind (ungefiltert, wie die Spalten der
  // Matrix), in Klick-Reihenfolge. Eine Figur, die inzwischen verwaist ist oder ihr
  // Geburtsjahr verloren hat, hat weder Spalte noch Chip — sie zählt darum weder
  // im Zähler noch gegen die Obergrenze, sonst wäre ihr Platz nie freizugeben.
  figurenLebenslaufAuswahl() {
    const ids = this.figurenLebenslaufIds;
    const spalten = this.figurenLebenslaufMatrix().spalten;
    const gueltig = new Set(spalten.map(sp => String(sp.id)));
    return ids.filter(id => gueltig.has(String(id)));
  },

  figurenLebenslaufAnzahl() {
    return this.figurenLebenslaufAuswahl().length;
  },

  figurenLebenslaufToggle(id) {
    const ids = this.figurenLebenslaufIds;
    const i = ids.indexOf(id);
    if (i >= 0) { ids.splice(i, 1); return; }
    // Beim Zuschalten die nicht mehr wählbaren Einträge abwerfen, damit die
    // gespeicherte Auswahl nicht über die Obergrenze wächst.
    const aktiv = this.figurenLebenslaufAuswahl();
    if (aktiv.length >= LEBENSLAUF_MAX_SPALTEN) return;
    if (aktiv.length !== ids.length) ids.splice(0, ids.length, ...aktiv);
    ids.push(id);
  },

  // Der Deckel wird aus der Konstante gelesen, nicht im Template wiederholt —
  // eine zweite Zahl im Markup laeuft der ersten davon.
  figurenLebenslaufMax() {
    return LEBENSLAUF_MAX_SPALTEN;
  },

  figurenLebenslaufSelected(id) {
    return this.figurenLebenslaufIds.includes(id);
  },

  // Der Chip einer nicht gewaehlten Figur wird gesperrt, sobald die Obergrenze
  // steht — sperren statt still ignorieren, sonst wirkt der Klick kaputt.
  figurenLebenslaufVoll() {
    return this.figurenLebenslaufAnzahl() >= LEBENSLAUF_MAX_SPALTEN;
  },

  // ── Matrix ────────────────────────────────────────────────────────────────
  figurenLebenslaufMatrix() {
    const figuren = Alpine.store('catalog').figuren;
    const data = this.figurenAlterData;
    const ids = this.figurenLebenslaufIds;
    // Dep ist der VERKETTETE Schluessel, nicht das Array: `figurenLebenslaufIds`
    // wird in place mutiert (push/splice), die Referenz bleibt also gleich. Eine
    // Laengen-Dep daneben faenge das Umschalten „eine ab, eine dazu" nicht.
    const stationen = this.figurenLebenslaufStationen();
    return this._memo('llMatrix', [figuren, data, ids.join(','), stationen], () =>
      computeLebenslauf(figuren, this._figurenLebenslaufAges(), ids, stationen));
  },

  // ── Anzeige-Helfer ────────────────────────────────────────────────────────
  figurenLebenslaufPhaseLabel(zeile) {
    return this._t('figuren.lebenslauf.phase.' + zeile.key) || zeile.key;
  },

  // Die Altersangabe neben dem Phasennamen macht die Zeilen-Achse lesbar: ohne
  // sie muesste man raten, warum ein Ereignis in dieser und nicht der naechsten
  // Zeile steht.
  figurenLebenslaufPhaseSpanne(zeile) {
    if (zeile.key === PHASE_UNDATIERT) return '';
    if (zeile.von == null) return this._t('figuren.lebenslauf.spanne.vorGeburt');
    // Ein Punkt statt einer Spanne (die Geburt) traegt seine Erklaerung schon im
    // Zeilennamen; „0 Jahre" daneben waere Fuellsel.
    if (zeile.von === zeile.bis) return '';
    if (zeile.bis == null) return this._t('figuren.lebenslauf.spanne.ab', { n: zeile.von });
    return this._t('figuren.lebenslauf.spanne.von', { a: zeile.von, b: zeile.bis });
  },

  // Jahr UND Alter in der Zelle: das Jahr verankert im Buch, das Alter erklaert
  // die Zeile. Nur eines von beiden zwaenge den Leser zum Kopfrechnen.
  // Mit Schulsystem des Buchs zusaetzlich die Klassenstufe („1999 · 13 J. ·
  // 1. Bez") — gerechnet in book/school-path.js, nie geschaetzt. Zwei Teile statt
  // eines Strings: die Zelle bricht zwischen Zeit und Stufe um, nie mitten in
  // «13 J.» — so passt die Marke auch in schmale Spalten.
  figurenLebenslaufMarke(evt, spalte = null) {
    if (evt.jahr == null) return { zeit: evt.datum || '', stufe: '' };
    if (evt.alter == null || evt.tot) return { zeit: String(evt.jahr), stufe: '' };
    // Vorgeschichte: Abstand zur Geburt statt eines negativen Alters.
    if (evt.alter < 0) return { zeit: this._t('figuren.lebenslauf.markeVorGeburt', { jahr: evt.jahr, n: -evt.alter }), stufe: '' };
    const stufe = spalte ? (this.figurSchulStufeFuerEreignis?.(spalte, evt) || '') : '';
    const zeit = this._t('figuren.lebenslauf.marke', { jahr: evt.jahr, alter: evt.alter }) || `${evt.jahr}`;
    return { zeit, stufe };
  },

  figurenLebenslaufSubtypLabel(evt) {
    return this._t('events.subtyp.' + evt.subtyp);
  },

  figurenLebenslaufGoto(evt) {
    if (evt?.page_id != null) window.__app?.gotoPageById?.(Number(evt.page_id), evt.zitat ? { snippet: evt.zitat } : {});
  },
};
