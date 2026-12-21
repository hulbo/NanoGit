// 탐색(트리 + 편집기)의 저장소별 상태. 편집 내용·되돌리기 기록(EditorState)은 화면을 떠나도 남는다.
// 저장은 git_op의 saveFile: 편집하는 동안 다른 곳(AI 등)에서 파일이 바뀌었으면 덮어쓰지 않고 묻는다.
// 감시가 작업 트리 변화를 알리면 디스크와 맞춘다: 고치지 않은 탭은 다시 읽고, 고친 탭은 충돌로 표시한다.
// 바뀐 파일은 마지막 커밋(HEAD)의 내용과 비교해 편집기 안에 바뀐 곳을 보인다 (설정 exploreChanges)
import { EditorState, type StateEffect, type Text, type TransactionSpec } from '@codemirror/state'
import type { EditorView, ViewUpdate } from '@codemirror/view'
import { SvelteSet } from 'svelte/reactivity'
import { errorMessage } from './api'
import { changesAt, changesSlot, changesView, createState, detectIndent, firstChange, gotoChange, langSlot, languageFor, readOnlySlot } from './cm'
import { basename } from './format'
import type { Repo } from './state.svelte'
import { app } from './state.svelte'
import { ancestors, minimalChange } from './tree'
import type { EditFile, Status } from './types'

export interface EditorTab {
  path: string
  loading: boolean
  error: string | null
  binary: boolean
  /** 너무 커서 앞부분만 (읽기 전용) */
  tooLarge: boolean
  size: number
  encoding: string
  bom: boolean
  crlf: boolean
  /** 들여쓰기 단위 (탭 또는 공백 2·4칸) */
  indent: string
  /** 디스크 내용의 판 (마지막으로 읽거나 저장한) */
  version: string
  /** 저장하지 않은 변경 */
  dirty: boolean
  /** 고치는 동안 디스크에서도 바뀌었다 (저장하면 묻는다) */
  conflict: boolean
  /** 디스크에서 지워졌다 */
  missing: boolean
  saving: boolean
  /** 다른 곳에서 바뀐 내용을 마지막으로 다시 읽은 시각 */
  reloaded: number
  /** 마지막 커밋과 다른 곳 수와 커서가 있는 곳(1부터, 없으면 0). 비교하지 않으면 null */
  changes: { count: number; at: number } | null
}

/** 백엔드(ops.rs의 SAVE_CONFLICT)가 알리는 글 */
const SAVE_CONFLICT = '다른 곳에서 파일이 바뀌었습니다'
/** 열어 둘 탭 수. 넘으면 오래 안 본, 고치지 않은 탭부터 닫는다 */
const MAX_TABS = 20

export class Editors {
  tabs = $state<EditorTab[]>([])
  active = $state<string | null>(null)
  /** 트리에서 펼친 폴더 */
  readonly expanded = new SvelteSet<string>()
  /** 트리에서 고른 줄 (파일 또는 폴더) */
  treeSel = $state<string | null>(null)
  /** 트리가 지금 파일을 보이게 하라는 요청 (바뀔 때마다) */
  revealSeq = $state(0)
  /** 편집기 커서 (상태 줄) */
  cursor = $state({ line: 1, col: 1, sel: 0 })
  /** 줄로 가기 요청 */
  gotoReq = $state<{ path: string; line: number; seq: number } | null>(null)
  /** 편집기에 초점을 주라는 요청 (바뀔 때마다) */
  focusSeq = $state(0)
  /** 미리보기 탭 (트리에서 한 번 누른 파일). 고치거나 두 번 누르면 고정된다 */
  preview = $state<string | null>(null)
  /** 탭의 편집 상태를 새로 만들 때마다 (편집기가 다시 붙인다) */
  stateSeq = $state(0)

  /** 저장소의 파일 (추적하는 파일 + 무시하지 않은 새 파일) */
  files = $state.raw<string[] | null>(null)
  filesLoading = $state(false)
  private filesStale = false
  private filesSeq = 0

  /** 탭마다 편집 상태 (내용·선택·되돌리기 기록) */
  readonly states = new Map<string, EditorState>()
  /** 탭마다 스크롤 위치 (CodeMirror의 scrollSnapshot: 탭을 다시 붙일 때 그대로 되돌린다) */
  readonly scrolls = new Map<string, StateEffect<unknown>>()
  /** 화면의 편집기와 지금 그 편집기가 보이는 파일 (편집기 컴포넌트가 채운다) */
  view: EditorView | null = null
  viewPath: string | null = null

