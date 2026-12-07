<script lang="ts">
  // 코드·diff 보기 위의 찾기 줄 (Ctrl+F). 모든 줄에서 찾는다.
  // Enter·F3 다음, Shift+Enter·Shift+F3 이전, Esc 닫기, Alt+C·W·X 대소문자·단어·정규식
  import { findQuery as q, type Finder } from '../find.svelte'
  import Icon from './Icon.svelte'

  let { finder }: { finder: Finder } = $props()
  let input: HTMLInputElement | undefined = $state()

  $effect(() => {
    void finder.focusSeq
    if (!input) return
    input.focus()
    input.select()
  })

  function onkey(e: KeyboardEvent) {
    let done = true
    if (e.key === 'Enter' || e.key === 'F3') finder.step(e.shiftKey ? -1 : 1)
    else if (e.key === 'Escape') finder.close()
    else if (e.altKey && e.code === 'KeyC') q.caseSensitive = !q.caseSensitive
    else if (e.altKey && e.code === 'KeyW') q.wholeWord = !q.wholeWord
    else if (e.altKey && e.code === 'KeyX') q.regex = !q.regex
    else done = false
    if (done) e.preventDefault()
    // 입력하는 키가 바깥(내용으로 찾기의 결과 목록 등)으로 새지 않게. Ctrl 조합·F5 같은 창 단축키는 그대로 보낸다
    if (done || !(e.ctrlKey || e.metaKey || /^F\d+$/.test(e.key))) e.stopPropagation()
  }

  const status = $derived.by(() => {
    if (finder.invalid) return '정규식 오류'
    if (!q.text.trim()) return ''
    if (!finder.count) return '결과 없음'
    return `${finder.at + 1}/${finder.count}${finder.result.truncated ? '+' : ''}`
  })
  const none = $derived(finder.invalid || (!!q.text.trim() && !finder.count))
</script>

<div class="fbar" role="search">
  <Icon name="search" size={13} />
  <input bind:this={input} class:none bind:value={q.text} placeholder="찾기 (모든 줄)" spellcheck="false" onkeydown={onkey} />
  <button class="tg" class:on={q.caseSensitive} title="대소문자 구분 (Alt+C)" onclick={() => (q.caseSensitive = !q.caseSensitive)}>Cc</button>
  <button class="tg" class:on={q.wholeWord} title="단어 단위 (Alt+W)" onclick={() => (q.wholeWord = !q.wholeWord)}>W</button>
  <button class="tg" class:on={q.regex} title="정규식 (Alt+X)" onclick={() => (q.regex = !q.regex)}>.*</button>
  <span class="cnt" class:none>{status}</span>
  <button class="ib" title="이전 (Shift+Enter, Shift+F3)" disabled={!finder.count} onclick={() => finder.step(-1)}><Icon name="chevron-up" size={14} /></button>
  <button class="ib" title="다음 (Enter, F3)" disabled={!finder.count} onclick={() => finder.step(1)}><Icon name="chevron-down" size={14} /></button>
  <span class="grow"></span>
  <button class="ib" title="닫기 (Esc)" onclick={() => finder.close()}><Icon name="x" size={13} /></button>
</div>

<style>
  .fbar {
    display: flex;
    flex: none;
    align-items: center;
    gap: 4px;
    height: 30px;
    padding: 0 6px 0 10px;
    border-bottom: 1px solid var(--border-strong);
    background: var(--panel);
    color: var(--muted);
    font-family: var(--font-ui);
    font-size: 12px;
  }
  input {
    width: 260px;
    height: 22px;
    margin-left: 2px;
    padding: 0 6px;
    border: 1px solid var(--input-border);
    border-radius: 4px;
    outline: none;
    background: var(--input-bg);
    color: var(--text);
    font-family: var(--font-mono);
    font-size: 12px;
  }
  input:focus {
    border-color: var(--accent);
  }
  input.none {
    border-color: var(--err);
  }
  .tg {
    min-width: 26px;
    height: 22px;
    padding: 0 5px;
    border: 1px solid transparent;
    border-radius: 4px;
    background: none;
    color: var(--text-2);
    font-family: var(--font-mono);
    font-size: 11.5px;
    cursor: pointer;
  }
  .tg:hover {
    background: var(--hover);
  }
  .tg.on {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 22%, transparent);
    color: var(--text);
  }
  .cnt {
    min-width: 64px;
    padding: 0 6px;
    color: var(--text-2);
    white-space: nowrap;
  }
  .cnt.none {
    color: var(--err);
  }
  .ib {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 22px;
    padding: 0;
    border: 0;
    border-radius: 4px;
    background: none;
    color: var(--text-2);
    cursor: pointer;
  }
  .ib:hover:not(:disabled) {
    background: var(--hover);
    color: var(--text);
  }
  .ib:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .grow {
    flex: 1;
  }
</style>
