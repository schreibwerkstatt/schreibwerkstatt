// Leser für Morfologik-Wörterbücher (CFSA2-Automat, Kodierung SUFFIX) — das Format
// des LanguageTool-Formenlexikons (public/vendor/german-pos-dict-*.dict,
// docs/wortschatz.md#grundformen). Pure, nur Nachschlagen, kein Aufzählen; läuft
// in Node (lib/lexicon/morfologik.js liest die Datei) und im Browser
// (Stilmarkierungen laden die Datei nach). Eingabe ist ein Uint8Array.
//
// Aufbau einer Datei:
//   '\fsa' + Versionsbyte 0xC6 (CFSA2) + Flags (u16 BE) + Label-Tabelle
//   (1 Byte Länge + Bytes) + Kanten-Array.
// Eine Kante: Flag-Byte (Bit 7 = Ziel folgt direkt, Bit 6 = letzte Kante des
// Knotens, Bit 5 = Wort endet hier; Bits 0–4 = Index in die Label-Tabelle, 0 =
// Label steht im nächsten Byte), danach — ohne Bit 7 — die Zieladresse als VInt
// (7 Bit je Byte, niederwertig zuerst).
// Ein Eintrag ist die Bytefolge `Form _ kodierte-Grundform _ Tag`; die Grundform
// ist SUFFIX-kodiert: erstes Byte − 'A' = Zahl der BYTES, die vom Ende der Form
// abgeschnitten werden, der Rest wird angehängt.

const BIT_TARGET_NEXT = 0x80;
const BIT_LAST_ARC = 0x40;
const BIT_FINAL_ARC = 0x20;
const LABEL_INDEX_MASK = 0x1f;
const SEPARATOR = 0x5f; // '_'

function _readVInt(a, off) {
  let b = a[off];
  let v = b & 0x7f;
  for (let shift = 7; b & 0x80; shift += 7) {
    b = a[++off];
    v |= (b & 0x7f) << shift;
  }
  return v;
}

function _skipVInt(a, off) {
  while (a[off] & 0x80) off++;
  return off + 1;
}

export class Fsa {
  constructor(buf) {
    if (((buf[0] << 24) | (buf[1] << 16) | (buf[2] << 8) | buf[3]) >>> 0 !== 0x5c667361) throw new Error('kein Morfologik-FSA');
    if (buf[4] !== 0xc6) throw new Error(`FSA-Version ${buf[4]} nicht unterstützt (nur CFSA2)`);
    const labelCount = buf[7];
    this.labels = buf.subarray(8, 8 + labelCount);
    this.arcs = buf.subarray(8 + labelCount);
    this.root = this._target(0);
  }

  _label(arc) {
    const i = this.arcs[arc] & LABEL_INDEX_MASK;
    return i > 0 ? this.labels[i] : this.arcs[arc + 1];
  }

  _isLast(arc) { return (this.arcs[arc] & BIT_LAST_ARC) !== 0; }
  _isFinal(arc) { return (this.arcs[arc] & BIT_FINAL_ARC) !== 0; }

  _skip(arc) {
    const flag = this.arcs[arc];
    let off = arc + 1;
    if ((flag & LABEL_INDEX_MASK) === 0) off++;
    if ((flag & BIT_TARGET_NEXT) === 0) off = _skipVInt(this.arcs, off);
    return off;
  }

  _next(arc) { return this._isLast(arc) ? 0 : this._skip(arc); }

  _target(arc) {
    if (this.arcs[arc] & BIT_TARGET_NEXT) {
      while (!this._isLast(arc)) arc = this._next(arc);
      return this._skip(arc);
    }
    return _readVInt(this.arcs, arc + ((this.arcs[arc] & LABEL_INDEX_MASK) === 0 ? 2 : 1));
  }

  // Kante mit Label `byte` unter Knoten `node`, sonst 0. Knoten 0 hat keine Kanten
  // (Endknoten); die Wurzel liegt nie bei 0.
  _arc(node, byte) {
    if (node === 0) return 0;
    for (let arc = node; arc; arc = this._next(arc)) {
      if (this._label(arc) === byte) return arc;
    }
    return 0;
  }

  // Alle vollständigen Endungen unter `node` (Tiefensuche) → `onTail(bytes, len)`.
  // Ein Puffer für den Pfad statt einer Kopie je Kante: das Nachschlagen läuft im
  // Nacht-Cron für jedes verschiedene Wort eines Buchs (bis ~100 000).
  _suffixes(node, buf, depth, onTail) {
    if (node === 0) return;
    for (let arc = node; arc; arc = this._next(arc)) {
      buf[depth] = this._label(arc);
      if (this._isFinal(arc)) onTail(buf, depth + 1);
      this._suffixes(this._target(arc), buf, depth + 1, onTail);
    }
  }
}

const _enc = new TextEncoder();
const _dec = new TextDecoder();

// Lesarten einer Wortform: [{ lemma, tag }] — leer, wenn das Wort fehlt. Die
// Schreibung muss exakt stimmen (Nomen gross, „Straße" mit ß).
export function makeLookup(fsa) {
  const tail = new Uint8Array(256);
  return function lookup(word) {
    const bytes = _enc.encode(word);
    let node = fsa.root;
    for (const b of bytes) {
      const arc = fsa._arc(node, b);
      if (!arc) return [];
      node = fsa._target(arc);
    }
    const sep = fsa._arc(node, SEPARATOR);
    if (!sep) return [];
    const out = [];
    fsa._suffixes(fsa._target(sep), tail, 0, (t, len) => {
      // Ab Byte 1 suchen: das Kürzungsbyte selbst kann '_' sein ('A' + 30).
      const cut = t.indexOf(SEPARATOR, 1);
      if (cut < 1 || cut >= len) return;
      const keep = Math.max(0, bytes.length - ((t[0] - 0x41) & 0xff));
      // Auf Byte-Ebene zusammensetzen: die Kürzung zählt Bytes und kann mitten in
      // einem Umlaut enden („Über…" → „über…" ersetzt nur das zweite Byte nicht).
      const lb = new Uint8Array(keep + cut - 1);
      lb.set(bytes.subarray(0, keep), 0);
      lb.set(t.subarray(1, cut), keep);
      out.push({ lemma: _dec.decode(lb), tag: _dec.decode(t.subarray(cut + 1, len)) });
    });
    return out;
  };
}
