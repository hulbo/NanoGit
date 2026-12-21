// 탐색의 편집기 (CodeMirror 6). IntelliJ에 가까운 키, 앱의 구문 강조 색(--hl-*), 한국어 문구,
// 파일 이름으로 언어 고르기 (언어는 쓸 때 읽는다)
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete'
import { copyLineDown, defaultKeymap, deleteLine, history, historyKeymap, indentWithTab, moveLineDown, moveLineUp, redo, toggleBlockComment, toggleComment } from '@codemirror/commands'
import { bracketMatching, foldGutter, foldKeymap, HighlightStyle, indentOnInput, indentUnit, LanguageDescription, syntaxHighlighting } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { getChunks, unifiedMergeView } from '@codemirror/merge'
import { gotoLine, highlightSelectionMatches, openSearchPanel, search, searchKeymap, selectNextOccurrence } from '@codemirror/search'
import { Compartment, EditorState, Prec, type Extension } from '@codemirror/state'
import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
  type ViewUpdate,
} from '@codemirror/view'
import { tags as t } from '@lezer/highlight'

/** 언어 (파일을 연 뒤 읽어 넣는다) */
export const langSlot = new Compartment()
/** 읽기 전용 (감시 전용 모드, 너무 큰 파일) */
export const readOnlySlot = new Compartment()
/** 마지막 커밋과 다른 곳 표시 (바뀐 파일만) */
export const changesSlot = new Compartment()

const style = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.controlKeyword, t.operatorKeyword, t.definitionKeyword, t.moduleKeyword, t.self, t.bool, t.null], color: 'var(--hl-keyword)' },
  { tag: [t.string, t.special(t.string), t.regexp, t.character, t.attributeValue, t.escape], color: 'var(--hl-string)' },
  { tag: [t.number, t.integer, t.float], color: 'var(--hl-number)' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: 'var(--hl-comment)' },
  { tag: t.docComment, color: 'var(--hl-doctag)' },
  { tag: [t.meta, t.annotation, t.processingInstruction, t.documentMeta], color: 'var(--hl-meta)' },
  { tag: [t.function(t.definition(t.variableName)), t.function(t.variableName), t.function(t.propertyName)], color: 'var(--hl-func)' },
  { tag: [t.tagName, t.angleBracket], color: 'var(--hl-tag)' },
  { tag: t.attributeName, color: 'var(--hl-attr)' },
  { tag: [t.propertyName, t.definition(t.propertyName)], color: 'var(--hl-field)' },
  { tag: [t.standard(t.variableName), t.atom, t.labelName], color: 'var(--hl-builtin)' },
  { tag: t.heading, fontWeight: 'bold', color: 'var(--hl-keyword)' },
  { tag: t.link, textDecoration: 'underline' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strong, fontWeight: 'bold' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: t.invalid, color: 'var(--err)' },
])

