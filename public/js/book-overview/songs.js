// Musik-Tile: Count + Top-Songs nach Häufigkeit (Summe haeufigkeit über alle Kapitel).
// Auswahl über dieselbe Regel wie Figuren-, Orte- und Matrix-Spalten (./ranking.js).
import { rankPreferRecurring } from './ranking.js';

export const songsMethods = {
  overviewSongsCount() { return (this.overviewSongs || []).length; },

  overviewTopSongs() {
    const songs = this.overviewSongs || [];
    const rollup = this._chapterRollup();
    return this._memo('topSongs', [songs, rollup], () => {
      const rows = songs.map(s => {
        const kap = Array.isArray(s.kapitel) ? s.kapitel : [];
        // Nennungen in ausgeschlossenen Kapiteln zählen nicht (wie Orte/Figuren).
        const total = kap.reduce((sum, k) => (rollup.isExcludedRef(k?.chapter_id, k?.name)
          ? sum : sum + (Number(k.haeufigkeit) || 0)), 0);
        return {
          id: s.id,
          titel: s.titel || '',
          interpret: s.art === 'interpret' ? '' : (s.interpret || ''),
          art: s.art || '',
          genre: s.genre || '',
          kontext_typ: s.kontext_typ || '',
          total,
        };
      });
      return rankPreferRecurring(rows, { valueOf: s => s.total });
    });
  },
};
