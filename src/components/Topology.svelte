<script lang="ts">
  import type { WorkerInfo } from '../lib/model';

  let {
    workers = [],
    relay = false,
    onselect = () => {},
  }: { workers: WorkerInfo[]; relay?: boolean; onselect: (id: string) => void } = $props();
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const positions = $derived(
    workers
      .filter((w) => !w.local)
      .map((worker, i, all) => {
        const angle = -Math.PI / 2 + (2 * Math.PI * i) / Math.max(all.length, 1);
        return { worker, x: 320 + Math.cos(angle) * 185, y: 144 + Math.sin(angle) * 91 };
      }),
  );
</script>

<div class="topology">
  <svg viewBox="0 0 640 288" role="img" aria-label="Connected device topology">
    <defs>
      <pattern id="grid" width="24" height="24" patternUnits="userSpaceOnUse">
        <circle cx="1" cy="1" r=".7" fill="#303030" />
      </pattern>
    </defs>
    <rect width="640" height="288" fill="url(#grid)" />
    {#each positions as p}
      <line
        x1="320"
        y1="144"
        x2={p.x}
        y2={p.y}
        stroke={p.worker.state === 'disconnected' ? '#333' : p.worker.active ? '#4ade80' : '#555'}
        stroke-width={p.worker.active ? 1.7 : 1}
        stroke-dasharray={p.worker.state === 'disconnected' ? '4 4' : 'none'}
      />
      {#if p.worker.active > 0 && !reducedMotion}<circle r="3" fill="#4ade80">
          <animateMotion
            dur="1.3s"
            repeatCount="indefinite"
            path={'M320 144 L' + p.x + ' ' + p.y}
          />
        </circle>{/if}
      <g
        transform={'translate(' + p.x + ' ' + p.y + ')'}
        role="button"
        tabindex="0"
        aria-label={'Inspect ' + p.worker.name}
        onclick={() => onselect(p.worker.id)}
        onkeydown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') onselect(p.worker.id);
        }}
      >
        <rect
          x="-19"
          y="-19"
          width="38"
          height="38"
          rx="7"
          fill="#141414"
          stroke={p.worker.state === 'disconnected' ? '#444' : '#555'}
        />
        <rect x="-10" y="-9" width="20" height="14" rx="2" fill="none" stroke="#d4d4d4" /><path
          d="M-5 9h10M0 5v4"
          stroke="#d4d4d4"
        />
        <circle
          cx="16"
          cy="-16"
          r="3"
          fill={p.worker.state === 'ready'
            ? '#4ade80'
            : p.worker.state === 'paused'
              ? '#f59e0b'
              : '#555'}
        />
        <text y="35" text-anchor="middle" fill="#aaa" font-size="11">
          {p.worker.name.slice(0, 19)}
        </text>
      </g>
    {/each}
    <g transform="translate(320 144)">
      <rect x="-28" y="-28" width="56" height="56" rx="8" fill="#f5f5f5" stroke="#fff" />
      <path
        d="M-13 -11h26v9h-26zM-13 3h26v9h-26z"
        fill="none"
        stroke="#151515"
        stroke-width="1.5"
      /><circle cx="-8" cy="-6.5" r="1.5" fill="#151515" /><circle
        cx="-8"
        cy="7.5"
        r="1.5"
        fill="#151515"
      />
      <text y="46" text-anchor="middle" fill="#e5e5e5" font-size="12">Coordinator</text>
    </g>
  </svg>
  {#if !positions.length}<div class="topology-empty">
      No remote peers. Invite a device to extend the cluster.
    </div>{/if}
  <div class="topology-label">
    <span class="dot online"></span> Live topology
    <span>{relay ? 'WebSocket relay' : 'WebRTC DataChannel'}</span>
  </div>
</div>