const theme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'var(--bg)', color: 'var(--text)', fontSize: 'var(--code-size)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '19px' },
  '.cm-content': { caretColor: 'var(--text)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--text)', borderLeftWidth: '2px' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': { backgroundColor: 'var(--sel)' },
  '.cm-gutters': { backgroundColor: 'var(--bg)', color: 'var(--diff-gutter)', border: 'none' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 8px 0 12px' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--text-2)' },
  '.cm-activeLine': { backgroundColor: 'color-mix(in srgb, var(--hover) 40%, transparent)' },
  '.cm-selectionMatch': { backgroundColor: 'color-mix(in srgb, var(--accent) 20%, transparent)' },
  '.cm-searchMatch': { backgroundColor: 'var(--find-hit)', borderRadius: '2px' },
  '.cm-searchMatch.cm-searchMatch-selected, .cm-searchMatch-selected *': { backgroundColor: 'var(--find-cur)', color: 'var(--find-cur-fg)' },
  '&.cm-focused .cm-matchingBracket': { backgroundColor: 'color-mix(in srgb, var(--accent) 28%, transparent)', outline: '1px solid color-mix(in srgb, var(--accent) 60%, transparent)' },
  '&.cm-focused .cm-nonmatchingBracket': { color: 'var(--err)' },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--hover)', border: '1px solid var(--border-strong)', color: 'var(--text-2)', padding: '0 4px' },
  '.cm-foldGutter .cm-gutterElement': { color: 'var(--faint)', cursor: 'pointer' },
  '.cm-panels': { backgroundColor: 'var(--panel)', color: 'var(--text)', fontFamily: 'var(--font-ui)', fontSize: '12px' },
  '.cm-panels-top': { borderBottom: '1px solid var(--border-strong)' },
  '.cm-panels-bottom': { borderTop: '1px solid var(--border-strong)' },
  '.cm-panel.cm-search': { padding: '5px 30px 5px 8px' },
  '.cm-panel.cm-search label': { color: 'var(--text-2)', fontSize: '12px' },
  '.cm-panel input[type=checkbox]': { accentColor: 'var(--accent)' },
  '.cm-textfield': { backgroundColor: 'var(--input-bg)', color: 'var(--text)', border: '1px solid var(--input-border)', borderRadius: '4px', padding: '2px 6px', fontFamily: 'var(--font-mono)', fontSize: '12px' },
  '.cm-textfield:focus': { borderColor: 'var(--accent)', outline: 'none' },
  '.cm-button': { backgroundImage: 'none', backgroundColor: 'var(--hover)', color: 'var(--text)', border: '1px solid var(--border-strong)', borderRadius: '4px', padding: '2px 8px', fontSize: '12px' },
  '.cm-button:hover': { borderColor: 'var(--accent)' },
  '.cm-panel button[name=close]': { color: 'var(--text-2)', fontSize: '16px' },
  '.cm-tooltip': { backgroundColor: 'var(--panel)', color: 'var(--text)', border: '1px solid var(--border-strong)', borderRadius: '6px' },
  '.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--font-mono)', fontSize: '12px' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--sel)', color: 'var(--text)' },
  '.cm-completionMatchedText': { color: 'var(--accent-text)', textDecoration: 'none', fontWeight: '600' },
  '.cm-specialChar': { color: 'var(--err)' },
})

/** 검색·줄 이동·접기 문구 */
const phrases = EditorState.phrases.of({
  Find: '찾기',
  Replace: '바꾸기',
  next: '다음',
  previous: '이전',
  all: '모두',
  'match case': '대소문자',
  'by word': '단어',
  regexp: '정규식',
  replace: '바꾸기',
  'replace all': '모두 바꾸기',
  close: '닫기',
  'current match': '지금 결과',
  'replaced match on line $': '$번 줄을 바꿨습니다',
  'replaced $ matches': '$곳을 바꿨습니다',
  'on line': '줄',
  'Go to line': '이동할 줄',
  go: '이동',
  'Folded lines': '접은 줄',
  'Unfolded lines': '펼친 줄',
  to: '~',
  'folded code': '접은 코드',
  unfold: '펼치기',
  'Fold line': '접기',
  'Unfold line': '펼치기',
  'Control character': '제어 문자',
  Completions: '자동 완성',
})

/** IntelliJ 키: Ctrl+D 줄 복제, Ctrl+Y 줄 지우기, Ctrl+/ 주석, Alt+Shift+↑↓ 줄 옮기기, Ctrl+G 줄로 이동, Ctrl+R 바꾸기, Alt+J 같은 글자 더 고르기 */
const ideaKeys = keymap.of([
  { key: 'Mod-d', run: copyLineDown, preventDefault: true },
  { key: 'Mod-y', run: deleteLine, preventDefault: true },
  { key: 'Mod-Shift-z', run: redo, preventDefault: true },
  { key: 'Mod-/', run: toggleComment, preventDefault: true },
  { key: 'Mod-Shift-/', run: toggleBlockComment, preventDefault: true },
  { key: 'Alt-Shift-ArrowUp', run: moveLineUp, preventDefault: true },
  { key: 'Alt-Shift-ArrowDown', run: moveLineDown, preventDefault: true },
  { key: 'Mod-g', run: gotoLine, preventDefault: true },
  { key: 'Alt-j', run: selectNextOccurrence, preventDefault: true },
])

