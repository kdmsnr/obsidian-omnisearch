import { describe, expect, it } from 'vitest'
import { SearchEngine } from '../search/search-engine'
import { Query } from '../search/query'
import type { ChsSegmenter, IndexedDocument } from '../globals'
import type OmnisearchPlugin from '../main'

function makeDocument(path: string, content: string): IndexedDocument {
  const filename = path.split('/').pop() ?? path
  return {
    path,
    basename: filename.replace(/\.[^.]+$/, ''),
    displayTitle: '',
    mtime: 0,
    content,
    aliases: '',
    tags: [],
    unmarkedTags: [],
    headings1: '',
    headings2: '',
    headings3: '',
  }
}

async function setup(
  documents: IndexedDocument[],
  chsSegmenter?: ChsSegmenter
): Promise<SearchEngine> {
  const plugin = {
    settings: {
      fuzziness: '1',
      recencyBoost: '0',
      hideExcluded: false,
      downrankedFoldersFilters: [],
      weightCustomProperties: [],
      displayTitle: '',
      ignoreDiacritics: true,
      ignoreArabicDiacritics: false,
      splitCamelCase: false,
      tokenizeUrls: false,
    },
    app: {
      metadataCache: { getCache: () => null },
      vault: { getAbstractFileByPath: () => ({}) },
    },
    documentsRepository: {
      getDocument: async (path: string) => documents.find(d => d.path === path),
    },
    getChsSegmenter: () => chsSegmenter,
  } as unknown as OmnisearchPlugin
  const searchEngine = new SearchEngine(plugin)
  await searchEngine.addFromPaths(documents.map(d => d.path))
  return searchEngine
}

describe('SearchEngine', () => {
  describe('search', () => {
    const search = (engine: SearchEngine, text: string) =>
      engine.search(
        new Query(text, {
          ignoreDiacritics: true,
          ignoreArabicDiacritics: false,
        }),
        { prefixLength: 1 }
      )

    it('finds a Japanese word inside prose, including kana-only text', async () => {
      const engine = await setup([
        makeDocument('a.md', 'おいしいショートケーキだよ！'),
        makeDocument('b.md', '新作のショートケーキの写真'),
        makeDocument('c.md', '苺ショートケーキを食べた'),
        makeDocument('d.md', '今日はショートケーキを買った。'),
        makeDocument('e.md', '今日はチーズケーキを買った。'),
      ])

      const results = await search(engine, 'ショートケーキ')
      expect(results.map(r => r.id).sort()).toEqual([
        'a.md',
        'b.md',
        'c.md',
        'd.md',
      ])
    })

    it('segments Japanese queries and keeps the other search terms required', async () => {
      const engine = await setup([
        makeDocument('a.md', 'menu 今日は苺のショートケーキを食べた'),
        makeDocument('b.md', '今日は苺のショートケーキを食べた'),
        makeDocument('c.md', 'menu 今日は苺のタルトを食べた'),
      ])

      const results = await search(engine, 'menu 苺のショートケーキ')
      expect(results.map(r => r.id)).toEqual(['a.md'])
    })

    it('keeps quoted Japanese phrases contiguous', async () => {
      const engine = await setup([
        makeDocument('a.md', '今日は苺のショートケーキを食べた'),
        makeDocument('b.md', '苺のタルトとショートケーキ'),
      ])

      const results = await search(engine, '"苺のショートケーキ"')
      expect(results.map(r => r.id)).toEqual(['a.md'])
    })

    it('finds kanji-only words and keeps the original token searchable', async () => {
      const engine = await setup([makeDocument('a.md', '東京大学図書館')])

      for (const term of ['図書館', '東京大学図書館']) {
        const results = await search(engine, term)
        expect(results[0]?.terms ?? [], term).toContain(term)
      }
    })

    it('keeps Japanese and Chinese word boundaries independent', async () => {
      const engine = await setup([makeDocument('a.md', '東京大学図書館')], {
        cut(word) {
          if (word === '東京大学図書館') return ['東京大学', '図書', '館']
          if (word === '図書館') return ['図書', '館']
          return [word]
        },
      })

      // Japanese supplies 大学 and 図書館. Only Chs Patch supplies 東京大学.
      for (const term of ['大学', '図書館', '東京大学']) {
        const results = await search(engine, term)
        expect(results[0]?.terms ?? [], term).toContain(term)
      }
    })

    it('should filter by extension regardless of its case', async () => {
      // Arrange
      const searchEngine = await setup([
        makeDocument('Photos/IMG_0001.JPG', 'receipt'),
        makeDocument('receipt.md', 'receipt'),
      ])
      const query = new Query('receipt .jpg', {
        ignoreDiacritics: true,
        ignoreArabicDiacritics: false,
      })
      // Act
      const results = await searchEngine.search(query, { prefixLength: 1 })
      // Assert
      expect(results.map(r => r.id)).toEqual(['Photos/IMG_0001.JPG'])
    })
  })
})
