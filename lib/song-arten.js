'use strict';
// Art eines Musik-Eintrags (songs.art, CHECK in Mig 400). Reine Konstante ohne
// DB-Abhängigkeit, damit auch der Prompt-Test sie laden kann. Das Extraktions-Schema
// (public/js/prompts/komplett/schemas.js#_songArt) führt dieselben Werte — gegated in
// tests/unit/songs-prompt.test.mjs. NULL (Bestand vor Mig 400) gilt als 'song'.
const SONG_ARTEN = ['song', 'album', 'interpret'];

module.exports = { SONG_ARTEN };
