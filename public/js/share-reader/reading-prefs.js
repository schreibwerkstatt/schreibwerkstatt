'use strict';
// Lesekomfort-Regler für den Share-Reader: Schriftgrösse, Zeilenbreite
// (Satzspiegel) und Serif/Serifenlos. Eigenständiges Modul (kein Alpine), liest
// #share-config selbst — analog dwell.js/tts.js. Baut einen „Aa"-Knopf mit
// Popover in die Werkzeug-Leiste (#share-actions) und wendet die Einstellungen
// über CSS-Custom-Properties (Skalierung/Breite) bzw. ein data-Attribut am
// <html> (Schriftart) an. share-theme-init.js setzt dieselben Werte schon vor
// dem ersten Paint — eine Wertänderung hier dort nachziehen. Persistiert pro Browser in localStorage. Progressive
// Enhancement — ohne JS bleiben die CSS-Defaults (18px, 70ch, Serif).

const FONT_STEPS = [0.9, 1.0, 1.15, 1.3];
const FONT_LABELS = ['A−', 'A', 'A+', 'A++'];
const FONT_ARIA = ['prefs_size_small', 'prefs_size_normal', 'prefs_size_large', 'prefs_size_xlarge'];
const WIDTHS = { narrow: '60ch', normal: '70ch', wide: '82ch' };

(function () {
  const host = document.getElementById('share-actions');
  if (!host) return;
  const cfgEl = document.getElementById('share-config');
  let I18N = {};
  if (cfgEl) { try { I18N = (JSON.parse(cfgEl.textContent || '{}').i18n) || {}; } catch { I18N = {}; } }
  const t = (k) => I18N[k] || k;

  const KEY = 'sw_share_reading_prefs';
  const prefs = { font: 1.0, width: 'normal', face: 'serif' };
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
    if (FONT_STEPS.includes(raw.font)) prefs.font = raw.font;
    if (raw.width in WIDTHS) prefs.width = raw.width;
    if (raw.face === 'serif' || raw.face === 'sans') prefs.face = raw.face;
  } catch {}

  function apply(persist) {
    const root = document.documentElement;
    root.style.setProperty('--share-reader-font-scale', String(prefs.font));
    root.style.setProperty('--share-reader-measure', WIDTHS[prefs.width]);
    root.setAttribute('data-reader-font', prefs.face);
    if (persist) { try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch {} }
  }
  apply(false);

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  // Bevorzugt in das bestehende Optionen-Menü (⋯) einhängen — gleiche Kategorie
  // wie der Theme-Switcher, hält die Leseansicht ruhig. share-reader.js baut das
  // Menü synchron bei seiner Ausführung (vor diesem Modul in share.html), darum
  // ist `.share-menu__panel` hier schon da. Fehlt es (JS-Enhancement des Menüs
  // aus), fällt das Modul auf einen eigenen „Aa"-Knopf zurück.
  let container;
  const menuPanel = document.querySelector('.share-menu__panel');
  if (menuPanel) {
    container = el('div', 'share-menu__section');
    container.appendChild(el('div', 'share-menu__heading', t('prefs_label')));
    menuPanel.appendChild(container);
  } else {
    const wrap = el('div', 'share-prefs');
    const trigger = el('button', 'share-prefs__trigger', 'Aa');
    trigger.type = 'button';
    trigger.setAttribute('aria-haspopup', 'true');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-label', t('prefs_label'));
    const panel = el('div', 'share-prefs__panel');
    panel.hidden = true;
    wrap.appendChild(trigger);
    wrap.appendChild(panel);
    host.appendChild(wrap);
    const setOpen = (open) => { panel.hidden = !open; trigger.setAttribute('aria-expanded', open ? 'true' : 'false'); };
    trigger.addEventListener('click', (e) => { e.stopPropagation(); setOpen(panel.hidden); });
    document.addEventListener('mousedown', (e) => { if (!panel.hidden && !wrap.contains(e.target)) setOpen(false); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) setOpen(false); });
    container = panel;
  }

  // Ein Segment-Control (Label + Buttons). get()/set() lesen/schreiben prefs.
  function group(labelText, options, get, set) {
    const g = el('div', 'share-prefs__group');
    g.appendChild(el('span', 'share-prefs__label', labelText));
    const seg = el('div', 'share-prefs__seg');
    const btns = [];
    function paint() {
      btns.forEach(({ btn, value }) => {
        const on = value === get();
        btn.classList.toggle('share-prefs__seg-btn--active', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
    for (const opt of options) {
      const btn = el('button', 'share-prefs__seg-btn', opt.label);
      btn.type = 'button';
      if (opt.aria) btn.setAttribute('aria-label', opt.aria);
      btn.addEventListener('click', () => { set(opt.value); apply(true); paint(); });
      btns.push({ btn, value: opt.value });
      seg.appendChild(btn);
    }
    g.appendChild(seg);
    container.appendChild(g);
    paint();
  }

  group(t('prefs_font_size'),
    FONT_STEPS.map((v, i) => ({
      value: v,
      label: FONT_LABELS[i],
      aria: t(FONT_ARIA[i]),
    })),
    () => prefs.font, (v) => { prefs.font = v; });

  group(t('prefs_line_width'), [
    { value: 'narrow', label: t('prefs_width_narrow') },
    { value: 'normal', label: t('prefs_width_normal') },
    { value: 'wide', label: t('prefs_width_wide') },
  ], () => prefs.width, (v) => { prefs.width = v; });

  group(t('prefs_typeface'), [
    { value: 'serif', label: t('prefs_serif') },
    { value: 'sans', label: t('prefs_sans') },
  ], () => prefs.face, (v) => { prefs.face = v; });
})();
