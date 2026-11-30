import { describe, expect, it } from 'vitest'

import { webSearchResultKey } from './web-search.ts'

describe('webSearchResultKey (plan 102, finding B)', () => {
  it('reads one page the same way whatever the scheme, www, fragment or final slash', () => {
    const key = 'example.ru/prices?city=msk'
    for (const address of [
      'https://example.ru/prices?city=msk',
      'http://www.example.ru/prices/?city=msk',
      'https://WWW.Example.RU./prices?city=msk#top',
      '  https://example.ru/prices/?city=msk  ',
    ])
      expect(webSearchResultKey(address)).toBe(key)
    expect(webSearchResultKey('https://example.ru/')).toBe('example.ru')
    expect(webSearchResultKey('https://example.ru')).toBe('example.ru')
  })

  it('keeps the path, the query and the port apart', () => {
    expect(webSearchResultKey('https://example.ru/a')).not.toBe(
      webSearchResultKey('https://example.ru/b'),
    )
    expect(webSearchResultKey('https://example.ru/a?x=1')).not.toBe(
      webSearchResultKey('https://example.ru/a'),
    )
    expect(webSearchResultKey('https://example.ru:8443/a')).toBe('example.ru:8443/a')
  })

  it('takes http(s) addresses only', () => {
    expect(webSearchResultKey('ftp://example.ru/a')).toBeNull()
    expect(webSearchResultKey('mailto:a@example.ru')).toBeNull()
    expect(webSearchResultKey('not an address')).toBeNull()
  })
})
