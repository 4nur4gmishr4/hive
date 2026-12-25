<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import QRCode from 'qrcode';
  import { HostSession, WorkerSession } from './lib/session';
  import type { WorkerState } from './lib/session';
  import type { Snapshot } from './lib/coordinator';
  import type { JobConfig, Strategy } from './lib/model';
  import { workloadNames, strategyNames, defaultConfig, cloneConfig } from './lib/model';
  import { history, download, checkpoints, loadCheckpoint, removeCheckpoint } from './lib/storage';
  import type { HistoryRow, CheckpointMeta } from './lib/storage';
  import { median } from './lib/scheduler';
  import { defaultSignal } from './lib/network';
  import { localSlots } from './lib/pool';
  import Icon from './components/Icon.svelte';
  import Topology from './components/Topology.svelte';
  import Workloads from './components/Workloads.svelte';
  import Output from './components/Output.svelte';

  const url = new URL(location.href);
  let mode: 'landing' | 'host' | 'worker' = $state('landing');
  let joinOpen = $state(!!url.searchParams.get('join'));
  let code = $state(url.searchParams.get('join') || '');
  let signal = $state(url.searchParams.get('signal') || defaultSignal());
  let stun = $state(url.searchParams.get('stun') || '');
  let relayMode = $state(url.searchParams.get('relay') === '1');
  let name = $state('');
  let slots = $state(localSlots());
  let localEnabled = $state(true);
  let consent = $state(false);
  let theme = $state<'light' | 'dark'>(readTheme());
  let error = $state('');
  let copied = $state(false);
  let qr = $state('');
  let showInvite = $state(false);
  let view = $state('overview');
  let selected = $state('host');
  let taskFilter = $state('all');
  let taskPage = $state(0);
  let host: HostSession | null = $state(null),
    worker: WorkerSession | null = $state(null);
  let hostUnsub: (() => void) | null = null,
    workerUnsub: (() => void) | null = null;
  let snap: Snapshot = $state({
    workers: [],
    job: null,
    events: [],
    code: '',
    connection: 'Local only',
    error: null,
    revision: 0,
  });
  let ws: WorkerState = $state({
    status: 'Preparing',
    name: '',
    rate: 0,
    slots: 0,
    active: 0,
    completed: 0,
    failed: 0,
    bytes: 0,
    elapsed: 0,
    paused: false,
    error: null,
    tasks: [],
  });
  let records: HistoryRow[] = $state([]);
  let historyToken = '';
  let savedCheckpoints: CheckpointMeta[] = $state([]);
  let labWorkload = $state<'fractal' | 'montecarlo' | 'primes' | 'matrix'>('montecarlo');
  let labStrategy: Strategy = $state('pull');
  let repeats = $state(3);
  let labBusy = $state(false);
  let labStatus = $state('');
  const nav = [
    ['overview', 'Overview'],
    ['workloads', 'Workloads'],
    ['devices', 'Devices'],
    ['tasks', 'Tasks'],
    ['benchmarks', 'Benchmarks'],
    ['events', 'Events'],
    ['history', 'History'],
    ['settings', 'Settings'],
  ];
  const headline: Record<string, string> = {
    overview: 'Cluster overview',
    workloads: 'Workload studio',
    devices: 'Connected devices',
    tasks: 'Task explorer',
    benchmarks: 'Benchmark laboratory',
    events: 'Event console',
    history: 'Job history',
    settings: 'Cluster settings',
  };
  const sub: Record<string, string> = {
    overview: 'Coordinate compute across your browser-based cluster.',
    workloads: 'Choose an engine, configure tasks and start a run.',
    devices: 'Measured capabilities and live device health.',
    tasks: 'Inspect assignment attempts and validated results.',
    benchmarks: 'Compare measured executions of identical workloads.',
    events: 'Actual events emitted by the coordinator.',
    history: 'Completed runs stored on this device.',
    settings: 'Manage resource limits and connection settings.',
  };
  let active = $derived(snap.workers.filter((w) => w.state !== 'disconnected'));
  let ready = $derived(active.filter((w) => w.state === 'ready'));
  let selectedWorker = $derived(snap.workers.find((w) => w.id === selected));
  let job = $derived(snap.job);
  let running = $derived(job?.status === 'running');
  let progress = $derived(job ? Math.round((job.completed / job.tasks.length) * 100) : 0);
  let totalRate = $derived(active.reduce((a, w) => a + w.rate, 0));
  let duration = $derived(job ? Math.max(0, (job.endedAt || Date.now()) - job.startedAt) : 0);
  let visibleTasks = $derived(
    job?.tasks.filter((t) => taskFilter === 'all' || t.status === taskFilter) || [],
  );
  let filteredRows = $derived(
    records.filter((r) => r.status === 'completed' && !r.restoredTasks && r.kind === labWorkload),
  );
  let groups = $derived.by(() => {
    const maps = new Map<string, HistoryRow[]>();
    for (const r of filteredRows) {
      const key =
        JSON.stringify(r.config) + '|' + r.strategy + '|' + r.nodes + '|' + (r.slots || r.nodes);
      maps.set(key, [...(maps.get(key) || []), r]);
    }
    return [...maps.values()]
      .map((rows) => ({
        rows,
        elapsed: median(rows.map((r) => r.elapsed))!,
        min: Math.min(...rows.map((r) => r.elapsed)),
        max: Math.max(...rows.map((r) => r.elapsed)),
      }))
      .sort((a, b) => a.rows[0].nodes - b.rows[0].nodes);
  });
  const format = (n: number) =>
    new Intl.NumberFormat('en', {
      notation: n >= 1000 ? 'compact' : 'standard',
      maximumFractionDigits: 1,
    }).format(n);
  const bytes = (n: number) =>
    n >= 1048576
      ? (n / 1048576).toFixed(2) + ' MB'
      : n >= 1024
        ? (n / 1024).toFixed(1) + ' KB'
        : n + ' B';
  const seconds = (n: number) => (n / 1000).toFixed(2) + 's';
  const time = (n: number) => new Date(n).toLocaleTimeString('en-GB', { hour12: false });
  const validCode = $derived(/^[A-F0-9]{16}$/i.test(code.trim()));
  const joinURL = $derived.by(() => {
    const u = new URL(location.href);
    u.search = '';
    u.hash = '';
    if (snap.code) u.searchParams.set('join', snap.code);
    if (signal) u.searchParams.set('signal', signal);
    if (stun) u.searchParams.set('stun', stun);
    if (relayMode) u.searchParams.set('relay', '1');
    return u.href;
  });
  $effect(() => {
    if (snap.code) {
      const u = joinURL;
      QRCode.toDataURL(u, { width: 192, margin: 2, color: { dark: '#101010', light: '#ffffff' } })
        .then((x) => (qr = x))
        .catch(() => (qr = ''));
    }
  });
  $effect(() => {
    if (job?.status && job.status !== 'running') {
      const token = job.id + ':' + job.status;
      if (token !== historyToken) {
        historyToken = token;
        void refreshHistory();
      }
    }
  });
  function readTheme(): 'light' | 'dark' {
    try {
      return localStorage.getItem('hive-theme') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  }
  onMount(() => {
    void refreshHistory();
  });
  $effect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('hive-theme', theme);
    } catch {}
  });
  function toggleTheme() {
    theme = theme === 'dark' ? 'light' : 'dark';
  }
  onDestroy(() => {
    hostUnsub?.();
    workerUnsub?.();
    host?.close();
    worker?.close();
  });
  async function refreshHistory() {
    try {
      const [stored, recoverable] = await Promise.all([history(), checkpoints()]);
      records = stored;
      savedCheckpoints = recoverable.filter(
        (checkpoint) =>
          !stored.some((row) => row.id === checkpoint.id && row.status === 'completed'),
      );
    } catch {
      /* persistence unavailable */
    }
  }
  async function resumeCheckpoint(id: string) {
    if (!host || running) return;
    error = '';
    try {
      const checkpoint = await loadCheckpoint(id);
      host.engine.start(checkpoint.meta.config, checkpoint.meta.strategy, checkpoint);
      view = 'overview';
    } catch (e) {
      error = String(e);
    }
  }
  async function discardCheckpoint(id: string) {
    if (running) return;
    try {
      await removeCheckpoint(id);
      await refreshHistory();
    } catch (e) {
      error = String(e);
    }
  }
  async function startHost() {
    error = '';
    host = new HostSession();
    const h = host;
    hostUnsub = h.engine.store.subscribe((v) => (snap = v));
    mode = 'host';
    view = 'overview';
    if (localEnabled) await h.local(slots);
  }
  async function createCluster() {
    error = '';
    if (!signal.trim()) {
      error = 'Enter a signaling endpoint in Settings.';
      return;
    }
    try {
      await host?.connect(signal, stun, relayMode);
      showInvite = true;
    } catch (e) {
      error = String(e);
    }
  }
  async function startWorker() {
    error = '';
    if (!consent || !validCode || !name.trim() || !signal.trim()) {
      error = 'Enter a valid cluster code, device name and endpoint, then confirm consent.';
      return;
    }
    worker = new WorkerSession();
    workerUnsub = worker.store.subscribe((v) => (ws = v));
    mode = 'worker';
    await worker.join(
      signal,
      code.trim().toUpperCase(),
      name.trim().slice(0, 64),
      slots,
      stun,
      relayMode,
    );
  }
  function leave() {
    hostUnsub?.();
    workerUnsub?.();
    host?.close();
    worker?.close();
    host = null;
    worker = null;
    mode = 'landing';
    snap = {
      workers: [],
      job: null,
      events: [],
      code: '',
      connection: 'Local only',
      error: null,
      revision: 0,
    };
    error = '';
    code = '';
    joinOpen = false;
    consent = false;
    showInvite = false;
    qr = '';
  }
  function startJob(c: JobConfig, s: Strategy) {
    if (!host) return;
    host.engine.start(c, s);
    view = 'overview';
  }
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(joinURL);
      copied = true;
      setTimeout(() => (copied = false), 1500);
    } catch {
      error = 'Copy the link manually below.';
    }
  }
  function exportReport() {
    download(
      'hive-benchmarks.json',
      JSON.stringify({ exportedAt: new Date().toISOString(), records }, null, 2),
      'application/json',
    );
  }
  function changeView(v: string) {
    view = v;
    taskPage = 0;
    error = '';
    if (v === 'history' || v === 'benchmarks') void refreshHistory();
  }
  function runUntilDone(h: HostSession, c: JobConfig, s: Strategy): Promise<void> {
    return new Promise((resolve, reject) => {
      let unsub: (() => void) | undefined;
      let target = '';
      try {
        h.engine.start(c, s);
        target = h.engine.snapshot.job!.id;
        unsub = h.engine.store.subscribe((v) => {
          if (v.job?.id === target && v.job.status !== 'running') {
            queueMicrotask(() => unsub?.());
            if (v.job.status === 'completed') resolve();
            else reject(new Error('Run ' + v.job.status));
          }
        });
      } catch (e) {
        unsub?.();
        reject(e);
      }
    });
  }
  async function runLab() {
    if (!host || running || labBusy) return;
    const h = host;
    labBusy = true;
    labStatus = '';
    try {
      for (let i = 0; i < repeats; i++) {
        if (host !== h) throw new Error('Cluster closed');
        labStatus = 'Run ' + (i + 1) + ' of ' + repeats;
        await runUntilDone(h, cloneConfig(defaultConfig[labWorkload]), labStrategy);
        await new Promise((r) => setTimeout(r, 120));
      }
      labStatus = 'Runs complete';
      await refreshHistory();
    } catch (e) {
      labStatus = String(e);
    } finally {
      labBusy = false;
    }
  }
