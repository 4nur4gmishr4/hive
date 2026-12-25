<script lang="ts">
  import {
    defaultConfig,
    cloneConfig,
    workloadNames,
    strategyNames,
    configError,
  } from '../lib/model';
  import type { JobConfig, Workload, Strategy } from '../lib/model';
  import Icon from './Icon.svelte';
  let {
    running = false,
    onstart,
  }: { running?: boolean; onstart: (c: JobConfig, s: Strategy) => void } = $props();
  let kind: Workload = $state('fractal');
  let configs = $state(structuredClone(defaultConfig));
  let strategy: Strategy = $state('pull');
  let error = $state('');
  const options = [
    { id: 'fractal' as const, icon: 'fractal', sub: 'Parallel pixel tiles' },
    { id: 'montecarlo' as const, icon: 'montecarlo', sub: 'Seeded random samples' },
    { id: 'primes' as const, icon: 'primes', sub: 'Segmented sieve' },
    { id: 'matrix' as const, icon: 'matrix', sub: 'Block multiplication' },
  ];
  let config = $derived(configs[kind]);
  const fields: Record<
    Workload,
    { key: string; label: string; min: number; max: number; step: number }[]
  > = {
    fractal: [
      { key: 'width', label: 'Width (px)', min: 64, max: 4096, step: 1 },
      { key: 'height', label: 'Height (px)', min: 64, max: 4096, step: 1 },
      { key: 'tile', label: 'Tile (px)', min: 32, max: 256, step: 1 },
      { key: 'iterations', label: 'Iterations', min: 20, max: 3000, step: 1 },
      { key: 'centerX', label: 'Center X', min: -4, max: 4, step: 0.01 },
      { key: 'centerY', label: 'Center Y', min: -4, max: 4, step: 0.01 },
      { key: 'zoom', label: 'Zoom', min: 0.1, max: 1000000, step: 0.1 },
    ],
    montecarlo: [
      { key: 'samples', label: 'Samples', min: 1000, max: 100000000, step: 1 },
      { key: 'chunk', label: 'Samples per task', min: 1000, max: 1000000, step: 1 },
      { key: 'seed', label: 'Seed', min: 0, max: 4294967295, step: 1 },
    ],
    primes: [
      { key: 'start', label: 'Start (inclusive)', min: 0, max: 50000000, step: 1 },
      { key: 'end', label: 'End (inclusive)', min: 0, max: 50000000, step: 1 },
      { key: 'chunk', label: 'Segment size', min: 1000, max: 200000, step: 1 },
    ],
    matrix: [
      { key: 'size', label: 'Matrix size (N × N)', min: 8, max: 512, step: 1 },
      { key: 'block', label: 'Block size', min: 8, max: 64, step: 1 },
      { key: 'seed', label: 'Seed', min: 0, max: 4294967295, step: 1 },
    ],
  };
  function set(key: string, value: number) {
    (config.params as unknown as Record<string, number>)[key] = value;
  }
  function start() {
    error = configError(config) || '';
    if (!error) {
      try {
        onstart(cloneConfig(config), strategy);
      } catch (e) {
        error = String(e);
      }
    }
  }
</script>

<section class="panel">
  <div class="panel-heading">
    <div>
      <h2>Workload studio</h2>
      <p>Configure a reproducible computation.</p>
    </div>
    <button
      class="button small"
      disabled={running}
      onclick={() => {
        configs[kind] = cloneConfig(defaultConfig[kind]);
        error = '';
      }}
    >
      Reset
    </button>
  </div>
  <div class="workload-grid">
    {#each options as o}<button
        class={['workload-option', { active: kind === o.id }]}
        onclick={() => {
          kind = o.id;
          error = '';
        }}
        disabled={running}
      >
        <Icon name={o.icon} size={18} /><strong>{workloadNames[o.id]}</strong><span>{o.sub}</span>
      </button>{/each}
  </div>
  <div class="fields">
    {#each fields[kind] as f}<label>
        {f.label}<input
          type="number"
          min={f.min}
          max={f.max}
          step={f.step}
          value={(config.params as unknown as Record<string, number>)[f.key]}
          oninput={(e) => set(f.key, e.currentTarget.valueAsNumber)}
          disabled={running}
        />
      </label>{/each}
  </div>
  <label class="strategy-label">
    Scheduling strategy<select bind:value={strategy} disabled={running}>
      {#each Object.entries(strategyNames) as [key, name]}<option value={key}>{name}</option>{/each}
    </select>
  </label>
  <div class="actionbar">
    <p>Compute is limited to fixed, validated mathematical kernels.</p>
    <button class="button primary" disabled={running} onclick={start}>
      <Icon name="play" size={15} /> Start workload
    </button>
  </div>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</section>
