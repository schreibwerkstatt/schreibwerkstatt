// Zwei Hälften der Spalte neben dem Notebook-Editor, oben ('top') und unten ('bottom'),
// und das Menü am Titel jeder Leiste (partials/aside-picker.html), das wählt, was darin
// steht. Ohne Wahl gilt: das zuletzt Geöffnete oben (aside.js). Die Ablage zählt hier
// wie eine Leiste mit.
import { moveLayout } from '../layout-move.js';
import { keyboardInAside } from '../pane-focus.js';
import { setStackLevel, stackLevel } from '../../aside-resize.js';
import { trackLayout } from '../../usage-layout.js';
import { hotkeyText } from '../../hotkeys.js';

const MODULES = [
  { slot: 'ideen', icon: 'lightbulb', label: 'ideen.title' },
  { slot: 'chat', icon: 'message-square', label: 'chat.title' },
  { slot: 'reference', icon: 'book-open', label: 'reference.title' },
  { slot: 'kontinuitaet', icon: 'git-compare', label: 'kontinuitaet.title' },
  { slot: 'peek', icon: 'columns', label: 'sectionPeek.title' },
];
// Höhe der beiden Hälften (Kürzel: pane-hotkeys.js).
const SPLITS = [
  { level: 'top', icon: 'panel-bottom', label: 'aside.split.top' },
  { level: 'equal', icon: 'rows-2', label: 'aside.split.equal' },
  { level: 'bottom', icon: 'panel-top', label: 'aside.split.bottom' },
];
// Ab hier steht die Leiste neben dem Text (layout/aside-split.css), nur dort wirkt «kurz gross».
const besideMQ = globalThis.matchMedia?.('(min-width: 1280px)');
const ABLAGE = { slot: 'ablage', icon: 'package', label: 'ablage.title' };

export const asideAreaMethods = {
  // Was in der Hälfte zu sehen ist; eine allein zählt als 'top'.
  asideAt(area) {
    const docked = this.ablageDock() === 'notebook';
    const top = docked || this.editorAsideOpen ? this.asideTop : null;
    if (area === 'top') return top;
    return [docked && 'ablage', this.asideSlot, this.asideSecond]
      .find(s => s && s !== top && s !== this.asideBehindAblage) || null;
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
    const list = [...MODULES.filter(m => m.slot === here || this.canOpenPageAside(m.slot)), ...(fits ? [ABLAGE] : [])];
    const entries = (to, from) => from.map(m => ({ key: `${to}-${m.slot}`, slot: m.slot, area: to, icon: m.icon, label: this.t(m.label), on: m.slot === here }));
    const items = entries(area, list);
    if (besideMQ?.matches) {
      items.push({ key: 'sep' }, { key: 'zoom', icon: this.asideZoom ? 'minimize-2' : 'maximize-2', label: this.t('aside.zoom'),
        keys: hotkeyText('asideZoom', !!this.$store.shell.isMac), on: !!this.asideZoom });
    }
    if (!fits) return items;
    if (pair) {
      const level = stackLevel();
      items.push({ key: 'split', label: this.t('aside.split'), levels: SPLITS.map(s => ({ ...s, label: this.t(s.label), on: s.level === level })) });
      const up = area === 'bottom';
      items.push({ key: 'move', icon: up ? 'arrow-up' : 'arrow-down', label: this.t(up ? 'aside.moveUp' : 'aside.moveDown') });
    } else {
      items.push({ key: 'head', label: this.t('aside.openBeside') }, ...entries('add', list.filter(m => m.slot !== here)));
    }
    return items;
  },
};
