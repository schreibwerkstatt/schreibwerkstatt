import { EVT } from '../../events.js';
import { lsGet } from '../../safe-storage.js';
import { fetchJson } from '../../utils.js';
import { SHELL_PROTOCOL } from '../../shell-protocol.js';
import {
  AUTO_APPLY_TICK_MS, BOOT_STALE_WINDOW_MS, isBusy, shouldAutoApply, shouldHealSkew, isUpdateRequired, shouldForceUpdate, hasUnsavedWork,
  shouldCheckProtocol, shouldCheckBuild, isBuildStale,
} from './update-policy.js';
import { createBusyLock, activateIfNobodyBusy, otherTabBusy } from './busy-lock.js';
import { tRaw } from '../../i18n.js';
import { isOffline, onReconnect } from './reachability.js';

// Registrierung an DOMContentLoaded, NICHT an `load`. Das `load`-Event feuert
// erst, wenn jedes Subresource durch ist — auf einer noch unkontrollierten
// Seite also erst nach den ~670 Modul-Requests der Shell, die der Precache
// gerade beschleunigen soll: die Registrierung hing damit am `load`, das sie
// selbst teuer macht, und ein kalter Start mit langsamer Leitung blieb für
// immer kalt. DOMContentLoaded kommt, sobald der Modul-Graph ausgewertet ist —
// die Ladearbeit der Seite ist vorbei, der Precache konkurriert nicht mehr mit
// ihr (der Grund für das bewusst späte Registrieren), Bilder/Fonts/Late-Assets
// blockieren die Registrierung aber nicht mehr.
//
// Modul-Skripte sind deferred: DOMContentLoaded kann zum Aufrufzeitpunkt noch
// nicht gefeuert sein, obwohl readyState schon 'interactive' steht. Nur
// 'complete' heisst sicher, dass es vorbei ist.
// Frisches `/config` am SWR-Cache vorbei — der eine Abruf hinter der
// Protokoll- und der Build-Prüfung.
const fetchFreshConfig = () => fetchJson('/config?__fresh=1');

function whenDomReady(fn) {
  if (document.readyState === 'complete') { fn(); return; }
  document.addEventListener('DOMContentLoaded', fn, { once: true });
}

