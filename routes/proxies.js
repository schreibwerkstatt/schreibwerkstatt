const crypto = require('crypto');
const express = require('express');
const logger = require('../logger');
const avatarCache = require('../lib/avatar-cache');
const { MAX_TOKENS_OUT, CHARS_PER_TOKEN, resolveProvider, providerClass } = require('../lib/ai');
const { aiSetting } = require('../lib/ai/profile');
const { getBookLocale } = require('../db/schema');
const appUsers = require('../db/app-users');
const { layoutOf } = require('../db/user-layout');
const { getPromptConfig } = require('../lib/prompts-loader');
const { toIntId } = require('../lib/validate');
const appSettings = require('../lib/app-settings');
const { researchChatGate } = require('../lib/research-chat-gate');
const { factcheckGate } = require('../lib/factcheck-gate');
const { getVersion, getShellBuild, getShellProtocol } = require('../lib/version');
const { getLatestVersion: getLatestChangelogVersion } = require('../lib/changelog');
const { MAX_INPUT_BYTES: PDF_MAX_BYTES } = require('../lib/pdf-attachment');
const { sessionEmail, guardBook } = require('../lib/acl');
const openThesaurus = require('../lib/openthesaurus');
const { WORT_MAX, swissSynonyme } = require('../lib/synonym-list');
const { swissSpellingForBook } = require('../lib/swiss-spelling-book');
const { clientContract } = require('../lib/client-contract');
const { tServerParams } = require('../lib/i18n-server');
const { browserConfig: sentryBrowserConfig } = require('../lib/sentry');

const router = express.Router();

const OSM_TILES_DEFAULT = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';

// Liefert die Tile-URL fuers Frontend: nur-HTTP-Upstreams ueber den Same-Origin-
// Proxy (/tiles) ausspielen (sonst Mixed-Content-Block bei HTTPS-App), sonst die
// konfigurierte URL direkt. Siehe routes/tiles.js.
function tileFrontendUrl() {
  const tpl = String(appSettings.get('geocode.tiles.url') || '').trim() || OSM_TILES_DEFAULT;
  return /^http:\/\//i.test(tpl) ? '/tiles/{z}/{x}/{y}' : tpl;
}