/** Ctrl+R 바꾸기: 글자 키는 Shift를 가리지 않고 맞춰지므로 Ctrl+Shift+R(파일 찾기)과 나눠 직접 본다 */
const replaceKey = EditorView.domEventHandlers({
  keydown(e, view) {
    if (!e.ctrlKey || e.shiftKey || e.altKey || e.metaKey || e.code !== 'KeyR') return false
    e.preventDefault()
    return openSearchPanel(view)
  },
})

/** 바뀐 곳 색: 앱의 diff 색으로. 기본 테마보다 앞서도록 .cm-merge-b를 붙여 더 좁게 고른다 */
const changesTheme = EditorView.theme({
  '&.cm-merge-b .cm-changedLine': { backgroundColor: 'var(--diff-add-bg)' },
  '&.cm-merge-b .cm-changedLine .cm-changedText': { background: 'var(--diff-add-mark)', borderRadius: '2px' },
  '&.cm-merge-b .cm-deletedChunk': { backgroundColor: 'var(--diff-del-bg)', paddingLeft: '4px' },
  '&.cm-merge-b .cm-deletedChunk .cm-deletedText': { background: 'var(--diff-del-mark)', borderRadius: '2px' },
  '&.cm-merge-b .cm-changeGutter': { width: '3px', paddingLeft: '2px' },
  '&.cm-merge-b .cm-changeGutter .cm-changedLineGutter': { background: 'var(--st-added)' },
  '&.cm-merge-b .cm-changeGutter .cm-deletedLineGutter': { background: 'var(--st-deleted)' },
})

/** 마지막 커밋의 내용(original)과 비교해 바뀐 줄은 초록, 지운 줄은 그 자리에 빨갛게 보인다 (편집하면 바로 다시 비교) */
export function changesView(original: string): Extension {
  return [unifiedMergeView({ original, mergeControls: false, diffConfig: { scanLimit: 5000, timeout: 400 } }), changesTheme]
}

/** 바뀐 곳 (마지막 커밋과 다른 곳)과 커서가 몇 번째 곳에 있는지. 비교하지 않으면 null */
export function changesAt(state: EditorState): { count: number; at: number } | null {
  const chunks = getChunks(state)?.chunks
  if (!chunks) return null
  const head = state.selection.main.head
  return { count: chunks.length, at: chunks.findIndex((c) => c.fromB <= head && head <= c.endB) + 1 }
}

/** 다음·이전 바뀐 곳으로 (끝에서는 처음으로 돌아간다). 그곳을 가운데에 보인다 */
export function gotoChange(view: EditorView, dir: 1 | -1): boolean {
  const chunks = getChunks(view.state)?.chunks
  if (!chunks?.length) return false
  const head = view.state.selection.main.head
  const inside = (c: (typeof chunks)[number]) => c.fromB <= head && head <= c.endB
  const next = dir > 0 ? (chunks.find((c) => c.fromB > head) ?? chunks[0]) : (chunks.findLast((c) => c.fromB < head && !inside(c)) ?? chunks[chunks.length - 1])
  view.dispatch({ selection: { anchor: next.fromB }, effects: EditorView.scrollIntoView(next.fromB, { y: 'center' }), userEvent: 'select.byChunk' })
  return true
}

/** 첫 바뀐 곳을 가운데에 (파일을 처음 열 때) */
export function firstChange(view: EditorView) {
  const c = getChunks(view.state)?.chunks[0]
  if (c) view.dispatch({ selection: { anchor: c.fromB }, effects: EditorView.scrollIntoView(c.fromB, { y: 'center' }) })
}

