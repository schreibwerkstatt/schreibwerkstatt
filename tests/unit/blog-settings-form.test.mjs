// Formular «Blog-Verbindung» (public/js/book/book-settings/blog.js): wann ein
// neues Passwort noetig ist.
import { test } from 'node:test';
import { strict as assert } from 'node:assert';

const { blogMethods } = await import('../../public/js/book/book-settings/blog.js');

function form(connection, fields) {
  return { ...blogMethods, blogConnection: connection, blogForm: { defaultStatus: 'draft', ...fields } };
}

test('Formular: geaenderte URL oder Benutzer verlangt ein neues Passwort', () => {
  const conn = { baseUrl: 'https://a.test', username: 'u' };
  assert.equal(form(conn, { baseUrl: 'https://a.test/', username: 'u', password: '' }).blogFormReady(), true,
    'gleiches Ziel (Schraegstrich egal): gespeichertes Passwort genuegt');
  const moved = form(conn, { baseUrl: 'https://b.test', username: 'u', password: '' });
  assert.equal(moved.blogPasswordRequired(), true);
  assert.equal(moved.blogFormReady(), false);
  moved.blogForm.password = 'neu';
  assert.equal(moved.blogFormReady(), true);
  assert.equal(form(conn, { baseUrl: 'https://a.test', username: 'v', password: '' }).blogFormReady(), false);
  assert.equal(form(null, { baseUrl: 'https://a.test', username: 'u', password: '' }).blogFormReady(), false);
});