  /** 마지막으로 읽거나 저장한 내용 (고쳤는지 비교) */
  private saved = new Map<string, Text>()
  /** 편집을 시작한 뒤 한 번 저장했다 (처음 저장할 때만 지금 파일을 버린 변경에 남긴다) */
  private backedUp = new Set<string>()
  private used = new Map<string, number>()
  /** 탭마다 읽기·저장할 때 올라가는 번호: 그 사이에 읽은 디스크 내용은 버린다 */
  private epoch = new Map<string, number>()
  /** 탭마다 비교하는 마지막 커밋의 판 (HEAD와 경로, 비교하지 않으면 '') */
  private baseKey = new Map<string, string>()
  /** 방금 연 탭: 처음 비교할 때 첫 바뀐 곳으로 간다 */
  private fresh = new Set<string>()
  private seq = 0
  private checking = false
  private again = false
  private readonly repo: Repo

  constructor(repo: Repo) {
    this.repo = repo
  }

  tab(path: string | null): EditorTab | undefined {
    return path == null ? undefined : this.tabs.find((t) => t.path === path)
  }

  get current(): EditorTab | undefined {
    return this.tab(this.active)
  }

  get dirtyCount(): number {
    return this.tabs.filter((t) => t.dirty).length
  }

  async loadFiles() {
    const seq = ++this.filesSeq
    this.filesLoading = true
    this.filesStale = false
    try {
      const list = await app.backend.files(this.repo.root)
      if (seq === this.filesSeq) this.files = list
    } catch (e) {
      if (seq === this.filesSeq) app.toast(`${this.repo.name}: ${errorMessage(e)}`, 'error')
    } finally {
      if (seq === this.filesSeq) this.filesLoading = false
    }
  }

  /** 탐색을 보일 때: 처음이거나 그동안 바뀌었으면 다시 읽는다 */
  ensureFiles() {
    if (!this.files || this.filesStale) void this.loadFiles()
  }

  /** 작업 트리가 바뀌었다 (감시·새로고침). 보이고 있으면 파일 목록도 다시 읽는다 */
  onWorktree(visible: boolean) {
    if (visible && this.files) void this.loadFiles()
    else this.filesStale = true
    void this.checkDisk()
  }

  /**
   * 파일을 탭으로 연다 (이미 열려 있으면 그 탭으로). line이 있으면 그 줄로.
   * preview면 미리보기 탭으로 (다음 미리보기가 그 자리를 쓴다), 아니면 고정 탭
   */
  async open(path: string, opts: { line?: number; focus?: boolean; preview?: boolean } = {}) {
    const { line, focus = true, preview = false } = opts
    this.active = path
    this.treeSel = path
    this.used.set(path, Date.now())
    for (const d of ancestors(path)) this.expanded.add(d)
    this.revealSeq++
    if (line) this.gotoReq = { path, line, seq: ++this.seq }
    if (focus) this.focusSeq++
    if (this.tab(path)) {
      if (!preview && this.preview === path) this.preview = null
      return
    }
    // 미리보기 탭은 하나: 고치지 않았으면 그 자리에 새 파일을 연다
    let at = this.tabs.length
    const old = this.tab(this.preview)
    if (preview && old && !old.dirty) {
      at = this.tabs.indexOf(old)
      this.drop(old.path)
    }
    if (preview) this.preview = path
    this.tabs.splice(at, 0, {
      path,
      loading: true,
      error: null,
      binary: false,
      tooLarge: false,
      size: 0,
      encoding: 'utf-8',
      bom: false,
      crlf: false,
      indent: '    ',
      version: '',
      dirty: false,
      conflict: false,
      missing: false,
      saving: false,
      reloaded: 0,
      changes: null,
    })
    if (!line) this.fresh.add(path)
    this.trim()
    await this.load(path)
  }

