// ALTCHA-Loesung fuer die Formulare vor dem Login (credential-login.js,
// password-form.js, register.js). Klassisches Script wie diese, wegen CSP
// `script-src 'self'` als eigene Datei; muss vor dem jeweiligen Handler laden.
//
// Das Widget rechnet nach dem Laden noch einen Moment (auto="onload"). Wer
// vorher absendet, wartet hier darauf, statt mit leerem Feld abgewiesen zu
// werden. Ein vom User abgewaehlter oder abgelaufener Haken wird neu geloest.
(function () {
  const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

  /** Loesung des Widgets in `form`, oder null: kein Widget, Loesen gescheitert, Frist um. */
  window.altchaSolution = async function altchaSolution(form, timeoutMs = 30000) {
    const widget = form.querySelector('altcha-widget');
    if (!widget) return null;
    // Form-assoziiertes Element: der Wert steht unter seinem Namen in der FormData.
    const value = () => new FormData(form).get('altcha') || null;
    const end = Date.now() + timeoutMs;
    let retried = false;
    while (!value() && Date.now() < end) {
      // Ohne getState ist das Modul noch nicht geladen; auto="onload" startet dann selbst.
      const state = widget.getState?.();
      if (state && state !== 'verifying' && state !== 'verified') {
        if (retried) break;
        retried = true;
        try { await widget.verify(); } catch { break; }
      }
      await pause(50);
    }
    return value();
  };
})();
