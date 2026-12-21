// 백엔드(src-tauri/src/git/model.rs)와 같은 모양의 데이터

export type RefKind = 'head' | 'local' | 'remote' | 'tag'

export interface RefLabel {
  kind: RefKind
  name: string
}

export interface Commit {
  sha: string
  parents: string[]
  author: string
  email: string
  /** 유닉스 초 */
  time: number
  subject: string
  refs: RefLabel[]
}

/** 히스토리의 작성자 (작성자로 거르기) */
export interface Author {
  name: string
  /** 가장 많이 쓴 메일 */
  email: string
  count: number
}

export interface FileChange {
  /** A, M, D, R, C, T, U */
  status: string
  path: string
  oldPath: string | null
  additions: number | null
  deletions: number | null
  binary: boolean
}

export interface CommitDetail {
  sha: string
  parents: string[]
  author: string
  email: string
  time: number
  committer: string
  committerEmail: string
  commitTime: number
  message: string
  files: FileChange[]
}

export interface WorkFile {
  path: string
  oldPath: string | null
  /** A, M, D, R, C, T, U(충돌), ?(추적 안 함) */
  status: string
  /** 유닉스 밀리초 */
  mtime: number | null
}

export interface Status {
  root: string
  branch: string | null
  head: string | null
  upstream: string | null
  ahead: number | null
  behind: number | null
  state: string | null
  staged: WorkFile[]
  unstaged: WorkFile[]
  conflicted: WorkFile[]
  truncated: boolean
}

export interface Branch {
  name: string
  sha: string
  upstream: string | null
  ahead: number | null
  behind: number | null
  gone: boolean
  time: number
  subject: string
  current: boolean
}

export interface RemoteBranch {
  name: string
  sha: string
  time: number
}

export interface Remote {
  name: string
  url: string | null
  branches: RemoteBranch[]
}

export interface Tag {
  name: string
  sha: string
  time: number
}

export interface Stash {
  index: number
  sha: string
  time: number
  message: string
}

export interface Refs {
  branches: Branch[]
  remotes: Remote[]
  tags: Tag[]
  stashes: Stash[]
}

export type LogScope = { kind: 'all' } | { kind: 'current' } | { kind: 'revs'; revs: string[] }

export interface LogQuery {
  scope: LogScope
  skip: number
  limit: number
  message?: string | null
  author?: string | null
  path?: string | null
}

export type DiffTarget =
  | { kind: 'worktree'; path: string; untracked: boolean }
  | { kind: 'staged'; path: string; oldPath: string | null }
  | { kind: 'commit'; sha: string; path: string; oldPath: string | null }
  | { kind: 'range'; from: string | null; to: string; path: string; oldPath: string | null }
  | { kind: 'blobs'; aRev: string; aPath: string; bRev: string; bPath: string }
  | { kind: 'revToWorktree'; rev: string; revPath: string; path: string }

export interface DiffOptions {
  ignoreWhitespace?: boolean
  context?: number | null
}

/** 탐색의 편집기로 읽은 작업 트리 파일 (src-tauri의 EditFile) */
export interface EditFile {
  /** 줄 끝은 LF(\n)로 바꿔 둔다 */
  text: string
  binary: boolean
  /** 너무 커서 앞부분만 읽었다 (편집하지 않는다) */
  tooLarge: boolean
  /** utf-8 또는 cp949 */
  encoding: string
  bom: boolean
  /** 줄 끝이 CRLF */
  crlf: boolean
  /** 디스크 내용의 판. 저장할 때 다른 곳(AI 등)에서 바뀌었는지 비교한다 */
  version: string
  size: number
}

export interface TextBlob {
  text: string
  binary: boolean
  truncated: boolean
  encoding: string
  size: number
}

export interface OutgoingBranch {
  branch: string
  current: boolean
  remote: string | null
  target: string | null
  newBranch: boolean
  base: string | null
  commits: Commit[]
  files: FileChange[]
  behind: number
  truncated: boolean
}

export interface ActivityEntry {
  time: number
  refName: string
  old: string
  new: string
  message: string
  who: string
  subject: string | null
  oldSubject: string | null
  dropped: number
}

export interface HistoryEntry {
  commit: Commit
  path: string
  oldPath: string | null
  status: string
  additions: number | null
  deletions: number | null
}

export interface BlameCommit {
  sha: string
  author: string
  email: string
  time: number
  summary: string
  path: string
}

export interface BlameLine {
  c: number
  origLine: number
  text: string
}

export interface Blame {
  commits: BlameCommit[]
  lines: BlameLine[]
  encoding: string
}

export interface LineHistoryEntry {
  commit: Commit
  diff: string
}

export interface RepoEntry {
  path: string
  name: string
}

export interface Settings {
  repos: RepoEntry[]
  tabs: string[]
  active: string | null
  theme: 'system' | 'dark' | 'light'
  fetchMinutes: number
  historyScope: 'all' | 'current'
  diffMode: 'unified' | 'split'
  ignoreWhitespace: boolean
  editor: string
  terminal: string
  sidebarWidth: number
  /** Windows 알림 */
  notifyEnabled: boolean
  notifyCommit: boolean
  notifyPush: boolean
  /** 전환·병합·pull·브랜치 생성 */
  notifyBranch: boolean
  /** reset·강제 push·amend·rebase 같은 주의가 필요한 작업 */
  notifyWarn: boolean
  /** 앱을 보고 있을 때도 알림 (끄면 앱 안의 알림만) */
  notifyWhenFocused: boolean
  /** 창을 닫으면 트레이로 숨기고 감시를 계속 */
  closeToTray: boolean
  /** Windows 시작 시 트레이로 실행 */
  startWithWindows: boolean
  /** 감시 전용: 저장소를 바꾸는 조작 버튼을 숨기고 막는다 */
  readOnly: boolean
  pullMode: PullMode
  /** 커밋한 뒤 바로 push */
  commitPush: boolean
  /** 켤 때와 몇 시간마다 새 버전 확인 */
  autoUpdate: boolean
  /** 탐색의 편집기에서 마지막 커밋과 다른 곳 표시 */
  exploreChanges: boolean
}