</script>

{#if mode === 'landing'}
  <div class="landing">
    <header class="landing-header">
      <a class="brand" href={location.pathname} aria-label="HIVE home">
        <svg viewBox="0 0 26 26" width="29" height="29" aria-hidden="true">
          <path
            d="M13 2 23 8v10l-10 6L3 18V8z"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
          /><path
            d="M13 13 23 8M13 13 3 8M13 13v11M7.8 5l10.4 6.1v10"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
          />
        </svg><strong>hive<span>.</span></strong>
      </a><span class="header-label">Distributed compute infrastructure</span><span class="version">
        v0.1
      </span><button
        class="button small icon-only theme-toggle"
        aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
        onclick={toggleTheme}
      >
        <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
      </button>
    </header>
    <main class="landing-main">
      <div class="intro">
        <div class="eyebrow">
          <span class="dot online"></span> COMPUTE WITHOUT A DEDICATED COMPUTE SERVER
        </div>
        <h1>More devices.<br />More compute.</h1>
        <p>
          Turn everyday browsers into a real computing cluster. Partition workloads, distribute
          processing, and measure what happens.
        </p>
      </div>
      <div class="landing-grid">
        <section class="entry-card">
          <div class="entry-index">01 / COORDINATE</div>
          <div class="entry-visual">
            <svg viewBox="0 0 220 90" aria-hidden="true">
              <path
                d="M110 45 35 18M110 45 185 18M110 45 35 72M110 45 185 72"
                stroke="#444"
                fill="none"
              /><rect x="96" y="31" width="28" height="28" rx="4" fill="#e8e8e8" /><g
                fill="#111"
                stroke="#777"
              >
                <rect x="25" y="8" width="20" height="20" rx="2" /><rect
                  x="175"
                  y="8"
                  width="20"
                  height="20"
                  rx="2"
                /><rect x="25" y="62" width="20" height="20" rx="2" /><rect
                  x="175"
                  y="62"
                  width="20"
                  height="20"
                  rx="2"
                />
              </g><path d="M103 40h14m-14 5h14m-14 5h14" stroke="#111" />
            </svg>
          </div>
          <h2>Host a cluster</h2>
          <p>Run the scheduler, manage workers and launch computational workloads.</p>
          <label class="check">
            <input type="checkbox" bind:checked={localEnabled} /> Contribute local CPU resources
          </label>{#if localEnabled}<label>
              Local compute slots<select bind:value={slots}>
                {#each [1, 2, 3, 4] as n}<option value={n}>{n}</option>{/each}
              </select>
            </label>{/if}<button class="button primary full" onclick={startHost}>
            Open workspace <Icon name="arrow" />
          </button>
        </section>
        <section class="entry-card">
          <div class="entry-index">02 / CONTRIBUTE</div>
          <div class="entry-visual">
            <svg viewBox="0 0 220 90" aria-hidden="true">
              <rect x="77" y="12" width="66" height="66" rx="7" fill="#111" stroke="#ddd" /><path
                d="M89 25h12v12H89zM119 25h12v12h-12zM89 55h12v12H89zM116 48h5v5h-5zM125 58h6v9h-6zM108 40h6v6h-6zM108 58h7v6h-7z"
                fill="#ddd"
              /><path d="M55 45h12M153 45h12" stroke="#777" stroke-dasharray="3 3" />
            </svg>
          </div>
          <h2>Join a cluster</h2>
          <p>Connect another device and contribute processing power on your terms.</p>
          {#if joinOpen}<div class="join-fields">
              <label>
                Cluster code<input
                  placeholder="16-character code"
                  bind:value={code}
                  maxlength="16"
                  autocomplete="off"
                />
              </label><label>
                Device name<input placeholder="e.g. Pixel 8" bind:value={name} maxlength="64" />
              </label><label>
                Signaling endpoint<input type="url" placeholder="wss://..." bind:value={signal} />
              </label><label>
                Optional STUN endpoint<input placeholder="stun:server:3478" bind:value={stun} />
              </label><label class="check">
                <input type="checkbox" bind:checked={relayMode} /> Relay mode (results pass through signaling
                service)
              </label><label>
                Compute slots<select bind:value={slots}>
                  {#each [1, 2, 3, 4] as n}<option value={n}>{n}</option>{/each}
                </select>
              </label><label class="check consent">
                <input type="checkbox" bind:checked={consent} /> I agree to run bounded compute
                tasks using this device's CPU. I can pause or disconnect at any time. {relayMode
                  ? 'Relay mode sends task results through the signaling service.'
                  : ''}
              </label><button class="button primary full" disabled={!consent} onclick={startWorker}>
                Connect device <Icon name="arrow" />
              </button>
            </div>{:else}<button class="button full" onclick={() => (joinOpen = true)}>
              Enter cluster code <Icon name="arrow" />
            </button>{/if}
        </section>
      </div>
      {#if error}<p role="alert" class="error">{error}</p>{/if}
      <div class="landing-foot">
        <span>WebRTC · Web Workers · Local-first</span><span>Project by Anurag Mishra</span>
      </div>
    </main>
  </div>
{:else if mode === 'host' && host}
  <div class="app-shell">
    <header class="app-header">
      <button class="brand plain" onclick={leave} aria-label="Return home">
        <svg viewBox="0 0 26 26" width="24" height="24" aria-hidden="true">
          <path
            d="M13 2 23 8v10l-10 6L3 18V8zM13 13l10-5M13 13 3 8M13 13v11M7.8 5l10.4 6.1v10"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
          />
        </svg><strong>hive<span>.</span></strong>
      </button><span class="slash">/</span><span class="header-label">Workspace</span>
      <div class="header-spacer"></div>
      <span class="status-label">
        <span
          class={[
            'dot',
            { online: snap.connection === 'Online' || snap.connection === 'Relay online' },
          ]}
        ></span>{snap.connection}
      </span><button class="button small" onclick={() => (showInvite = !showInvite)}>
        <Icon name="copy" size={14} /> Invite device
      </button><button
        class="button small icon-only theme-toggle"
        aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
        onclick={toggleTheme}
      >
        <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
      </button><button class="button small" onclick={leave}>Leave</button>
    </header>
    <aside class="sidebar">
      <div class="sidebar-top">
        <span>CLUSTER</span><strong>{snap.code || 'LOCAL SESSION'}</strong>
      </div>
      <nav aria-label="Workspace navigation">
        {#each nav as item}<button
            class={{ current: view === item[0] }}
            onclick={() => changeView(item[0])}
          >
            <Icon name={item[0]} size={16} /><span>{item[1]}</span>
          </button>{/each}
      </nav>
      <div class="sidebar-bottom">
        <span class="dot online"></span> Coordinator ready <small>v0.1 · Anurag Mishra</small>
      </div>
    </aside>
    <main class="workspace">
      <div class="workspace-heading">
        <div>
          <div class="breadcrumb">Workspace / {headline[view]}</div>
          <h1>{headline[view]}</h1>
          <p>{sub[view]}</p>
        </div>
        {#if running}<button class="button danger" onclick={() => host?.engine.cancel()}>
            Cancel job
          </button>{:else}<button class="button primary" onclick={() => changeView('workloads')}>
            <Icon name="play" size={14} /> New workload
          </button>{/if}
      </div>
      {#if showInvite}<section class="panel invite-panel">
          <div class="panel-heading">
            <div>
              <h2>Invite a device</h2>
              <p>Open the same link on a second browser.</p>
            </div>
            <button
              class="button small icon-only"
              aria-label="Close invite"
              onclick={() => (showInvite = false)}
            >
              <Icon name="close" />
            </button>
          </div>
          {#if snap.code}<div class="invite-content">
              {#if qr}<img
                  src={qr}
                  alt="QR code to join this cluster"
                  width="128"
                  height="128"
                />{/if}
              <div>
                <span class="field-label">Cluster code</span><strong class="code">
                  {snap.code}
                </strong><input readonly aria-label="Join link" value={joinURL} /><button
                  class="button small"
                  onclick={copyLink}
                >
                  <Icon name="copy" size={14} />{copied ? 'Copied' : 'Copy link'}
                </button>
                <p class="muted mini">Devices must be able to reach the signaling endpoint.</p>
              </div>
            </div>{:else}<div class="invite-content">
              <div>
                <label>
                  Signaling endpoint<input
                    placeholder="ws://localhost:8787 or wss://..."
                    bind:value={signal}
                  />
                </label><label class="check">
                  <input type="checkbox" bind:checked={relayMode} /> Relay mode for restricted networks
                  (results pass through service)
                </label><button class="button primary" onclick={createCluster}>
                  Create network cluster
                </button>
                <p class="muted mini">Local jobs work without signaling.</p>
              </div>
            </div>{/if}
        </section>{/if}
      {#if error || snap.error}<p class="error" role="alert">{error || snap.error}</p>{/if}
      {#if view === 'overview'}
        <div class="metrics">
          <div class="metric">
            <span>Active devices</span><strong>
              {active.length}<small> / {snap.workers.length}</small>
            </strong><small>{ready.length} ready to compute</small>
          </div>
          <div class="metric">
            <span>Available slots</span><strong>
              {ready.reduce((n, w) => n + w.slots - w.active, 0)}
            </strong><small>Across ready devices</small>
          </div>
          <div class="metric">
            <span>Validated tasks</span><strong>
              {job?.completed || 0}<small> / {job?.tasks.length || 0}</small>
            </strong><small>{job ? workloadNames[job.config.kind] : 'No active job'}</small>
          </div>
          <div class="metric">
            <span>Sample throughput</span><strong>{format(totalRate)}</strong><small>
              Benchmark samples/s
            </small>
          </div>
        </div>
        <div class="overview-grid">
          <section class="panel">
            <div class="panel-heading">
              <div>
                <h2>Live cluster</h2>
                <p>{active.filter((w) => !w.local).length} remote peers</p>
              </div>
              <button class="button small" onclick={() => (showInvite = true)}>
                <Icon name="devices" size={14} /> Invite
              </button>
            </div>
            <Topology
              workers={snap.workers}
              relay={relayMode && !!snap.code}
              onselect={(id) => {
                selected = id;
                changeView('devices');
              }}
            />
          </section>
          <section class="panel job-panel">
            <div class="panel-heading">
              <div>
                <h2>Current workload</h2>
                <p>{job ? workloadNames[job.config.kind] : 'Nothing running'}</p>
              </div>
              <span class="tag">{job?.status || 'idle'}</span>
            </div>
            <div class="job-progress">
              <strong>{progress}<small>%</small></strong><span>
                {job?.completed || 0} of {job?.tasks.length || 0} tasks
              </span>
              <div class="progress"><i style:width={progress + '%'}></i></div>
            </div>
            <dl class="stats">
              <div>
                <dt>Elapsed</dt>
                <dd>{seconds(duration)}</dd>
              </div>
              <div>
                <dt>Result payload</dt>
                <dd>{bytes(job?.bytes || 0)}</dd>
              </div>
              <div>
                <dt>Reassigned</dt>
                <dd>{job?.reassigned || 0}</dd>
              </div>
              <div>
                <dt>Network results</dt>
                <dd>{bytes(job?.networkBytes || 0)}</dd>
              </div>
              <div>
                <dt>Scheduler overhead</dt>
                <dd>{(job?.schedulingMs || 0).toFixed(1)} ms</dd>
              </div>
              <div>
                <dt>Mean task latency</dt>
                <dd>
                  {job?.completed ? ((job.taskLatencyMs || 0) / job.completed).toFixed(1) : '0'} ms
                </dd>
              </div>
              <div>
                <dt>Idle slot time</dt>
                <dd>{seconds(job?.idleSlotMs || 0)}</dd>
              </div>
              <div>
                <dt>Scheduler</dt>
                <dd>{job ? strategyNames[job.strategy] : '—'}</dd>
              </div>
            </dl>
            {#if job?.error}<p class="error">{job.error}</p>{/if}
          </section>
        </div>
        <Output
          {job}
          engine={host.engine}
          revision={snap.revision}
          onexplore={(c, s) => startJob(c, s)}
        />
        <section class="panel">
          <div class="panel-heading">
            <div>
              <h2>Recent events</h2>
              <p>Live activity from this session</p>
            </div>
            <button class="button small" onclick={() => changeView('events')}>
              View all <Icon name="arrow" size={14} />
            </button>
          </div>
          {#each snap.events.slice(0, 5) as event}<div class="event-row">
              <span class="mono muted">{time(event.time)}</span><span
                class={[
                  'event-type',
                  {
                    success: event.type === 'success',
                    warning: event.type === 'warning',
                    'error-text': event.type === 'error',
                  },
                ]}
              >
                {event.type}
              </span><span>{event.message}</span>
            </div>{:else}<div class="empty mini">No events yet.</div>{/each}
        </section>
      {:else if view === 'workloads'}<Workloads {running} onstart={startJob} />
      {:else if view === 'devices'}
        <div class="panel">
          <div class="panel-heading">
            <div>
              <h2>Device registry</h2>
              <p>{active.length} active · {snap.workers.length} known</p>
            </div>
            <button class="button small" onclick={() => (showInvite = true)}>Invite device</button>
          </div>
          <div class="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Device</th><th>State</th><th>Slots</th><th>Samples/s</th><th>RTT</th><th>
                    Tasks
                  </th>
                </tr>
              </thead><tbody>
                {#each snap.workers as w}<tr>
                    <td>
                      <button class="text-button" onclick={() => (selected = w.id)}>
                        {w.name}
                      </button>
                    </td><td>
                      <span class={['dot', { online: w.state === 'ready' }]}></span>
                      {w.state}
                    </td><td>{w.active}/{w.slots}</td><td>{format(w.rate)}</td><td>
                      {w.local ? 'Local' : w.latency + ' ms'}
                    </td><td>{w.completed}</td>
                  </tr>{:else}<tr><td colspan="6">No devices connected.</td></tr>{/each}
              </tbody>
            </table>
          </div>
        </div>
        {#if selectedWorker}<section class="panel">
            <div class="panel-heading">
              <div>
                <h2>{selectedWorker.name}</h2>
                <p>Device inspector</p>
              </div>
              <span class="tag">{selectedWorker.state}</span>
            </div>
            <dl class="stats padded">
              <div>
                <dt>Capabilities</dt>
                <dd>{selectedWorker.capabilities.join(', ')}</dd>
              </div>
              <div>
                <dt>Compute time reported</dt>
                <dd>{seconds(selectedWorker.reportedMs)}</dd>
              </div>
              <div>
                <dt>Validated results</dt>
                <dd>{selectedWorker.completed}</dd>
              </div>
              <div>
                <dt>Result payload</dt>
                <dd>{bytes(selectedWorker.bytes)}</dd>
              </div>
              <div>
                <dt>Failed assignments</dt>
                <dd>{selectedWorker.failed}</dd>
              </div>
              <div>
                <dt>Last heartbeat</dt>
                <dd>{time(selectedWorker.lastSeen)}</dd>
              </div>
            </dl>
          </section>{/if}
      {:else if view === 'tasks'}
        <section class="panel">
          <div class="panel-heading">
            <div>
              <h2>Assignments</h2>
              <p>{visibleTasks.length} tasks</p>
            </div>
            <select aria-label="Task state" bind:value={taskFilter} onchange={() => (taskPage = 0)}>
              <option value="all">
                All states
              </option>{#each ['pending', 'assigned', 'running', 'validated', 'failed'] as state}<option>
                  {state}
                </option>{/each}
            </select>
          </div>
          <div class="table-scroll">
            <table>
              <thead>
                <tr><th>Task</th><th>State</th><th>Worker</th><th>Attempt</th><th>Payload</th></tr>
              </thead><tbody>
                {#each visibleTasks.slice(taskPage * 40, taskPage * 40 + 40) as task}<tr>
                    <td class="mono">#{task.id.split(':').at(-1)}</td><td>{task.status}</td><td>
                      {snap.workers.find((w) => w.id === task.worker)?.name || '—'}
                    </td><td>{task.attempt}</td><td>{bytes(task.bytes)}</td>
                  </tr>{:else}<tr><td colspan="5">No matching tasks.</td></tr>{/each}
              </tbody>
            </table>
          </div>
          <div class="pagination">
            <button class="button small" disabled={taskPage === 0} onclick={() => taskPage--}>
              Previous
            </button><span>
              {taskPage + 1} / {Math.max(1, Math.ceil(visibleTasks.length / 40))}
            </span><button
              class="button small"
              disabled={(taskPage + 1) * 40 >= visibleTasks.length}
              onclick={() => taskPage++}
            >
              Next
            </button>
          </div>
        </section>
      {:else if view === 'benchmarks'}
        <section class="panel">
          <div class="panel-heading">
            <div>
              <h2>Repeatable benchmark</h2>
              <p>Runs the same default configuration against your current cluster.</p>
            </div>
            <button class="button small" onclick={exportReport}>
              <Icon name="download" size={14} /> Export report
            </button>
          </div>
          <div class="fields">
            <label>
              Workload<select bind:value={labWorkload}>
                {#each Object.entries(workloadNames) as [k, v]}<option value={k}>{v}</option>{/each}
              </select>
            </label><label>
              Scheduler<select bind:value={labStrategy}>
                {#each Object.entries(strategyNames) as [k, v]}<option value={k}>{v}</option>{/each}
              </select>
            </label><label>
              Repeat count<select bind:value={repeats}>
                {#each [1, 3, 5] as n}<option value={n}>{n}</option>{/each}
              </select>
            </label>
          </div>
          <div class="actionbar">
            <p>
              {labStatus ||
                'For a standalone baseline, run with one local slot and no remote devices. Compare again with more workers.'}
            </p>
            <button class="button primary" disabled={running || labBusy} onclick={runLab}>
              Run benchmark
            </button>
          </div>
        </section>
        <section class="panel">
          <div class="panel-heading">
            <div>
              <h2>Measured comparison</h2>
              <p>
                Grouped by identical workload parameters, scheduler and participating device count.
              </p>
            </div>
          </div>
          <div class="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Scheduler</th><th>Devices / slots</th><th>Runs</th><th>Median</th><th>
                    Range
                  </th><th>Speedup</th><th>Efficiency</th>
                </tr>
              </thead><tbody>
                {#each groups as group}{#each [group.rows[0]] as row}{#each [groups.find((g) => g.rows[0].nodes === 1 && (g.rows[0].slots || g.rows[0].nodes) === 1 && g.rows[0].strategy === row.strategy && JSON.stringify(g.rows[0].config) === JSON.stringify(row.config))] as baseline}{#each [baseline && group.elapsed > 0 ? baseline.elapsed / group.elapsed : null] as speed}<tr>
                          <td>{strategyNames[row.strategy as Strategy]}</td><td>
                            {row.nodes} / {row.slots || row.nodes}
                          </td><td>{group.rows.length}</td><td>{seconds(group.elapsed)}</td><td>
                            {seconds(group.min)} – {seconds(group.max)}
                          </td><td>{speed === null ? '—' : speed.toFixed(2) + '×'}</td><td>
                            {speed === null
                              ? '—'
                              : ((speed / Math.max(1, row.slots || row.nodes)) * 100).toFixed(1) +
                                '%'}
                          </td>
                        </tr>{/each}{/each}{/each}{:else}<tr>
                    <td colspan="7">Run benchmarks to collect real measurements.</td>
                  </tr>{/each}
              </tbody>
            </table>
          </div>
          <p class="panel-note">
            Device-count efficiency is limited for heterogeneous hardware; comparisons are
            meaningful only for identical configurations.
          </p>
        </section>
      {:else if view === 'events'}
        <section class="panel">
          <div class="panel-heading">
            <div>
              <h2>Session events</h2>
              <p>Latest 150 messages</p>
            </div>
            <button
              class="button small"
              onclick={() =>
                download(
                  'hive-events.json',
                  JSON.stringify(snap.events, null, 2),
                  'application/json',
                )}
            >
              <Icon name="download" size={14} /> Export
            </button>
          </div>
          {#each snap.events as event}<div class="event-row">
              <span class="mono muted">{time(event.time)}</span><span
                class={[
                  'event-type',
                  {
                    success: event.type === 'success',
                    warning: event.type === 'warning',
                    'error-text': event.type === 'error',
                  },
                ]}
              >
                {event.type}
              </span><span>{event.message}</span>
            </div>{:else}<div class="empty">No events yet.</div>{/each}
        </section>
      {:else if view === 'history'}
        <section class="panel">
          <div class="panel-heading">
            <div>
              <h2>Recoverable checkpoints</h2>
              <p>Completed task results saved locally; reconnect devices before resuming.</p>
            </div>
            <button class="button small" onclick={refreshHistory}>Refresh</button>
          </div>
          <div class="table-scroll">
            <table>
              <thead>
                <tr><th>Workload</th><th>Saved tasks</th><th>Updated</th><th>Actions</th></tr>
              </thead><tbody>
                {#each savedCheckpoints as checkpoint}<tr>
                    <td>{workloadNames[checkpoint.config.kind]}</td><td>
                      {checkpoint.validated}
                    </td><td>{new Date(checkpoint.updatedAt).toLocaleString()}</td><td>
                      <div class="inline-controls">
                        <button
                          class="button small"
                          disabled={running || !ready.length}
                          onclick={() => resumeCheckpoint(checkpoint.id)}
                        >
                          Resume checkpoint
                        </button><button
                          class="button small danger"
                          disabled={running}
                          onclick={() => discardCheckpoint(checkpoint.id)}
                        >
                          Discard
                        </button>
                      </div>
                    </td>
                  </tr>{:else}<tr><td colspan="4">No interrupted jobs saved.</td></tr>{/each}
              </tbody>
            </table>
          </div>
        </section>
        <section class="panel">
          <div class="panel-heading">
            <div>
              <h2>Stored runs</h2>
              <p>Local IndexedDB · {records.length} run records</p>
            </div>
            <button class="button small" onclick={exportReport}>
              <Icon name="download" size={14} /> Export
            </button>
          </div>
          <div class="table-scroll">
            <table data-testid="history-table">
              <thead>
                <tr>
                  <th>Workload</th><th>State</th><th>Started</th><th>Devices</th><th>
                    Validated
                  </th><th>Elapsed</th>
                </tr>
              </thead><tbody>
                {#each records as row}<tr>
                    <td>{workloadNames[row.kind as keyof typeof workloadNames]}</td><td>
                      {row.status}
                    </td><td>{new Date(row.startedAt).toLocaleString()}</td><td>{row.nodes}</td><td>
                      {row.completed}/{row.tasks}
                    </td><td>{seconds(row.elapsed)}</td>
                  </tr>{:else}<tr><td colspan="6">No previous runs.</td></tr>{/each}
              </tbody>
            </table>
          </div>
        </section>
      {:else}
        <section class="panel">
          <div class="panel-heading">
            <div>
              <h2>Network configuration</h2>
              <p>
                Direct mode exchanges connection metadata only. Relay mode also forwards task
                frames.
              </p>
            </div>
          </div>
          <div class="fields">
            <label>
              WebSocket endpoint<input
                bind:value={signal}
                disabled={!!snap.code}
                placeholder="wss://..."
              />
            </label><label>
              Optional STUN endpoint<input
                bind:value={stun}
                disabled={!!snap.code}
                placeholder="stun:your-server:3478"
              />
            </label><label class="check">
              <input type="checkbox" bind:checked={relayMode} disabled={!!snap.code} /> Relay mode for
              restricted networks
            </label>
          </div>
          <div class="actionbar">
            <p>Remote devices require reachable signaling and compatible ICE paths.</p>
            <button class="button primary" disabled={!!snap.code} onclick={createCluster}>
              Create cluster
            </button>
          </div>
        </section>
        <section class="panel">
          <div class="panel-heading">
            <div>
              <h2>Host CPU contribution</h2>
              <p>Local workers run only bounded computations.</p>
            </div>
          </div>
          <div class="fields">
            <label>
              Compute slots<select bind:value={slots} disabled={running}>
                {#each [1, 2, 3, 4] as n}<option value={n}>{n}</option>{/each}
              </select>
            </label>
          </div>
          <div class="actionbar">
            <p>
              {snap.workers.some((w) => w.id === 'host' && w.state === 'ready')
                ? 'Local compute enabled. Pause it before changing slots.'
                : 'Local compute disabled.'}
            </p>
            {#if snap.workers.some((w) => w.id === 'host' && w.state === 'ready')}<button
                class="button"
                disabled={running}
                onclick={() => host?.disableLocal()}
              >
                Disable local compute
              </button>{:else}<button
                class="button primary"
                disabled={running}
                onclick={() => host?.local(slots)}
              >
                Enable local compute
              </button>{/if}
          </div>
        </section>
      {/if}
      <footer>HIVE <span> / </span> Made for measurable distributed computing.</footer>
    </main>
  </div>
{:else}
  <div class="worker-page">
    <header class="landing-header">
      <button class="brand plain" onclick={leave}><strong>hive.</strong></button><span
        class="header-label"
      >
        Worker node
      </span><button
        class="button small icon-only theme-toggle"
        aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
        onclick={toggleTheme}
      >
        <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
      </button><button class="button small" onclick={leave}>Leave</button>
    </header>
    <main class="worker-workspace">
      <div class="eyebrow">WORKER / {ws.name.toUpperCase()}</div>
      <h1>Contributing compute.</h1>
      <p class="muted">Your browser runs only the fixed HIVE kernels. You control participation.</p>
      <section class="panel">
        <div class="panel-heading">
          <div>
            <h2>{ws.status}</h2>
            <p>{ws.slots} compute slots</p>
          </div>
          <span class={['dot', { online: ws.status === 'Ready' || ws.status === 'Computing' }]}
          ></span>
        </div>
        <div class="worker-metrics">
          <div><span>Tasks returned</span><strong>{ws.completed}</strong></div>
          <div><span>Samples/s</span><strong>{format(ws.rate)}</strong></div>
          <div><span>Active tasks</span><strong>{ws.active}</strong></div>
          <div><span>Result payload</span><strong>{bytes(ws.bytes)}</strong></div>
        </div>
        <div class="panel-note">Session: {seconds(ws.elapsed)} · Failed: {ws.failed}</div>
        {#if ws.error}<p class="error">{ws.error}</p>{/if}
        <div class="actionbar">
          {#if ws.paused}<button class="button primary" onclick={() => worker?.resume()}>
              Resume
            </button>{:else}<button
              class="button"
              disabled={ws.status === 'Disconnected' || ws.status === 'Error' || ws.rate === 0}
              onclick={() => worker?.pause()}
            >
              Pause contribution
            </button>{/if}<button class="button danger" onclick={() => worker?.close()}>
            Disconnect
          </button>
        </div>
      </section>
      <section class="panel">
        <div class="panel-heading"><h2>Active assignments</h2></div>
        {#each ws.tasks as task}<div class="event-row mono">
            {task.split(':').slice(-2).join(' / ')}
          </div>{:else}<div class="empty">Waiting for work.</div>{/each}
      </section>
    </main>
  </div>
{/if}
