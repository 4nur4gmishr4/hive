<script lang="ts">
  let { name, size = 16 }: { name: string; size?: number } = $props();
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.5"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
>
  {#if name === 'overview'}<path d="M3 3h8v8H3zM13 3h8v5h-8zM3 13h8v8H3zM13 10h8v11h-8z" />
  {:else if name === 'workloads'}<path d="M4 20V4h16M6 16l4-5 4 3 6-7" />
  {:else if name === 'devices'}<path d="M3 4h13v11H3zM6 19h7M9.5 15v4M18 10h4v10h-4z" />
  {:else if name === 'tasks'}<path d="M4 5h16M4 12h16M4 19h16M8 3v4M15 10v4M11 17v4" />
  {:else if name === 'benchmarks'}<path d="M3 20h18M5 20V10h3v10M11 20V4h3v16M17 20v-7h3v7" />
  {:else if name === 'events'}<path d="M3 5l5 5-5 5M11 15h10M11 19h10" />
  {:else if name === 'history'}<path d="M3 10a9 9 0 1 1 2 8M3 4v6h6M12 7v5l4 2" />
  {:else if name === 'settings'}<path d="M4 5h16M4 12h16M4 19h16M8 2v6M16 9v6M10 16v6" />
  {:else if name === 'sun'}<circle cx="12" cy="12" r="4" /><path
      d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"
    />
  {:else if name === 'moon'}<path d="M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11z" />
  {:else if name === 'arrow'}<path d="M5 12h14m-6-6 6 6-6 6" />
  {:else if name === 'play'}<path d="M8 5l12 7-12 7z" fill="currentColor" />
  {:else if name === 'copy'}<rect x="8" y="8" width="12" height="12" rx="2" /><path
      d="M16 4H6a2 2 0 0 0-2 2v10"
    />
  {:else if name === 'download'}<path d="M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4" />
  {:else if name === 'close'}<path d="m5 5 14 14M19 5 5 19" />
  {:else if name === 'matrix'}<path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z" />
  {:else if name === 'primes'}<path d="M8 3 5 21M17 3l-3 18M3 9h18M3 15h18" />
  {:else if name === 'montecarlo'}<path d="M3 20h18M3 5v15M6 16l4-7 5 5 5-7" />
  {:else if name === 'fractal'}<path d="M3 4h18v16H3zM12 6v12M6 12h12M8 8l8 8M16 8l-8 8" />
  {:else}<circle cx="12" cy="12" r="7" />{/if}
</svg>
