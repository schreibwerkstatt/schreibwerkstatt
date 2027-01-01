// Zeichenklassen der Textsuche. Pur, ohne Imports.

export const QUOTE_CHARS = '«»„“”‟"‹›‚‘’\'‛ʼ´`′″';
export const DASH_CHARS = '‐-―−⸺⸻﹘﹣－';
// Schreiben Editor und Import in Wörter (weiches Trennzeichen, Zero-Width-Zeichen, BOM);
// kein Modell und kein Mensch tippt sie.
export const INVISIBLE_CHARS = '­​‌‍⁠﻿';

/** Ein Buchstabe oder eine Ziffer. */
export const WORD_CHAR = /[\p{L}\p{N}]/u;
export const WORDS = /[\p{L}\p{N}]+/gu;
