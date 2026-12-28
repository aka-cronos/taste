import { expect, it } from 'vitest'
import { foldForFts } from '@/lib/items/fts-fold'
import { createTestD1 } from '@/test/d1'

const WORD_CHARACTER = /[\p{L}\p{N}\p{M}]/u

it('folds every letter, number and mark like the tokenizer of items_fts', () => {
  const { sqlite } = createTestD1()
  const words: string[] = []
  for (let code = 0; code <= 0x10_ff_ff; code += 1) {
    const character = String.fromCodePoint(code)
    if (WORD_CHARACTER.test(character)) {
      words.push(`q${character}q`)
    }
  }
  sqlite.exec(
    "CREATE VIRTUAL TABLE temp.terms USING fts5vocab (main, items_fts, 'instance')",
  )
  sqlite
    .prepare(
      'INSERT INTO items_fts (rowid, title) SELECT key + 1, value FROM json_each(?)',
    )
    .run(JSON.stringify(words))
  const terms = new Map<number, string[]>()
  for (const { doc, term } of sqlite
    .prepare('SELECT doc, term FROM temp.terms ORDER BY doc, offset')
    .all()) {
    const row = Number(doc)
    terms.set(row, [...(terms.get(row) ?? []), String(term)])
  }

  const wrong = words.flatMap((word, index) => {
    const [term, ...rest] = terms.get(index + 1) ?? []
    // Where the tokenizer splits a word, the word stays as it is.
    const expected = rest.length ? word : term
    const folded = foldForFts(word)
    return folded === expected ? [] : [{ expected, folded, word }]
  })
  expect(words.length).toBeGreaterThan(100_000)
  expect(wrong).toEqual([])
})
