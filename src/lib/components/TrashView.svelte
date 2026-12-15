<script lang="ts">
  // 버린 변경: 변경 버리기·부분 버리기·이 버전으로 되돌리기·편집기 저장으로 사라진 파일 내용 (NanoGit 데이터 폴더에 30일).
  // 고르면 그때 버린 내용을 diff로 보여 주고(버린 뒤 → 버리기 전), 되살리면 그 변경을 지금 파일에 다시 넣는다.
  import * as act from '../actions'
  import { errorMessage } from '../api'
  import { basename, dirname, relative } from '../format'
  import { app, type Repo } from '../state.svelte'
  import type { TextBlob, TrashEntry, TrashFile } from '../types'
  import DiffView from './DiffView.svelte'
  import Icon from './Icon.svelte'
  import Split from './Split.svelte'

  let { repo }: { repo: Repo } = $props()

  let pick = $state<{ id: string; slot: number } | null>(null)
  let blob = $state<TextBlob | null>(null)
  let error = $state<string | null>(null)
  let loading = $state(false)
  let now = $state(Date.now())
  let seq = 0

  $effect(() => {
    const t = setInterval(() => (now = Date.now()), 30_000)
    return () => clearInterval(t)
  })

  const entries = $derived(repo.trash ?? [])
  const entry = $derived(pick ? entries.find((e) => e.id === pick!.id) : undefined)
  const file = $derived(entry?.files.find((f) => f.slot === pick!.slot))
  const fileCount = $derived(entries.reduce((s, e) => s + e.files.length, 0))

  // 처음엔 가장 최근 것을 고르고, 고른 것이 지워지면 다시 고른다
  $effect(() => {
    if (file || !entries.length) {
      if (!entries.length) pick = null
      return
    }
    pick = { id: entries[0].id, slot: entries[0].files[0].slot }
  })

  $effect(() => {
    const p = pick
    const ws = app.settings.ignoreWhitespace
    if (!p) {
      blob = null
      return
    }
    const my = ++seq
    loading = true
    error = null
    app.backend
      .trashDiff(repo.root, p.id, p.slot, { ignoreWhitespace: ws })
      .then((b) => {
        if (my === seq) blob = b
      })
      .catch((e) => {
        if (my === seq) {
          error = errorMessage(e)
          blob = null
        }
      })
      .finally(() => {
        if (my === seq) loading = false
      })
  })

  const when = (t: number) => new Date(t).toLocaleString('ko-KR')

  function fileMenu(e: MouseEvent, en: TrashEntry, f: TrashFile) {
    pick = { id: en.id, slot: f.slot }
    app.openMenu(e, [
      ...(app.canWrite ? [{ label: '이 파일 되살리기', icon: 'undo' as const, action: () => act.reviveTrash(repo, en, [f.slot]) }] : []),
      { label: '이력 조회', icon: 'history', action: () => repo.openFileHistory({ path: f.path }) },
      { label: '탐색에서 열기 (편집)', icon: 'explore', action: () => repo.openInExplorer(f.path) },
      'separator',
      { label: '경로 복사', icon: 'copy', action: () => app.copy(f.path, '경로') },
    ])
  }

  function entryMenu(e: MouseEvent, en: TrashEntry) {
    app.openMenu(e, [
      ...(app.canWrite ? [{ label: en.files.length > 1 ? `모두 되살리기 (${en.files.length})` : '되살리기', icon: 'undo' as const, action: () => act.reviveTrash(repo, en) }] : []),
      { label: '보관함에서 지우기…', icon: 'trash', danger: true, action: () => act.removeTrash(repo, en) },
    ])
  }

  function onkey(e: KeyboardEvent) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const flat = entries.flatMap((en) => en.files.map((f) => ({ id: en.id, slot: f.slot })))
    const i = flat.findIndex((x) => x.id === pick?.id && x.slot === pick?.slot)
    const next = flat[Math.max(0, Math.min(flat.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]
    if (!next) return
    e.preventDefault()
    pick = next
    ;(e.currentTarget as HTMLElement).querySelector<HTMLElement>(`[data-k="${next.id}:${next.slot}"]`)?.scrollIntoView({ block: 'nearest' })
  }
</script>

<Split key="trash" initial={0.36} min={240}>
  {#snippet a()}
    <div class="lists">
      <div class="pane-head">
        <span class="title" title={entries.length ? `${entries.length}개 · 파일 ${fileCount}개` : ''}>버린 변경</span>
        <span class="grow"></span>
        <button class="ghost" title="다시 읽기" onclick={() => repo.refreshTrash()}><Icon name="refresh" size={13} /></button>
        {#if entries.length}<button class="ghost" onclick={() => act.removeTrash(repo, null)}>모두 지우기</button>{/if}
      </div>
      <div class="note muted">
        버리거나 덮어쓴 파일을 30일 동안 남깁니다. 고르면 그때 버린 내용이 보이고, 되살리면 그 변경을 지금 파일에 다시 넣습니다.
      </div>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div class="scroll" role="listbox" tabindex="0" aria-label="버린 변경" onkeydown={onkey}>
        {#each entries as en (en.id)}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div class="entry" title={when(en.time)} oncontextmenu={(e) => entryMenu(e, en)}>
            <Icon name={en.kind === 'save' ? 'save' : en.kind === 'restore' ? 'history' : 'trash'} size={13} />
            <span class="kind" title={act.trashKind(en)}>{act.trashKind(en)}</span>
            <span class="time muted">{relative(en.time, now)}</span>
            <span class="grow"></span>
            {#if app.canWrite}
              <button class="gbtn" disabled={!!repo.busy} title={en.files.length > 1 ? `이 항목의 파일 ${en.files.length}개를 모두 되살립니다` : '이 파일을 되살립니다'} onclick={() => act.reviveTrash(repo, en)}>
                <Icon name="undo" size={11} />되살리기
              </button>
            {/if}
            <button class="gbtn icon" title="보관함에서 지우기" onclick={() => act.removeTrash(repo, en)}><Icon name="trash" size={11} /></button>
          </div>
          {#each en.files as f (f.slot)}
            <button
              class="row"
              class:sel={pick?.id === en.id && pick?.slot === f.slot}
              data-k="{en.id}:{f.slot}"
              title={f.path}
              onclick={() => (pick = { id: en.id, slot: f.slot })}
              oncontextmenu={(e) => fileMenu(e, en, f)}
            >
              <Icon name="file" size={13} />
              <span class="name">{basename(f.path)}</span>
              <span class="dir muted">{dirname(f.path)}</span>
              <span class="grow"></span>
              {#if f.gone}<span class="badge" title="버리면서 지운 새 파일입니다">지운 파일</span>{/if}
              {#if f.binary}<span class="badge">이진</span>{/if}
              {#if f.restored}<span class="badge ok" title="{when(f.restored)}에 되살렸습니다">되살림</span>{/if}
            </button>
          {/each}
        {:else}
          <div class="empty-list">
            {#if repo.trash === null}
              읽는 중…
            {:else}
              <Icon name="check" size={22} />
              <div>버린 변경이 없습니다</div>
              <div class="muted">파일 상태에서 "변경 버리기"를 하면 버리기 전 파일이 여기에 남고, 언제든 되살릴 수 있습니다.</div>
            {/if}
          </div>
        {/each}
      </div>
      {#if !app.canWrite}
        <div class="foot muted"><Icon name="eye" size={13} />감시 전용 모드라 보기만 합니다. 되살리려면 설정에서 감시 전용 모드를 끄세요.</div>
      {/if}
    </div>
  {/snippet}
  {#snippet b()}
    <DiffView {blob} {loading} {error} title={file ? `버린 내용 · ${file.path}` : ''} emptyText="버린 변경을 고르면 그때 버린 내용이 보입니다">
      {#snippet actions()}
        {#if file && entry && app.canWrite}
          <button class="ghost" disabled={!!repo.busy || !!file.restored} title={file.restored ? '이미 되살렸습니다' : '이 파일에 버린 변경을 다시 넣습니다'} onclick={() => act.reviveTrash(repo, entry!, [file!.slot])}>
            <Icon name="undo" size={12} />{file.restored ? '되살림' : '되살리기'}
          </button>
        {/if}
      {/snippet}
    </DiffView>
  {/snippet}
</Split>

<style>
  .lists {
    display: flex;
    flex-direction: column;
    height: 100%;
  }
  .note {
    padding: 6px 10px;
    border-bottom: 1px solid var(--border);
    font-size: 11.5px;
    line-height: 1.45;
  }
  .scroll {
    flex: 1;
    min-height: 0;
    overflow: auto;
    outline: none;
  }
  .entry {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 10px;
    border-bottom: 1px solid var(--border);
    background: var(--panel-2);
    color: var(--text-2);
    font-size: 12px;
    position: sticky;
    top: 0;
    z-index: 1;
  }
  .kind {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    font-weight: 600;
    white-space: nowrap;
  }
  .time {
    flex: none;
    white-space: nowrap;
  }
  .grow {
    flex: 1;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    height: 24px;
    padding: 0 10px 0 22px;
    border: 0;
    background: none;
    color: var(--text);
    font-size: 12.5px;
    text-align: left;
    cursor: default;
  }
  .row:hover {
    background: var(--hover);
  }
  .row.sel {
    background: var(--sel);
  }
  .name {
    white-space: nowrap;
  }
  .dir {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 11.5px;
  }
  .badge {
    flex: none;
    padding: 0 5px;
    border: 1px solid var(--border-strong);
    border-radius: 4px;
    color: var(--muted);
    font-size: 10.5px;
  }
  .badge.ok {
    border-color: color-mix(in srgb, var(--ok) 60%, transparent);
    color: var(--ok);
  }
  .gbtn {
    flex: none;
    display: inline-flex;
    white-space: nowrap;
    align-items: center;
    gap: 3px;
    height: 18px;
    padding: 0 6px;
    border: 1px solid var(--border-strong);
    border-radius: 4px;
    background: var(--bg);
    color: var(--text-2);
    font-size: 11px;
    font-weight: 400;
    cursor: pointer;
  }
  .gbtn.icon {
    padding: 0 4px;
  }
  .gbtn:hover:not(:disabled) {
    border-color: var(--accent);
    color: var(--text);
  }
  .empty-list {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 40px 24px;
    color: var(--text-2);
    font-size: 12.5px;
    text-align: center;
    line-height: 1.5;
  }
  .foot {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    border-top: 1px solid var(--border);
    font-size: 11.5px;
  }
</style>
