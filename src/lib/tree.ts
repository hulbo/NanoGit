// 탐색 트리: 파일 경로 목록 → 폴더 트리 → 화면에 그릴 줄.
// IntelliJ처럼 폴더가 먼저, 이름순(대소문자 무시). 파일 없이 폴더 하나만 든 폴더는 한 줄로 합친다 (src/main/java)

export interface TreeNode {
  name: string
  /** 저장소 기준 경로 ('' = 루트) */
  path: string
  dirs: Map<string, TreeNode>
  files: string[]
}

export interface TreeRow {
  /** 파일이면 파일 경로, 폴더면 (합친 경우 맨 아래) 폴더 경로 */
  path: string
  /** 보일 이름 (합친 폴더는 a/b/c) */
  name: string
  depth: number
  dir: boolean
  open: boolean
}

const byName = (a: string, b: string) => {
  const x = a.toLowerCase()
  const y = b.toLowerCase()
  return x < y ? -1 : x > y ? 1 : a < b ? -1 : a > b ? 1 : 0
}

export function buildTree(paths: string[]): TreeNode {
  const root: TreeNode = { name: '', path: '', dirs: new Map(), files: [] }
  for (const p of paths) {
    const parts = p.split('/')
    let node = root
    for (let i = 0; i < parts.length - 1; i++) {
      let next = node.dirs.get(parts[i])
      if (!next) {
        next = { name: parts[i], path: node.path ? `${node.path}/${parts[i]}` : parts[i], dirs: new Map(), files: [] }
        node.dirs.set(parts[i], next)
      }
      node = next
    }
    node.files.push(parts[parts.length - 1])
  }
  return root
}

/** 펼친 폴더(expanded: 폴더 경로)만 따라 내려가며 그릴 줄을 만든다 */
export function flatten(root: TreeNode, expanded: ReadonlySet<string>): TreeRow[] {
  const rows: TreeRow[] = []
  const walk = (node: TreeNode, depth: number) => {
    for (const d of [...node.dirs.values()].sort((a, b) => byName(a.name, b.name))) {
      let n = d
      let name = d.name
      while (!n.files.length && n.dirs.size === 1) {
        n = n.dirs.values().next().value!
        name += `/${n.name}`
      }
      const open = expanded.has(n.path)
      rows.push({ path: n.path, name, depth, dir: true, open })
      if (open) walk(n, depth + 1)
    }
    for (const f of [...node.files].sort(byName)) rows.push({ path: node.path ? `${node.path}/${f}` : f, name: f, depth, dir: false, open: false })
  }
  walk(root, 0)
  return rows
}

/** 파일이 보이게 펼칠 폴더들 (위에서부터) */
export function ancestors(path: string): string[] {
  const parts = path.split('/')
  return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join('/'))
}

/** 바뀐 파일을 담은 폴더들 (트리에서 폴더 이름에도 색을 입힌다) */
export function changedDirs(paths: Iterable<string>): Set<string> {
  const out = new Set<string>()
  for (const p of paths) for (const d of ancestors(p)) out.add(d)
  return out
}

/** 디스크에서 다시 읽은 글자로 바꿀 가장 작은 범위 (커서·스크롤이 바뀌지 않은 곳에 머물게) */
export function minimalChange(a: string, b: string): { from: number; to: number; insert: string } | null {
  if (a === b) return null
  const max = Math.min(a.length, b.length)
  let s = 0
  while (s < max && a.charCodeAt(s) === b.charCodeAt(s)) s++
  let e = 0
  while (e < max - s && a.charCodeAt(a.length - 1 - e) === b.charCodeAt(b.length - 1 - e)) e++
  return { from: s, to: a.length - e, insert: b.slice(s, b.length - e) }
}
