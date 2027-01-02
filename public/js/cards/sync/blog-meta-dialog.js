// Blog-Daten-Dialog (Alpine.data('blogMetaDialog')): Beitragsbild + Alt-Text,
// Schlagworte, SEO-Titel, Meta-Description und Slug eines Abschnitts. Gilt für
// beide Blog-Syncs (WordPress, HubSpot): sie lesen dieselbe Zeile beim Push
// (routes/blog-meta.js, docs/blog-sync/inhalt.md#blog-daten).
//
// Markup: partials/blog-meta-dialog.html — im Root, nicht in einer Karte: der
// Dialog geht aus dem Notebook-Editor (Abschnittskopf) und aus dem Push-Dialog
// auf. Öffnen über `openBlogMetaDialog(pageId)` (Magic `$blogMeta`), das das
// Partial bei Bedarf nachlädt.
//
// Leeres Feld heisst «drüben stehen lassen», nicht «leeren» (Server-Regel).

import { compareText } from '../../i18n.js';
import { isSelectedBook } from '../book-guard.js';

const EMPTY_DRAFT = () => ({
  seoTitle: '', metaDescription: '', slug: '', tags: [],
  featuredImageId: null, featuredImageAlt: '', featuredImageOff: false,
});

function _draftOf(meta) {
  const d = EMPTY_DRAFT();
  if (!meta) return d;
  return {
    seoTitle: meta.seoTitle || '',
    metaDescription: meta.metaDescription || '',
    slug: meta.slug || '',
    tags: Array.isArray(meta.tags) ? [...meta.tags] : [],
    featuredImageId: meta.featuredImageId ?? null,
    featuredImageAlt: meta.featuredImageAlt || '',
    featuredImageOff: !!meta.featuredImageOff,
  };
}

/** Öffnet den Dialog für einen Abschnitt (lädt das Partial beim ersten Mal). */
export async function openBlogMetaDialog(pageId) {
  if (!pageId) return;
  await window.__app?._ensurePartial?.('blog-meta-dialog');
  window.__blogMetaDialog?.open(pageId);
}

export function blogMetaDialogData() {
  return {
    visible: false,
    pageId: null,
    pageName: '',
    loading: false,
    saving: false,
    uploading: false,
    error: '',
    draft: EMPTY_DRAFT(),
    images: [],
    tagPool: [],

    init() { window.__blogMetaDialog = this; },
    destroy() { if (window.__blogMetaDialog === this) window.__blogMetaDialog = null; },

    // Verknüpfungen beider Anbieter zum offenen Abschnitt.
    _links() {
      const id = this.pageId;
      return [window.__blogCard, window.__hubspotCard]
        .filter(c => c?.connected && c.linksMap?.[id])
        .map(c => c.linksMap[id]);
    },
    /** SEO-Titel + Meta-Description gehen nur zu HubSpot. */
    hubspotConnected() { return !!window.__hubspotCard?.connected; },
    /** Slug eines veröffentlichten Beitrags ändern bricht seine Adresse. */
    slugLive() {
      return this._links().some(l => /^(PUBLISHED|publish)/i.test(String(l.hubspot_state || l.wp_status || '')));
    },

    async open(pageId) {
      const bookId = Alpine.store('nav').selectedBookId;
      if (!bookId) return;
      const page = (Alpine.store('nav').pages || []).find(p => p.id === pageId);
      this.pageId = pageId;
      this.pageName = page?.name || '';
      this.draft = EMPTY_DRAFT();
      this.images = [];
      this.error = '';
      this.loading = true;
      this.visible = true;
      try {
        const [res, tagRes] = await Promise.all([
          fetch(`/blog-meta/pages/${pageId}`),
          fetch(`/blog-meta/books/${bookId}/tags`).catch(() => null),
        ]);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error_code || 'BLOG_META_LOAD_FAILED');
        const tags = tagRes?.ok ? (await tagRes.json().catch(() => ({}))).tags || [] : [];
        if (!isSelectedBook(bookId) || this.pageId !== pageId) return;
        this.draft = _draftOf(data.meta);
        this.images = data.images || [];
        this.tagPool = [...tags].sort(compareText);
      } catch (e) {
        console.error('[blog-meta] Laden fehlgeschlagen:', e);
        if (this.pageId === pageId) this.error = this._errorText(e?.message, 'BLOG_META_LOAD_FAILED');
      } finally {
        if (this.pageId === pageId) this.loading = false;
      }
    },

    close() { this.visible = false; },

    pickImage(id) {
      this.draft.featuredImageId = this.draft.featuredImageId === id ? null : id;
      if (this.draft.featuredImageId) this.draft.featuredImageOff = false;
    },

    // Neues Bild nur als Beitragsbild: hängt am Abschnitt (page_images), steht
    // aber nicht im Text.
    async uploadImage(ev) {
      const file = ev?.target?.files?.[0];
      if (ev?.target) ev.target.value = '';
      if (!file || !this.pageId || this.uploading) return;
      const pageId = this.pageId;
      this.uploading = true;
      this.error = '';
      try {
        const res = await fetch(`/content/pages/${pageId}/images`, {
          method: 'POST', headers: { 'Content-Type': file.type || 'image/jpeg' }, body: file,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error_code || 'BLOG_META_UPLOAD_FAILED');
        if (this.pageId !== pageId) return;
        this.images = [...this.images, { id: data.id, url: data.url, width: data.width, height: data.height }];
        this.draft.featuredImageId = data.id;
        this.draft.featuredImageOff = false;
      } catch (e) {
        console.error('[blog-meta] Bild hochladen fehlgeschlagen:', e);
        this.error = this._errorText(e?.message, 'BLOG_META_UPLOAD_FAILED');
      } finally {
        this.uploading = false;
      }
    },

    async save() {
      if (!this.pageId || this.saving || this.loading) return;
      const pageId = this.pageId;
      this.saving = true;
      this.error = '';
      try {
        const res = await fetch(`/blog-meta/pages/${pageId}`, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(this.draft),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error_code || 'BLOG_META_SAVE_FAILED');
        // Der Sync-Status zählt den Stempel der Blog-Daten mit (push-needed).
        window.__blogCard?.loadLinks?.();
        window.__hubspotCard?.loadLinks?.();
        if (this.pageId === pageId) this.visible = false;
      } catch (e) {
        console.error('[blog-meta] Speichern fehlgeschlagen:', e);
        this.error = this._errorText(e?.message, 'BLOG_META_SAVE_FAILED');
      } finally {
        this.saving = false;
      }
    },

    _errorText(code, fallback) {
      const app = window.__app;
      for (const c of [code, fallback]) {
        if (!c) continue;
        const k = `blogMeta.error.${c}`;
        const txt = app?.t(k);
        if (txt && txt !== k) return txt;
      }
      return String(code || fallback || '');
    },
  };
}

export function registerBlogMetaDialog() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('blogMetaDialog', blogMetaDialogData);
}
