'use strict';
// Höhe des klebenden Kopfs — die eine Stelle, an der der Reader sie misst. Sie
// hängt an Titel, Autor, Umfang und Fensterbreite; ein fester Wert liesse
// Sprungziele hinter dem Kopf landen. CSS liest denselben Wert als
// `--share-header-h` (Scroll-Abstand für Anker, Oberkante des Verzeichnisses).

export function headerHeight() {
  const h = document.querySelector('.share-header');
  return h ? h.getBoundingClientRect().height : 0;
}

// Abstand eines Sprungziels zur Fensteroberkante: Kopf + Luft.
export function headerOffset(gap = 16) { return headerHeight() + gap; }

export function setupHeaderOffset() {
  const header = document.querySelector('.share-header');
  if (!header) return;
  const apply = () => document.documentElement.style.setProperty('--share-header-h', `${Math.ceil(headerHeight())}px`);
  apply();
  // Umbruch des Titels, Schriftgrösse und Fensterbreite melden sich alle hier.
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(apply).observe(header);
  else window.addEventListener('resize', apply);
}
