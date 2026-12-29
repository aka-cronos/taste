import { FTS_SEPARATORS } from '@/lib/items/fts-separators'

/**
 * What FTS5 takes as a word, and when it takes two as the same: how the
 * tokenizer of `items_fts`, `unicode61 remove_diacritics 2`, splits and folds
 * text. Its tables are older than the Unicode of JavaScript, so `\p{L}`,
 * `toLowerCase` and `normalize` alone do not agree with it. The test compares
 * every character with SQLite.
 */

/** Where FTS5 ignores case. It tells apart the case of newer letters. */
const CASED =
  /[A-\u0376\u0386-\u0526\u0531-\u0556\u10a0-\u10cd\u1e00-\u2183\u2c00-\u2c2e\u2c60-\u2cf2\ua640-\ua696\ua722-\ua792\ua7a0-\ua7aa\uff21-\uff3a\u{10400}-\u{10427}]/u

/** The marks FTS5 skips inside a word. None of them starts one. */
const SKIPPED_MARK =
  /[\u0300-\u0304\u0306-\u030c\u030f\u0311\u031b\u0323-\u0328\u032d\u032e\u0330\u0331]/u

const SEPARATORS = FTS_SEPARATORS.replace(/[\da-f]+/gu, '\\u{$&}').replace(
  /\s+/gu,
  '',
)
const WORD = new RegExp(
  `(?!${SKIPPED_MARK.source})[^${SEPARATORS}][^${SEPARATORS}]*`,
  'gu',
)

/** It takes accents only off the letters of the English alphabet. */
const ACCENTED = /^[a-z]\p{M}+$/u

const EXCEPTIONS = new Map([
  ['µ', 'μ'],
  ['ſ', 's'],
  ['ẛ', 's'],
  ['Ǡ', 'ǡ'],
  ['ǡ', 'ǡ'],
  ['ς', 'σ'],
  ['ϐ', 'β'],
  ['ϑ', 'θ'],
  ['ϕ', 'φ'],
  ['ϖ', 'π'],
  ['ϰ', 'κ'],
  ['ϱ', 'ρ'],
  ['ϵ', 'ε'],
  ['\u1fbe', 'ι'],
])

function foldCharacter(character: string) {
  const exception = EXCEPTIONS.get(character)
  if (exception) {
    return exception
  }
  if (SKIPPED_MARK.test(character)) {
    return ''
  }
  const lower = CASED.test(character) ? character.toLowerCase() : character
  const decomposed = lower.normalize('NFD')
  return ACCENTED.test(decomposed) ? decomposed.charAt(0) : lower
}

/** The words of a text, each of them exactly one term to FTS5. */
export function ftsWords(text: string): string[] {
  return text.match(WORD) ?? []
}

/** Two words with the same result are the same word to FTS5. */
export function foldForFts(word: string) {
  // By character: `toLowerCase` on a whole word changes a final sigma.
  return Array.from(word, foldCharacter).join('')
}
