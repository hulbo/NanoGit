import { insertNewlineAndIndent } from '@codemirror/commands'
import { yamlLanguage as lezerYaml } from '@codemirror/lang-yaml'
import { foldable, indentUnit } from '@codemirror/language'
import { EditorSelection, EditorState } from '@codemirror/state'
import { classHighlighter, highlightTree } from '@lezer/highlight'
import type { Parser } from '@lezer/common'
import { describe, expect, it } from 'vitest'
import { yaml, yamlLanguage } from './cm-yaml'

// application.yml 모양 (값은 지어낸 것). 22줄을 주석으로 바꿔 주석이 두 줄 이어진 상태
const head = `spring:
  application:
    name: sample project
  cache:
    type: hazelcast
  mvc:
    view:
      prefix: /WEB-INF/jsp/
      suffix: .jsp
  thymeleaf:
    cache: false
    check-template: true
    template-resolver-order: 2
  devtools:
    restart:
      enabled: false
  #  h2:
#    console:
#      enabled: true
  datasource:
    #url: jdbc:demo:thin:@10.0.0.1:1000:sample_dev
    #url: jdbc:demo:thin:@10.0.0.2:1000:sample_db
    url: jdbc:demo:thin:@10.0.0.3:1000:sample
    driver-class-name: com.example.jdbc.Driver
    username: sample
    password: sample
`
const doc = head + '  x:\n    y: 1\n'.repeat(40)

/** 줄 번호 → 그 줄에 칠해진 첫 색 이름 */
function firstStyle(parser: Parser, text: string): Record<number, string> {
  const out: Record<number, string> = {}
  highlightTree(parser.parse(text), classHighlighter, (from, _to, cls) => {
    const line = text.slice(0, from).split('\n').length
    out[line] ??= cls
  })
  return out
}

describe('YAML 강조', () => {
  it('lang-yaml은 주석이 두 줄 이어지면 그 뒤 줄을 칠하지 못한다 (바꾼 이유)', () => {
    const s = firstStyle(lezerYaml.parser, doc)
    expect(s[21]).toContain('comment')
    // 고쳐지면 이 시험이 깨진다: 그때 lang-yaml로 돌아가도 된다
    expect(s[22]).toBeUndefined()
    expect(s[23]).toBeUndefined()
  })

  it('주석이 이어져도 주석과 키를 칠한다', () => {
    const s = firstStyle(yamlLanguage.parser, doc)
    for (const n of [17, 18, 19, 21, 22]) expect(s[n], `${n}줄`).toContain('comment')
    for (const n of [20, 23, 24, 25, 26]) expect(s[n], `${n}줄`).toContain('propertyName')
  })

  it('값 안의 #은 주석이 아니고, 공백 뒤 #은 주석', () => {
    const s: string[] = []
    const text = 'a: x#y\nb: x #y\n'
    highlightTree(yamlLanguage.parser.parse(text), classHighlighter, (from, to, cls) => {
      if (cls.includes('comment')) s.push(text.slice(from, to))
    })
    expect(s).toEqual(['#y'])
  })
})

describe('YAML 접기', () => {
  const state = EditorState.create({ doc: head, extensions: [yaml()] })
  const line = (n: number) => state.doc.line(n)

  it('키 아래의 더 깊은 줄까지 (중간의 0칸 주석은 건너뛴다)', () => {
    // devtools: 아래 restart·enabled까지. 뒤의 주석 줄은 넣지 않는다
    expect(foldable(state, line(14).from, line(14).to)).toEqual({ from: line(14).to, to: line(16).to })
    // spring: 은 0칸 주석을 지나 끝까지
    expect(foldable(state, line(1).from, line(1).to)).toEqual({ from: line(1).to, to: line(26).to })
    // datasource: 는 맨 앞 주석 두 줄을 포함해 password까지
    expect(foldable(state, line(20).from, line(20).to)).toEqual({ from: line(20).to, to: line(26).to })
  })

  it('값이 있는 줄·주석 줄은 접지 않는다', () => {
    expect(foldable(state, line(3).from, line(3).to)).toBeNull()
    expect(foldable(state, line(21).from, line(21).to)).toBeNull()
  })

  it('같은 들여쓰기의 "- 항목"도 키에 든다', () => {
    const s = EditorState.create({ doc: 'list:\n- a\n- b\nnext: 1\n', extensions: [yaml()] })
    expect(foldable(s, 0, s.doc.line(1).to)).toEqual({ from: s.doc.line(1).to, to: s.doc.line(3).to })
  })
})

describe('YAML Enter 들여쓰기', () => {
  /** text의 | 자리에서 Enter → 새 줄의 들여쓰기 */
  function enter(text: string): string {
    const pos = text.indexOf('|')
    let state = EditorState.create({
      doc: text.slice(0, pos) + text.slice(pos + 1),
      selection: EditorSelection.cursor(pos),
      extensions: [yaml(), indentUnit.of('  ')],
    })
    insertNewlineAndIndent({ state, dispatch: (tr) => (state = tr.state) })
    const l = state.doc.lineAt(state.selection.main.head)
    return l.text.slice(0, state.selection.main.head - l.from)
  }

  it('키: 뒤는 한 단계 더', () => {
    expect(enter('spring:\n  datasource:|')).toBe('    ')
    expect(enter('a:|')).toBe('  ')
  })
  it('값이 있으면 같은 들여쓰기', () => {
    expect(enter('a:\n  b: 1|')).toBe('  ')
  })
  it('주석 줄 다음은 그 주석에 맞춘다', () => {
    expect(enter('a:\n    #url: x|')).toBe('    ')
  })
  it('블록 글자(|, >-) 뒤는 한 단계 더', () => {
    expect(enter('a:\n  b: |-|')).toBe('    ')
    expect(enter('a: >|')).toBe('  ')
  })
  it('"- name: a" 다음은 name에 맞추고, "- name:" 다음은 그 안으로', () => {
    expect(enter('list:\n  - name: a|')).toBe('    ')
    expect(enter('list:\n  - name:|')).toBe('      ')
  })
  it('빈 줄 위의 내용을 따른다', () => {
    expect(enter('a:\n  b: 1\n\n|')).toBe('  ')
  })
})
