// Handler fuer die Passwort-Formen der Login-Seite (lokale Anmeldung,
// ENV-Admin-Pfad, Demo-Zugang).
// Eigene Datei statt inline, weil CSP `script-src 'self'` ohne 'unsafe-inline'
// Inline-Scripts blockiert. Strings + Endpoint + returnTo kommen per data-*.
//
// Ein Handler fuer beide Formen: sie unterscheiden sich nur im Endpoint, und
// zwei Kopien wuerden bei jeder Aenderung am Fehler-Handling auseinanderlaufen.
// Selektoren sind darum form-relativ (name=/data-) statt per id — auf einer
// Seite koennen beide Formen gleichzeitig stehen.
(function () {
  // Notfall-Zugang unter dem regulaeren Verfahren: Knopf klappt das Formular
  // auf und setzt den Fokus ins erste Feld.
  document.querySelectorAll('[data-fallback-toggle]').forEach((btn) => {
    const panel = document.getElementById(btn.getAttribute('aria-controls'));
    if (!panel) return;
    btn.addEventListener('click', () => {
      const open = btn.getAttribute('aria-expanded') !== 'true';
      btn.setAttribute('aria-expanded', String(open));
      panel.hidden = !open;
      if (open) panel.querySelector('input')?.focus();
    });
  });

  const forms = document.querySelectorAll('form[data-login-endpoint]');
  if (!forms.length) return;

  forms.forEach((form) => {
    const endpoint = form.dataset.loginEndpoint;
    const returnTo = form.dataset.returnto || '/';
    const safe = (p) => (typeof p === 'string' && p.startsWith('/') && !p.startsWith('//') ? p : null);
    const msgInvalid = form.dataset.msgInvalid || 'Invalid credentials.';
    const msgRateTpl = form.dataset.msgRateTpl || 'Too many attempts. Retry in {sec}s.';
    const msgCaptcha = form.dataset.msgCaptcha || 'Verification failed. Please retry.';
    const msgInactive = form.dataset.msgInactive || 'This account is not active.';

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = form.querySelector('[data-login-err]');
      const show = (text) => {
        if (!err) return;
        err.textContent = text;
        err.hidden = false;
      };
      if (err) { err.hidden = true; err.textContent = ''; }
      // Demo-Start per Klick: Form ohne Felder, der Server kennt das Konto.
      const credentials = form.hasAttribute('data-login-open')
        ? { open: true }
        : {
          email: form.querySelector('input[name="email"]').value.trim(),
          password: form.querySelector('input[name="password"]').value,
        };
      const submit = form.querySelector('button[type="submit"]');
      if (submit) submit.disabled = true;
      try {
        // Fehlt, wenn ALTCHA aus ist: dann laedt die Seite auch den Helfer nicht.
        const altcha = window.altchaSolution ? await window.altchaSolution(form) : null;
        const r = await fetch(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...credentials, altcha }),
        });
        if (r.ok) {
          // Der Server darf ein Ziel vorgeben — bei einem vom Admin vergebenen
          // Initialpasswort entsteht noch keine Sitzung, sondern der Wechsel
          // auf die Setz-Seite. Nur eigene, relative Pfade werden gefolgt.
          const ok = await r.json().catch(() => ({}));
          window.location.href = safe(ok.redirect) || returnTo;
          return;
        }
        const j = await r.json().catch(() => ({}));
        if (r.status === 429) {
          show(msgRateTpl.replace('{sec}', j.retryAfter || 900));
        } else if (r.status === 400 && j.error_code === 'CAPTCHA_FAILED') {
          show(msgCaptcha);
          try { form.querySelector('altcha-widget')?.reset?.(); } catch {}
        } else if (r.status === 403 && j.error_code === 'USER_NOT_ACTIVE') {
          show(msgInactive);
        } else {
          show(msgInvalid);
        }
      } catch (ex) {
        show(ex.message);
      } finally {
        if (submit) submit.disabled = false;
      }
    });
  });
})();