// Modell-Konfiguration ans Frontend liefern (keine Credentials)
router.get('/config', (req, res) => {
  const sessionUser = req.session?.user || null;
  let user = sessionUser;
  let userSettings = null;
  let changelogSeen = null;
  if (sessionUser) {
    const appUser = appUsers.getUser(sessionUser.email);
    // Google-Profilbild über den Same-Origin-Proxy (/auth/avatar) ausliefern,
    // damit Browser-Tracking-Prevention den Direktzugriff auf
    // googleusercontent.com nicht blockt. `?v=` bricht den Browser-Cache, wenn
    // Google die Avatar-URL rotiert (avatarCache liest die echte URL aus der Session).
    let picture = sessionUser.picture || null;
    if (avatarCache.isAllowedAvatarUrl(picture)) {
      const v = crypto.createHash('sha1').update(picture).digest('hex').slice(0, 8);
      picture = `/auth/avatar?v=${v}`;
    }
    user = {
      ...sessionUser,
      picture,
      role: appUser?.global_role || 'user',
      status: appUser?.status || 'active',
      can_invite_users: appUser?.can_invite_users ? 1 : 0,
      isAdmin: appUser?.global_role === 'admin',
    };
    if (appUser) {
      // `locale` ist API-Vertrag; app_users-Spalte heisst `language`.
      userSettings = {
        locale:            appUser.language,
        theme:             appUser.theme,
        default_buchtyp:   appUser.default_buchtyp,
        default_language:  appUser.default_language,
        default_region:    appUser.default_region,
        focus_granularity: appUser.focus_granularity,
        overview_tools_collapsed: appUser.overview_tools_collapsed === 1,
        name_autocomplete: appUser.name_autocomplete === 1,
        style_marks:       appUsers.styleMarksOf(appUser),
        layout:            layoutOf(appUser.email),
      };
      changelogSeen = appUser.changelog_seen_version || null;
    }
  }
  // Effektiver (per-User aufgelöster) Provider — Basis fürs Feature-Gating von
  // Claude-only-Features im Frontend (anders als `apiProvider`, das den globalen
  // ai.provider spiegelt und den Per-User-Override ignoriert).
  const effectiveProvider = sessionUser
    ? resolveProvider({ userEmail: sessionUser.email })
    : (appSettings.get('ai.provider') || 'claude');
  // Klasse des effektiven Providers ('cloud' | 'local'). Gate fuer alles, was ein
  // faehiges Modell braucht, aber keine Anthropic-API-Faehigkeit — im Gegensatz zu
  // `effectiveProvider === 'claude'`, das fuer Anthropic-API-Faehigkeiten zustaendig bleibt.
  const effectiveClass = providerClass(effectiveProvider, sessionUser ? { userEmail: sessionUser.email } : { userEmail: null });
  // Modellnamen fuer die Anzeige (Avatar-Menue): ueber das Profil-Overlay, sonst
  // zeigte die App jedem User das global eingestellte Modell — auch dem, der per
  // Profil auf einem ganz anderen laeuft.
  const _pOpts = sessionUser ? { userEmail: sessionUser.email } : { userEmail: null };
  res.json({
    claudeMaxTokens: MAX_TOKENS_OUT,
    claudeModel: aiSetting('claude', 'model', _pOpts) || 'claude-sonnet-5-5',
    apiProvider: appSettings.get('ai.provider') || 'claude',
    effectiveProvider,
    effectiveProviderClass: effectiveClass,
    charsPerToken: CHARS_PER_TOKEN,
    ollamaModel: aiSetting('ollama', 'model', _pOpts) || 'llama3.2',
    openaiCompatModel: aiSetting('openai-compat', 'model', _pOpts) || 'llama3.2',
    user,
    userSettings,
    devMode: process.env.LOCAL_DEV_MODE === 'true',
    promptConfig: getPromptConfig(),
    appTimezone: appSettings.get('app.timezone') || 'Europe/Zurich',
    appName: appSettings.get('app.name') || 'Schreibwerkstatt',
    appVersion: getVersion(),
    shellBuild: getShellBuild(),
    // Protokoll-Stand der Web-Shell (public/js/shell-protocol.js); liegt die
    // offene Shell darunter, ist das Update Pflicht (boot/update-policy.js).
    shellProtocol: getShellProtocol(),
    // Vertragsstand der nativen Clients (contract/version.json): `api` fuer
    // Feature-Erkennung der REST-Flaeche, `editorApi` = Major des Editor-Bundles.
    clientContract: clientContract(),
    // Fehler-Tracking der Web-App (public/js/error-tracking.js): { dsn,
    // environment, release, userId? } oder null, solange SENTRY_DSN leer ist. Der
    // DSN-Public-Key ist kein Secret (lib/sentry.js). Kein Vertragsfeld.
    errorTracking: sentryBrowserConfig(sessionEmail(req)),
    // Neuigkeiten-Punkt am Hilfe-Knopf: nur die beiden Versionen, nie die Liste
    // selbst (die holt der Reiter lazy ueber GET /changelog). `changelogSeen`
    // ist der quittierte Stand des Users; null = noch nie geoeffnet.
    changelogLatest: getLatestChangelogVersion(),
    changelogSeen,
    languagetool: {
      enabled: appSettings.get('languagetool.enabled') === true
        && !!String(appSettings.get('languagetool.url') || '').replace(/\/$/, '').replace(/\/v2$/i, '').trim(),
      debounceMs: Number(appSettings.get('languagetool.debounce_ms')) || 1500,
    },
    // STT: nur enabled + VAD-Schwellen (VAD laeuft im Browser). Host/Key/Model/
    // Language verlassen den Server nicht — die Sprache loest /stt/transcribe
    // pro Request aus der Buch-Locale auf.
    stt: {
      enabled: appSettings.get('stt.enabled') === true
        && !!String(appSettings.get('stt.host') || '').trim(),
      provider: 'openai-compat',
      vad: {
        silenceMs:    Number(appSettings.get('stt.vad.silence_ms')) || 2000,
        threshold:    Number(appSettings.get('stt.vad.threshold')) || 0.015,
        maxSegmentS:  Number(appSettings.get('stt.vad.max_segment_s')) || 30,
      },
    },
    // TTS (Proof-Listening): enabled + Atempausen (ms). Host/Model/Voice/Speed/
    // Key verlassen den Server nie — die Synthese laeuft komplett ueber den
    // /tts/speak-Proxy. Die Pausen-Werte sind kein Secret: sie steuern die
    // browserseitige Abspiel-Schleife (wie die STT-VAD-Schwellen).
    tts: {
      enabled: appSettings.get('tts.enabled') === true
        && !!String(appSettings.get('tts.host') || '').trim(),
      pause: {
        fragmentMs:  Number.isFinite(Number(appSettings.get('tts.pause.fragment_ms')))  ? Number(appSettings.get('tts.pause.fragment_ms'))  : 250,
        paragraphMs: Number.isFinite(Number(appSettings.get('tts.pause.paragraph_ms'))) ? Number(appSettings.get('tts.pause.paragraph_ms')) : 550,
      },
    },
    // Tile-Server der Orte-Karte. Leaflet holt die Kacheln direkt im Browser,
    // darum muss die URL ans Frontend (anders als die Geocoder-URLs, die nur der
    // server-seitige /geocode-Proxy nutzt). Ein nur-HTTP-Upstream (z. B. LAN-Tile-
    // Server) wuerde von einer HTTPS-App als Mixed-Content geblockt → dann liefern
    // wir die Same-Origin-Proxy-URL (/tiles, routes/tiles.js) statt der http-URL.
    // HTTPS-/OSM-Upstreams laedt Leaflet weiterhin direkt. attribution leer =
    // Frontend faellt auf den i18n-Default (orte.map.attribution) zurueck.
    mapTiles: {
      url: tileFrontendUrl(),
      attribution: String(appSettings.get('geocode.tiles.attribution') || '').trim(),
      // Luftbild als zweiter, umschaltbarer Hintergrund; null = kein Umschalter.
      satellite: String(appSettings.get('geocode.tiles.satellite.url') || '').trim()
        ? {
          url: String(appSettings.get('geocode.tiles.satellite.url')).trim(),
          attribution: String(appSettings.get('geocode.tiles.satellite.attribution') || '').trim(),
        }
        : null,
    },
    // Recherche-Chat (agentisch, mit Web-Suche) — Claude-only. Das Panel in der
    // Recherche-Karte erscheint nur, wenn der EFFEKTIVE Provider dieses Users Claude
    // ist (Web-Suche gibt es nur über die Anthropic-API), ein API-Key gesetzt ist und
    // der Admin-Kill-Switch nicht auf false steht (Default an).
    // SSoT der Bedingung: lib/research-chat-gate.js (dieselbe Prüfung blockt
    // serverseitig POST /jobs/research-chat und den Job selbst).
    researchChat: {
      enabled: !researchChatGate(sessionUser ? sessionUser.email : null),
    },
    // Eigener KI-Zugang im Profil: Admin-Freigabe. Der Profil-Abschnitt selbst
    // liest /me/ai-access; das Flag hier gated nur den Palette-Eintrag.
    userAiAccess: { enabled: appSettings.get('ai.user_api.enabled') === true },
    // PDF-Anhang (Quelle + Recherche-Fundstueck): Upload-Limit als SSoT vom
    // Server. Ohne das steht dieselbe Zahl im Browser, im express.raw-Body und
    // im Extraktor — und der Browser laedt 30 MB hoch, um dann ein 413 zu sehen.
    pdfUpload: { maxBytes: PDF_MAX_BYTES },
    // Semantische Suche (Embeddings, self-hosted). enabled=true + host schaltet
    // den Semantik-Suchmodus, die „ähnliche Stellen"-Buttons und das Buch-Chat-
    // Tool `search_similar` frei. Provider-unabhängig (eigener Embedding-Endpunkt,
    // nicht der Chat-Provider). Host/Model/Key verlassen den Server nie.
    semanticSearch: (() => {
      const enabled = appSettings.get('embed.enabled') === true
        && !!String(appSettings.get('embed.host') || '').trim();
      return {
        enabled,
        // Ableitungs-Flags nur für einen dezenten UI-Hinweis in der Such-Karte —
        // Host/Model/Key bleiben serverseitig. hybrid = FTS5-Fusion aktiv;
        // rerank = Cross-Encoder-Nachordnung aktiv.
        hybrid: enabled && appSettings.get('embed.hybrid') !== false,
        rerank: enabled
          && appSettings.get('rerank.enabled') === true
          && !!String(appSettings.get('rerank.host') || '').trim(),
      };
    })(),
    // Redundanz-Radar: die drei Band-Schwellen (streng/mittel/locker). Der Radar
    // liest den embed-Index, darum sind es modellabhängige Cosinus-Werte, die im
    // Admin-Semantik-Tab justierbar sind. Keine Credentials — reine UI-Kalibrierung.
    redundancy: {
      thresholdStrict: Number(appSettings.get('redundancy.threshold_strict')),
      thresholdMedium: Number(appSettings.get('redundancy.threshold_medium')),
      thresholdLoose:  Number(appSettings.get('redundancy.threshold_loose')),
    },
    // Komplettanalyse-Zusatzphasen «Kontinuität» + «Erzählprofil»: die
    // qualitätskritischen Stufen (Single-Pass, Verify-Filter, Attribut-Check)
    // brauchen ein faehiges Modell → fuer die lokale Klasse Karten ausgeblendet und
    // die Phasen im Job uebersprungen. Gating an der KLASSE des effektiven
    // (per-User) Providers — dieselbe Entscheidung wie in job-komplett.js.
    komplett: {
      continuity:      effectiveClass === 'cloud',
      narrativeProfile: effectiveClass === 'cloud',
      // Weltfakten-Realitätscheck: Kill-Switch + Suchweg (lib/factcheck-gate.js, dieselbe
      // Prüfung wie Route und Job). Das Buch-Opt-in weltfakten_real_pruefen gated
      // zusätzlich pro Buch (Frontend prüft es am Buch, nicht hier).
      factcheck:       !factcheckGate(sessionUser ? sessionUser.email : null),
    },
  });
});

