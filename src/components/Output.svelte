<script lang="ts">
  import type { JobSnapshot, JobConfig, Strategy } from '../lib/model';
  import { Coordinator } from '../lib/coordinator';
  import { download } from '../lib/storage';
  import Icon from './Icon.svelte';
  let {
    job,
    engine,
    revision,
    onexplore,
  }: {
    job: JobSnapshot | null;
    engine: Coordinator;
    revision: number;
    onexplore: (c: JobConfig, s: Strategy) => void;
  } = $props();
  let canvas: HTMLCanvasElement | undefined = $state();
  const points = $derived(job?.result.convergence || []);
  const path = $derived(
    points
      .map((p, i) => {
        const x = 24 + (p.samples / Math.max(1, points.at(-1)?.samples || 1)) * 552,
          y = 155 - Math.min(140, Math.max(0, ((p.value - 2.9) / 0.48) * 140));
        return `${i ? 'L' : 'M'}${x},${y}`;
      })
      .join(' '),
  );
  $effect(() => {
    const _ = revision;
    if (!canvas || !job || job.config.kind !== 'fractal') return;
    const pixels = engine.getImage();
    const { width, height } = job.config.params;
    if (pixels) {
      canvas.width = width;
      canvas.height = height;
      canvas
        .getContext('2d')
        ?.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
    }
  });
  function explore(factor: number, point?: { x: number; y: number }) {
    if (job?.status !== 'completed' || job.config.kind !== 'fractal') return;
    const p = { ...job.config.params };
    if (point) {
      const scale = 3.2 / (p.width * p.zoom);
      p.centerX += (point.x - p.width / 2) * scale;
      p.centerY += (point.y - p.height / 2) * scale;
    }
    p.centerX = Math.max(-4, Math.min(4, p.centerX));
    p.centerY = Math.max(-4, Math.min(4, p.centerY));
    p.zoom = Math.max(0.1, Math.min(1000000, p.zoom * factor));
    try {
      onexplore({ kind: 'fractal', params: p }, job.strategy);
    } catch {
      /* no available worker; use studio */
    }
  }
  function exportResult() {
    if (!job || job.status !== 'completed') return;
    if (job.config.kind === 'fractal' && canvas) {
      canvas.toBlob((b) => {
        if (b) download('hive-mandelbrot.png', b, 'image/png');
      });
    } else if (job.config.kind === 'primes')
      download('hive-primes.csv', 'prime\n' + engine.getPrimes().join('\n'), 'text/csv');
    else if (job.config.kind === 'matrix') {
      const a = engine.getMatrix(),
        n = job.config.params.size;
      if (a)
        download(
          'hive-matrix.csv',
          Array.from({ length: n }, (_, r) =>
            Array.from(a.subarray(r * n, (r + 1) * n)).join(','),
          ).join('\n'),
          'text/csv',
        );
    } else
      download('hive-montecarlo.json', JSON.stringify(job.result, null, 2), 'application/json');
  }
</script>

<div class="panel output-panel">
  <div class="panel-heading">
    <div>
      <h2>Computation output</h2>
      <p>Live validated results</p>
    </div>
    <button
      class="button small"
      disabled={!job || job.status !== 'completed'}
      onclick={exportResult}
    >
      <Icon name="download" size={14} /> Export
    </button>
  </div>
  {#if !job}<div class="empty output-empty">
      <Icon name="events" size={25} />
      <h3>No workload running</h3>
      <p>Choose a computation in Workload Studio to render results here.</p>
    </div>
  {:else if job.config.kind === 'fractal'}<div class="canvas-frame">
      <canvas aria-label="Mandelbrot fractal output" bind:this={canvas}></canvas>
    </div>
    <div class="actionbar">
      <p>Zoom into the center or use the studio to set coordinates.</p>
      <div class="inline-controls">
        <button
          class="button small"
          disabled={job.status !== 'completed'}
          onclick={() => explore(0.5)}
        >
          Zoom out
        </button><button
          class="button small"
          disabled={job.status !== 'completed'}
          onclick={() => explore(2)}
        >
          Zoom in
        </button>
      </div>
    </div>
  {:else if job.config.kind === 'montecarlo'}<div class="output-number">
      <span>Estimated π</span><strong>{job.result.estimate?.toFixed(8) ?? '—'}</strong><span>
        {job.result.count.toLocaleString()} samples · error {job.result.estimate === null
          ? '—'
          : Math.abs(Math.PI - job.result.estimate).toFixed(8)}
      </span>
    </div>
    <svg viewBox="0 0 600 174" class="plot" role="img" aria-label="Convergence of Monte Carlo pi">
      <path d="M24 15V155H576" stroke="#444" fill="none" /><line
        x1="24"
        x2="576"
        y1={155 - ((Math.PI - 2.9) / 0.48) * 140}
        y2={155 - ((Math.PI - 2.9) / 0.48) * 140}
        stroke="#777"
        stroke-dasharray="5 5"
      /><path d={path} stroke="#4ade80" stroke-width="2" fill="none" />
    </svg>
  {:else if job.config.kind === 'primes'}<div class="output-number">
      <span>Primes discovered</span><strong>{job.result.count.toLocaleString()}</strong><span>
        {job.completed} validated segments
      </span>
    </div>
    {#if job.result.primes.length}<div class="prime-list">
        {job.result.primes.slice(0, 80).join(' · ')}<span> … export complete results</span>
      </div>{/if}
  {:else}<div class="output-number">
      <span>Matrix cells calculated</span><strong>{job.result.count.toLocaleString()}</strong><span>
        Checksum: {job.result.matrixChecksum?.toFixed(8) ?? '—'}
      </span>
    </div>{/if}
</div>
