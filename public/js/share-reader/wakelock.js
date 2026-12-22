'use strict';
// Bildschirm wachhalten, solange die Leseansicht sichtbar ist (Screen Wake Lock
// API). Ein Beta-Leser liest oft minutenlang, ohne den Bildschirm zu berühren —
// ohne Wake-Lock dimmt/sperrt das Handy und unterbricht das Lesen.
//
// Best-Effort, reines Progressive Enhancement: fehlt die API (kein Support, kein
// HTTPS) oder lehnt der Browser ab, passiert nichts. Der Lock wird vom Browser
// automatisch freigegeben, sobald der Tab in den Hintergrund geht — darum bei
// jedem Sichtbar-Werden neu anfordern.

export function setupWakeLock() {
  if (!('wakeLock' in navigator)) return;
  let sentinel = null;
  // Läuft schon eine Anforderung, wartet ein weiteres Sichtbar-Werden darauf,
  // statt einen zweiten Lock zu holen, dessen Vorgänger dann ohne Referenz hinge.
  let pending = false;

  async function acquire() {
    if (sentinel || pending || document.hidden) return;
    pending = true;
    try {
      const s = await navigator.wakeLock.request('screen');
      sentinel = s;
      // Der Browser kann den Lock jederzeit selbst lösen (z.B. Akku-Sparmodus);
      // dann Referenz freigeben, damit ein späterer visibilitychange neu anfordert.
      s.addEventListener('release', () => { if (sentinel === s) sentinel = null; });
    } catch { sentinel = null; } finally { pending = false; }
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) acquire();
  });
  acquire();
}
