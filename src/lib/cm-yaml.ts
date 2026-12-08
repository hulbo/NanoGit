// 탐색 편집기의 YAML.
// @lezer/yaml(1.0.4)은 매핑의 첫 항목 앞에 주석 줄이 둘 이상 있고 파일이 1KB쯤 넘으면 트리가 꼬여,
// 그 매핑의 나머지 줄(주석·키)이 강조되지 않는다 (application.yml에서 url 줄을 주석으로 바꾸면 생김).
// 그래서 줄 단위로 읽는 CodeMirror 5 YAML 모드를 쓰고, 접기와 Enter 들여쓰기는 들여쓰기를 보고 직접 한다.
import { foldService, getIndentUnit, indentService, LanguageSupport, StreamLanguage, type IndentContext } from '@codemirror/language'
import { yaml as mode } from '@codemirror/legacy-modes/mode/yaml'
import type { EditorState } from '@codemirror/state'
import { tags as t } from '@lezer/highlight'

// 모드의 토큰 이름을 lang-yaml과 같은 색이 나오게 바꾼다 (def·variable은 기본 표가 먼저라 이름을 바꿔야 한다)
const rename: Record<string, string> = { atom: 'yamlKey', meta: 'yamlMark', def: 'yamlDoc', variable: 'yamlAnchor' }

export const yamlLanguage = StreamLanguage.define<unknown>({
  ...mode,
  token(stream, state) {
    const tok = mode.token(stream, state)
    return tok ? (rename[tok] ?? tok) : tok
  },
  tokenTable: {
    yamlKey: t.definition(t.propertyName),
    yamlMark: t.separator,
    yamlDoc: t.meta,
    yamlAnchor: t.labelName,
  },
})

/** 들여쓰기 칸 수 (빈 줄이면 -1) */
function indentOf(text: string): number {
  const m = /^[ \t]*/.exec(text)![0]
  if (m.length === text.length) return -1
  let col = 0
  for (const ch of m) col += ch === '\t' ? 4 - (col % 4) : 1
  return col
}

const isComment = (text: string) => /^\s*#/.test(text)
/** 줄 끝 주석을 뺀 내용 ('#' 앞에 공백이 있어야 주석) */
const code = (text: string) => text.replace(/(^|\s)#.*$/, '').trimEnd()
const isSeqItem = (text: string) => /^\s*-(\s|$)/.test(text)

/** 접기: 아래로 들여쓰기가 더 깊은 줄들 (빈 줄·주석 줄은 건너뛰고, 끝의 주석은 넣지 않는다) */
export function yamlFold(state: EditorState, lineStart: number): { from: number; to: number } | null {
  const doc = state.doc
  const line = doc.lineAt(lineStart)
  const ind = indentOf(line.text)
  if (ind < 0 || isComment(line.text)) return null
  // "key:" 아래 같은 들여쓰기의 "- 항목"도 그 키에 든다
  const keyOnly = code(line.text).endsWith(':') && !isSeqItem(line.text)
  let end = -1
  for (let n = line.number + 1; n <= doc.lines; n++) {
    const l = doc.line(n)
    const i = indentOf(l.text)
    if (i < 0 || isComment(l.text)) continue
    if (i < ind || (i === ind && !(keyOnly && isSeqItem(l.text)))) break
    end = l.to
  }
  return end > line.to ? { from: line.to, to: end } : null
}

/** Enter 들여쓰기: 위 줄을 따르고, "key:"·블록 글자(| >) 뒤면 한 단계 더, "- " 항목이면 그 내용에 맞춘다 */
export function yamlIndent(cx: IndentContext, pos: number): number | null {
  const unit = getIndentUnit(cx.state)
  let l = cx.lineAt(pos, -1)
  let text = l.text.slice(0, Math.max(0, pos - l.from))
  // 위로 올라가며 내용 있는 줄을 찾는다
  while (indentOf(text) < 0) {
    if (l.from === 0) return 0
    l = cx.lineAt(l.from - 1, -1)
    text = l.text
  }
  const ind = indentOf(text)
  if (isComment(text)) return ind
  const body = code(text)
  // "- name: a" 다음 줄은 name에 맞춘다
  const item = /^\s*-\s+(?=\S)/.exec(body)
  const base = item ? item[0].length : ind
  if (/:$/.test(body) || /(^|[\s:])[|>][-+0-9]*$/.test(body)) return base + unit
  return base
}

export function yaml(): LanguageSupport {
  return new LanguageSupport(yamlLanguage, [foldService.of(yamlFold), indentService.of(yamlIndent)])
}
