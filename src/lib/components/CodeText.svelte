<script lang="ts">
  // 코드 한 줄: 구문 강조 조각이 있으면 색을 입히고, 바뀐 부분(mark)과 찾은 곳(find)은 배경으로 표시한다
  import type { FindRange } from '../find'
  import { paint, type Tok } from '../highlight'

  let { text, toks = null, mark, find }: { text: string; toks?: Tok[] | null; mark?: [number, number]; find?: FindRange[] } = $props()

  const parts = $derived(toks || mark || find?.length ? paint(text, toks, mark, find) : null)
</script>

{#if parts}{#each parts as p, i (i)}{#if p.f}<mark class="fm {p.c}" class:cur={p.f === 2}>{p.t}</mark>{:else if p.m}<mark class={p.c}>{p.t}</mark>{:else if p.c}<span class={p.c}>{p.t}</span>{:else}{p.t}{/if}{/each}{:else}{text}{/if}
