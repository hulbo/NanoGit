import { describe, expect, it } from 'vitest'
import { findHits, firstFrom, hitIndex } from './find'
import { grepRegex } from './grep'

const re = (text: string, o: { caseSensitive?: boolean; wholeWord?: boolean; regex?: boolean } = {}) =>
  grepRegex({ text, caseSensitive: false, wholeWord: false, regex: false, mask: '', ...o })!

const lines = ['const a = await aplyBasicInfoByCfmyEdu.submit()', 'if (isCfmyEdu) {', '  // cfmyedu', '', 'aplyBasicInfoByCfmyEdu aplyBasicInfoByCfmyEdu']
const at = (r: number) => lines[r]

describe('보기 안에서 찾기', () => {
  it('화면에 그리지 않은 줄까지 모든 줄에서 찾는다 (줄 순서, 같은 줄은 앞부터)', () => {
    const { hits, truncated } = findHits(lines.length, at, re('aplyBasicInfoByCfmyEdu'))
    expect(truncated).toBe(false)
    expect(hits).toEqual([
      { row: 0, side: 0, start: 16, end: 38 },
      { row: 4, side: 0, start: 0, end: 22 },
      { row: 4, side: 0, start: 23, end: 45 },
    ])
  })
  it('대소문자·단어·정규식', () => {
    expect(findHits(lines.length, at, re('cfmyedu')).hits.map((h) => h.row)).toEqual([0, 1, 2, 4, 4])
    expect(findHits(lines.length, at, re('CfmyEdu', { caseSensitive: true })).hits.map((h) => h.row)).toEqual([0, 1, 4, 4])
    expect(findHits(lines.length, at, re('cfmyedu', { wholeWord: true })).hits.map((h) => h.row)).toEqual([2])
    expect(findHits(lines.length, at, re('is\\w+', { regex: true })).hits).toEqual([{ row: 1, side: 0, start: 4, end: 13 }])
  })
  it('빈 맞음(^)에서 멈추지 않고, 너무 많으면 자른다', () => {
    expect(findHits(lines.length, at, re('^', { regex: true })).hits).toEqual([])
    const many = findHits(1, () => 'aaaa', re('a'), 1, 3)
    expect(many.hits.length).toBe(3)
    expect(many.truncated).toBe(true)
    // g 없는 정규식도 받는다
    expect(findHits(1, () => 'xax', /a/).hits).toEqual([{ row: 0, side: 0, start: 1, end: 2 }])
  })
  it('나란히 diff는 왼쪽·오른쪽을 따로 찾는다', () => {
    const rows = [
      ['old name', 'new name'],
      [null, 'name only right'],
    ]
    const { hits } = findHits(rows.length, (r, s) => rows[r][s], re('name'), 2)
    expect(hits.map((h) => [h.row, h.side])).toEqual([
      [0, 0],
      [0, 1],
      [1, 1],
    ])
    const idx = hitIndex(hits)
    expect(idx.get(0 * 2 + 1)).toEqual([1])
    expect(idx.get(1 * 2 + 0)).toBeUndefined()
  })
  it('검색을 시작할 결과: 화면 맨 위 줄부터, 뒤에 없으면 처음으로', () => {
    const hits = [0, 3, 3, 9].map((row) => ({ row, side: 0, start: 0, end: 1 }))
    expect(firstFrom(hits, 0)).toBe(0)
    expect(firstFrom(hits, 2)).toBe(1)
    expect(firstFrom(hits, 4)).toBe(3)
    expect(firstFrom(hits, 10)).toBe(0)
    expect(firstFrom([], 5)).toBe(0)
  })
})
