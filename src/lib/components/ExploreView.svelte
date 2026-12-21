<script lang="ts">
  // 탐색 (IntelliJ의 프로젝트 창 + 편집기): 왼쪽은 저장소 파일 트리, 오른쪽은 편집기 탭.
  // 트리에서 한 번 누르면 미리보기 탭, 두 번 누르거나 Enter면 고정 탭으로 열고 편집기로 간다.
  // 파일 이름 색은 git 상태 (수정·추가·새 파일·충돌), 바뀐 파일을 담은 폴더도 색을 입힌다.
  // 바뀐 파일은 편집기 안에서 마지막 커밋과 다른 곳을 보인다 (초록 줄: 바뀌거나 더한 줄, 빨간 칸: 지운 줄)
  import { untrack } from 'svelte'
  import { basename, dateTime, dirname, statusName } from '../format'
  import { searchFiles } from '../fuzzy'
  import { fileMenu, type FileRef } from '../menus'
  import { app, type Repo } from '../state.svelte'
  import { buildTree, changedDirs, flatten, type TreeRow } from '../tree'
  import type { MenuEntry } from './ContextMenu.svelte'
  import CodeEditor from './CodeEditor.svelte'
  import Icon from './Icon.svelte'
  import Split from './Split.svelte'

  let { repo }: { repo: Repo } = $props()

  const ROW = 22
  const ed = $derived(repo.editors)

  let query = $state('')
  let scrollTop = $state(0)
  let height = $state(400)
  let list: HTMLDivElement | undefined = $state()
  let filterInput: HTMLInputElement | undefined = $state()
  let tabsEl: HTMLDivElement | undefined = $state()

  // 처음 보일 때 (또는 그동안 파일이 바뀌었으면) 파일 목록을 읽는다
  $effect(() => {
    const e = ed
    untrack(() => e.ensureFiles())
  })

  // 감시 전용 모드를 켜고 끄면 편집기도 읽기 전용으로
  $effect(() => {
    void app.canWrite
    const e = ed
    untrack(() => e.syncReadOnly())
  })

  /** 파일마다 git 상태 (충돌 > 작업 트리 > 스테이지) */
  const changes = $derived.by(() => {
    const m = new Map<string, string>()
    const s = repo.status
    if (!s) return m
    for (const f of s.staged) m.set(f.path, f.status)
    for (const f of s.unstaged) m.set(f.path, f.status)
    for (const f of s.conflicted) m.set(f.path, 'U')
    return m
  })
  const dirs = $derived(changedDirs(changes.keys()))

  const tree = $derived(buildTree(ed.files ?? []))
  const found = $derived(query.trim() ? searchFiles(query, ed.files ?? [], 5000) : null)
  const rows: TreeRow[] = $derived(found ? found.list.map((p) => ({ path: p, name: basename(p), depth: 0, dir: false, open: false })) : flatten(tree, ed.expanded))
  const start = $derived(Math.max(0, Math.floor(scrollTop / ROW) - 10))
  const end = $derived(Math.min(rows.length, Math.ceil((scrollTop + height) / ROW) + 10))

  const tab = $derived(ed.current)
  const readOnly = $derived(!app.canWrite || !!tab?.tooLarge)
  const tabSt = $derived(tab ? changes.get(tab.path) : undefined)

  // 지금 탭이 바뀐 파일이면 마지막 커밋과 비교해 편집기에 바뀐 곳을 보인다 (상태·HEAD·탭이 바뀔 때)
  $effect(() => {
    const s = repo.status
    const on = app.settings.exploreChanges
    void ed.active
    void ed.stateSeq
    void tab?.loading
    const e = ed
    untrack(() => void e.syncChanges(s, on))
  })

  function toggleChanges() {
    app.settings.exploreChanges = !app.settings.exploreChanges
    void app.persist()
  }

  const changeText = (c: { count: number; at: number }) => (!c.count ? '내용 같음' : c.at ? `변경 ${c.at}/${c.count}` : `변경 ${c.count}곳`)

  const tone = (s: string | undefined) => (!s ? '' : s === '?' ? 'new' : s === 'A' ? 'add' : s === 'D' ? 'del' : s === 'U' ? 'conflict' : s === 'R' || s === 'C' ? 'ren' : 'mod')

  // 트리에서 지금 파일이 보이게 (파일을 열거나 탭을 고를 때)
  $effect(() => {
    void ed.revealSeq
    untrack(() => {
      const p = ed.treeSel
      if (!p) return
      if (found && !found.list.includes(p)) query = ''
      requestAnimationFrame(() => scrollToRow(p, true))
    })
  })

  // 고른 탭이 탭 줄에서 보이게
  $effect(() => {
    void ed.active
    void ed.tabs.length
    requestAnimationFrame(() => tabsEl?.querySelector('.tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
  })

  function scrollToRow(path: string, center = false) {
    const i = rows.findIndex((r) => r.path === path)
    if (i === -1 || !list) return
    const top = i * ROW
    if (top >= list.scrollTop && top + ROW <= list.scrollTop + height) return
    list.scrollTop = center ? Math.max(0, top - height / 2 + ROW / 2) : top < list.scrollTop ? top : top + ROW - height
  }

  function toggle(path: string) {
    if (ed.expanded.has(path)) ed.expanded.delete(path)
    else ed.expanded.add(path)
  }

  function rowClick(r: TreeRow) {
    ed.treeSel = r.path
    if (r.dir) toggle(r.path)
    else void ed.open(r.path, { preview: true, focus: false })
  }

  function rowOpen(r: TreeRow) {
    if (!r.dir) void ed.open(r.path)
  }

  /** 트리·걸러 낸 목록에서 키보드 (↑↓ 고르기, ←→ 접고 펴기, Enter 열기, 글자를 치면 거르기) */
  let previewTimer: ReturnType<typeof setTimeout> | undefined
  function move(to: number) {
    const r = rows[Math.max(0, Math.min(rows.length - 1, to))]
    if (!r) return
    ed.treeSel = r.path
    scrollToRow(r.path)
    clearTimeout(previewTimer)
    // 고른 파일을 미리보기 탭에 (빠르게 지나가는 파일은 읽지 않는다)
    if (!r.dir) previewTimer = setTimeout(() => ed.treeSel === r.path && void ed.open(r.path, { preview: true, focus: false }), 120)
  }

  function treeKey(e: KeyboardEvent) {
    if (e.ctrlKey || e.altKey || e.metaKey) return
    const i = rows.findIndex((r) => r.path === ed.treeSel)
    const r = rows[i]
    switch (e.key) {
      case 'ArrowDown':
        move(i + 1)
        break
      case 'ArrowUp':
        move(i === -1 ? 0 : i - 1)
        break
      case 'PageDown':
        move(i + Math.floor(height / ROW))
        break
      case 'PageUp':
        move(i - Math.floor(height / ROW))
        break
      case 'Home':
        move(0)
        break
      case 'End':
        move(rows.length - 1)
        break
      case 'ArrowRight':
        if (!r?.dir) return
        if (!r.open) toggle(r.path)
        else move(i + 1)
        break
      case 'ArrowLeft': {
        if (!r) return
        if (r.dir && r.open) {
          toggle(r.path)
          break
        }
        // 부모 폴더로
        for (let j = i - 1; j >= 0; j--) {
          if (rows[j].depth < r.depth) {
            move(j)
            break
          }
        }
        break
      }
      case 'Enter':
        if (!r) return
        if (r.dir) toggle(r.path)
        else void ed.open(r.path)
        break
      case 'Escape':
        if (!query) return
        query = ''
        break
      default:
        // 글자를 치면 거르기 칸으로 (IntelliJ의 빠른 찾기처럼)
        if (e.key.length === 1 && e.key !== ' ') {
          query += e.key
          filterInput?.focus()
          e.preventDefault()
        }
        return
    }
    e.preventDefault()
  }

  function filterKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      query = ''
      list?.focus()
      return
    }
    if (e.key === 'Enter' && !ed.treeSel && rows.length) ed.treeSel = rows[0].path
    if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Enter'].includes(e.key)) treeKey(e)
  }

  // 거르는 글자가 바뀌면 맨 위(가장 잘 맞는 파일)를 고른다. 파일 목록만 다시 읽었으면 고른 것을 둔다
  let lastQuery = ''
  $effect(() => {
    const f = found
    const q = query
    if (!f) {
      lastQuery = ''
      return
    }
    untrack(() => {
      const changed = q !== lastQuery
      lastQuery = q
      if (changed || !f.list.includes(ed.treeSel ?? '')) ed.treeSel = f.list[0] ?? null
      if (changed && list) list.scrollTop = 0
    })
  })

  /** 지금 파일을 트리에서 찾기 (IntelliJ의 Select Opened File) */
  function locate() {
    const p = ed.active
    if (!p) return
    query = ''
    ed.select(p, false)
  }

  function workRef(path: string): FileRef {
    const s = repo.status
    const c = s?.conflicted.find((f) => f.path === path)
    const u = s?.unstaged.find((f) => f.path === path)
    const st = s?.staged.find((f) => f.path === path)
    const work = c ? { group: 'conflicted' as const, file: c } : u ? { group: 'unstaged' as const, file: u } : st ? { group: 'staged' as const, file: st } : undefined
    return { path, work, deleted: changes.get(path) === 'D' }
  }

  function rowMenu(e: MouseEvent, r: TreeRow) {
    ed.treeSel = r.path
    if (r.dir) {
      const items: MenuEntry[] = [
        { label: ed.expanded.has(r.path) ? '접기' : '펼치기', icon: r.open ? 'chevron-down' : 'chevron-right', action: () => toggle(r.path) },
        { label: '아래 모두 펼치기', action: () => expandAll(r.path) },
        'separator',
        { label: '탐색기에서 보기', icon: 'folder', action: () => app.run(() => app.backend.openPath(`${repo.root}/${r.path}`)) },
        { label: '상대 경로 복사', icon: 'copy', action: () => app.copy(r.path, '경로') },
      ]
      app.openMenu(e, items)
      return
    }
    app.openMenu(e, fileMenu(repo, workRef(r.path)))
  }

  function expandAll(dir: string) {
    const prefix = `${dir}/`
    for (const p of ed.files ?? []) {
      if (!p.startsWith(prefix)) continue
      const parts = p.split('/')
      for (let i = dir.split('/').length; i < parts.length; i++) ed.expanded.add(parts.slice(0, i).join('/'))
    }
    ed.expanded.add(dir)
  }

  function tabMenu(e: MouseEvent, path: string) {
    app.openMenu(e, [
      { label: '닫기', icon: 'x', action: () => void ed.close(path) },
      { label: '다른 탭 모두 닫기', disabled: ed.tabs.length < 2, action: () => void ed.closeOthers(path) },
      { label: '모든 탭 닫기', action: () => void ed.closeAll() },
      { label: '트리에서 찾기', icon: 'locate', action: () => ed.select(path, false) },
      'separator',
      ...fileMenu(repo, workRef(path)),
    ])
  }

  function tabsWheel(e: WheelEvent) {
    if (!tabsEl || e.deltaY === 0) return
    tabsEl.scrollLeft += e.deltaY
    e.preventDefault()
  }

  /** 편집기 쪽 키: Ctrl+F4 탭 닫기 */
  function editorKey(e: KeyboardEvent) {
    if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key === 'F4' && ed.active) {
      e.preventDefault()
      void ed.close(ed.active)
    }
  }

  const eol = $derived(tab?.crlf ? 'CRLF' : 'LF')
  const indentName = $derived(!tab ? '' : tab.indent === '\t' ? '탭' : `공백 ${tab.indent.length}칸`)
  const encName = $derived(!tab ? '' : `${tab.encoding === 'cp949' ? 'CP949 (EUC-KR)' : 'UTF-8'}${tab.bom ? ' BOM' : ''}`)
  const sizeText = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : `${Math.ceil(n / 1024)}KB`)
