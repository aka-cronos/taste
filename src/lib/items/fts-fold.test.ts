import { expect, it } from 'vitest'
import { foldForFts, ftsWords } from '@/lib/items/fts-fold'
import { createTestD1 } from '@/test/d1'

const CHARACTERS = 0x11_00_00

it.each([
  ['alone', (character: string) => character],
  ['inside a word', (character: string) => `q${character}q`],
])(
  'reads every character %s like the tokenizer of items_fts',
  (_, textOf) => {
    const { sqlite } = createTestD1()
    const texts = Array.from({ length: CHARACTERS }, (_character, code) =>
      textOf(String.fromCodePoint(code)),
    )
    sqlite.exec(
      "CREATE VIRTUAL TABLE temp.terms USING fts5vocab (main, items_fts, 'instance')",
    )
    sqlite
      .prepare(
        'INSERT INTO items_fts (rowid, title) SELECT key + 1, value FROM json_each(?)',
      )
      .run(JSON.stringify(texts))
    const terms: string[][] = texts.map(() => [])
    for (const { doc, term } of sqlite
      .prepare('SELECT doc, term FROM temp.terms ORDER BY doc, offset')
      .iterate()) {
      terms[Number(doc) - 1]?.push(String(term))
    }

    // One term for each word, and the same one.
    const wrong = texts.flatMap((text, code) => {
      const expected = terms[code] ?? []
      const folded = ftsWords(text).map(foldForFts)
      return folded.join(' ') === expected.join(' ')
        ? []
        : [{ code: code.toString(16), expected, folded }]
    })
    expect(terms.flat().length).toBeGreaterThan(1_000_000)
    expect(wrong).toEqual([])
  },
  60_000,
)
