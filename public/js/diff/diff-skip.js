// Aufklappbare Lücke im Side-by-Side-Diff (page-revision-diff.js#renderSideBySide
// mit `expandSkips`): der Knopf `[data-diff-skip]` blendet die ausgelassenen
// unveränderten Blöcke `[data-diff-skip-cell]` ein bzw. wieder aus.
// Delegation am Diff-Container, weil der Diff als x-html-String kommt.
// Konsumenten: Revisions-Viewer (cards/page-revisions/viewer.js) und
// Fassungsvergleich (cards/snapshots-compare.js).

export function toggleDiffSkip(event) {
  const btn = event?.target?.closest?.('[data-diff-skip]');
  const root = event?.currentTarget;
  if (!btn || !root?.contains?.(btn)) return false;
  const open = btn.getAttribute('aria-expanded') !== 'true';
  const k = btn.getAttribute('data-diff-skip');
  for (const cell of root.querySelectorAll(`[data-diff-skip-cell="${CSS.escape(k)}"]`)) cell.hidden = !open;
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  return true;
}
