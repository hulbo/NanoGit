import { describe, expect, it } from 'vitest'
import { ancestors, buildTree, changedDirs, flatten, minimalChange } from './tree'

const files = [
  'README.md',
  'apps/link/src/main/java/kr/example/link/LinkApplication.java',
  'apps/link/src/main/java/kr/example/link/mig/MigService.java',
  'apps/link/src/main/resources/application.yml',
  'apps/link/build.gradle',
  'Apps.txt',
  'docs/guide.md',
  'docs/Api.md',
]

const show = (expanded: string[]) => flatten(buildTree(files), new Set(expanded)).map((r) => `${'  '.repeat(r.depth)}${r.dir ? (r.open ? 'v ' : '> ') : ''}${r.name}`)

describe('탐색 트리', () => {
  it('폴더 먼저, 이름순(대소문자 무시)', () => {
    expect(show([])).toEqual(['> apps/link', '> docs', 'Apps.txt', 'README.md'])
  })
  it('파일 없이 폴더 하나만 든 폴더는 한 줄로 합친다', () => {
    expect(show(['apps/link', 'apps/link/src/main'])).toEqual([
      'v apps/link',
      '  v src/main',
      '    > java/kr/example/link',
      '    > resources',
      '  build.gradle',
      '> docs',
      'Apps.txt',
      'README.md',
    ])
    // 합친 줄은 맨 아래 폴더 경로로 펼친다
    const rows = flatten(buildTree(files), new Set(['apps/link', 'apps/link/src/main', 'apps/link/src/main/java/kr/example/link']))
    expect(rows.find((r) => r.name === 'java/kr/example/link')!.path).toBe('apps/link/src/main/java/kr/example/link')
    expect(rows.filter((r) => !r.dir).map((r) => r.path)).toContain('apps/link/build.gradle')
  })
  it('파일이 보이게 펼칠 폴더, 바뀐 파일을 담은 폴더', () => {
    expect(ancestors('a/b/c.txt')).toEqual(['a', 'a/b'])
    expect(ancestors('c.txt')).toEqual([])
    const rows = flatten(buildTree(files), new Set(ancestors('apps/link/src/main/java/kr/example/link/mig/MigService.java')))
    expect(rows.some((r) => r.path === 'apps/link/src/main/java/kr/example/link/mig/MigService.java')).toBe(true)
    expect([...changedDirs(['docs/a.md', 'x/y/z.ts'])].sort()).toEqual(['docs', 'x', 'x/y'])
  })
})

describe('디스크에서 다시 읽을 때 바꿀 범위', () => {
  it('앞뒤로 같은 부분은 그대로 둔다', () => {
    expect(minimalChange('abcXYZdef', 'abc12def')).toEqual({ from: 3, to: 6, insert: '12' })
    expect(minimalChange('abc', 'abc')).toBeNull()
    expect(minimalChange('', 'new')).toEqual({ from: 0, to: 0, insert: 'new' })
    expect(minimalChange('aaa', 'aa')).toEqual({ from: 2, to: 3, insert: '' })
    const a = 'line1\nline2\nline3\n'
    const b = 'line1\nline2 changed\nline3\n'
    const c = minimalChange(a, b)!
    expect(a.slice(0, c.from) + c.insert + a.slice(c.to)).toBe(b)
  })
})