/** F7·Shift+F7, Ctrl+Alt+Shift+↓↑: 다음·이전 바뀐 곳 (IntelliJ) */
const changeKeys = keymap.of([
  { key: 'F7', run: (v) => gotoChange(v, 1), preventDefault: true },
  { key: 'Shift-F7', run: (v) => gotoChange(v, -1), preventDefault: true },
  { key: 'Mod-Alt-Shift-ArrowDown', run: (v) => gotoChange(v, 1), preventDefault: true },
  { key: 'Mod-Alt-Shift-ArrowUp', run: (v) => gotoChange(v, -1), preventDefault: true },
])

const base: Extension = [
  lineNumbers(),
  highlightActiveLineGutter(),
  highlightSpecialChars(),
  history(),
  foldGutter(),
  drawSelection(),
  dropCursor(),
  EditorState.allowMultipleSelections.of(true),
  indentOnInput(),
  syntaxHighlighting(style),
  bracketMatching(),
  closeBrackets(),
  autocompletion(),
  rectangularSelection(),
  crosshairCursor(),
  highlightActiveLine(),
  highlightSelectionMatches(),
  search({ top: true }),
  EditorState.tabSize.of(4),
  Prec.high(ideaKeys),
  Prec.high(replaceKey),
  Prec.high(changeKeys),
  keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...completionKeymap, indentWithTab]),
  theme,
  phrases,
]

export interface EditorHooks {
  /** Ctrl+S */
  save(): void
  /** 내용·선택이 바뀔 때마다 */
  update(u: ViewUpdate): void
}

export function createState(doc: string, hooks: EditorHooks, opts: { readOnly: boolean; indent: string }): EditorState {
  return EditorState.create({
    doc,
    extensions: [
      base,
      indentUnit.of(opts.indent),
      readOnlySlot.of(EditorState.readOnly.of(opts.readOnly)),
      langSlot.of([]),
      changesSlot.of([]),
      Prec.highest(keymap.of([{ key: 'Mod-s', run: () => (hooks.save(), true), preventDefault: true }])),
      EditorView.updateListener.of(hooks.update),
    ],
  })
}

/** 들여쓰기 단위: 탭이 많으면 탭, 2칸 들여쓴 줄이 꽤 있으면 2칸, 아니면 4칸 */
export function detectIndent(text: string): string {
  let tabs = 0
  let two = 0
  let four = 0
  for (const l of text.split('\n', 1000)) {
    if (l.startsWith('\t')) tabs++
    else {
      const n = /^( *)\S/.exec(l)?.[1].length ?? 0
      if (n === 2) two++
      else if (n === 4) four++
    }
  }
  if (tabs > two + four) return '\t'
  return two >= Math.max(3, four / 4) ? '  ' : '    '
}

/** 파일 이름에 맞는 언어 (없으면 강조 없이). 처음 쓰는 언어는 이때 읽는다 */
export async function languageFor(path: string): Promise<Extension> {
  const name = (path.split('/').pop() ?? path).replace(/\.(svelte|jsp|jspf|tag|vm|ftl)$/i, '.html').replace(/^Jenkinsfile$/, 'Jenkinsfile.groovy')
  const d = LanguageDescription.matchFilename(languages, name)
  if (!d) return []
  try {
    // YAML은 lang-yaml 대신 줄 단위 모드 (주석이 이어지면 강조가 깨지는 파서 버그, cm-yaml.ts)
    if (d.name === 'YAML') return (await import('./cm-yaml')).yaml()
    return await d.load()
  } catch {
    return []
  }
}

/** 그 줄로 가서 가운데에 보이게 */
export function revealLine(view: EditorView, line: number) {
  const doc = view.state.doc
  const l = doc.line(Math.max(1, Math.min(line, doc.lines)))
  view.dispatch({ selection: { anchor: l.from }, effects: EditorView.scrollIntoView(l.from, { y: 'center' }) })
}