</script>

<Split key="explore" initial={0.24} min={180}>
  {#snippet a()}
    <div class="left">
      <div class="pane-head">
        <Icon name="explore" size={15} />
        <span class="title">탐색</span>
        <span class="muted small">{ed.filesLoading && !ed.files ? '읽는 중…' : found ? `${found.total.toLocaleString()} / ${(ed.files?.length ?? 0).toLocaleString()}개` : `${(ed.files?.length ?? 0).toLocaleString()}개`}</span>
        <span class="grow"></span>
        <button class="ghost icon-only" title="지금 파일을 트리에서 찾기" disabled={!ed.active} onclick={locate}><Icon name="locate" size={14} /></button>
        <button class="ghost icon-only" title="모두 접기" onclick={() => ed.expanded.clear()}><Icon name="collapse" size={14} /></button>
        <button class="ghost icon-only" title="파일 목록 다시 읽기" onclick={() => ed.loadFiles()}><Icon name="refresh" size={14} /></button>
      </div>
      <div class="q">
        <input type="search" placeholder="파일 이름으로 거르기 (글자 순서대로, *·?로 패턴)" bind:value={query} bind:this={filterInput} onkeydown={filterKey} />
      </div>
      <div
        class="list"
        bind:this={list}
        bind:clientHeight={height}
        onscroll={(e) => (scrollTop = (e.currentTarget as HTMLDivElement).scrollTop)}
        tabindex="0"
        onkeydown={treeKey}
        role="tree"
        aria-label="저장소 파일"
      >
        {#if ed.files && !rows.length}
          <div class="none muted">{found ? '맞는 파일이 없습니다' : '파일이 없습니다'}</div>
        {/if}
        <div style="height:{rows.length * ROW}px; position:relative">
          <div style="transform:translateY({start * ROW}px)">
            {#each rows.slice(start, end) as r (r.path + (r.dir ? '/' : ''))}
              {@const st = r.dir ? undefined : changes.get(r.path)}
              {@const t = r.dir ? undefined : ed.tab(r.path)}
              <button
                class="row"
                class:sel={ed.treeSel === r.path}
                tabindex="-1"
                style="padding-left:{6 + r.depth * 14}px"
                title={found ? r.path : st ? `${r.path} (${statusName(st)})` : r.path}
                onclick={() => rowClick(r)}
                ondblclick={() => rowOpen(r)}
                oncontextmenu={(e) => rowMenu(e, r)}
              >
                {#if r.dir}
                  <span class="tw"><Icon name={r.open ? 'chevron-down' : 'chevron-right'} size={12} /></span>
                  <span class="ic dir"><Icon name="folder" size={14} /></span>
                  <span class="name {dirs.has(r.path) ? 'mod' : ''}">{r.name}</span>
                {:else}
                  {#if !found}<span class="tw"></span>{/if}
                  <span class="ic"><Icon name="file" size={14} /></span>
                  <span class="name {tone(st)}" class:opened={!!t}>{r.name}</span>
                  {#if t?.dirty}<span class="dirty" title="저장하지 않은 변경">●</span>{/if}
                  {#if found}<span class="dir-hint">{dirname(r.path)}</span>{/if}
                {/if}
              </button>
            {/each}
          </div>
        </div>
      </div>
    </div>
  {/snippet}
  {#snippet b()}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="right" onkeydown={editorKey}>
      {#if ed.tabs.length}
        <div class="tabs" bind:this={tabsEl} onwheel={tabsWheel} role="tablist">
          {#each ed.tabs as t (t.path)}
            {@const st = changes.get(t.path)}
            <div
              class="tab"
              class:on={t.path === ed.active}
              class:preview={ed.preview === t.path}
              role="tab"
              tabindex="-1"
              aria-selected={t.path === ed.active}
              title="{t.path}{ed.preview === t.path ? ' (미리보기: 고치거나 두 번 누르면 고정)' : ''}"
              onclick={() => ed.select(t.path)}
              ondblclick={() => ed.pin(t.path)}
              onkeydown={(e) => e.key === 'Enter' && ed.select(t.path)}
              onmousedown={(e) => e.button === 1 && e.preventDefault()}
              onauxclick={(e) => e.button === 1 && void ed.close(t.path)}
              oncontextmenu={(e) => tabMenu(e, t.path)}
            >
              <Icon name="file" size={13} />
              <span class="name {tone(st)}">{basename(t.path)}</span>
              {#if t.conflict}<span class="warn-dot" title="다른 곳에서도 바뀜"><Icon name="warning" size={12} /></span>{/if}
              {#if t.dirty}<span class="dirty" title="저장하지 않은 변경">●</span>{/if}
              <button class="x" title="닫기 (가운데 버튼, Ctrl+F4)" onclick={(e) => (e.stopPropagation(), void ed.close(t.path))}><Icon name="x" size={12} /></button>
            </div>
          {/each}
        </div>
      {/if}
      {#if tab}
        <div class="pane-head">
          <span class="path mono" title={tab.path}>
            {#if dirname(tab.path)}<span class="muted dir">{dirname(tab.path)}/</span>{/if}<b class={tone(tabSt)}>{basename(tab.path)}</b>
          </span>
          {#if tabSt === '?' || tabSt === 'A'}
            <span class="chg new" title="마지막 커밋에 없는 새 파일이라 모든 줄이 새로 생긴 것입니다">새 파일</span>
          {:else if tabSt && tabSt !== 'D' && !tab.binary && !tab.tooLarge}
            {#if app.settings.exploreChanges && tab.changes}
              <span class="chg" title="마지막 커밋과 다른 곳. 초록 줄은 바뀌거나 더한 줄, 빨간 칸은 지운 줄입니다{tab.changes.count ? '' : ' (줄 끝·권한만 바뀌었거나 편집기에서 되돌렸습니다)'}">{changeText(tab.changes)}</span>
              <button class="ghost icon-only" title="이전 변경 (Shift+F7)" disabled={!tab.changes.count} onclick={() => ed.nextChange(-1)}><Icon name="chevron-up" size={14} /></button>
              <button class="ghost icon-only" title="다음 변경 (F7)" disabled={!tab.changes.count} onclick={() => ed.nextChange(1)}><Icon name="chevron-down" size={14} /></button>
            {/if}
            <button class="ghost" class:on={app.settings.exploreChanges} title="편집기 안에 마지막 커밋과 다른 곳 표시 (켜고 끄기)" onclick={toggleChanges}><Icon name="compare" size={14} />변경 표시</button>
          {/if}
          <span class="grow"></span>
          {#if app.canWrite && !tab.binary && !tab.tooLarge}
            <button class="ghost" title="저장 (Ctrl+S)" disabled={(!tab.dirty && !tab.conflict && !tab.missing) || tab.saving || tab.loading} onclick={() => ed.save(tab.path)}>
              <Icon name="save" size={14} />{tab.saving ? '저장 중…' : '저장'}
            </button>
          {/if}
          <button class="ghost" title="이 파일의 커밋 이력" onclick={() => repo.openFileHistory({ path: tab.path })}><Icon name="history" size={14} />이력 조회</button>
          <button class="ghost" title="줄마다 마지막으로 바꾼 커밋" onclick={() => repo.openFileHistory({ path: tab.path, tab: 'blame' })}><Icon name="blame" size={14} />Blame</button>
        </div>
        {#if tab.conflict}
          <div class="banner warn">
            <Icon name="warning" size={14} />
            <span class="msg">편집하는 동안 다른 곳(AI 등)에서도 이 파일이 바뀌었습니다. 저장하면 덮어쓸지 묻습니다.</span>
            <button class="ghost" onclick={() => ed.reload(tab.path)}>디스크 내용으로 다시 읽기 (내 변경 버림)</button>
            {#if app.canWrite}<button class="ghost danger" onclick={() => ed.save(tab.path)}>내 내용으로 덮어쓰기…</button>{/if}
          </div>
        {:else if tab.missing}
          <div class="banner warn">
            <Icon name="warning" size={14} />
            <span class="msg">디스크에서 이 파일이 지워졌거나 옮겨졌습니다.{tab.dirty ? ' 저장하면 다시 만듭니다.' : ''}</span>
            <button class="ghost" onclick={() => ed.close(tab.path)}>탭 닫기</button>
          </div>
        {/if}
        {#if tab.tooLarge}
          <div class="banner">
            <Icon name="eye" size={14} />
            <span class="msg">파일이 커서({sizeText(tab.size)}) 앞부분만 읽기 전용으로 보입니다. 고치려면 바깥 편집기를 쓰세요.</span>
          </div>
        {:else if !app.canWrite && !tab.binary}
          <div class="banner">
            <Icon name="eye" size={14} />
            <span class="msg">감시 전용 모드라 읽기만 합니다. 고치려면 설정에서 감시 전용 모드를 끄세요.</span>
          </div>
        {/if}
      {/if}
      <div class="ed">
        <CodeEditor editors={ed} />
        {#if !tab}
          <div class="empty hints">
            <div>왼쪽 트리에서 파일을 고르세요. 두 번 누르면 탭을 고정합니다</div>
            <dl>
              <dt>Ctrl+Shift+R</dt>
              <dd>파일 찾아 열기</dd>
              <dt>Ctrl+H</dt>
              <dd>내용으로 찾아 열기</dd>
              <dt>Ctrl+S</dt>
              <dd>저장</dd>
              <dt>Ctrl+F · Ctrl+R</dt>
              <dd>찾기 · 바꾸기</dd>
              <dt>Ctrl+G</dt>
              <dd>줄로 이동</dd>
              <dt>F7 · Shift+F7</dt>
              <dd>다음 · 이전 변경 (마지막 커밋과 다른 곳)</dd>
              <dt>Ctrl+D · Ctrl+Y</dt>
              <dd>줄 복제 · 줄 지우기</dd>
              <dt>Ctrl+/</dt>
              <dd>주석</dd>
              <dt>Alt+Shift+↑↓</dt>
              <dd>줄 옮기기</dd>
              <dt>Ctrl+F4</dt>
              <dd>탭 닫기</dd>
            </dl>
          </div>
        {:else if tab.loading}
          <div class="empty muted">읽는 중…</div>
        {:else if tab.error}
          <div class="empty">
            <div class="err">{tab.error}</div>
            <button class="ghost" onclick={() => ed.load(tab.path)}><Icon name="refresh" size={14} />다시 읽기</button>
          </div>
        {:else if tab.binary}
          <div class="empty">
            <div class="muted">이진 파일이라 편집기로 열지 않습니다 ({sizeText(tab.size)})</div>
            <button class="ghost" onclick={() => app.run(() => app.backend.openPath(`${repo.root}/${tab.path}`))}><Icon name="external" size={14} />기본 앱으로 열기</button>
          </div>
        {/if}
      </div>
      {#if tab && !tab.binary && !tab.error && !tab.loading}
        <div class="status">
          <span>{ed.cursor.line}:{ed.cursor.col}{ed.cursor.sel ? ` (${ed.cursor.sel.toLocaleString()}자 선택)` : ''}</span>
          {#if tab.reloaded}<span class="muted" title="다른 곳(AI 등)에서 바뀐 내용을 편집기에 다시 읽은 시각">다시 읽음 {dateTime(tab.reloaded / 1000, true).slice(-8)}</span>{/if}
          <span class="grow"></span>
          {#if readOnly}<span class="ro">읽기 전용</span>{/if}
          <span>{indentName}</span>
          <span>{eol}</span>
          <span>{encName}</span>
        </div>
      {/if}
    </div>
  {/snippet}
</Split>

<style>
  .left,
  .right {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-width: 0;
  }
  .small {
    font-size: 12px;
  }
  .icon-only {
    padding: 0 5px;
  }
  .q {
    padding: 6px 8px;
    border-bottom: 1px solid var(--border);
  }
  .q input {
    width: 100%;
  }
  .list {
    flex: 1;
    min-height: 0;
    overflow: auto;
    outline: none;
    position: relative;
  }
  .none {
    position: absolute;
    inset: 12px 0 auto;
    text-align: center;
    font-size: 12px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 4px;
    width: 100%;
    height: 22px;
    padding-right: 8px;
    border: 0;
    border-radius: 0;
    background: none;
    color: var(--text);
    text-align: left;
    white-space: nowrap;
    cursor: default;
  }
  .row:hover {
    background: var(--hover);
  }
  .row.sel {
    background: var(--sel-inactive);
  }
  .list:focus-within .row.sel {
    background: var(--sel);
  }
  .tw {
    display: inline-grid;
    place-items: center;
    width: 12px;
    flex: none;
    color: var(--muted);
  }
  .ic {
    display: inline-grid;
    flex: none;
    color: var(--muted);
  }
  .ic.dir {
    color: var(--hl-meta);
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .name.opened {
    font-weight: 600;
  }
  .dir-hint {
    min-width: 0;
    margin-left: 4px;
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--muted);
    font-size: 12px;
  }
  .mod {
    color: var(--st-modified);
  }
  .add {
    color: var(--st-added);
  }
  .new {
    color: var(--st-untracked);
  }
  .del {
    color: var(--st-deleted);
    text-decoration: line-through;
  }
  .ren {
    color: var(--st-renamed);
  }
  .conflict {
    color: var(--st-conflict);
  }
  .dirty {
    flex: none;
    color: var(--accent-text);
    font-size: 10px;
  }

  .tabs {
    display: flex;
    flex: none;
    height: 30px;
    overflow-x: auto;
    overflow-y: hidden;
    background: var(--panel);
    border-bottom: 1px solid var(--border);
    scrollbar-width: thin;
  }
  .tab {
    display: flex;
    align-items: center;
    gap: 5px;
    flex: none;
    max-width: 240px;
    padding: 0 4px 0 10px;
    border-right: 1px solid var(--border);
    color: var(--text-2);
    font-size: 12.5px;
    white-space: nowrap;
    cursor: default;
    user-select: none;
  }
  .tab:hover {
    background: var(--hover);
  }
  .tab.on {
    background: var(--bg);
    color: var(--text);
    box-shadow: inset 0 -2px 0 var(--accent);
  }
  .tab.preview .name {
    font-style: italic;
  }
  .tab .name {
    min-width: 0;
  }
  .warn-dot {
    display: inline-grid;
    color: var(--st-conflict);
  }
  .x {
    display: inline-grid;
    place-items: center;
    width: 18px;
    height: 18px;
    padding: 0;
    border: 0;
    border-radius: 3px;
    background: none;
    color: var(--faint);
  }
  .x:hover {
    background: var(--hover);
    color: var(--text);
  }
  .chg {
    flex: none;
    padding: 1px 7px;
    border-radius: 9px;
    background: color-mix(in srgb, var(--st-modified) 18%, transparent);
    color: var(--st-modified);
    font-size: 11.5px;
    font-weight: 600;
    white-space: nowrap;
  }
  .chg.new {
    background: color-mix(in srgb, var(--st-untracked) 18%, transparent);
    color: var(--st-untracked);
  }
  /* 좁으면 폴더 쪽부터 줄인다 (파일 이름은 그대로) */
  .path {
    display: flex;
    min-width: 0;
    white-space: nowrap;
    font-size: 12px;
  }
  .path .dir {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .path b {
    flex: none;
  }
  .banner {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: none;
    padding: 5px 10px;
    border-bottom: 1px solid var(--border);
    background: var(--panel);
    color: var(--text-2);
    font-size: 12px;
  }
  .banner.warn {
    background: color-mix(in srgb, var(--st-conflict) 14%, var(--panel));
    color: var(--text);
  }
  .banner .msg {
    flex: 1;
    min-width: 0;
  }
  .danger {
    color: var(--err);
  }
  .ed {
    position: relative;
    flex: 1;
    min-height: 0;
  }
  .ed .empty {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
  }
  .err {
    color: var(--err);
  }
  .hints {
    color: var(--muted);
    font-size: 12.5px;
  }
  .hints dl {
    display: grid;
    grid-template-columns: auto auto;
    gap: 4px 14px;
    margin: 6px 0 0;
  }
  .hints dt {
    justify-self: end;
    color: var(--text-2);
    font-family: var(--font-mono);
    font-size: 12px;
  }
  .hints dd {
    margin: 0;
  }
  .status {
    display: flex;
    align-items: center;
    gap: 14px;
    flex: none;
    height: 22px;
    padding: 0 10px;
    border-top: 1px solid var(--border);
    background: var(--panel);
    color: var(--text-2);
    font-size: 11.5px;
    white-space: nowrap;
  }
  .status .grow {
    flex: 1;
  }
  .ro {
    color: var(--st-conflict);
  }
</style>
