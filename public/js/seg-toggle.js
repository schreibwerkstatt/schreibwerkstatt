// Segment-Umschalter (selbst-rendernd) — einer aus 2–4 sehr kurzen Werten in
// einer dichten Zeile (Tabellenzelle, Einladungszeile, Toolbar über einer
// Grafik, Editor-Panel). Analog radioGroup: `init()` rendert die Segmente aus
// `options`, setzt `.seg-toggle` + `role="radiogroup"` aufs Wrapper-Element.
// Wrapper leer lassen, nur Attribute setzen. Regel, wann Segment statt Radio
// oder Combobox: DESIGN.md „Welcher Baustein für welchen Wert".
//
// Verwendung (wie radioGroup):
//
//   <div x-data="segToggle({ label: () => $app.t('sprint.mode') })"
//        x-modelable="value" x-model="$store.sprint.mode"
//        x-effect="options = [{ value: 'time', label: $app.t('sprint.mode.time') }, …]"></div>
//
// Optionen `[{ value, label, tip?, disabled?, icon?, cls? }]`:
//   tip       Tooltip (`data-tip`) des Segments.
//   disabled  true → gedimmt, nicht wählbar; bleibt sichtbar (Reihe springt nicht).
//   icon      Sprite-Id → Nur-Icon-Segment; `label` wird a11y-Name + Tooltip.
//   cls       zusätzliche Klasse nur dieses Segments (Stufen-Ton `stage--<stufe>`).
//
// Config:
//   label       Funktion/String → aria-label der Gruppe (sonst `aria-labelledby`
//               am Wrapper setzen).
//   controlled  true → ein Klick ändert `value` NICHT selbst, sondern meldet nur
//               `seg-change` (Detail = gewählter Wert); `value` kommt per
//               `x-effect="value = …"` aus dem gespeicherten Stand. Für Segmente,
//               deren Klick sofort schreibt (Rolle eines Mitglieds): ein
//               abgelehnter Write lässt die Auswahl dann von selbst stehen.
//   btnClass    zusätzliche Klasse je Segment (Karten-Geometrie).
//
// Tastatur (WAI-ARIA Radio Group): nur das aktive Segment ist im Tab-Fluss,
// Pfeil links/rechts wählt das vorige/nächste freie Segment.

import { hasCommandModifier } from './utils/keys.js';

export function segToggleData(cfg = {}) {
  return {
    value: cfg.value ?? null,
    options: [],
    _label: cfg.label ?? null,
    _controlled: !!cfg.controlled,
    _btnClass: cfg.btnClass || '',

    _resolve(v) { return typeof v === 'function' ? v() : v; },
    get groupLabel() { return this._resolve(this._label) || null; },

    _is(val) { return String(this.value ?? '') === String(val); },
    // Roving Tabindex: aktives Segment, sonst das erste freie.
    _tabIndex(opt) {
      const enabled = this.options.filter(o => o.disabled !== true);
      const active = enabled.find(o => this._is(o.value));
      return (active ? active === opt : enabled[0] === opt) ? 0 : -1;
    },

    select(val) {
      const opt = this.options.find(o => String(o.value) === String(val));
      if (!opt || opt.disabled === true) return;
      if (!this._controlled) this.value = opt.value;
      this.$dispatch('seg-change', opt.value);
    },

    _move(ev, step) {
      if (hasCommandModifier(ev)) return;
      const enabled = this.options.filter(o => o.disabled !== true);
      if (!enabled.length) return;
      ev.preventDefault();
      const cur = enabled.findIndex(o => this._is(o.value));
      const next = enabled[(cur + step + enabled.length) % enabled.length];
      this.select(next.value);
      this.$nextTick(() => {
        const btns = [...this.$el.querySelectorAll(':scope > button')];
        btns[this.options.indexOf(next)]?.focus();
      });
    },

    init() {
      this.$el.classList.add('seg-toggle');
      this.$el.setAttribute('role', 'radiogroup');
      const cls = this._btnClass ? ` class="${this._btnClass}"` : '';
      // Bool-Cast bei :disabled wie radioGroup: Alpine entfernt das Attribut bei
      // `undefined` nicht.
      const template = [
        '<template x-for="opt in options" :key="String(opt.value)">',
        `  <button type="button" role="radio"${cls}`,
        '          :class="[opt.cls || \'\', _is(opt.value) ? \'seg-toggle--active\' : \'\']"',
        '          :aria-checked="_is(opt.value) ? \'true\' : \'false\'"',
        '          :tabindex="_tabIndex(opt)" :disabled="opt.disabled === true"',
        '          :data-tip="opt.tip || (opt.icon ? opt.label : null)"',
        '          :aria-label="opt.icon ? opt.label : null"',
        '          @click="select(opt.value)"',
        '          @keydown.right="_move($event, 1)" @keydown.down="_move($event, 1)"',
        '          @keydown.left="_move($event, -1)" @keydown.up="_move($event, -1)">',
        '    <template x-if="opt.icon"><svg class="icon" aria-hidden="true"><use :href="\'/icons.svg#\' + opt.icon"/></svg></template>',
        '    <template x-if="!opt.icon"><span x-text="opt.label"></span></template>',
        '  </button>',
        '</template>',
      ].join('\n');
      this.$el.innerHTML = template;
      this.$watch(() => this.groupLabel, (l) => {
        if (l) this.$el.setAttribute('aria-label', l); else this.$el.removeAttribute('aria-label');
      });
      if (this.groupLabel) this.$el.setAttribute('aria-label', this.groupLabel);
      window.Alpine.initTree(this.$el);
    },
  };
}

export function registerSegToggle() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('segToggle', (cfg = {}) => segToggleData(cfg));
}