  /** 디스크에서 읽어 새로 시작한다 (되돌리기 기록도 새로) */
  async load(path: string) {
    const t = this.tab(path)
    if (!t) return
    t.loading = true
    t.error = null
    const ep = this.bump(path)
    try {
      const f = await app.backend.editRead(this.repo.root, path)
      const x = this.tab(path)
      if (!x || this.epoch.get(path) !== ep) return
      Object.assign(x, { binary: f.binary, tooLarge: f.tooLarge, size: f.size, encoding: f.encoding, bom: f.bom, crlf: f.crlf, version: f.version, indent: detectIndent(f.text), dirty: false, conflict: false, missing: false })
      if (!f.binary) {
        const st = createState(f.text, { save: () => void this.save(path), update: (u) => this.onUpdate(path, u) }, { readOnly: this.readOnly(x), indent: x.indent })
        this.states.set(path, st)
        this.saved.set(path, st.doc)
        this.backedUp.delete(path)
        // 새 상태에는 비교가 없다: 다시 붙인다
        this.baseKey.delete(path)
        x.changes = null
        if (this.viewPath === path) this.viewPath = null
        this.stateSeq++
        void languageFor(path).then((ext) => this.apply(path, { effects: langSlot.reconfigure(ext) }))
      }
    } catch (e) {
      const x = this.tab(path)
      if (x) x.error = errorMessage(e)
    } finally {
      const x = this.tab(path)
      if (x) x.loading = false
    }
  }

  private bump(path: string): number {
    const n = (this.epoch.get(path) ?? 0) + 1
    this.epoch.set(path, n)
    return n
  }

  private readOnly(t: EditorTab) {
    return !app.canWrite || t.tooLarge
  }

  /** 편집기에서 바뀐 것 (CodeMirror updateListener) */
  private onUpdate(path: string, u: ViewUpdate) {
    this.states.set(path, u.state)
    this.noteChanges(path, u.state)
    if (u.docChanged) {
      const t = this.tab(path)
      const saved = this.saved.get(path)
      if (t && saved) t.dirty = !u.state.doc.eq(saved)
      // 고친 미리보기 탭은 고정한다
      if (t?.dirty && this.preview === path) this.preview = null
    }
    if (path === this.active && (u.selectionSet || u.docChanged)) this.syncCursor(u.state)
  }

  syncCursor(state: EditorState) {
    const s = state.selection.main
    const line = state.doc.lineAt(s.head)
    this.cursor = { line: line.number, col: s.head - line.from + 1, sel: s.to - s.from }
  }

  /** 변경을 화면의 편집기로 (그 파일이 보이면), 아니면 보관한 상태에 */
  apply(path: string, spec: TransactionSpec) {
    if (this.view && this.viewPath === path) {
      this.view.dispatch(spec)
      return
    }
    const st = this.states.get(path)
    if (!st) return
    const next = st.update(spec).state
    this.states.set(path, next)
    this.noteChanges(path, next)
    const t = this.tab(path)
    const saved = this.saved.get(path)
    if (t && saved) t.dirty = !next.doc.eq(saved)
  }

  private noteChanges(path: string, state: EditorState) {
    const t = this.tab(path)
    if (!t) return
    const c = changesAt(state)
    if (c?.count !== t.changes?.count || c?.at !== t.changes?.at) t.changes = c
  }

  /**
   * 지금 탭이 바뀐 파일이면 마지막 커밋(HEAD)의 내용을 읽어 편집기 안에 바뀐 곳을 보인다.
   * 상태가 바뀔 때마다 부르지만 HEAD와 파일이 그대로면 다시 읽지 않는다 (편집하면 편집기가 바로 다시 비교한다)
   */
  async syncChanges(status: Status | null, on: boolean) {
    const t = this.current
    if (!t || t.loading || t.binary || t.error || !this.states.has(t.path)) return
    const path = t.path
    const entries = status ? [...status.conflicted, ...status.unstaged, ...status.staged].filter((f) => f.path === path) : []
    // 새 파일(추적 안 함·새로 추가)은 마지막 커밋에 없어 비교하지 않는다. 이름을 바꿨으면 예전 이름으로
    const isNew = entries.some((f) => f.status === '?' || f.status === 'A')
    const basePath = entries.length && !isNew ? (entries.find((f) => f.oldPath)?.oldPath ?? path) : null
    const key = on && basePath && status?.head && !t.tooLarge ? `${status.head}\0${basePath}` : ''
    if (this.baseKey.get(path) === key) return
    this.baseKey.set(path, key)
    let text: string | null = null
    if (key) {
      try {
        const b = await app.backend.fileContent(this.repo.root, basePath!, 'HEAD')
        if (!b.binary && !b.truncated) text = b.text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
      } catch {
        // 마지막 커밋에 없는 파일: 비교하지 않는다
      }
      if (this.baseKey.get(path) !== key || !this.states.has(path)) return
    }
    this.apply(path, { effects: changesSlot.reconfigure(text == null ? [] : changesView(text)) })
    // 방금 연 파일은 첫 바뀐 곳을 보인다 (다른 줄로 가지 않았고 커서가 그대로일 때)
    const first = this.fresh.delete(path)
    if (first && text != null && this.view && this.viewPath === path && this.view.state.selection.main.head === 0) firstChange(this.view)
  }

