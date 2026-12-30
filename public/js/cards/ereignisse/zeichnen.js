// Zeichnet das Modell der Zeitgrafik (spuren.js / erzaehlt.js) in einem Zug ins DOM.
// Bewusst kein x-for: ein Buch hat Hunderte Ereignisse mit je mehreren Punkten, und
// eine Alpine-Bindung je Punkt kostete beim Umschalten Sekunden Main-Thread. Klick
// und Tastatur laufen delegiert über den Behälter (grafik.js). Text geht nur über
// textContent/Attribute, nie als HTML.
const gewaehlt = new WeakMap(); // Spur → zuletzt markiertes Ereignis
const DOT_R = 6; // Rand um die Hülle eines Ereignisses, damit seine Punkte darin liegen

function node(tag, cls, box = {}) {
  const el = document.createElement(tag);
  el.className = cls;
  for (const [prop, v] of Object.entries(box)) if (v != null) el.style[prop] = v + 'px';
  return el;
}

function bandNode(b, label) {
  const el = node('div', 'gz-plot-band' + (b.alt ? ' gz-plot-band--alt' : '') + (b.kind === 'none' ? ' gz-plot-band--none' : ''), { left: b.x, width: b.w });
  const { text, tip } = label(b);
  if (!text) return el;
  const year = b.kind === 'year';
  const head = node(year ? 'button' : 'span', 'gz-plot-head' + (year ? ' text-link' : '') + (b.kind === 'chapter' ? ' gz-plot-head--chapter truncate' : ''), { left: b.labelX });
  if (year) { head.type = 'button'; head.dataset.year = b.value; }
  if (tip) head.dataset.tip = tip;
  head.textContent = text;
  el.append(head);
  return el;
}

// Ein Ereignis = EIN Knopf über alle seine Punkte; die Teile liegen relativ darin.
function itemNode(it, describe) {
  const xs = it.dots.map(d => d.x), ys = it.dots.map(d => d.y);
  const x = Math.min(...xs) - DOT_R, y = Math.min(...ys) - DOT_R;
  const { cls, label } = describe(it);
  const el = node('button', 'gz-ev ' + cls, { left: x, top: y, width: Math.max(...xs) + DOT_R - x, height: Math.max(...ys) + DOT_R - y });
  el.type = 'button';
  el.tabIndex = -1;
  el.dataset.evIndex = it.id;
  el.setAttribute('aria-label', label);
  const part = (kind, p) => node('span', kind, { left: p.x - x, top: p.y - y, width: p.w || null, height: p.h || null });
  if (it.link) el.append(part('gz-ev-link', it.link));
  for (const p of it.links || []) el.append(part('gz-ev-link', p));
  for (const p of it.bars) el.append(part('gz-ev-bar', p));
  for (const p of it.dots) {
    const dot = part('gz-ev-dot', p);
    dot.dataset.tip = label;
    el.append(dot);
  }
  return el;
}

/** `bandLabel(b)` → { text, tip }, `describe(item)` → { cls, label }. */
export function zeichneGrafik(track, model, { bandLabel, describe }) {
  const out = document.createDocumentFragment();
  for (const b of model.bands) out.append(bandNode(b, bandLabel));
  for (const g of model.grid) out.append(node('div', 'gz-plot-grid', { top: g.y }));
  for (const l of model.lines) out.append(node('div', 'gz-plot-line', { left: l.x, top: l.y, width: l.w }));
  for (const it of model.items) out.append(itemNode(it, describe));
  track.style.width = model.width + 'px';
  track.style.height = model.height + 'px';
  // Neuzeichnen darf weder den Fokus auf einem Jahr noch auf einem Ereignis verwerfen.
  const active = track.contains(document.activeElement) ? document.activeElement : null;
  const jahr = active?.dataset?.year || null;
  const evIndex = active?.closest?.('.gz-ev')?.dataset.evIndex ?? null;
  track.replaceChildren(out);
  // Zeichnet z. B. ein Sprachwechsel neu, läuft der Auswahl-Effekt nicht mit.
  markiereAuswahl(track, gewaehlt.get(track) ?? null);
  if (jahr) track.querySelector(`[data-year="${jahr}"]`)?.focus({ preventScroll: true });
  else if (evIndex !== null) track.querySelector(`.gz-ev[data-ev-index="${evIndex}"]`)?.focus({ preventScroll: true });
}

/** Auswahl nachziehen, ohne neu zu zeichnen. Genau ein Tab-Stopp: das gewählte, sonst
 *  das erste Ereignis. */
export function markiereAuswahl(track, id) {
  gewaehlt.set(track, id);
  const all = [...track.querySelectorAll('.gz-ev')];
  const sel = id == null ? null : all.find(el => el.dataset.evIndex === String(id)) || null;
  for (const el of all) {
    el.classList.toggle('gz-ev--selected', el === sel);
    el.setAttribute('aria-pressed', String(el === sel));
    el.tabIndex = el === (sel || all[0]) ? 0 : -1;
  }
}
