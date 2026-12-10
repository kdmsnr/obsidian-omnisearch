import type { QueryCombination } from 'minisearch'
import {
  BRACKETS_AND_SPACE,
  chsRegex,
  type IndexedDocument,
  SPACE_OR_PUNCTUATION,
} from '../globals'
import {
  logVerbose,
  removeBase64Images,
  removeDiacritics,
  splitCamelCase,
  splitHyphens,
} from '../tools/utils'
import type OmnisearchPlugin from '../main'

// eslint-disable-next-line @typescript-eslint/no-require-imports -- that's how you're supposed to import this package
const markdownLinkExtractor = require('markdown-link-extractor') as (value: string) => string[]

const japaneseSegmenter =
  typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter('ja', { granularity: 'word' })
    : undefined

export const tokenizerVersion = japaneseSegmenter ? 'ja-substring-v1' : 'substring-v1'

export const japaneseScript = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u

export class Tokenizer {
  constructor(private plugin: OmnisearchPlugin) {}

  // Cache just the lines that can match a Japanese term. Separators prevent
  // matches across fields or lines, even after dropping unrelated lines.
  public japaneseText(doc: IndexedDocument): string {
    const text = [
      doc.path,
      doc.aliases,
      doc.displayTitle,
      doc.headings1,
      doc.headings2,
      doc.headings3,
      ...doc.tags,
      ...removeBase64Images(doc.content).split('\n'),
    ]
      .filter(line => japaneseScript.test(line))
      .join('\n')
    const { ignoreDiacritics, ignoreArabicDiacritics } = this.plugin.settings
    return (ignoreDiacritics
      ? removeDiacritics(text, ignoreArabicDiacritics)
      : text
    ).toLowerCase()
  }

  /**
   * Tokenization for indexing will possibly return more tokens than the original text.
   * This is because we combine different methods of tokenization to get the best results.
   * @param text
   * @returns
   */
  public tokenizeForIndexing(text: string): string[] {
    try {
      text = removeBase64Images(text)
      const words = this.tokenizeWords(text)
      let urls: string[] = []
      if (this.plugin.settings.tokenizeUrls) {
        try {
          urls = markdownLinkExtractor(text)
        } catch (e) {
          logVerbose('Error extracting urls', e)
        }
      }

      let tokens = this.tokenizeTokens(text, { skipChs: true })
      tokens = [...tokens.flatMap(token => [
        token,
        ...splitHyphens(token),
        ...this.splitJapanese(token),
        ...(this.plugin.settings.splitCamelCase ? splitCamelCase(token) : []),
      ]), ...words]

      // Add urls
      if (urls.length) {
        tokens = [...tokens, ...urls]
      }

      // Remove duplicates
      // tokens = [...new Set(tokens)]

      // Remove empty tokens
      tokens = tokens.filter(Boolean)

      return tokens
    } catch (e) {
      console.error('Error tokenizing text, skipping document', e)
      return []
    }
  }

  /**
   * Search tokenization will use the same tokenization methods as indexing,
   * but will combine each group with "OR" operators
   * @param text
   * @returns
   */
  public tokenizeForSearch(text: string): QueryCombination {
    // Extract urls and remove them from the query
    const urls: string[] = markdownLinkExtractor(text)
    text = urls.reduce((acc, url) => acc.replace(url, ''), text)

    const original = this.tokenizeTokens(text, { skipChs: true }).filter(Boolean)
    const tokens = [...this.tokenizeChsWord(original), ...urls].filter(Boolean)

    // Keep every term in the alternative AND query, including URLs and code.
    const segmented = original
      .flatMap(token => {
        const parts = this.splitJapanese(token)
        return parts.length ? parts : [token]
      })
      .concat(urls)

    // Chs Patch can split a term that is a single word in Japanese.
    const hasAlternative =
      japaneseSegmenter &&
      (segmented.length !== tokens.length ||
        segmented.some((term, i) => term !== tokens[i]))

    return {
      combineWith: 'OR',
      queries: [
        { combineWith: 'AND', queries: tokens },
        ...(hasAlternative
          ? [{ combineWith: 'AND' as const, queries: segmented }]
          : []),
        {
          combineWith: 'AND',
          queries: this.tokenizeWords(text).filter(Boolean),
        },
        { combineWith: 'AND', queries: tokens.flatMap(splitHyphens) },
        ...(this.plugin.settings.splitCamelCase
          ? [{ combineWith: 'AND' as const, queries: tokens.flatMap(splitCamelCase) }]
          : []),
      ],
    }
  }

  // Add word boundaries without discarding the original token or changing
  // the weights of standalone words.
  private splitJapanese(token: string): string[] {
    if (!japaneseSegmenter || token.length < 2 || !japaneseScript.test(token)) {
      return []
    }

    const words: string[] = []
    for (const { segment, isWordLike } of japaneseSegmenter.segment(token)) {
      if (isWordLike) words.push(segment)
    }
    return words.length > 1 ? words : []
  }

  private tokenizeWords(text: string, { skipChs = false } = {}): string[] {
    const tokens = text.split(BRACKETS_AND_SPACE)
    if (skipChs) return tokens
    return this.tokenizeChsWord(tokens)
  }

  private tokenizeTokens(text: string, { skipChs = false } = {}): string[] {
    const tokens = text.split(SPACE_OR_PUNCTUATION)
    if (skipChs) return tokens
    return this.tokenizeChsWord(tokens)
  }

  private tokenizeChsWord(tokens: string[]): string[] {
    const segmenter = this.plugin.getChsSegmenter()
    if (!segmenter) return tokens
    return tokens.flatMap(word =>
      chsRegex.test(word) ? segmenter.cut(word, { search: true }) : [word]
    )
  }
}