// Service Worker: cached SPA-Shell für Offline/Zug-Modus. Nur über HTTPS bzw.
// localhost registrierbar. Fehler schlucken – SW ist Progressive Enhancement.
// Dev/Localhost: SW deaktiviert (Cache-Artefakte beim Entwickeln eklig).
// Override pro Browser via `localStorage.setItem('sw', '1')` (an) bzw. `'0'` (aus).
export function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;

  const swPref = lsGet('sw');
  const isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  const swEnabled = swPref === '1'
    || (swPref !== '0' && location.protocol === 'https:' && !isLocal);

  if (!swEnabled) {
    // Ohne SW holt jeder Reload die aktuelle Shell; ein Pflicht-Update braucht
    // nur das Banner (applyUpdate fällt auf location.reload() zurück).
    window.__requireUpdate = () => {};
    navigator.serviceWorker.getRegistrations()
      .then(regs => regs.forEach(r => r.unregister()))
      .catch(() => {});
    if (window.caches) {
      caches.keys()
        .then(keys => Promise.all(keys.map(k => caches.delete(k))))
        .catch(() => {});
    }
    return;
  }

  whenDomReady(async () => {
    try {
      // updateViaCache:'none' → Update-Checks revalidieren sw.js UND seine
      // importScripts (/sw-manifest.js) immer frisch vom Netz. Ohne das nutzt
      // der Default ('imports') den HTTP-Cache für importierte Skripte, und ein
      // neuer Build (nur Manifest-Hash geändert) würde u.U. nicht erkannt.
      const reg = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
      // Veraltet gebootet (update-policy.js#BOOT_STALE_WINDOW_MS): ein neuer Tab
      // nach einem Deploy bekommt die alte Shell vom alten SW, und erst seine
      // eigene Navigation stösst den Install des Nachfolgers an. Läuft der beim
      // Laden schon oder taucht er kurz danach auf, wird er nach dem Install
      // sofort eingespielt statt erst nach dem Leerlauf.
      const bootAt = Date.now();
      let staleBoot = !!reg.installing && !!navigator.serviceWorker.controller;
      // Periodisch nach Updates fragen — ohne aktiven update()-Call wartet
      // der Browser u.U. Stunden bis Tage, bis er einen neuen SW
      // einspielt; v.a. auf Mobile (Tab im Hintergrund / SW gekillt) sieht
      // der User Frontend-Updates dann nie. 60s ist günstig: minimale
      // Bandbreite (nur sw.js wird revalidiert), schnelle Sichtbarkeit.
      // Im versteckten Tab pausieren (Funk/Akku auf Mobile) und beim
      // Wiedersichtbarwerden einmal sofort nachholen.
      setInterval(() => { if (!document.hidden) reg.update().catch(() => {}); }, 60_000);
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) reg.update().catch(() => {});
      });
      // Controllerchange feuert erst, nachdem jemand den wartenden SW per
      // 'skip-waiting' aktiviert hat — Banner-Klick (applyUpdate) oder die
      // Update-Politik weiter unten; sw.js macht bewusst kein skipWaiting/
      // clients.claim beim Deploy. Bis dahin bedient der ALTE SW die laufende
      // Seite kohärent (alte Partials + alte Module). Auto-Reload hier nur,
      // wenn niemand editiert — sonst Banner stehen lassen, damit der User
      // erst speichern kann.
      // hadController-Snapshot, defensiv: ein Tab ohne Controller beim Laden
      // (Erst-Install, Ctrl-F5) hat seine Module vom Netz und nichts zu heilen.
      // sw.js ruft kein clients.claim(); käme trotzdem ein controllerchange,
      // soll es diesen Tab nicht direkt nach dem Laden neu laden.
      const hadController = !!navigator.serviceWorker.controller;
      let reloaded = false;
      // Skew-Marke: der neue SW kontrolliert dieses Dokument, die geladenen
      // Module sind aber noch die der alten Generation (public/sw.js#activate
      // macht bewusst kein clients.claim — der Wechsel passiert nur per
      // skip-waiting). Solange die Marke steht, liefert der SW neue Partials
      // gegen alte Cards → ReferenceError auf jedem erst jetzt genutzten
      // Feld. `healSkew` räumt das nach, sobald das gefahrlos geht; das Banner
      // bleibt die Ansage, der Poll die Tat.
      let skewed = false;
      // Protokoll-Prüfung offen (update-policy.js#shouldCheckProtocol): ab
      // `updatefound` bzw. schiefem `controllerchange`, bis ein frisches
      // `/config` geantwortet hat. Ein schiefer Tab hat keinen wartenden SW
      // mehr — ohne eigene Marke erführe gerade er nie von einem Pflicht-Update.
      let protocolPending = false;
      // Zählt jedes Öffnen hoch: eine Antwort, die schon VOR dem letzten
      // `updatefound` unterwegs war, spricht für den alten Server und darf die
      // Marke nicht schliessen.
      let protocolEpoch = 0;
      const markProtocolPending = () => { protocolPending = true; protocolEpoch += 1; };
      // Unter einem SW kam das Boot-`/config` (app-init.js) womöglich aus dem
      // SWR-Cache und meldet dann den alten Stand — einmal frisch nachfragen.
      if (navigator.serviceWorker.controller) markProtocolPending();
      const healSkew = () => {
        if (!shouldHealSkew({ skewed, reloaded, busy: isBusy(window.__app), online: !isOffline() })) return;
        reloaded = true;
        location.reload();
      };
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController) return;
        if (reloaded) return;
        const app = window.__app;
        // Niemals auto-reloaden, wenn der User aktiv editiert oder im
        // Fokusmodus liest/schreibt (update-policy.js#isBusy). Der Tab ist
        // damit aber schief — `healSkew` holt den Reload nach, sobald das
        // Editieren endet.
        if (isBusy(app)) {
          app.$store.shell.updateAvailable = true;
          skewed = true;
          markProtocolPending();
          return;
        }
        // Offline nicht reloaden: der frisch aktivierte SW hat die alte
        // Generation gelöscht, und ob seine eigene noch vollständig im Cache
        // liegt (iOS evictiert Einzeleinträge), weiss hier niemand. Fehlt
        // offline auch nur ein Modul, bootet Alpine nicht und der Body bleibt
        // hinter dem data-app-loading-Gate unsichtbar (schwarz). Die laufende
        // Seite dagegen funktioniert. Stattdessen Banner; der Reload kommt beim
        // nächsten Online-Wechsel — und auch dann erst, wenn nicht mehr
        // editiert wird (nicht blind reloaden, während getippt wird).
        if (isOffline()) {
          if (app) app.$store.shell.updateAvailable = true;
          skewed = true;
          markProtocolPending();
          onReconnect(healSkew, { once: true });
          return;
        }
        location.reload();
      });

      // Tab-übergreifende Editier-Sperre (busy-lock.js): dieser Tab hält den
      // geteilten Lock, solange er editiert. Abgeglichen im Sekundentakt und
      // bei jeder Eingabe (markInput unten) — sonst könnte ein anderer Tab in
      // der Lücke zwischen erstem Tastendruck und nächstem Tick aktivieren.
      const busyLock = createBusyLock({ isBusy: () => isBusy(window.__app) });
      // Der Takt prüft beides: den Lock nachziehen und einen schiefen Tab
      // heilen, sobald das Editieren endet (siehe `healSkew` oben).
      setInterval(() => { busyLock.sync(); healSkew(); }, 1000);

      // Unkontrollierter Tab: selbst gegen ein frisches `/config` prüfen
      // (update-policy.js#shouldCheckBuild) und eine Abweichung wie einen
      // schiefen Tab behandeln — `healSkew` im Takt oben lädt neu, sobald weder
      // editiert wird noch das Netz fehlt. Der Reload landet beim aktiven SW;
      // ist der noch der alte, übernimmt ab da die normale Update-Politik.
      let buildInflight = false;
      let buildCheckedAt = 0;
      const checkUncontrolledBuild = () => {
        if (!shouldCheckBuild({
          controlled: !!navigator.serviceWorker.controller,
          skewed,
          inflight: buildInflight,
          online: !isOffline(),
          sinceLastMs: Date.now() - buildCheckedAt,
        })) return;
        const loaded = window.__SHELL_BUILD;
        if (!loaded) return;
        buildInflight = true;
        fetchFreshConfig().then((cfg) => {
          buildCheckedAt = Date.now();
          if (!isBuildStale(cfg?.shellBuild, loaded)) return;
          skewed = true;
          const app = window.__app;
          if (app) app.$store.shell.updateAvailable = true;
          healSkew();
        }).catch(() => {}).finally(() => { buildInflight = false; });
      };
      setInterval(() => { if (!document.hidden) checkUncontrolledBuild(); }, 60_000);
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) checkUncontrolledBuild();
      });

      // Den wartenden SW aktivieren — aber nur, wenn in KEINEM Tab editiert
      // wird: skip-waiting wechselt die Generation für alle Tabs der Origin.
      // Den Reload macht der controllerchange-Listener oben (in jedem Tab nach
      // dessen eigener isBusy-Prüfung). Liefert ein Promise<boolean>.
      const activateWaiting = () => {
        const w = reg.waiting || window.__pendingWorker;
        if (!w) return Promise.resolve(false);
        busyLock.sync();
        return activateIfNobodyBusy(() => {
          try { w.postMessage({ type: 'skip-waiting' }); } catch { return false; }
          return true;
        });
      };

      // Reload in eine kohärente Generation — geteilt von 'shell-incoherent'
      // (SW evictierte einen Einzeleintrag) und dem Boot-Build-Guard
      // (Server-Build ≠ geladene Shell). Beim Editieren nur Banner (User soll
      // erst speichern), offline aufschieben bis online. Loop-Schutz: max. ein
      // automatischer Reload pro 30 s (sessionStorage), sonst Banner — sonst
      // könnte eine dauerhaft evictierte Datei eine Reload-Schleife treiben.
      const requestCoherentReload = async () => {
        const app = window.__app;
        if (isBusy(app)) {
          if (app) app.$store.shell.updateAvailable = true;
          return;
        }
        if (isOffline()) {
          if (app) app.$store.shell.updateAvailable = true;
          // Wie ein schiefer Tab: neu laden, sobald Netz da ist und niemand schreibt.
          skewed = true;
          onReconnect(healSkew, { once: true });
          return;
        }
        // Wartet schon ein neuer SW, hilft ein blosser Reload nicht: der alte SW
        // kontrolliert die Seite über den Reload hinweg und liefert wieder die
        // alte Shell. Erst aktivieren — den Reload macht controllerchange.
        // Editiert ein ANDERER Tab, bleibt die Aktivierung aus und der Reload
        // unten ist der Rückfall (Loop-Schutz greift).
        if (await activateWaiting()) return;
        // Der Nachfolger installiert noch: ein Reload jetzt bekäme wieder die
        // alte Shell vom alten SW. Stattdessen nach dem Install einspielen.
        if (reg.installing) { staleBoot = true; return; }
        let last = 0;
        try { last = Number(sessionStorage.getItem('sw-coherent-reload') || 0); } catch {}
        const now = Date.now();
        if (now - last < 30_000) {
          if (app) app.$store.shell.updateAvailable = true;
          return;
        }
        try { sessionStorage.setItem('sw-coherent-reload', String(now)); } catch {}
        location.reload();
      };
      window.__requestCoherentReload = requestCoherentReload;

      // Vom Update-Banner ("Neu laden") aufgerufen. Normalfall: einen
      // wartenden SW via 'skip-waiting' aktivieren → controllerchange-Listener
      // oben macht den Reload in die neue Generation. Loop-Breaker: Gibt es
      // KEINEN wartenden SW (Build-Guard-Banner ohne neuen Worker, im install
      // gescheitertes cache.addAll, vom Mobile-Browser verworfener Worker),
      // bringt ein reiner location.reload() nichts — der alte SW bedient die
      // alte Shell + alte sw-manifest.js weiter, der Build-Guard feuert erneut,
      // der Banner kommt wieder (Endlos-Loop). Dann erst einen Update-Check
      // erzwingen; bleibt es nach dem zweiten Versuch beim Mismatch, hart
      // heilen: Shell-Caches wegwerfen + SW abmelden + frisch laden. Tragend ist
      // der Cache-Wurf, nicht die Abmeldung — Chromium holt die Registrierung beim
      // nächsten register() derselben Script-URL ohne Install zurück. Der SW
      // erkennt die fehlende Generation selbst (sw.js#GENERATION_COMPLETE_PATH),
      // bedient die Seite dann vom Netz und füllt nach.
      //
      // Editiert ein ANDERER Tab, wird nicht aktiviert: skip-waiting wechselte
      // die Generation auch unter ihm (busy-lock.js). Der eigene Tab zählt
      // nicht — wer hier klickt, nimmt seinen Verlust in Kauf (Banner-Text).
      // Vom Banner (`interactive`) gibt es dazu einen Hinweis; das Pflicht-
      // Update wartet still, sein Banner steht ohnehin. Den Wechsel holt die
      // Update-Politik nach, sobald der andere Tab frei ist.
      let applying = false;
      // Sperre vor dem Reload lösen: bricht der User ihn in der Rückfrage des
      // Browsers ab, muss der Knopf wieder gehen.
      const reloadSoon = () => setTimeout(() => { applying = false; location.reload(); }, 2000);
      const applyUpdate = async ({ interactive = false } = {}) => {
        if (applying) return;
        applying = true;
        busyLock.sync();
        if (await otherTabBusy(busyLock.held)) {
          applying = false;
          if (interactive) window.__app?.appAlert?.({ message: tRaw('session.updateBlockedByOtherTab') });
          return;
        }
        const w = window.__pendingWorker || reg.waiting;
        if (w) {
          try { w.postMessage({ type: 'skip-waiting' }); } catch {}
          reloadSoon();
          return;
        }
        let attempts = 0;
        try { attempts = Number(sessionStorage.getItem('sw-update-attempts') || 0); } catch {}
        attempts += 1;
        try { sessionStorage.setItem('sw-update-attempts', String(attempts)); } catch {}
        if (attempts < 2) {
          try { await reg.update(); } catch {}
          const fresh = reg.waiting || window.__pendingWorker;
          if (fresh) { try { fresh.postMessage({ type: 'skip-waiting' }); } catch {} }
          reloadSoon();
          return;
        }
        try {
          if (window.caches) {
            const keys = await caches.keys();
            await Promise.all(
              keys.filter(k => k.startsWith('schreibwerkstatt-shell-')).map(k => caches.delete(k))
            );
          }
        } catch {}
        try { await reg.unregister(); } catch {}
        try { sessionStorage.removeItem('sw-update-attempts'); } catch {}
        applying = false;
        location.reload();
      };
      window.__applyUpdate = applyUpdate;

      // ── Update-Politik (update-policy.js) ─────────────────────────────────
      // Ein wartender SW wird eingespielt, sobald dabei nichts verloren geht:
      // beim Boot sofort, später im Hintergrund-Tab oder nach einer Weile ohne
      // Eingabe. Wer editiert, bekommt nur das Banner.
      let lastInput = Date.now();
      const markInput = () => { lastInput = Date.now(); busyLock.sync(); };
      for (const ev of ['keydown', 'pointerdown', 'wheel', 'touchstart']) {
        window.addEventListener(ev, markInput, { capture: true, passive: true });
      }

      // Pflicht-Update (Server-Protokoll > SHELL_PROTOCOL): wartet nur noch auf
      // ungespeicherte Änderungen in irgendeinem Editor (hasUnsavedWork, auch
      // der Bucheditor); applyUpdate heilt auch ohne wartenden SW.
      const requireUpdate = () => {
        const app = window.__app;
        if (app) app.$store.shell.updateRequired = true;
        if (shouldForceUpdate({ dirty: hasUnsavedWork(app), online: !isOffline() })) applyUpdate();
      };
      window.__requireUpdate = requireUpdate;

      // Gegen ein frisches `/config` prüfen. Erledigt ist die Prüfung erst mit
      // einer gültigen Antwort — ein Netzfehler lässt `protocolPending` stehen,
      // und der Auto-Apply-Takt versucht es erneut.
      let protocolInflight = false;
      let protocolCheckedAt = 0;
      const checkProtocol = ({ wake = false } = {}) => {
        if (!shouldCheckProtocol({
          pending: protocolPending,
          inflight: protocolInflight,
          online: !isOffline(),
          wake,
          sinceLastMs: Date.now() - protocolCheckedAt,
        })) return;
        protocolInflight = true;
        const epoch = protocolEpoch;
        fetchFreshConfig().then((cfg) => {
          if (!Number.isFinite(Number(cfg?.shellProtocol))) return;
          if (epoch === protocolEpoch) protocolPending = false;
          protocolCheckedAt = Date.now();
          if (isUpdateRequired(cfg.shellProtocol, SHELL_PROTOCOL)) requireUpdate();
        }).catch(() => {}).finally(() => { protocolInflight = false; });
      };
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) checkProtocol({ wake: true });
      });

      const tryAutoApply = () => {
        const app = window.__app;
        checkProtocol();
        if (app?.$store?.shell?.updateRequired) { requireUpdate(); return; }
        if (!reg.waiting) return;
        if (shouldAutoApply({
          hidden: document.hidden,
          idleMs: Date.now() - lastInput,
          busy: isBusy(app),
          online: !isOffline(),
          staleBoot,
        })) activateWaiting();
      };
      setInterval(tryAutoApply, AUTO_APPLY_TICK_MS);
      document.addEventListener('visibilitychange', () => { if (document.hidden) tryAutoApply(); });

      // Neuer SW installiert: Banner zeigen und gleich prüfen, ob er still
      // eingespielt werden kann. tryAutoApply fragt dabei frisch nach dem
      // Shell-Protokoll (ein Pflicht-Update kommt meist mit einem Deploy).
      const notify = (worker) => {
        if (!worker || !navigator.serviceWorker.controller) return;
        window.__pendingWorker = worker;
        window.dispatchEvent(new CustomEvent(EVT.APP_UPDATE_AVAILABLE));
        tryAutoApply();
      };
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        // Ab hier offen — auch wenn der Install scheitert (iOS, Quota): das
        // Pflicht-Update heilt per applyUpdate notfalls ohne wartenden SW.
        markProtocolPending();
        if (navigator.serviceWorker.controller && Date.now() - bootAt < BOOT_STALE_WINDOW_MS) staleBoot = true;
        nw?.addEventListener('statechange', () => {
          if (nw.state === 'installed') notify(nw);
        });
      });

      // Boot: liegt beim Laden schon ein wartender SW vor, ist noch nichts
      // getippt — sofort einspielen statt erst das Banner zu zeigen. Nur wenn
      // die Seite bereits kontrolliert ist (sonst ist es der Erst-Install).
      // Editiert gerade ein anderer Tab (typisch: zweiter Tab zum Nachschlagen
      // geöffnet), sperrt busy-lock.js die Aktivierung — dann Banner.
      if (reg.waiting && navigator.serviceWorker.controller) {
        const waiting = reg.waiting;
        const tryBoot = !isBusy(window.__app) && !isOffline()
          ? activateWaiting() : Promise.resolve(false);
        tryBoot.then((done) => { if (!done) notify(waiting); });
      }
      if (window.__updateRequiredPending) {
        window.__updateRequiredPending = false;
        requireUpdate();
      }

      // Der SW meldet eine Cache-Lücke (Einzel-Eviction → er musste eine
      // möglicherweise generationsfremde Datei durchreichen). Frischen
      // Update-Check anstossen (ein wartender SW läuft über controllerchange)
      // und in eine kohärente Generation reloaden.
      navigator.serviceWorker.addEventListener('message', (e) => {
        if (e.data?.type === 'shell-incoherent') {
          reg.update().catch(() => {});
          requestCoherentReload();
        }
      });
    } catch (err) {
      // Progressive Enhancement: der Boot läuft weiter. Gemeldet wird trotzdem —
      // ein Browser, dessen Registrierung jedes Mal scheitert, lädt sonst jeden
      // Start vom Netz und taucht im Log nur als `sw=uncontrolled` auf.
      try {
        window.__reportClientError?.({
          kind: 'boot',
          message: 'SW-Registrierung gescheitert: ' + (err?.name || '') + ' ' + (err?.message || String(err)),
          stack: err?.stack || null, source: '/sw.js', line: null, col: null, pageUrl: location.href,
        });
      } catch {}
    }
  });
}
