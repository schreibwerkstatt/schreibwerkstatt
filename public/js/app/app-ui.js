import { fetchJson, fetchText, tzOpts, formatRelativeShort, charBadgeLabel, localeTag, charsToNormseiten, formatNumber, localIsoDate } from '../utils.js';
import { avatarHue, avatarInitials } from '../avatar.js';
import { onReconnect } from './boot/reachability.js';
import { isRetryableSaveError } from '../editor/notebook/save-errors.js';
import { idOptions, sameId, numberedKapitelLabel } from '../chapter-filter.js';
import { figurAnzeigeName } from '../book/figur-name.js';

// Pure Filter-Logik für die Musik-Liste. Songs[].figuren sind { fig_id, name,
// kontext_typ }. Die Suche trifft Titel, Interpret, Genre, Stimmung, Beschreibung
// und die Namen der verknüpften Figuren (`figNames`: fig_id → Suchtext aus dem
// Figuren-Katalog, Fallback der mitgelieferte Name). `kapitelId` ist der bereits
// wirksame Wert (activeFilterId), Kapitel per ID (chapter-filter.js).
export function applySongsFilters(songs, filters, figNames = null) {
  const q = filters.suche ? filters.suche.toLowerCase() : '';
  return (songs || []).filter(s => {
    if (q) {
      const figs = (s.figuren || []).map(x => figNames?.[x.fig_id] || x.name || '').join(' ');
      const hay = `${s.titel || ''} ${s.interpret || ''} ${s.genre || ''} ${s.stimmung || ''} ${s.beschreibung || ''} ${figs}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (filters.figurId && !(s.figuren || []).some(x => x.fig_id === filters.figurId)) return false;
    if (filters.kapitelId && !(s.kapitel || []).some(k => sameId(k.chapter_id, filters.kapitelId))) return false;
    if (filters.genre && s.genre !== filters.genre) return false;
    if (filters.kontextTyp && s.kontext_typ !== filters.kontextTyp) return false;
    // Bestand ohne art (vor Mig 400) zählt als Song.
    if (filters.art && (s.art || 'song') !== filters.art) return false;
    return true;
  });
}

// Roh-Text der Fragment-Partials, einmal je Seitenleben geholt (Promise, damit
// parallele Auflösungen denselben Request teilen). Ein Fehlschlag fliegt aus dem
// Cache, der nächste `_ensurePartial` darf es neu versuchen.
const _fragmentText = new Map();
function _fetchFragment(name) {
  let p = _fragmentText.get(name);
  if (!p) {
    p = fetchText(`/partials/${name}.html`);
    _fragmentText.set(name, p);
    p.catch(() => _fragmentText.delete(name));
  }
  return p;
}

// Allgemeine UI-Helpers: Status, Sortierung, Filter-Listen, Datumformatierung,
// Partial-Loader. Reine `this.*`-basierte Methoden ohne Querabhängigkeiten
// zu Job-Queues oder Routing — für die Hash-/Job-/View-Module vorgesehen.
export const appUiMethods = {
  // Kurzer Anzeigename einer Figur für Templates (Filter-Optionen) — SSoT book/figur-name.js.
  figurAnzeigeName(f) { return figurAnzeigeName(f); },

  setStatus(msg, spinner = false, duration = 0) {
    this.status = msg;
    // Eine Meldung mit Ablauf ist ein Ergebnis, kein Vorgang: nie mit Spinner.
    this.statusSpinner = spinner && !(duration > 0);
    clearTimeout(this._statusTimer);
    if (duration > 0 && msg) {
      this._statusTimer = setTimeout(() => {
        this.status = '';
        this.statusSpinner = false;
      }, duration);
    }
  },

  // Kompakte Zeichen-Plakette („842 Z" / „~13k Z"). SSoT fuer alle Oberflaechen,
  // die sie zeigen (Seitenbaum-Kapitel + -Seite, Notebook-Kopfleiste, Kapitel-
  // bewertung) — die Einheit kommt aus der i18n, nicht aus einem Literal.
  charBadge(chars) {
    return charBadgeLabel(chars, this.t('bookstats.unit.z'));
  },

  // Normseiten-Plakette („12,4 NS"). Teiler aus utils/format.js#CHARS_PER_NORMSEITE.
  normseitenBadge(chars) {
    return formatNumber(charsToNormseiten(chars), this.$store.shell.uiLocale, 1) + ' ' + this.t('bookstats.unit.ns');
  },

  // ── Sort helpers (use persistent order maps from loadPages) ─────────────
  _chapterIdx(name) { return this._chapterOrderMap?.get(name) ?? 9999; },
  _chapterIdIdx(id) { return this._chapterIdOrderMap?.get(id) ?? 9999; },
  _pageIdx(name) { return this._pageOrderMap?.get(name) ?? 9999; },
  _pageIdIdx(id) { return this._pageIdOrderMap?.get(id) ?? 9999; },
  _sortByChapterOrder(names) {
    return [...names].sort((a, b) => this._chapterIdx(a) - this._chapterIdx(b));
  },
  _sortByPageOrder(names) {
    return [...names].sort((a, b) => this._pageIdx(a) - this._pageIdx(b));
  },

  // ── Filter-Optionen: Kapitel/Abschnitte als { value: id, label } ─────────
  // Wert ist immer die ID, das Label der Kapitelname (bei Namensgleichheit mit
  // Elternkapitel, chapter-filter.js#buildKapitelLabels) bzw. der Abschnittsname.
  // Reihenfolge = Buchreihenfolge. IDs, die der Baum nicht (mehr) kennt, fallen weg.
  _kapitelOptionen(ids) {
    return idOptions(ids, id => this._kapitelLabel(id), id => this._chapterIdIdx(Number(id)));
  },
  _seitenOptionen(ids) {
    const pages = this.$store.nav.pages || [];
    return idOptions(ids, id => {
      const i = this._pageIdOrderMap?.get(Number(id));
      return i != null ? pages[i]?.name : null;
    }, id => this._pageIdIdx(Number(id)));
  },
  // Auswertungs-Label: Kapitelnummer vor dem (disambiguierten) Namen, damit
  // gekürzte Titel unterscheidbar bleiben («12 · I'd finally book…»). Seitenbaum,
  // Organizer, Editoren, Palette und Share-Auswahl zeigen den Namen ohne Nummer.
  _kapitelLabel(id) {
    const name = this._chapterLabelMap?.get(Number(id));
    return name ? numberedKapitelLabel(this._chapterNumberMap?.get(Number(id)), name) : '';
  },
  _kapitelNummer(id) {
    return this._chapterNumberMap?.get(Number(id)) || '';
  },

  orteKapitelOptionen() {
    return this._kapitelOptionen((this.$store.catalog.orte || []).flatMap(o => (o.kapitel || []).map(k => k.chapter_id)));
  },

  // ── Email-Display-Lookup ────────────────────────────────────────────────
  // Liefert den lesbaren Anzeigenamen zu einer Email. Erstaufruf triggert das
  // Lazy-Load via `/me/users-light`; bis dahin Email als Platzhalter, damit
  // die UI nichts springt. Unbekannte Emails (nicht mehr in app_users) bleiben
  // als Email zurueckgegeben — kein Hard-Fail, weil Revisionen historische
  // User behalten duerfen, die zwischenzeitlich entfernt wurden.
  userDisplayName(email) {
    if (!email) return '';
    if (!this._usersByEmail && !this._usersByEmailLoading) this._loadUsersLight();
    const hit = this._usersByEmail?.get(String(email).toLowerCase());
    return hit?.display_name || email;
  },

  // Initialen-Bubble. Versucht erst den display_name (2 Tokens: „Alice Müller"
  // → „AM"); faellt sonst auf die Email-Local-Part zurueck (mit Separator-
  // Split: „david.berger" → „DB"). Single-Token-Namen liefern 1 Buchstaben.
  // Maximal 2 Zeichen, immer uppercase.
  userInitials(email) {
    if (!email) return '?';
    const name = this.userDisplayName(email);
    const isEmail = String(name).indexOf('@') > -1;
    const source = isEmail ? String(email).split('@')[0] : String(name);
    return avatarInitials(source);
  },

  // Deterministische Akzentfarbe pro Email, damit zwei verschiedene User in
  // einer Liste visuell auseinanderzuhalten sind. Hash → Hue → HSL, Sat/L
  // an Theme-Tokens halten. Konsistent ueber Reloads (kein Random).
  // Deterministische Pip-Farbe pro User (SSoT: public/js/avatar.js — geteilt mit
  // der Share-Reader-Leiste, damit dieselbe Person stabil dieselbe Hue bekommt).
  userAvatarHue(email) {
    return avatarHue(email);
  },

  // Nach einer Aenderung am Sichtkreis (Teilen) neu laden. Nur wenn die Map
  // schon da ist — sonst laedt der naechste `userDisplayName`-Aufruf ohnehin.
  // Die alte Map bleibt bis zur Antwort stehen, damit nichts auf E-Mail springt.
  refreshUsersLight() {
    if (this._usersByEmail) this._loadUsersLight();
  },

  async _loadUsersLight() {
    if (this._usersByEmailLoading) return;
    this._usersByEmailLoading = true;
    try {
      const data = await fetchJson('/me/users-light');
      const map = new Map();
      for (const u of (data?.users || [])) {
        if (u?.email) map.set(String(u.email).toLowerCase(), { display_name: u.display_name || null });
      }
      this._usersByEmail = map;
    } catch (e) {
      console.warn('[users-light]', e);
      // Eine geladene Liste bleibt stehen. Sonst eine leere Map, damit
      // Folge-Aufrufe nicht in Endlos-Retry laufen; neu versucht wird es beim
      // naechsten Wiederverbinden.
      if (!this._usersByEmail) {
        this._usersByEmail = new Map();
        onReconnect(() => this._loadUsersLight(), { once: true });
      }
    } finally {
      this._usersByEmailLoading = false;
    }
  },

  // ── Datum / Save-Status ─────────────────────────────────────────────────
  formatDate(iso) {
    if (!iso) return '';
    const tag = localeTag(this.$store.shell.uiLocale);
    return new Date(iso).toLocaleString(tag, tzOpts({
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    }));
  },

  // Intl-Options mit der App-Timezone für Datums-Displays in Templates
  // (`$app.tzOpts(opts)`). Spiegelt den Util, damit Alpine-Expressions die
  // app.timezone-Setting anwenden können statt in Browser-TZ zu rendern.
  tzOpts(opts) {
    return tzOpts(opts);
  },

  // Kurz-relative Zeit („vor 3 Minuten") für push-getriebene Hints wie den
  // „Zuletzt bearbeitet auf <Gerät>"-Banner. Lokalisierung via Intl in utils.
  formatRelativeShort(iso) {
    return formatRelativeShort(iso, this.$store.shell.uiLocale);
  },

  _saveStatus() {
    // Reihenfolge: lokaler Persist-Fehler zuerst (unsaved — Inhalt liegt nicht
    // einmal in localStorage, stärkstes Signal), dann aktive Vorgänge (saving),
    // dann Fehlerzustände (offline), dann normale Resultate (draft/saved).
    // saveOffline/draftPersistFailed bleiben sticky bis zum nächsten
    // erfolgreichen Save → User sieht den Fehlerzustand durchgehend.
    if (this.draftPersistFailed) {
      return { ts: this.lastDraftSavedAt || 0, kind: 'unsaved' };
    }
    if (this.editSaving) {
      return { ts: this.lastDraftSavedAt || this.lastAutosaveAt || 0, kind: 'saving' };
    }
    if (this.saveOffline) {
      return { ts: this.lastDraftSavedAt || this.lastAutosaveAt || 0, kind: 'offline' };
    }
    // Notebook-Bearbeitung mit Text, der noch nicht auf dem Server liegt: nicht
    // weiter den letzten Serverstand als «gespeichert» melden. Der Fokusmodus
    // zeigt stattdessen seinen Entwurfs-Zeitstempel (unten).
    if (this.editMode && this.editDirty && !this.focusActive) {
      return { ts: 0, kind: 'dirty' };
    }
    const server = Math.max(
      this.lastAutosaveAt || 0,
      this.currentPage?.updated_at ? new Date(this.currentPage.updated_at).getTime() : 0,
    );
    // Draft-Zeitstempel zählt nur im Fokusmodus und nur wenn er neuer als Server ist.
    const draft = (this.focusActive && this.lastDraftSavedAt && this.lastDraftSavedAt > server)
      ? this.lastDraftSavedAt : 0;
    if (draft) return { ts: draft, kind: 'draft' };
    if (server) return { ts: server, kind: 'saved' };
    return { ts: 0, kind: 'none' };
  },

  _formatSaveTs(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const tag = localeTag(this.$store.shell.uiLocale);
    // Tag in App-Zeitzone vergleichen — das Label rendert auch dort.
    const sameDay = localIsoDate(d) === localIsoDate();
    if (sameDay) {
      return d.toLocaleTimeString(tag, tzOpts({ hour: '2-digit', minute: '2-digit' }));
    }
    return d.toLocaleString(tag, tzOpts({ day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }));
  },

  lastSavedLabel() { return this._formatSaveTs(this._saveStatus().ts); },
  lastSavedKind() { return this._saveStatus().kind; },

  // Lokalisierter Text fürs Save-Status-Pill (Card-Subline + Focus-Header).
  // 'saving'  → „Speichert…"
  // 'offline' → „Offline – wartet auf Verbindung" (mit letztem Draft-Zeitstempel,
  //             falls vorhanden)
  // 'dirty'   → „noch nicht gespeichert" (Notebook: ungespeicherte Änderungen)
  // 'draft'   → „Entwurf {when}" (nur Focus-Mode, lokaler ungespeicherter Stand)
  // 'saved'   → „gespeichert {when}"
  // 'none'    → leer (keine Status-Anzeige)
  saveIndicatorText() {
    const { ts, kind } = this._saveStatus();
    const when = ts ? this._formatSaveTs(ts) : '';
    if (kind === 'unsaved') return this.t('edit.status.unsaved');
    if (kind === 'saving') return this.t('edit.status.saving');
    if (kind === 'offline' && !isRetryableSaveError(this.saveFailKind)) return this.t('edit.status.failed');
    // Konflikt: der Server hat geantwortet, die Verbindung steht — «Offline»
    // hiesse den User auf ein Netz warten, das nie fehlte.
    if (kind === 'offline' && this.saveFailKind === 'conflict') return this.t('edit.status.conflict');
    // Keine Antwort, aber der Browser meldet Netz (WLAN steht, Server bzw.
    // Leitung hängt): nicht «Offline» sagen.
    if (kind === 'offline' && this._saveUnreachable()) return this.t('edit.status.unreachable');
    if (kind === 'offline') {
      return when
        ? this.t('edit.status.offlineWith', { when })
        : this.t('edit.status.offline');
    }
    if (kind === 'dirty') return this.t('edit.status.dirty');
    if (kind === 'draft') return this.t('editor.draft', { when });
    if (kind === 'saved') return this.t('editor.saved', { when });
    return '';
  },

  // Netz-/Serverfehler, während der Browser online meldet.
  _saveUnreachable() {
    const k = this.saveFailKind;
    return (k === 'network' || k === 'server')
      && !(typeof navigator !== 'undefined' && navigator.onLine === false);
  },

  // Tooltip pro Kind — Detail zum Status-Pill (data-tip CSS-Hover).
  saveIndicatorTip() {
    const kind = this._saveStatus().kind;
    if (kind === 'unsaved') return this.t('edit.status.unsavedTip');
    if (kind === 'saving') return this.t('edit.status.savingTip');
    if (kind === 'offline' && this.saveFailKind === 'locked') return this.t('edit.status.lockedTip');
    if (kind === 'offline' && !isRetryableSaveError(this.saveFailKind)) return this.t('edit.status.failedTip');
    if (kind === 'offline' && this.saveFailKind === 'conflict') return this.t('edit.status.conflictTip');
    if (kind === 'offline' && this._saveUnreachable()) return this.t('edit.status.unreachableTip');
    if (kind === 'offline') return this.t('edit.status.offlineTip');
    if (kind === 'dirty') return this.t('edit.status.dirtyTip');
    if (kind === 'draft') return this.t('editor.draftTitle');
    if (kind === 'saved') return this.t('editor.savedTitle');
    return '';
  },

  // ── Partials laden ───────────────────────────────────────────────────────
  // Boot lädt nur die ESSENTIAL-Partials (immer sichtbarer Shell-Anteil).
  // Karten-Partials werden lazy geladen, wenn der zugehörige Toggle das erste
  // Mal feuert (siehe `_ensurePartial`). Spart beim Cold-Boot ~50 Fetches +
  // Alpine.initTree-Walks für Karten, die der User nie öffnet.
  //
  // Trust: Partial-HTML kommt vom eigenen Server (statische Dateien unter
  // /partials/), Auth-pflichtig. innerHTML-Injection ist daher sicher; XSS
  // wird durch die `x-html`-Escape-Regel (siehe CLAUDE.md) abgedeckt, nicht
  // hier.
  async _loadEssentialPartials() {
    const ESSENTIAL = [
      'avatar-menu', 'header-sprint', 'komplett-status', 'sidebar',
      'palette', 'job-toast', 'collab-toast', 'shortcuts',
      'chat-idee-selection', 'ai-text-bubble',
    ];
    await Promise.all(ESSENTIAL.map(name => this._ensurePartial(name)));
  },

  // Lazy-Load eines einzelnen Partials. Idempotent: zweiter Aufruf liefert die
  // bereits laufende Promise zurück (verhindert Doppel-Fetch bei parallelen
  // Toggle-Klicks). Aufrufer-Pattern: `await this._ensurePartial('figuren')`
  // direkt vor dem Setzen des Show-Flags in der Toggle-Methode.
  async _ensurePartial(name) {
    if (!name) return false;
    const el = document.getElementById(`partial-${name}`);
    if (!el) return false;
    // Zuerst die laufende Promise: der Container ist gefüllt, bevor seine
    // verschachtelten Partials da sind.
    this._partialPromises ||= {};
    this._partialIncomplete ||= new Set();
    if (this._partialPromises[name]) return this._partialPromises[name];
    const filled = el.childElementCount > 0;
    if (filled && !this._partialIncomplete.has(name)) return true;
    this._partialPromises[name] = (async () => {
      try {
        if (!filled) await this._injectPartial(el, name);
        // Ein Kind ohne Netz: nicht als geladen gelten lassen, der nächste
        // Aufruf holt nur die Lücken nach.
        if (await this._cascadePartialsInside(el)) { this._partialIncomplete.delete(name); return true; }
        this._partialIncomplete.add(name);
        delete this._partialPromises[name];
        return false;
      } catch (e) {
        console.error(`[ensurePartial:${name}]`, e);
        delete this._partialPromises[name];
        return false;
      }
    })();
    return this._partialPromises[name];
  },

  // Rekursiv alle leeren `partial-*`-Container im Subtree füllen.
  // Wird intern nach jeder Partial-Injektion gerufen — Cascade endet, wenn
  // ein Pass nichts mehr findet (Schutzlimit 5 gegen Zirkularität). false, wenn
  // ein Kind nicht geladen werden konnte (in diesem Lauf kein zweiter Versuch).
  async _cascadePartialsInside(root) {
    let safety = 5;
    const failed = new Set();
    while (safety-- > 0) {
      const empty = [...root.querySelectorAll('[id^="partial-"]')]
        .filter(el => el.childElementCount === 0 && !failed.has(el));
      if (empty.length === 0) break;
      await Promise.all(empty.map(async el => {
        try {
          await this._injectPartial(el, el.id.replace(/^partial-/, ''));
        } catch (e) {
          console.error(`[cascadePartial:${el.id}]`, e);
          failed.add(el);
        }
      }));
    }
    return failed.size === 0;
  },

  // Helper: fetcht Partial, injiziert in Element, initialisiert Alpine.
  // Fragment-Includes werden VOR dem innerHTML-Set string-seitig aufgelöst —
  // anders als der DOM-Placeholder-Mechanismus (`<div id="partial-X">`) greift
  // das auch INNERHALB von `<template>`/`x-for` (querySelector steigt nicht in
  // Template-Content ab). So bleibt geteiltes Markup (z.B. die Plot-Beat-Karte
  // in flachem + Grid-Board) an EINER Stelle. Siehe `_resolveIncludes`.
  async _injectPartial(el, name) {
    let html = await fetchText(`/partials/${name}.html`);
    html = await this._resolveIncludes(html);
    el.innerHTML = html;
    Alpine.initTree(el);
  },

  // String-seitige Fragment-Includes: ersetzt jeden Marker `<!-- @include NAME -->`
  // durch den Inhalt von `/partials/NAME.html` (rekursiv). Reines Text-Splicing vor
  // jeglichem DOM/Alpine-Processing — der eingefügte Markup-Block ist danach Teil
  // des Template-Contents und wird pro x-for-Iteration normal geklont.
  // Geschwister-Fragmente laden parallel, und jedes Fragment wird pro Seitenleben
  // nur einmal geholt (`_fetchFragment`), auch wenn mehrere Partials es einbetten.
  // `seen` bricht Selbst-/Zyklen-Referenzen by name ab: der Marker wird zu ''
  // statt N-fach expandiert. Scope-Vertrag (`@expects`) + Marker-Hygiene sind
  // gegated: tests/unit/partial-include-scope.test.mjs.
  async _resolveIncludes(html, seen = new Set()) {
    const re = /<!--\s*@include\s+([\w-]+)\s*-->/g;
    const names = [...new Set([...html.matchAll(re)].map(m => m[1]))];
    if (!names.length) return html;
    const resolved = Object.fromEntries(await Promise.all(names.map(async frag => [
      frag,
      seen.has(frag) ? '' : await this._resolveIncludes(
        await _fetchFragment(frag),
        new Set([...seen, frag]),
      ),
    ])));
    return html.replace(re, (_, frag) => resolved[frag] ?? '');
  },
};
