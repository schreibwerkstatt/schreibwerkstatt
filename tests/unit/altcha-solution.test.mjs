// Pre-Auth-Formulare (Anmelden, Demo starten, Passwort setzen/vergessen, Zugang
// anfragen) warten beim Absenden auf die ALTCHA-Loesung. Das Widget rechnet nach
// dem Laden noch einen Moment; wer schneller klickt, bekam sonst einen Fehler.
//
// Gefahren werden die echten Browser-Scripts in einem vm-Kontext mit
// nachgebautem Formular; das Widget bildet die benutzten Methoden nach.

import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const src = (f) => readFileSync(new URL(`../../public/js/${f}`, import.meta.url), 'utf8');

// `state`/`value` steuern das Widget; verify() loest nach kurzer Zeit (oder scheitert).
function widget({ state = 'verifying', solvesIn = null, verifyTo = 'verified' } = {}) {
  const w = { state, value: '', verifyCalls: 0, getState: () => w.state, reset() {} };
  const settle = (to) => { w.state = to; w.value = to === 'verified' ? 'geloest' : ''; };
  if (solvesIn != null) setTimeout(() => settle('verified'), solvesIn);
  w.verify = async () => {
    w.verifyCalls++; w.state = 'verifying';
    await new Promise(r => setTimeout(r, 20));
    settle(verifyTo);
  };
  return w;
}

function page(script, { w, form: extra = {}, config = null }) {
  const sent = [];
  const button = { disabled: false };
  const input = { value: 'a@x.test' };
  let submit;
  const form = {
    dataset: { loginEndpoint: '/auth/demo-login', passwordEndpoint: '/auth/forgot' },
    hasAttribute: (a) => a === 'data-login-open',
    addEventListener: (type, fn) => { if (type === 'submit') submit = fn; },
    reset() {},
    querySelector: (sel) => (sel === 'altcha-widget' ? w : sel.startsWith('button') ? button : sel === 'input[name="email"]' ? input : null),
    ...extra,
  };
  const el = { hidden: true, textContent: '', className: '', appendChild() {}, setAttribute() {} };
  const window = { location: {} };
  const ctx = vm.createContext({
    window, setTimeout, Date, Promise, JSON, console,
    document: {
      documentElement: { lang: 'de' }, head: el, createElement: () => ({ setAttribute() {} }),
      querySelectorAll: (sel) => (sel.startsWith('form') ? [form] : []),
      getElementById: (id) => (id === 'register-config' ? (config && { textContent: JSON.stringify(config) }) : id === 'register-form' ? form : el),
    },
    FormData: class { get(k) { return k === 'altcha' ? (w?.value || null) : k === 'email' ? input.value : null; } },
    fetch: async (_url, opts) => { sent.push(JSON.parse(opts.body)); return { ok: true, status: 202, json: async () => ({}) }; },
  });
  vm.runInContext(src('altcha-solution.js'), ctx);
  vm.runInContext(src(script), ctx);
  return { sent, button, submit: () => submit({ preventDefault() {} }), solution: (ms) => window.altchaSolution(form, ms) };
}

const SCRIPTS = [['credential-login.js'], ['password-form.js'], ['register.js', { config: { altchaEnabled: true } }]];

for (const [script, opts] of SCRIPTS) {
  test(`${script}: Absenden vor der Loesung wartet, statt ohne sie zu senden`, async () => {
    const p = page(script, { w: widget({ solvesIn: 120 }), ...opts });
    const done = p.submit();
    assert.equal(p.button.disabled, true, 'kein zweites Absenden waehrend des Wartens');
    await done;
    assert.deepEqual(p.sent.map(b => b.altcha), ['geloest']);
    assert.equal(p.button.disabled, false);
  });

  test(`${script}: ein abgewaehlter Haken wird beim Absenden neu geloest`, async () => {
    const w = widget({ state: 'unverified' });
    const p = page(script, { w, ...opts });
    await p.submit();
    assert.equal(w.verifyCalls, 1);
    assert.equal(p.sent[0].altcha, 'geloest');
  });
}

test('ohne Widget (ALTCHA aus) geht das Formular sofort ab', async () => {
  const p = page('credential-login.js', { w: null });
  await p.submit();
  assert.equal(p.sent[0].altcha, null);
});

test('scheitert das Loesen, wird nach einem Versuch aufgegeben', async () => {
  const w = widget({ state: 'error', verifyTo: 'error' });
  assert.equal(await page('credential-login.js', { w }).solution(), null);
  assert.equal(w.verifyCalls, 1);
});

test('loest das Widget nie, endet das Warten mit der Frist', async () => {
  assert.equal(await page('credential-login.js', { w: widget() }).solution(150), null);
});
