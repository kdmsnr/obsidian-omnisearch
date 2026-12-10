import { describe, expect, it, vi } from 'vitest'
import { SearchEngine } from '../search/search-engine'
import { Query } from '../search/query'
import { TextProcessor } from '../tools/text-processing'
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

function makePlugin(documents: IndexedDocument[], chsSegmenter?: ChsSegmenter) {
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
    embedsRepository: { getEmbeds: () => [], loadFromCache: async () => {} },
    getChsSegmenter: () => chsSegmenter,
  } as unknown as OmnisearchPlugin
  return { ...plugin, textProcessor: new TextProcessor(plugin) } as OmnisearchPlugin
}

async function setup(
  documents: IndexedDocument[],
  chsSegmenter?: ChsSegmenter
): Promise<SearchEngine> {
  const searchEngine = new SearchEngine(makePlugin(documents, chsSegmenter))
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

    it('requires contiguous text within each Japanese search term', async () => {
      const engine = await setup([
        makeDocument('a.md', '東京大学図書館'),
        makeDocument('b.md', '東京工業大学'),
        makeDocument('c.md', '大学で学び、東京で働く'),
        makeDocument('d.md', '東京駅'),
      ])

      expect((await search(engine, '東京大学')).map(r => r.id)).toEqual(['a.md'])
      for (const text of ['東京 大学', '東京　大学', '大学 東京']) {
        expect((await search(engine, text)).map(r => r.id).sort()).toEqual([
          'a.md',
          'b.md',
          'c.md',
        ])
      }
    })

    it('finds substrings inside words and across word boundaries', async () => {
      const engine = await setup([
        makeDocument('a.md', 'いちごのショートケーキ'),
        makeDocument('b.md', '情報処理学会'),
        makeDocument('c.md', 'ケーキを食べた'),
      ])

      expect((await search(engine, 'ケーキ')).map(r => r.id).sort()).toEqual([
        'a.md',
        'c.md',
      ])
      expect((await search(engine, '処理学会')).map(r => r.id)).toEqual(['b.md'])
    })

    it('matches before the result limit and highlights the entire literal', async () => {
      const engine = await setup([
        ...Array.from({ length: 60 }, (_, i) =>
          makeDocument(i + '.md', '東京工業大学')
        ),
        makeDocument('match.md', '東京工業大学と東京大学図書館'),
      ])
      const query = new Query('東京大学', {
        ignoreDiacritics: true,
        ignoreArabicDiacritics: false,
      })
      const notes = await engine.getSuggestions(query)
      expect(notes.map(n => n.path)).toEqual(['match.md'])
      expect(notes[0].matches).toEqual([{ match: '東京大学', offset: 7 }])
      expect(
        await engine.getSuggestions(query, { singleFilePath: '0.md' })
      ).toEqual([])
    })

    it('preserves English prefixes and filters for substring-only matches', async () => {
      const engine = await setup([
        makeDocument('food/a.md', 'menu ショートケーキ'),
        makeDocument('food/b.md', 'ショートケーキ'),
        makeDocument('food/c.md', 'menu ショートケーキ 売切'),
        makeDocument('food/d.txt', 'menu ショートケーキ'),
        makeDocument('other/e.md', 'menu ショートケーキ'),
      ])
      const results = await search(engine, 'men ケーキ path:food .md -売切')
      expect(results.map(r => r.id)).toEqual(['food/a.md'])
    })

    it('searches file names and aliases without joining unrelated fields', async () => {
      const alias = makeDocument('alias.md', '大学')
      alias.aliases = 'いちごのショートケーキ'
      const engine = await setup([
        alias,
        makeDocument('手作りショートケーキ.md', ''),
        makeDocument('東京.md', '大学'),
      ])
      expect((await search(engine, 'ケーキ')).map(r => r.id).sort()).toEqual([
        'alias.md',
        '手作りショートケーキ.md',
      ])
      expect(await search(engine, '東京大学')).toEqual([])
    })

    it('restores substring search from cache and updates changed or deleted notes', async () => {
      const docs = [
        makeDocument('a.md', 'ショートケーキ'),
        makeDocument('b.md', '東京工業大学'),
      ]
      const first = await setup(docs)
      const cache = structuredClone({
        data: first.getSerializedMiniSearch(),
        paths: first.getSerializedIndexedDocuments(),
      })
      const plugin = makePlugin(docs)
      const getDocument = vi.spyOn(plugin.documentsRepository, 'getDocument')
      const restored = new SearchEngine({
        ...plugin,
        database: { getMinisearchCache: async () => cache },
      } as unknown as OmnisearchPlugin)
      expect(await restored.loadCache()).toBe(true)
      expect((await search(restored, 'ケーキ')).map(r => r.id)).toEqual(['a.md'])
      expect(getDocument).not.toHaveBeenCalledWith('b.md')

      docs[0].content = '情報処理学会'
      docs[0].mtime++
      expect(restored.getDocumentsToReindex(docs).toAdd).toEqual([docs[0]])
      await restored.addFromPaths(['a.md'])
      expect(await search(restored, 'ケーキ')).toEqual([])
      expect((await search(restored, '処理学会')).map(r => r.id)).toEqual(['a.md'])
      restored.removeFromPaths(['a.md'])
      expect(await search(restored, '処理学会')).toEqual([])
    })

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
