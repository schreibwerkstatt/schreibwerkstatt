'use strict';
// Was zwischen Hauptprozess und Worker reist: `postMessage` macht aus einem Buffer
// ein Uint8Array und verliert Name, Code und Status eines Fehlers.

const FIELDS = ['name', 'message', 'stack', 'code', 'status', 'params', 'i18nParams', 'error_code', 'reason'];

function packError(e) {
  const out = {};
  for (const k of FIELDS) {
    const v = e?.[k];
    if (v !== undefined && typeof v !== 'function') out[k] = v;
  }
  if (!out.message) out.message = String(e);
  return out;
}

function reviveError(p) {
  const e = new Error(p.message);
  for (const k of FIELDS) if (p[k] !== undefined && k !== 'message') e[k] = p[k];
  return e;
}

/** Uint8Array → Buffer (Sicht auf denselben Speicher), durch Arrays und Objekte. */
function reviveBuffers(v) {
  if (!v || typeof v !== 'object') return v;
  if (v instanceof Uint8Array) return Buffer.isBuffer(v) ? v : Buffer.from(v.buffer, v.byteOffset, v.byteLength);
  if (ArrayBuffer.isView(v)) return v;
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) if (v[i] && typeof v[i] === 'object') v[i] = reviveBuffers(v[i]);
    return v;
  }
  if (v instanceof Map) {
    for (const [k, x] of v) if (x && typeof x === 'object') v.set(k, reviveBuffers(x));
    return v;
  }
  if (Object.getPrototypeOf(v) !== Object.prototype) return v;
  for (const k of Object.keys(v)) if (v[k] && typeof v[k] === 'object') v[k] = reviveBuffers(v[k]);
  return v;
}

/** Speicherblöcke, die ganz einem Buffer gehören: übergeben statt kopieren. */
function transferables(v, out = new Set(), depth = 0) {
  if (!v || typeof v !== 'object' || depth > 3) return out;
  if (v instanceof Uint8Array) {
    if (v.byteLength === v.buffer.byteLength && v.byteLength > 65536) out.add(v.buffer);
  } else if (!Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype) {
    for (const k of Object.keys(v)) transferables(v[k], out, depth + 1);
  }
  return out;
}

module.exports = { packError, reviveError, reviveBuffers, transferables };