export type HunkAction = 'stage' | 'unstage' | 'discard'
export type PullMode = 'merge' | 'rebase' | 'ff-only'

/** 저장소를 바꾸는 조작 (src-tauri/src/git/ops.rs의 Op) */
export type GitOp =
  | { kind: 'stage'; paths: string[] }
  | { kind: 'unstage'; paths: string[] }
  /** staged면 스테이지된 변경까지 HEAD로, 아니면 작업 트리만 */
  | { kind: 'discard'; paths: string[]; staged: boolean }
  | { kind: 'hunk'; path: string; header: string; action: HunkAction }
  | { kind: 'commit'; message: string; amend: boolean }
  | { kind: 'push'; branch: string | null; remote: string | null; force: boolean }
  | { kind: 'pull'; mode: PullMode }
  | { kind: 'branchCreate'; name: string; start: string | null; checkout: boolean }
  | { kind: 'switch'; branch: string }
  | { kind: 'switchRemote'; remoteBranch: string }
  | { kind: 'detach'; rev: string }
  | { kind: 'branchDelete'; name: string; force: boolean }
  | { kind: 'branchRename'; old: string; new: string }
  | { kind: 'merge'; rev: string; noFf: boolean }
  | { kind: 'stashPush'; message: string | null; untracked: boolean }
  | { kind: 'stashApply'; index: number; pop: boolean }
  | { kind: 'stashDrop'; index: number }
  | { kind: 'tagCreate'; name: string; rev: string | null; message: string | null }
  | { kind: 'tagDelete'; name: string }
  | { kind: 'pushTag'; remote: string; name: string }
  | { kind: 'cherryPick'; rev: string }
  | { kind: 'revert'; rev: string }
  | { kind: 'abort' }
  | { kind: 'continue' }
  | { kind: 'restoreFile'; path: string; rev: string }
  | { kind: 'ignore'; pattern: string }
  /** 버린 변경 되살리기 (slots가 비면 모두). 버린 뒤에 바뀐 곳과 겹치면 막고(REVIVE_CONFLICT), force면 덮어쓴다 */
  | { kind: 'trashRestore'; id: string; slots: number[]; force: boolean }
  /** 탐색의 편집기에서 저장. version이 디스크와 다르면 막는다(null = 덮어쓰기). 저장한 내용의 판을 돌려준다 */
  | { kind: 'saveFile'; path: string; text: string; encoding: string; bom: boolean; crlf: boolean; version: string | null; backup: boolean }

/** 버린 변경 보관함의 항목 하나 (src-tauri의 git/trash.rs) */
export interface TrashEntry {
  id: string
  /** 남긴 시각 (unix ms) */
  time: number
  /** discard, discardStaged, hunk, restore, save, revive */
  kind: string
  /** 되돌린 버전(restore), 헝크 범위(hunk) */
  detail: string | null
  files: TrashFile[]
}

export interface TrashFile {
  slot: number
  path: string
  /** 버린 뒤 파일이 없어졌다 (새 파일 지우기) */
  gone: boolean
  binary: boolean
  /** 버리기 전 크기 */
  size: number
  /** 되살린 시각 (unix ms) */
  restored: number | null
}

/** 되살리려는데 버린 뒤에 바뀐 곳과 겹칠 때의 글 (ops.rs의 REVIVE_CONFLICT) */
export const REVIVE_CONFLICT = '버린 뒤에 바뀐 곳과 겹칩니다'

/** 트레이 메뉴에서 고른 동작 (updateNow: 떠 있을 때 "NanoGit 업데이트" 바로가기를 누름) */
export type TrayAction = { kind: 'openRepo'; root: string } | { kind: 'toggleNotify' } | { kind: 'fetchAll' } | { kind: 'updateNow' }

export interface AppInfo {
  version: string
  gitPath: string | null
  gitVersion: string | null
  gitError: string | null
  dataDir: string
  /** 업데이트로 다시 켜졌으면 그 전 버전 */
  updatedFrom?: string | null
  /** "NanoGit 업데이트" 바로가기(--update)로 켜졌다 */
  updateRequested?: boolean
}

/** 새 버전 (GitHub 릴리스) */
export interface UpdateInfo {
  version: string
  /** 지금 버전 */
  current: string
  /** 릴리스 노트 */
  notes: string | null
  date: string | null
}

export interface RepoChange {
  root: string
  worktree: boolean
  git: boolean
}

/** 내용으로 찾기 (Ctrl+H) */
export interface GrepQuery {
  text: string
  caseSensitive: boolean
  wholeWord: boolean
  regex: boolean
  /** 쉼표로 나눈 파일 패턴 (*.java, *.xml, 앞에 !를 붙이면 빼기) */
  mask: string
}

export interface GrepHit {
  path: string
  /** 1부터 */
  line: number
  /** 줄 내용 (앞 들여쓰기를 빼고, 긴 줄은 맞은 곳 앞뒤만) */
  text: string
}

export interface GrepResult {
  hits: GrepHit[]
  /** 맞은 파일 수 */
  files: number
  /** 너무 많아 앞에서 자름 */
  truncated: boolean
}
