// Was ein Kontinuitäts-Befund überall gleich bedeutet: Stellen auflösen, Typ und
// Schwere benennen, «erledigt» / «kein Fehler» setzen. Gespreadet von der Karte
// (book/kontinuitaet.js) und der Leiste neben dem Notebook-Editor
// (cards/kontinuitaet-aside-card.js). Der Wirt braucht `_memos` und
// `_invalidateKontinuitaetSort()` (die Karte sortiert memoisiert).

import { fetchJson } from '../utils.js';
import { memoMethods } from '../cards/card-memo.js';
import { kontinuitaetSeverity } from './kontinuitaet-view.js';

export const kontinuitaetIssueMethods = {
  // Memo-Helper (cards/card-memo.js); Reset über this._memos = {} im Lade-/Reset-Pfad des Wirts.
  ...memoMethods,

  kontinuitaetSeverity(issue) { return kontinuitaetSeverity(issue); },

  // Menschliches Label für den Issue-Typ. Freitext-Feld (Prompt-gesteuert) → i18n-Key
  // mit Fallback auf den Rohwert, damit unbekannte/neue Typen nie leer rendern.
  kontinuitaetTypLabel(typ) {
    const t = window.__app.t('kontinuitaet.typ.' + (typ || ''));
    return t === 'kontinuitaet.typ.' + (typ || '') ? (typ || '') : t;
  },

  // Kapitel des Baums als Liste + Id-Index. Memoisiert, weil die Befundliste den
  // Index PRO ZEILE braucht: kontinuitaet.html liest kontinuitaetResolveStelle()
  // sechsmal je Befund, und jeder Aufruf baute vorher ein frisches, gefiltertes
  // Kapitel-Array ueber den ganzen Baum auf.
  //
  // Deps sind bewusst O(1) (ein Signatur-Durchlauf kostete genau das, was der
  // Cache spart): Baum-Referenz + Kapitelzahl. `type`/`solo`/`id` werden nie in
  // place veraendert, der Index bleibt darum gueltig. Kapitelnamen dagegen
  // schon (Buchorganizer benennt in place um) — deshalb haelt der Index die
  // LEBENDEN Baum-Objekte und es gibt bewusst KEINEN Namens-Index; die
  // Namenssuche laeuft weiter ueber `list` und sieht damit jede Umbenennung.
  _kontinuitaetChapters() {
    const tree = Alpine.store('nav').tree || [];
    return this._memo('chapters', [tree, tree.length], () => {
      const list = tree.filter(t => t.type === 'chapter');
      const byId = new Map();
      for (const c of list) if (!byId.has(c.id)) byId.set(c.id, c);
      return { list, byId };
    });
  },

  // Erledigt-Status umschalten. Optimistisch + Rollback bei Fehler. Gültig bis
  // zum nächsten Prüflauf (frische Issue-Zeilen, resolved=0) — anders als „kein
  // Fehler" übernimmt ein neuer Lauf „erledigt" nicht.
  async kontinuitaetToggleResolved(issue) {
    if (!issue || issue.id == null) return;
    const next = !issue.resolved;
    issue.resolved = next;
    // `resolved` wird in place umgeschaltet; Sortierung (Erledigte ans Ende) und
    // Status-Filter haengen daran → beide Memo-Slots verwerfen.
    this._invalidateKontinuitaetSort();
    try {
      await fetchJson('/jobs/kontinuitaet/issue/' + issue.id + '/resolved', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resolved: next }),
      });
    } catch (e) {
      issue.resolved = !next;
      this._invalidateKontinuitaetSort();
      this._kontinuitaetTriageFailed();
      console.error('[kontinuitaetToggleResolved]', e);
    }
  },

  // „Kein Fehler" umschalten. Optimistisch + Rollback. Anders als „erledigt"
  // übernehmen spätere Läufe diesen Status für denselben Befund (Server-Wiedererkennung).
  async kontinuitaetToggleDismissed(issue) {
    if (!issue || issue.id == null) return;
    const next = !issue.dismissed;
    issue.dismissed = next;
    this._invalidateKontinuitaetSort();
    try {
      await fetchJson('/jobs/kontinuitaet/issue/' + issue.id + '/dismissed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dismissed: next }),
      });
    } catch (e) {
      issue.dismissed = !next;
      this._invalidateKontinuitaetSort();
      this._kontinuitaetTriageFailed();
      console.error('[kontinuitaetToggleDismissed]', e);
    }
  },

  // Rollback sichtbar machen: ohne Hinweis springt der Knopf kommentarlos zurück.
  // 401 meldet der globale Session-Banner; der Toast steht trotzdem (harmlos).
  _kontinuitaetTriageFailed() {
    const root = window.__app;
    root?._showJobToast?.({
      message: root.t('kontinuitaet.error.triageFailed'),
      severity: 'err',
      jobType: 'kontinuitaet',
      bookId: Alpine.store('nav').selectedBookId ?? null,
    });
  },

  // Löst "stelle_a/stelle_b" zu einem Page-Objekt auf. `stelle` ist ein
  // LLM-generierter String – nominal "Kapitel: «Zitat»", in der Praxis auch
  // "Kapitel, Abschnitt «Zitat»", "Abschnitt: «Zitat»" (das Modell sieht im Prompt
  // die Abschnittstitel als `### Titel`) oder nur "Kapitel". Reihenfolge:
  //   1. Seiten-Anker vom Speichern (Zitat im Buchtext gefunden) — autoritativ.
  //   2. Kapitel aus issue.chapter_ids, sonst ein Verweis-Segment, das exakt ein
  //      Kapitelname ist; darin ein Segment mit Abschnittsnamen, sonst die erste
  //      Kapitelseite.
  //   3. Ohne Kapitel: ein Segment, das buchweit genau EINEN Abschnitt benennt.
  //   4. Ein Kapitelname, der im Verweis-Teil vorkommt (längster Treffer).
  // Reine Kapitelreferenz verlinkt IMMER auf die erste Kapitelseite, NIE auf einen
  // gleichnamigen Abschnitt; ein mehrdeutiger Abschnittsname ohne Kapitelkontext
  // bleibt unaufgelöst — lieber kein Link als ein falscher.
  kontinuitaetResolveStelle(stelle, issue, side) {
    if (!stelle) return null;
    return this._kontinuitaetResolveStelleDetail(stelle, issue, side)?.page || null;
  },

  // { page, chapterRef, approx } — chapterRef = die Stelle nennt nur ein Kapitel,
  // keinen Abschnitt; approx = kein Abschnitt gefunden, `page` ist nur der
  // Kapitelanfang (Karte kennzeichnet das, statt still dorthin zu springen).
  _kontinuitaetResolveStelleDetail(stelle, issue, side) {
    const chapters = this._kontinuitaetChapters();
    const anchorId = side === 'b' ? issue?.page_b_id : issue?.page_a_id;
    if (anchorId != null) {
      for (const c of chapters.list) {
        const hit = (c.pages || []).find(p => p.id === anchorId);
        if (hit) return { page: hit, chapterRef: false };
      }
    }
    const lc = (s) => String(s || '').trim().toLowerCase();
    // Verweis-Teil ohne Zitate, in Segmente zerlegt («Kapitel: Abschnitt», «A › B», «A, B»).
    const ref = String(stelle).replace(/[«„"“][^»"”“]*[»"”“]?/g, ' ');
    const segs = ref.split(/\s*(?::|›|>|,|\s[–—-]\s)\s*/).map(s => s.trim()).filter(Boolean);
    const segsLc = segs.map(lc);

    const chIds = issue?.chapter_ids || [];
    const idx = side === 'b' && chIds.length > 1 ? 1 : 0;
    const chapter = (chIds[idx] ? chapters.byId.get(chIds[idx]) : null)
      || chapters.list.find(c => segs.includes(c.name))
      || chapters.list.find(c => segsLc.includes(lc(c.name)))
      || null;

    if (chapter) {
      const pages = this._kontinuitaetSubtreePages(chapter, chapters.list);
      const chName = lc(chapter.name);
      for (const s of segsLc) {
        if (s === chName) continue;
        const hit = pages.find(p => lc(p.name) === s);
        if (hit) return { page: hit, chapterRef: false };
      }
      const first = chapter.pages?.[0] || pages[0] || null;
      if (!first) return null;
      const chapterRef = segsLc.length > 0 && segsLc.every(s => s === chName);
      return { page: first, chapterRef, approx: !chapterRef };
    }

    const allPages = chapters.list.flatMap(c => c.pages || []);
    for (const s of segsLc) {
      const hits = allPages.filter(p => lc(p.name) === s);
      if (hits.length === 1) return { page: hits[0], chapterRef: false };
    }

    const refLc = lc(ref);
    const contained = chapters.list
      .filter(c => !c.solo && lc(c.name).length >= 3 && refLc.includes(lc(c.name)))
      .sort((a, b) => b.name.length - a.name.length)[0];
    const first = contained ? (contained.pages?.[0] || this._kontinuitaetSubtreePages(contained, chapters.list)[0]) : null;
    return first ? { page: first, chapterRef: false, approx: true } : null;
  },

  // Abschnitte eines Kapitels inkl. aller Unterkapitel (nav.tree ist flach, parent_id).
  _kontinuitaetSubtreePages(chapter, list) {
    const out = [...(chapter.pages || [])];
    const stack = [chapter.id];
    while (stack.length) {
      const pid = stack.pop();
      for (const c of list) {
        if (c.parent_id === pid && c !== chapter) { out.push(...(c.pages || [])); stack.push(c.id); }
      }
    }
    return out;
  },

  // Spec für die Entitäts-Referenz einer Stelle (x-entity-ref). Label bleibt
  // der KI-Text. Eine reine Kapitelreferenz verweist aufs Kapitel (→ Kapitel-
  // bewertung), sonst auf den aufgelösten Abschnitt; ohne Treffer bleibt die
  // Referenz unaufgelöst (siehe kontinuitaetResolveStelle).
  kontinuitaetStelleRef(stelle, issue, side) {
    const label = stelle || '';
    const hit = stelle ? this._kontinuitaetResolveStelleDetail(stelle, issue, side) : null;
    if (!hit) return { type: 'seite', label };
    if (hit.chapterRef) {
      const ch = this._kontinuitaetChapters().list.find(c => (c.pages || []).includes(hit.page));
      if (ch) return { type: 'kapitel', id: ch.id, label };
    }
    return { type: 'seite', id: hit.page.id, label };
  },

  // true = Stelle B eines Anachronismus ist die Erzählzeit (Klartext-Jahr ohne
  // Anführungszeichen, Prompt-Vertrag in schema-strings.js) — kein Abschnitt, also
  // kein Abschnitts-Verweis.
  kontinuitaetStelleErzaehlzeit(issue, side) {
    const stelle = side === 'b' ? issue?.stelle_b : null;
    return issue?.typ === 'anachronismus' && !!stelle && !/[«»„“”"‹›‚‘]/.test(stelle);
  },

  // true = die Stelle verlinkt nur den Kapitelanfang, weil kein Abschnitt passt.
  kontinuitaetStelleApprox(stelle, issue, side) {
    if (!stelle) return false;
    return !!this._kontinuitaetResolveStelleDetail(stelle, issue, side)?.approx;
  },
};
