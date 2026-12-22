'use strict';
// Finetune-Export, Block Songs: Fragen und Antworten richten sich nach songs.art. Ein
// Album ist kein «Lied», eine reine Interpreten-Erwähnung (titel = Interpret) bekommt
// keine Frage «Von wem ist «Radiohead»?» mit der Antwort «Radiohead».
const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('finetune-songs-art');

require('../../db/migrations');
const { db } = require('../../db/connection');
const { seedBook } = require('./_helpers/seed');
const { saveSongsToDb } = require('../../db/songs');
const { buildSongSamples } = require('../../routes/jobs/finetune-export/samples/author-chat/songs');

const USER = 'autor@x.ch';

function samplesFor(songs) {
  const bookId = seedBook(db, { owner: USER });
  saveSongsToDb(bookId, songs, USER);
  const qa = [];
  buildSongSamples({
    langIsEn: false, bookIdInt: bookId, userEmail: USER,
    pushQA: (key, q, a) => qa.push({ key, q, a }),
    pickVariants: (_k, arr) => arr.map((_, i) => i),
    PARAPHRASES: 4,
  });
  return qa;
}

test('Interpret-Eintrag: keine Interpret-Frage, Fragen nach der Band statt nach einem Lied', () => {
  const qa = samplesFor([{ titel: 'Radiohead', interpret: 'Radiohead', art: 'interpret' }]);
  assert.ok(!qa.some(x => x.key.startsWith('authorChat|songArtist|')));
  assert.ok(!qa.some(x => /Song|Lied/.test(x.q)), qa.map(x => x.q).join(' / '));
  assert.ok(qa.some(x => x.q === 'Wer ist Radiohead?'));
  assert.match(qa.find(x => x.key.startsWith('authorChat|song|')).a, /^Radiohead \(Band\/Interpret\)\./);
});

test('Album: als Album gefragt und beantwortet, Interpret-Frage bleibt', () => {
  const qa = samplesFor([{ titel: 'Meddle', interpret: 'Pink Floyd', art: 'album' }]);
  assert.ok(qa.some(x => x.q === 'Was ist das Album «Meddle»?'));
  assert.match(qa.find(x => x.key.startsWith('authorChat|song|')).a, /^«Meddle» ist ein Album von Pink Floyd\./);
  assert.ok(qa.some(x => x.key.startsWith('authorChat|songArtist|')));
});
