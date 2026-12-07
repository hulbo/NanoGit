// 찾기(Ctrl+F) 상태. 코드·diff 보기마다 Finder 하나를 두고, 검색어는 모든 보기가 함께 쓴다
// (IntelliJ처럼 다시 열면 마지막 검색어가 남아 있다). Ctrl+F·F3는 지금 쓰는 보기로 보낸다
import { untrack } from 'svelte'
import { findHits, firstFrom, hitIndex, type FindHit, type FindRange } from './find'
import { grepRegex } from './grep'
import type { GrepQuery } from './types'

export const findQuery: GrepQuery = $state({ text: '', caseSensitive: false, wholeWord: false, regex: false, mask: '' })

export interface FindSource {
  /** 보기의 바깥 요소 (보이는지, 초점·선택이 안에 있는지 본다) */
  el: () => HTMLElement | undefined
  rows: () => number
  /** 한 줄의 쪽 수 (나란히 diff는 2) */
  sides: () => number
  text: (row: number, side: number) => string | null | undefined
  /** 화면 맨 위 줄 (검색어가 바뀌면 여기부터 찾는다) */
  top: () => number
  /** 이 결과가 보이게 스크롤한다 */
  reveal: (hit: FindHit) => void
}

const finders = new Set<Finder>()
let clock = 0

export class Finder {
  open = $state(false)
  cur = $state(0)
  /** 바뀔 때마다 찾기 줄의 입력란에 초점을 준다 */
  focusSeq = $state(0)
  /** 마지막으로 쓴 때 (Ctrl+F를 어느 보기로 보낼지 고른다) */
  stamp = ++clock
  #src: FindSource
  #back: HTMLElement | null = null

  re = $derived(this.open ? grepRegex(findQuery) : null)
  invalid = $derived(this.open && findQuery.regex && !!findQuery.text.trim() && !this.re)
  result = $derived.by(() => {
    const re = this.re
    if (!re) return { hits: [] as FindHit[], truncated: false }
    const s = this.#src
    return findHits(s.rows(), s.text, re, s.sides())
  })
  #index = $derived(hitIndex(this.result.hits))
  /** 지금 고른 결과의 번호 (-1 = 없음). 내용이 바뀌어 결과가 줄면 마지막으로 */
  at = $derived(this.result.hits.length ? Math.min(this.cur, this.result.hits.length - 1) : -1)

  constructor(src: FindSource) {
    this.#src = src
    $effect(() => {
      finders.add(this)
      return () => void finders.delete(this)
    })
    $effect(() => {
      // 검색어가 바뀌면(또는 새로 열면) 화면 맨 위 줄부터 처음 나오는 곳으로 간다
      if (!this.re) return
      untrack(() => this.restart())
    })
  }

  /** 화면 맨 위 줄부터 다시 찾는다 (줄 구성이 바뀌었을 때도) */
  restart() {
    if (!this.re) return
    this.cur = firstFrom(this.result.hits, this.#src.top())
    this.show()
  }

  get count() {
    return this.result.hits.length
  }

  el() {
    return this.#src.el()
  }

  /** 줄(row, side)에서 칠할 곳 */
  on(row: number, side = 0): FindRange[] | undefined {
    const ks = this.#index.get(row * 2 + side)
    if (!ks) return undefined
    const hits = this.result.hits
    return ks.map((k) => ({ start: hits[k].start, end: hits[k].end, cur: k === this.at }))
  }

  show() {
    const h = this.result.hits[this.at]
    if (h) this.#src.reveal(h)
  }

  step(d: 1 | -1) {
    const n = this.count
    if (!n) return
    this.cur = (this.at + d + n) % n
    this.show()
  }

  start(seed?: string) {
    if (seed) findQuery.text = seed
    if (!this.open) {
      // 닫을 때 초점을 돌려줄 곳 (내용으로 찾기 입력란 등. 돌려주지 않으면 그 창의 Esc가 먹지 않는다)
      const a = document.activeElement
      this.#back = a instanceof HTMLElement && a !== document.body ? a : null
    }
    this.open = true
    this.focusSeq++
    this.touch()
  }

  close() {
    this.open = false
    const back = this.#back
    this.#back = null
    if (back?.isConnected) back.focus({ preventScroll: true })
  }

  touch = () => {
    this.stamp = ++clock
  }
}

/** 지금 화면에 보이는가 (숨긴 저장소 탭·접힌 칸은 빼고) */
function visible(f: Finder) {
  const el = f.el()
  return !!el && el.isConnected && el.getClientRects().length > 0
}

/** Ctrl+F·F3를 받을 보기: 대화상자 안의 보기 → 초점·선택이 안에 있는 보기 → 마지막으로 쓴 보기 */
function pick(preferOpen: boolean): Finder | null {
  let pool = [...finders].filter(visible)
  if (!pool.length) return null
  const inDialog = pool.filter((f) => f.el()?.closest('[role=dialog]'))
  if (inDialog.length) pool = inDialog
  if (preferOpen && pool.some((f) => f.open)) pool = pool.filter((f) => f.open)
  const act = document.activeElement
  const byFocus = act && act !== document.body ? pool.find((f) => f.el()?.contains(act)) : undefined
  if (byFocus) return byFocus
  const anchor = getSelection()?.anchorNode
  const bySel = anchor ? pool.find((f) => f.el()?.contains(anchor)) : undefined
  if (bySel) return bySel
  return pool.reduce((a, b) => (b.stamp > a.stamp ? b : a))
}

/** 보기 안에서 고른 한 줄짜리 글자 → 검색어 */
function selectedText(f: Finder): string | undefined {
  const sel = getSelection()
  const s = sel?.toString() ?? ''
  if (!s.trim() || /[\r\n]/.test(s) || s.length > 200) return undefined
  const el = f.el()
  return el && sel?.anchorNode && el.contains(sel.anchorNode) ? s : undefined
}

/** 창의 키: Ctrl+F(찾기 열기), F3·Shift+F3(다음·이전). 받을 보기가 없으면 false (웹뷰의 찾기가 그대로 열린다) */
export function findKey(e: KeyboardEvent): boolean {
  const ctrlF = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.code === 'KeyF'
  const f3 = e.key === 'F3' && !e.ctrlKey && !e.altKey && !e.metaKey
  if (!ctrlF && !f3) return false
  const f = pick(f3)
  if (!f) return false
  e.preventDefault()
  if (ctrlF || !f.open) f.start(selectedText(f))
  else f.step(e.shiftKey ? -1 : 1)
  return true
}

/** 지금 결과(mark.fm.cur)가 가로로도 보이게 */
export function revealCurrent(box: HTMLElement) {
  const m = box.querySelector<HTMLElement>('mark.fm.cur')
  if (!m) return
  const r = m.getBoundingClientRect()
  const b = box.getBoundingClientRect()
  const right = b.left + box.clientWidth
  if (r.right > right) box.scrollLeft += r.right - right + 48
  else if (r.left < b.left) box.scrollLeft = Math.max(0, box.scrollLeft - (b.left - r.left) - 48)
}