  /** 다음·이전 바뀐 곳으로 (F7·Shift+F7) */
  nextChange(dir: 1 | -1) {
    const v = this.view
    if (!v || !this.active || this.viewPath !== this.active) return
    gotoChange(v, dir)
    v.focus()
  }

  /** 저장 (Ctrl+S). force면 디스크가 바뀌었어도 덮어쓴다 (디스크 내용은 버린 변경에) */
  async save(path = this.active ?? '', force = false): Promise<boolean> {
    const t = this.tab(path)
    if (!t || !this.states.has(path) || t.loading || t.saving || t.binary) return false
    if (!app.canWrite) {
      app.toast('감시 전용 모드라 저장하지 않습니다. 설정에서 감시 전용 모드를 끄세요', 'warn')
      return false
    }
    if (t.tooLarge) {
      app.toast('파일이 너무 커서 편집기로 저장하지 않습니다', 'warn')
      return false
    }
    if (t.conflict && !force) return this.resolveConflict(path)
    if (!t.dirty && !t.missing && !force) return true
    const doc = this.states.get(path)!.doc
    t.saving = true
    this.bump(path)
    try {
      const out = await app.backend.op(this.repo.root, {
        kind: 'saveFile',
        path,
        text: doc.toString(),
        encoding: t.encoding,
        bom: t.bom,
        crlf: t.crlf,
        version: force || t.missing ? null : t.version,
        backup: force || !this.backedUp.has(path),
      })
      this.bump(path)
      t.version = out.trim()
      this.backedUp.add(path)
      this.saved.set(path, doc)
      t.dirty = !this.states.get(path)!.doc.eq(doc)
      t.conflict = false
      t.missing = false
      void this.repo.refreshStatus()
      if (this.repo.trash) void this.repo.refreshTrash()
      return true
    } catch (e) {
      const msg = errorMessage(e)
      if (msg.includes(SAVE_CONFLICT)) {
        t.conflict = true
        t.saving = false
        return this.resolveConflict(path)
      }
      app.toast(`${basename(path)} 저장 실패 — ${msg}`, 'error')
      return false
    } finally {
      t.saving = false
    }
  }

  /** 고치는 동안 다른 곳에서도 바뀐 파일: 내 내용으로 덮어쓸지 묻는다 */
  async resolveConflict(path: string): Promise<boolean> {
    const ok = await app.confirm(
      '다른 곳에서 파일이 바뀌었습니다',
      `편집하는 동안 다른 곳(AI 등)에서 이 파일을 바꿨습니다. 내 내용으로 덮어쓸까요? 디스크의 지금 내용은 "버린 변경"에 남깁니다.\n취소하면 그대로 두고, 편집기 위의 "디스크 내용으로 다시 읽기"로 내 변경을 버릴 수 있습니다.`,
      { ok: '내 내용으로 덮어쓰기', danger: true, items: [path] },
    )
    return ok ? this.save(path, true) : false
  }

  /** 내 변경을 버리고 디스크 내용으로 */
  async reload(path: string) {
    try {
      const ep = this.bump(path)
      const f = await app.backend.editRead(this.repo.root, path)
      if (this.epoch.get(path) === ep) this.fromDisk(path, f)
    } catch (e) {
      app.toast(errorMessage(e), 'error')
    }
  }

  /** 디스크에서 읽은 내용으로 바꾼다. 바뀐 곳만 고쳐 커서·스크롤은 그대로 (Ctrl+Z로 되돌릴 수 있다) */
  private fromDisk(path: string, f: EditFile) {
    const t = this.tab(path)
    const st = this.states.get(path)
    if (!t || !st || f.binary) return
    this.bump(path)
    const change = minimalChange(st.doc.toString(), f.text)
    if (change) this.apply(path, { changes: change })
    this.saved.set(path, this.states.get(path)!.doc)
    this.backedUp.delete(path)
    Object.assign(t, { version: f.version, size: f.size, encoding: f.encoding, bom: f.bom, crlf: f.crlf, dirty: false, conflict: false, missing: false, reloaded: Date.now() })
  }

