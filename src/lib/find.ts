// 코드·diff 보기 안에서 찾기(Ctrl+F). 보기는 화면에 보이는 줄만 그리므로, 웹뷰의 찾기 대신
// 모든 줄에서 직접 찾고 그 줄로 스크롤한다

/** 찾은 곳: row 번째 줄의 side 쪽(나란히 diff의 왼쪽 0 · 오른쪽 1) [start, end) */
export interface FindHit {
  row: number
  side: number
  start: number
  end: number
}

/** 한 줄 안에서 칠할 곳 (cur = 지금 고른 결과) */
export interface FindRange {
  start: number
  end: number
  cur: boolean
}

/** 이보다 많으면 더 찾지 않는다 (느려지지 않게) */
export const MAX_FIND = 10_000

/** 모든 줄에서 re에 맞는 곳. 줄 순서(같은 줄은 왼쪽 → 오른쪽, 앞 → 뒤)로 */
export function findHits(
  rows: number,
  text: (row: number, side: number) => string | null | undefined,
  re: RegExp,
  sides = 1,
  max = MAX_FIND,
): { hits: FindHit[]; truncated: boolean } {
  const g = re.global ? re : new RegExp(re.source, re.flags + 'g')
  const hits: FindHit[] = []
  for (let row = 0; row < rows; row++) {
    for (let side = 0; side < sides; side++) {
      const t = text(row, side)
      if (!t) continue
      g.lastIndex = 0
      for (let m = g.exec(t); m; m = g.exec(t)) {
        if (!m[0].length) {
          g.lastIndex++
          continue
        }
        if (hits.length >= max) return { hits, truncated: true }
        hits.push({ row, side, start: m.index, end: m.index + m[0].length })
      }
    }
  }
  return { hits, truncated: false }
}

/** row 줄부터 처음 나오는 결과의 번호. 그 뒤에 없으면 처음으로 돌아가 0 */
export function firstFrom(hits: FindHit[], row: number): number {
  let lo = 0
  let hi = hits.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (hits[mid].row < row) lo = mid + 1
    else hi = mid
  }
  return lo < hits.length ? lo : 0
}

/** 줄(row, side)마다 결과 번호를 묶는다. 키는 row * 2 + side */
export function hitIndex(hits: FindHit[]): Map<number, number[]> {
  const map = new Map<number, number[]>()
  hits.forEach((h, k) => {
    const key = h.row * 2 + h.side
    const list = map.get(key)
    if (list) list.push(k)
    else map.set(key, [k])
  })
  return map
}
