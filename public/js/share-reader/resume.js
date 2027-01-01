'use strict';
// Weiterlesen-Position für den Share-Reader. Eigenständiges Modul (kein Alpine),
// liest #share-config selbst — analog dwell.js. Merkt sich pro Link (Token) den
// obersten sichtbaren Absatz in localStorage und bietet beim nächsten Besuch
// einen „Weiterlesen"-Chip an, der dorthin springt.
//
// Block-ID statt Scroll-Anteil: der Buchinhalt ist live (der Autor schreibt
// weiter), ein neuer Absatz weiter vorn verschiebt jeden Anteil, die `data-bid`
// des Absatzes bleibt. `off` = Anteil innerhalb des Absatzes (lange Absätze),
// `frac` = Gesamt-Anteil als Rückfall, falls der Absatz gelöscht wurde. Ein
// alter Eintrag (nur Zahl) gilt als `frac`.
//
// Gespeichert wird erst, wenn der Leser gelesen hat: solange der Chip offen ist
// oder niemand über die Startzone hinaus gescrollt hat, bleibt die gemerkte
// Stelle stehen — sonst überschriebe schon das Öffnen der Seite sie mit „oben".
// Progressive Enhancement — ohne JS kein Merken.

import { headerHeight } from './header-offset.js';

// Anschluss für den Review-Link (review-progress.js gleicht die Stelle mit dem
// Server ab). Ohne Abnehmer bleibt die Stelle lokal.
//   onSave(pos, final) → nach jedem Merken; final = Seite wird verlassen
//   saved()            → gemerkte Stelle (auch `at`, siehe setAt) oder null
//   setAt(iso)         → Serverzeit der letzten bestätigten Meldung merken
//   offer(pos)         → Stelle übernehmen und den Chip dafür zeigen
export const resume = { onSave: null, saved: () => null, setAt() {}, offer() {} };

(function () {
  const cfgEl = document.getElementById('share-config');
  if (!cfgEl) return;
  let CFG;
  try { CFG = JSON.parse(cfgEl.textContent || '{}'); } catch { return; }
  const TOKEN = CFG.token;
  if (!TOKEN) return;
  const I18N = CFG.i18n || {};
  const t = (k) => I18N[k] || k;
  const KEY = 'sw_share_pos_' + TOKEN;
  const article = document.getElementById('share-article');

  function maxScroll() {
    const doc = document.documentElement;
    return Math.max(0, doc.scrollHeight - doc.clientHeight);
  }
  function startZone() { return window.innerHeight * 0.5; }
  function blocks() { return article ? article.querySelectorAll('[data-bid]') : []; }

  function currentPos() {
    const max = maxScroll();
    const frac = max > 0 ? Math.min(1, Math.max(0, (window.scrollY || 0) / max)) : 0;
    // Was unter dem klebenden Kopf beginnt, ist „oben sichtbar“.
    const inset = headerHeight();
    for (const b of blocks()) {
      const r = b.getBoundingClientRect();
      if (r.bottom <= inset + 1) continue;
      const off = r.height > 0 ? Math.min(1, Math.max(0, (inset - r.top) / r.height)) : 0;
      return { bid: b.getAttribute('data-bid'), off: Math.round(off * 1000) / 1000, frac };
    }
    return { frac };
  }

  function readSaved() {
    let raw = null;
    try { raw = localStorage.getItem(KEY); } catch { return null; }
    if (!raw) return null;
    try {
      const v = JSON.parse(raw);
      if (typeof v === 'number') return Number.isFinite(v) ? { frac: v } : null;
      return v && typeof v === 'object' ? v : null;
    } catch { return null; }
  }

  // Ziel-Scrollhöhe einer gemerkten Stelle (null = nicht auflösbar).
  function targetTop(pos) {
    if (pos.bid && article) {
      const b = [...blocks()].find(x => x.getAttribute('data-bid') === pos.bid);
      if (b) {
        const r = b.getBoundingClientRect();
        return window.scrollY + r.top + (Number(pos.off) || 0) * r.height - headerHeight();
      }
    }
    const f = Number(pos.frac);
    return Number.isFinite(f) ? f * maxScroll() : null;
  }

  let chipOpen = false;
  let readPastStart = false;
  let closeChip = null;
  let at = null; // Serverzeit, nur am Review-Link

  const saved = readSaved();
  if (saved) { at = saved.at || null; offerChip(saved); }

  const store = (pos) => {
    try { localStorage.setItem(KEY, JSON.stringify(at ? { ...pos, at } : pos)); } catch {}
  };
  resume.saved = readSaved;
  resume.setAt = (iso) => {
    at = iso;
    const cur = readSaved();
    if (cur) store(cur);
  };
  resume.offer = (pos) => {
    at = pos.at || null;
    store(pos);
    if (closeChip) closeChip();
    offerChip(pos);
  };

  function offerChip(pos) {
    const top = targetTop(pos);
    const max = maxScroll();
    // Anbieten nur, wenn nennenswert weit drin, nicht schon am Ende und der
    // Inhalt überhaupt scrollbar ist.
    if (top != null && max > startZone() && top > startZone() && top < max * 0.92
      && window.scrollY <= top - window.innerHeight * 0.5) showResumeChip(pos);
  }

  function showResumeChip(pos) {
    chipOpen = true;
    const chip = document.createElement('div');
    chip.className = 'share-resume';
    chip.setAttribute('role', 'status');

    const go = document.createElement('button');
    go.type = 'button';
    go.className = 'share-resume__btn';
    go.textContent = t('resume_reading');

    const dismiss = document.createElement('button');
    dismiss.type = 'button';
    dismiss.className = 'share-resume__dismiss';
    dismiss.textContent = '×';
    dismiss.setAttribute('aria-label', t('close'));

    chip.appendChild(go);
    chip.appendChild(dismiss);
    document.body.appendChild(chip);

    // Sobald der Leser selbst nahe an die Zielstelle scrollt oder (Sprung im
    // Verzeichnis) hinter ihr ist, ist der Chip obsolet — offen hielte er das
    // Merken der neuen Stelle an.
    const onScroll = () => {
      const top = targetTop(pos);
      if (top != null && window.scrollY > top - window.innerHeight * 0.5) close();
    };
    function close() {
      chip.remove();
      chipOpen = false;
      closeChip = null;
      window.removeEventListener('scroll', onScroll);
    }
    closeChip = close;
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    go.addEventListener('click', () => {
      const top = targetTop(pos);
      close();
      if (top != null) window.scrollTo({ top, behavior: reduce ? 'auto' : 'smooth' });
    });
    dismiss.addEventListener('click', close);
    window.addEventListener('scroll', onScroll, { passive: true });
  }

  // Laufend (gedrosselt) + beim Verlassen speichern.
  let raf = null;
  function persist(final = false) {
    raf = null;
    if (chipOpen || !readPastStart) return;
    const pos = currentPos();
    store(pos);
    if (resume.onSave) resume.onSave(pos, final);
  }
  let last = 0;
  window.addEventListener('scroll', () => {
    if ((window.scrollY || 0) > startZone()) readPastStart = true;
    const now = Date.now();
    if (now - last < 800) return;
    last = now;
    if (raf == null) raf = requestAnimationFrame(() => persist());
  }, { passive: true });
  window.addEventListener('pagehide', () => persist(true));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') persist(true); });
})();