  /** 작업 트리가 바뀌었다 (감시): 열린 탭을 디스크와 맞춘다 */
  async checkDisk() {
    if (!this.tabs.length) return
    if (this.checking) {
      this.again = true
      return
    }
    this.checking = true
    try {
      do {
        this.again = false
        for (const path of this.tabs.map((t) => t.path)) {
          const t = this.tab(path)
          if (!t || t.loading || t.saving || t.binary || t.error) continue
          const ep = this.epoch.get(path)
          let f: EditFile
          try {
            f = await app.backend.editRead(this.repo.root, path)
          } catch {
            const x = this.tab(path)
            if (x && !x.saving && this.epoch.get(path) === ep) x.missing = true
            continue
          }
          const x = this.tab(path)
          // 읽는 동안 저장·다시 읽기를 했으면 이 내용은 낡았다
          if (!x || x.saving || x.loading || this.epoch.get(path) !== ep) continue
          x.missing = false
          if (f.version === x.version) continue
          if (x.dirty) x.conflict = true
          else this.fromDisk(path, f)
        }
      } while (this.again)
    } finally {
      this.checking = false
    }
  }

  /** 탭 닫기. 저장하지 않은 변경이 있으면 묻는다 */
  async close(path: string, ask = true): Promise<boolean> {
    const t = this.tab(path)
    if (!t) return true
    if (ask && t.dirty && !(await app.confirm('저장하지 않은 변경', `${basename(path)}의 변경을 저장하지 않았습니다. 버리고 닫을까요?`, { ok: '버리고 닫기', danger: true }))) return false
    if (!this.tab(path)) return true
    this.drop(path)
    if (this.active === path) {
      // 가장 최근에 본 탭으로
      const next = [...this.tabs].sort((a, b) => (this.used.get(b.path) ?? 0) - (this.used.get(a.path) ?? 0))[0]
      this.active = next?.path ?? null
      if (next) {
        this.used.set(next.path, Date.now())
        this.treeSel = next.path
      }
    }
    return true
  }

  /** 탭과 그 상태를 지운다 (묻지 않는다) */
  private drop(path: string) {
    const i = this.tabs.findIndex((x) => x.path === path)
    if (i !== -1) this.tabs.splice(i, 1)
    this.states.delete(path)
    this.saved.delete(path)
    this.scrolls.delete(path)
    this.backedUp.delete(path)
    this.used.delete(path)
    this.epoch.delete(path)
    this.baseKey.delete(path)
    this.fresh.delete(path)
    if (this.preview === path) this.preview = null
    if (this.viewPath === path) this.viewPath = null
  }

  /** 탭을 고른다 */
  select(path: string, focus = true) {
    if (!this.tab(path)) return
    this.active = path
    this.treeSel = path
    this.used.set(path, Date.now())
    // 트리에서도 그 파일로 (IntelliJ의 Always Select Opened File)
    for (const d of ancestors(path)) this.expanded.add(d)
    this.revealSeq++
    if (focus) this.focusSeq++
  }

  /** 미리보기 탭을 고정한다 (탭을 두 번 누를 때) */
  pin(path: string) {
    if (this.preview === path) this.preview = null
  }

  async closeOthers(path: string) {
    for (const t of this.tabs.filter((x) => x.path !== path)) if (!(await this.close(t.path))) return
  }

  async closeAll() {
    for (const t of [...this.tabs]) if (!(await this.close(t.path))) return
  }

  /** 저장소 탭을 닫기 전: 저장하지 않은 파일이 있으면 묻는다 */
  async confirmLeave(): Promise<boolean> {
    const dirty = this.tabs.filter((t) => t.dirty)
    if (!dirty.length) return true
    return app.confirm('저장하지 않은 변경', `탐색에서 고친 파일 ${dirty.length}개를 저장하지 않았습니다. 버리고 닫을까요?`, { ok: '버리고 닫기', danger: true, items: dirty.map((t) => t.path) })
  }

  /** 감시 전용 모드를 켜고 끌 때 */
  syncReadOnly() {
    for (const t of this.tabs) if (this.states.has(t.path)) this.apply(t.path, { effects: readOnlySlot.reconfigure(EditorState.readOnly.of(this.readOnly(t))) })
  }

  private trim() {
    while (this.tabs.length > MAX_TABS) {
      const victim = this.tabs.filter((t) => !t.dirty && t.path !== this.active).sort((a, b) => (this.used.get(a.path) ?? 0) - (this.used.get(b.path) ?? 0))[0]
      if (!victim) return
      void this.close(victim.path, false)
    }
  }
}