// OpenThesaurus-Synonyme (nur deutsche Bücher). Logik, Cache und Deckel in
// lib/openthesaurus.js; hier nur Locale-Gate, ACL, Schweizer Schreibung und
// Antwortform. Ein überlanges «Wort» ist kein Einzelwort: leere Liste, kein
// Abruf (sonst ginge jeder beliebige String nach aussen und in den Cache).
router.get('/openthesaurus/synonyms', async (req, res) => {
  const word = String(req.query.word || '').trim();
  const bookId = toIntId(req.query.book_id);
  const userEmail = sessionEmail(req);
  if (bookId) {
    if (!guardBook(req, res, bookId, 'lektor')) return;
  }
  const log = logger.child({ job: 'thesaurus', user: userEmail || '-', book: bookId || '-' });
  if (!word) return res.json({ synonyme: [], disabled: false });
  if (word.length > WORT_MAX) {
    log.info(`word (${word.length} Zeichen) skipped: zu lang`);
    return res.json({ synonyme: [], disabled: false });
  }
  const locale = bookId ? getBookLocale(bookId, userEmail) : 'de-CH';
  if (!locale || !locale.toLowerCase().startsWith('de')) {
    log.info(`word=«${word}» skipped (locale=${locale})`);
    return res.json({ synonyme: [], disabled: true });
  }
  const budget = new AbortController();
  const budgetTimer = setTimeout(() => budget.abort(), 10000);
  const t0 = Date.now();
  try {
    // Grundform-Hinweis serverseitig übersetzt: der Mac-Client reicht nur
    // wort/hinweis durch, ein Client-seitiger Text aus `lemma` käme dort nicht an.
    const uiLocale = userEmail ? appUsers.getUser(userEmail)?.language : null;
    const [found, swiss] = await Promise.all([
      openThesaurus.lookup(word, {
        signal: budget.signal,
        baseFormHint: (l) => tServerParams('synonym.baseForm', { lemma: l }, uiLocale),
      }),
      // Schweizer Buch ohne ß: dieselbe Regel wie die KI-Vorschläge (lib/swiss-spelling-book.js).
      // Ein Fehler dort lässt die Treffer unverändert, statt als Thesaurus-Ausfall zu enden.
      bookId ? swissSpellingForBook(bookId, userEmail).catch((e) => {
        log.warn(`Schweizer Schreibung nicht ermittelt: ${e.message}`);
        return false;
      }) : false,
    ]);
    const { lemma } = found;
    const synonyme = swiss ? swissSynonyme(found.synonyme, word) : found.synonyme;
    log.info(`word=«${word}»${lemma ? ` lemma=«${lemma}»` : ''} hits=${synonyme.length} ${Date.now() - t0}ms`);
    res.json({ synonyme, disabled: false, lemma });
  } catch (e) {
    log.warn(`word=«${word}» OpenThesaurus nicht erreichbar (${Date.now() - t0}ms): ${e.cause?.message || e.message}`);
    res.status(502).json({ error_code: 'THESAURUS_UNAVAILABLE' });
  } finally {
    clearTimeout(budgetTimer);
  }
});

module.exports = { router };
