<script lang="ts">
  // 탐색의 편집기: CodeMirror 화면 하나에 지금 탭의 편집 상태를 붙인다 (탭을 바꾸면 상태만 바꾼다)
  import { EditorState } from '@codemirror/state'
  import { EditorView } from '@codemirror/view'
  import { onMount, untrack } from 'svelte'
  import { revealLine } from '../cm'
  import type { Editors } from '../editors.svelte'

  let { editors }: { editors: Editors } = $props()

  let host: HTMLDivElement
  let view: EditorView | null = null
  /** 지금 편집기에 붙은 파일 */
  let shown = $state<string | null>(null)
  let focused = 0

  onMount(() => {
    const v = new EditorView({ parent: host, state: EditorState.create() })
    view = v
    editors.view = v
    editors.viewPath = null
    // 스크롤할 때마다 위치를 남긴다 (화면을 떠날 때는 이미 DOM이 빠져 있어 읽을 수 없다)
    const onscroll = () => {
      if (editors.viewPath && shown === editors.viewPath) editors.scrolls.set(editors.viewPath, v.scrollSnapshot())
    }
    v.scrollDOM.addEventListener('scroll', onscroll, { passive: true })
    attach()
    return () => {
      v.scrollDOM.removeEventListener('scroll', onscroll)
      if (editors.view === v) {
        editors.view = null
        editors.viewPath = null
      }
      v.destroy()
      view = null
    }
  })

  // 지금 탭(읽기를 마친)의 편집 상태를 붙인다
  $effect(() => {
    void editors.active
    void editors.stateSeq
    const t = editors.current
    void t?.loading
    void t?.binary
    void t?.error
    untrack(attach)
  })

  function attach() {
    const v = view
    if (!v) return
    const t = editors.current
    const path = t && !t.loading && !t.binary && !t.error && editors.states.has(t.path) ? t.path : null
    if (path && path === editors.viewPath && shown === path) return
    if (editors.viewPath && editors.viewPath !== path && v.dom.isConnected) editors.scrolls.set(editors.viewPath, v.scrollSnapshot())
    if (!path) {
      editors.viewPath = null
      shown = null
      return
    }
    const st = editors.states.get(path)!
    v.setState(st)
    editors.viewPath = path
    shown = path
    editors.syncCursor(st)
    const snap = editors.scrolls.get(path)
    if (snap) {
      try {
        v.dispatch({ effects: snap })
      } catch {
        // 그동안 파일이 줄어 자리가 없어졌으면 맨 위에서
      }
    }
  }

  // 줄로 가기 (Ctrl+H 결과, 파일 이력에서 열기)
  $effect(() => {
    const req = editors.gotoReq
    const s = shown
    if (!req || !view || req.path !== s) return
    untrack(() => {
      const v = view!
      requestAnimationFrame(() => {
        if (editors.viewPath !== req.path) return
        revealLine(v, req.line)
      })
      editors.gotoReq = null
    })
  })

  // 파일을 열거나 탭을 고르면 편집기에 초점 (읽기를 마친 뒤)
  $effect(() => {
    const seq = editors.focusSeq
    const s = shown
    if (!view || !s || s !== editors.active || seq === focused) return
    focused = seq
    const v = view
    requestAnimationFrame(() => v.focus())
  })
</script>

<div class="host" class:hidden={!shown} bind:this={host}></div>

<style>
  .host {
    height: 100%;
    min-height: 0;
    overflow: hidden;
  }
  .hidden {
    display: none;
  }
  .host :global(.cm-editor) {
    height: 100%;
  }
</style>
