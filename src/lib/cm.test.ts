import { EditorSelection, EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { changesAt, changesSlot, changesView } from './cm'

// 마지막 커밋의 내용 (지어낸 설정 파일)
const original = ['server:', '  port: 8080', '  timeout: 30', 'logging:', '  level: info', ''].join('\n')

const stateOf = (doc: string, head = 0) =>
  EditorState.create({ doc, selection: EditorSelection.cursor(head), extensions: [changesSlot.of(changesView(original))] })

describe('편집기 안의 바뀐 곳 (마지막 커밋과 비교)', () => {
  it('바뀐 곳 수와 커서가 있는 곳을 센다', () => {
    // 2번 줄을 바꾸고, 3번 줄을 지우고, 끝에 한 줄을 더했다
    const doc = ['server:', '  port: 9090', 'logging:', '  level: info', '  file: app.log', ''].join('\n')
    expect(changesAt(stateOf(doc))).toEqual({ count: 2, at: 0 })
    expect(changesAt(stateOf(doc, doc.indexOf('9090')))).toEqual({ count: 2, at: 1 })
    expect(changesAt(stateOf(doc, doc.indexOf('file')))).toEqual({ count: 2, at: 2 })
  })

  it('같으면 0곳, 편집하면 바로 다시 센다', () => {
    const st = stateOf(original)
    expect(changesAt(st)).toEqual({ count: 0, at: 0 })
    const edited = st.update({ changes: { from: 0, insert: '# 주석\n' } }).state
    expect(changesAt(edited)?.count).toBe(1)
  })

  it('비교를 끄면 null', () => {
    const st = stateOf('x\n').update({ effects: changesSlot.reconfigure([]) }).state
    expect(changesAt(st)).toBeNull()
  })
})
