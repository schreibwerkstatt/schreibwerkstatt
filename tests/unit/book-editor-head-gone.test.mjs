// Titel-Kopf im Bucheditor: die offene Eingabe eines gelöschten Abschnitts darf
// nicht für immer als ungespeichert gelten; bei jedem anderen Fehler bleibt sie.
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis;
window.dispatchEvent = () => true;
window.__app = { t: (k) => k, setStatus() {} };
globalThis.document = { activeElement: null, createElement: () => ({}) };
let status = 404;
globalThis.fetch = async () => new Response(JSON.stringify({ error_code: 'X' }), { status, headers: { 'content-type': 'application/json' } });
const { bookEditorHeadMethods } = await import('../../public/js/cards/book-editor/head.js');

for (const [code, pending] of [[404, false], [500, true]]) {
  test(`Speichern scheitert mit ${code}: offen bleibt sie ${pending ? 'weiter' : 'nicht'}`, async () => {
    status = code;
    const c = { ...bookEditorHeadMethods, heads: {}, headInputs: { '5|titel': 'Neu' }, _headKept: { 1: { '5|titel': 'Neu' } }, _canEdit: () => true };
    await c.headSave({ pageId: 5 }, 'titel', { value: 'Neu' });
    assert.equal(c._headPending(), pending);
  });
}
