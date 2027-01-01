// Toast unten rechts (partials/job-toast.html): Ergebnis eines Jobs oder einer
// Aktion. Root-Methoden, State in Alpine.store('jobs'). Spread in app-jobs-core.js.

export const jobToastMethods = {
  // `action`: optionaler Knopf `{ label, run }` (z.B. «Rückgängig»); ein Klick
  // schliesst den Toast, mit Knopf steht er länger.
  _showJobToast({ message, severity, jobType, bookId, action = null }) {
    if (this.$store.jobs._jobToastTimer) { clearTimeout(this.$store.jobs._jobToastTimer); this.$store.jobs._jobToastTimer = null; }
    this.$store.jobs.jobToast = { message, severity, jobType, bookId, action };
    const ttl = severity === 'ok' && !action ? 4500 : 9000;
    this.$store.jobs._jobToastTimer = setTimeout(() => {
      this.$store.jobs.jobToast = null;
      this.$store.jobs._jobToastTimer = null;
    }, ttl);
  },

  _runJobToastAction() {
    const action = this.$store.jobs.jobToast?.action;
    this._dismissJobToast();
    return action?.run();
  },

  _dismissJobToast() {
    if (this.$store.jobs._jobToastTimer) { clearTimeout(this.$store.jobs._jobToastTimer); this.$store.jobs._jobToastTimer = null; }
    this.$store.jobs.jobToast = null;
  },
};
