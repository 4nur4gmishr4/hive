import type { JobSnapshot, JobConfig, Strategy } from './model';
export interface HistoryRow {
  id: string;
  kind: string;
  strategy: string;
  status: string;
  startedAt: number;
  elapsed: number;
  tasks: number;
  completed: number;
  nodes: number;
  slots: number;
  restoredTasks: number;
  bytes: number;
  networkBytes: number;
  computeMs: number;
  schedulingMs: number;
  taskLatencyMs: number;
  idleSlotMs: number;
  reassigned: number;
  estimate: number | null;
  count: number;
  config: JobSnapshot['config'];
}
function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('hive-v1', 2);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('jobs')) db.createObjectStore('jobs', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings');
      if (!db.objectStoreNames.contains('snapshots'))
        db.createObjectStore('snapshots', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('taskResults'))
        db.createObjectStore('taskResults', { keyPath: ['jobId', 'taskId'] }).createIndex(
          'jobId',
          'jobId',
        );
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function access<T>(
  store: string,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const d = await db();
  try {
    return await new Promise((resolve, reject) => {
      const tx = d.transaction(store, mode),
        req = fn(tx.objectStore(store));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    d.close();
  }
}
export function save(j: JobSnapshot) {
  const row: HistoryRow = {
    id: j.id,
    kind: j.config.kind,
    strategy: j.strategy,
    status: j.status,
    startedAt: j.startedAt,
    elapsed: j.endedAt - j.startedAt,
    tasks: j.tasks.length,
    completed: j.completed,
    nodes: j.nodes,
    slots: j.slots,
    restoredTasks: j.restoredTasks,
    bytes: j.bytes,
    networkBytes: j.networkBytes,
    computeMs: j.computeMs,
    schedulingMs: j.schedulingMs,
    taskLatencyMs: j.taskLatencyMs,
    idleSlotMs: j.idleSlotMs,
    reassigned: j.reassigned,
    estimate: j.result.estimate,
    count: j.result.count,
    config: j.config,
  };
  return access('jobs', 'readwrite', (s) => s.put(row));
}
export async function history() {
  return (await access<HistoryRow[]>('jobs', 'readonly', (s) => s.getAll())).sort(
    (a, b) => b.startedAt - a.startedAt,
  );
}
export const clearHistory = () => access('jobs', 'readwrite', (s) => s.clear());
export function download(name: string, contents: BlobPart, mime: string) {
  const u = URL.createObjectURL(new Blob([contents], { type: mime }));
  const a = document.createElement('a');
  a.href = u;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 1000);
}

export interface CheckpointMeta {
  id: string;
  config: JobConfig;
  strategy: Strategy;
  createdAt: number;
  updatedAt: number;
  validated: number;
}
export interface CheckpointResult {
  jobId: string;
  taskId: string;
  buffer: ArrayBuffer;
}
export interface Checkpoint {
  meta: CheckpointMeta;
  results: CheckpointResult[];
}
export function createCheckpoint(meta: CheckpointMeta) {
  return access('snapshots', 'readwrite', (s) => s.put(meta));
}
export async function checkpoints() {
  return (await access<CheckpointMeta[]>('snapshots', 'readonly', (s) => s.getAll())).sort(
    (a, b) => b.updatedAt - a.updatedAt,
  );
}
export async function persistCheckpointResult(jobId: string, taskId: string, buffer: ArrayBuffer) {
  const d = await db();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = d.transaction(['snapshots', 'taskResults'], 'readwrite');
      const snapshots = tx.objectStore('snapshots'),
        results = tx.objectStore('taskResults');
      const get = snapshots.get(jobId);
      get.onsuccess = () => {
        const meta = get.result as CheckpointMeta | undefined;
        if (!meta) return;
        const existing = results.get([jobId, taskId]);
        existing.onsuccess = () => {
          results.put({ jobId, taskId, buffer });
          meta.updatedAt = Date.now();
          if (!existing.result) meta.validated++;
          snapshots.put(meta);
        };
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    d.close();
  }
}
export async function loadCheckpoint(id: string): Promise<Checkpoint> {
  const d = await db();
  try {
    return await new Promise((resolve, reject) => {
      const tx = d.transaction(['snapshots', 'taskResults'], 'readonly');
      const m = tx.objectStore('snapshots').get(id);
      const rows = tx.objectStore('taskResults').index('jobId').getAll(IDBKeyRange.only(id));
      tx.oncomplete = () =>
        m.result
          ? resolve({ meta: m.result, results: rows.result })
          : reject(new Error('Checkpoint not found'));
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    d.close();
  }
}
export async function removeCheckpoint(id: string) {
  const d = await db();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = d.transaction(['snapshots', 'taskResults'], 'readwrite');
      tx.objectStore('snapshots').delete(id);
      const store = tx.objectStore('taskResults');
      const cursor = store.index('jobId').openKeyCursor(IDBKeyRange.only(id));
      cursor.onsuccess = () => {
        const c = cursor.result;
        if (c) {
          store.delete(c.primaryKey);
          c.continue();
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    d.close();
  }
}
