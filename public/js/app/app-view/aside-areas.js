// Zwei Hälften der Spalte neben dem Notebook-Editor, oben ('top') und unten ('bottom'),
// und das Menü am Titel jeder Leiste (partials/aside-picker.html), das wählt, was darin
// steht. Ohne Wahl gilt: das zuletzt Geöffnete oben (aside.js). Die Ablage zählt hier
// wie eine Leiste mit.
import { moveLayout } from '../layout-move.js';
import { keyboardInAside } from '../pane-focus.js';
import { setStackLevel, stackLevel } from '../../aside-resize.js';
import { trackLayout } from '../../usage-layout.js';
import { hotkeyText } from '../../hotkeys.js';
import { ASIDE_MODULES, ABLAGE_MODULE } from '../aside-modules.js';
import { layoutFits } from '../layout-mq.js';
import { layoutOf } from '../window-layout.js';

// Höhe der beiden Hälften (Kürzel: pane-hotkeys.js).
const SPLITS = [
  { level: 'top', icon: 'panel-bottom', label: 'aside.split.top' },
  { level: 'equal', icon: 'rows-2', label: 'aside.split.equal' },
  { level: 'bottom', icon: 'panel-top', label: 'aside.split.bottom' },
];

export const asideAreaMethods = {
  // Was in der Hälfte zu sehen ist; eine allein zählt als 'top'.
  asideAt(area) {
    const { column, top, bottom } = layoutOf(this);
    return area === 'top' ? (column ? top : null) : bottom;
  },

  swapAsides() {
    if (!this.asideAt('bottom')) return;
    moveLayout(() => {
      if (this.ablageDock() === 'notebook') this.ablageOnTop = !this.ablageOnTop;
      else this._placeAsides([this.asideSecond, this.asideSlot]);
    });
    trackLayout('aside-swap');
  },

  setAsideSplit(level) { setStackLevel(level); },

  // `slot` in der Hälfte `area` zeigen; was dort steht, weicht, die andere bleibt. Steht
  // `slot` schon in der anderen, tauschen die beiden. 'add': zur einzigen dazu, oben.
  async placeAside(slot, area) {
    const now = [this.asideAt('top'), this.asideAt('bottom')];
    const at = area === 'bottom' ? 1 : 0;
    if (now[at] === slot) return;
    if (now[1 - at] === slot) { this.swapAsides(); return; }
    const next = area === 'add' ? [slot, now[0]] : now.map((s, i) => (i === at ? slot : s));
    const byKey = keyboardInAside();
    const opened = await this._openAside(slot, () => {
      if (slot === 'ideen') { this.ideenScope = 'page'; this.ideenChapterId = null; }
      // Oben rechts hängend (schmales Fenster) gehört die Ablage zu keiner Hälfte.
      if (now.includes('ablage') || slot === 'ablage') this.ablagePanelOpen = next.includes('ablage');
    }, () => {
      const [first = null, second = null] = next.filter(s => s && s !== 'ablage');
      this._setAside(first, second);
      this.ablageOnTop = next[0] === 'ablage';
    });
    if (!opened) return;
    trackLayout('aside-place');
    if (byKey) this.focusPageAside(slot);
  },

  // Nur neben dem Notebook-Editor, an der Ablage nur, wenn sie eine Hälfte belegen kann.
  asideMenuShown(here) {
    if (!this.showEditorCard) return false;
    if (here === 'ablage') return this.$store.shell.asidePairFits && this.ablageDock() === 'notebook';
    return here !== 'ideen' || this.ideenScope === 'page';
  },

  // Einträge des Menüs am Titel von `here`.
  asideMenu(here) {
    const fits = this.$store.shell.asidePairFits;
    const pair = !!this.asideAt('bottom');
    const area = this.asideAt('bottom') === here ? 'bottom' : 'top';
    const list = [...ASIDE_MODULES.filter(m => m.slot === here || this.canOpenPageAside(m.slot)), ...(fits ? [ABLAGE_MODULE] : [])];
    const entries = (to, from) => from.map(m => ({ key: `${to}-${m.slot}`, slot: m.slot, area: to, icon: m.icon, label: this.t(m.label), hotkey: m.hotkey, on: m.slot === here }));
    const items = entries(area, list);
    if (fits && !pair) items.push({ key: 'sep', sep: true }, { key: 'head', label: this.t('aside.openBeside') }, ...entries('add', list.filter(m => m.slot !== here)));
    // «Kurz gross» wirkt nur, wo die Leiste neben dem Text steht.
    if (layoutFits('asideBeside')) {
      items.push({ key: 'sep-zoom', sep: true }, { key: 'zoom', icon: this.asideZoom ? 'minimize-2' : 'maximize-2', label: this.t('aside.zoom'),
        keys: hotkeyText('asideZoom', !!this.$store.shell.isMac), on: !!this.asideZoom });
    }
    if (fits && pair) {
      const level = stackLevel();
      items.push({ key: 'split', label: this.t('aside.split'), levels: SPLITS.map(s => ({ ...s, label: this.t(s.label), on: s.level === level })) });
      const up = area === 'bottom';
      items.push({ key: 'move', icon: up ? 'arrow-up' : 'arrow-down', label: this.t(up ? 'aside.moveUp' : 'aside.moveDown') });
    }
    return items;
  },
};
