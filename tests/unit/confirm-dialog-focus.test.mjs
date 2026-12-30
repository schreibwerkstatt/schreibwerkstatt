// Fokus des App-Confirm-/Prompt-Dialogs (public/js/app/app-chrome.js): Feld bzw.
// Bestaetigen-Knopf sitzen auch dann im Fokus, wenn der erste focus()-Versuch
// (x-show noch verborgen, konkurrierender Fokus beim Oeffnen) ins Leere laeuft —
// derselbe Vertrag wie focusPanelInput fuer die anderen Panels.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appChromeMethods } from '../../public/js/app/app-chrome.js';

function setup(t, { focusSticksOnTry = 2 } = {}) {
  let raf = [];
  const prevRaf = globalThis.requestAnimationFrame;
  const prevDoc = globalThis.document;
  globalThis.requestAnimationFrame = (cb) => { raf.push(cb); return raf.length; };
  globalThis.document = { activeElement: null };
  t.after(() => {
    globalThis.requestAnimationFrame = prevRaf;
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
  });

  const dlg = {
    open: false,
    showModal() { this.open = true; globalThis.document.activeElement = dlg; },
    close() { this.open = false; },
  };
  let inputTries = 0;
  const inp = {
    focusCount: 0,
    focus() {
      this.focusCount++;
      inputTries++;
      if (inputTries >= focusSticksOnTry && dlg.open) globalThis.document.activeElement = inp;
    },
    select() {},
  };
  let btnTries = 0;
  const btn = {
    focusCount: 0,
    focus() {
      this.focusCount++;
      btnTries++;
      if (btnTries >= focusSticksOnTry && dlg.open) globalThis.document.activeElement = btn;
    },
  };
  const ctx = {
    ...appChromeMethods,
    $refs: { confirmDialog: dlg, confirmDialogInput: inp, confirmDialogConfirmBtn: btn },
    $nextTick: (fn) => { fn(); return Promise.resolve(); },
    t: (k) => k,
  };
  const flushFrames = () => { const q = raf; raf = []; for (const cb of q) cb(); };
  return { ctx, dlg, inp, btn, flushFrames };
}

test('appPrompt fokussiert das Eingabefeld nach, wenn der erste Versuch verpufft', (t) => {
  const { ctx, inp, flushFrames } = setup(t, { focusSticksOnTry: 2 });
  ctx.appPrompt({ message: 'Name?' });
  flushFrames();
  flushFrames();
  assert.equal(globalThis.document.activeElement, inp);
});

test('appConfirm fokussiert den Bestaetigen-Knopf mit Nachfassen', (t) => {
  const { ctx, btn, flushFrames } = setup(t, { focusSticksOnTry: 2 });
  ctx.appConfirm({ message: 'Sicher?' });
  flushFrames();
  flushFrames();
  assert.equal(globalThis.document.activeElement, btn);
});

test('Nachfassen hoert auf, sobald der Dialog geschlossen ist', (t) => {
  const { ctx, dlg, inp, flushFrames } = setup(t, { focusSticksOnTry: 99 });
  ctx.appPrompt({ message: 'Name?' });
  dlg.close();
  globalThis.document.activeElement = null;
  flushFrames();
  flushFrames();
  flushFrames();
  assert.equal(globalThis.document.activeElement, null);
  assert.equal(inp.focusCount, 1);
});
