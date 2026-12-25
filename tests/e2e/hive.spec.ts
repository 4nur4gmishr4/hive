import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
async function host(page: Page, local = true) {
  await page.goto('/');
  if (!local) await page.getByLabel('Contribute local CPU resources').uncheck();
  else await page.getByLabel('Local compute slots').selectOption('1');
  await page.getByRole('button', { name: 'Open workspace' }).click();
  await expect(page.getByRole('heading', { name: 'Cluster overview' })).toBeVisible();
  if (local) await expect(page.getByText('Host device joined')).toBeVisible({ timeout: 20000 });
}
async function join(page: Page, hostPage: Page, name: string, relay = false) {
  await hostPage.getByRole('button', { name: 'Invite device', exact: true }).first().click();
  if (!(await hostPage.locator('.code').count()) && process.env.HIVE_CF_SIGNAL)
    await hostPage.getByLabel('Signaling endpoint').fill('ws://127.0.0.1:8790/signal');
  if (!(await hostPage.locator('.code').count()) && relay)
    await hostPage
      .getByLabel('Relay mode for restricted networks', { exact: false })
      .first()
      .check();
  if (!(await hostPage.locator('.code').count()))
    await hostPage.getByRole('button', { name: 'Create network cluster' }).click();
  await expect(hostPage.locator('.code')).toHaveText(/^[A-F0-9]{16}$/, { timeout: 10000 });
  const link = await hostPage.getByRole('textbox', { name: 'Join link' }).inputValue();
  await page.goto(link);
  await page.getByLabel('Device name').fill(name);
  await page.locator('.join-fields').getByLabel('Compute slots').selectOption('1');
  await page.getByLabel('I agree to run bounded compute tasks', { exact: false }).check();
  await page.getByRole('button', { name: 'Connect device' }).click();
  await expect(page.getByRole('heading', { name: 'Ready', exact: true })).toBeVisible({
    timeout: 30000,
  });
  await hostPage.getByRole('button', { name: 'Close invite' }).click();
}
async function selectWork(page: Page, name: string) {
  await page.getByRole('button', { name: 'New workload' }).click();
  await page
    .getByRole('button', { name, exact: false })
    .filter({ has: page.locator('strong') })
    .click();
}
async function run(page: Page) {
  await page.getByRole('button', { name: 'Start workload' }).click();
  await expect(page.getByText('completed', { exact: true }).first()).toBeVisible({
    timeout: 60000,
  });
}
test('landing is keyboard accessible and mobile layout does not overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'More devices. More compute.' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Enter cluster code' }).click();
  await expect(page.getByRole('button', { name: 'Connect device' })).toBeDisabled();
  await page.screenshot({ path: 'test-results/landing-mobile.png', fullPage: true });
});
test('local fractal renders and exports PNG; history is persisted', async ({ page }) => {
  await host(page);
  await selectWork(page, 'Mandelbrot');
  await page.getByLabel('Width (px)').fill('256');
  await page.getByLabel('Height (px)').fill('192');
  await page.getByLabel('Iterations').fill('80');
  await run(page);
  const canvas = page.locator('canvas');
  await expect(canvas).toBeVisible();
  expect(
    await canvas.evaluate((c) =>
      (c as HTMLCanvasElement)
        .getContext('2d')!
        .getImageData(0, 0, 256, 192)
        .data.some((v) => v > 0),
    ),
  ).toBe(true);
  const d = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  expect((await d).suggestedFilename()).toBe('hive-mandelbrot.png');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: 'test-results/host-fractal.png', fullPage: true });
  await page.getByRole('button', { name: 'History', exact: true }).click();
  await expect(
    page.getByTestId('history-table').getByText('Mandelbrot', { exact: true }),
  ).toBeVisible();
  await page.reload();
  await host(page);
  await page.getByRole('button', { name: 'History', exact: true }).click();
  await expect(
    page.getByTestId('history-table').getByText('Mandelbrot', { exact: true }),
  ).toBeVisible();
});
test('all other workloads give real output and export; task inspector works', async ({ page }) => {
  await host(page);
  await selectWork(page, 'Monte Carlo π');
  await page.getByLabel('Samples', { exact: true }).fill('50000');
  await page.getByLabel('Samples per task').fill('10000');
  await run(page);
  await expect(page.getByText('Estimated π', { exact: true })).toBeVisible();
  await expect(page.getByText('50,000 samples', { exact: false })).toBeVisible();
  await selectWork(page, 'Prime sieve');
  await page.getByLabel('End (inclusive)').fill('100');
  await page.getByLabel('Segment size').fill('1000');
  await run(page);
  await expect(page.locator('.output-number strong')).toHaveText('25');
  await selectWork(page, 'Matrix product');
  await page.getByLabel('Matrix size (N × N)').fill('19');
  await page.getByLabel('Block size').fill('8');
  await run(page);
  await expect(page.locator('.output-number strong')).toHaveText('361');
  await page.getByRole('button', { name: 'Tasks', exact: true }).click();
  await expect(page.locator('tbody tr')).toHaveCount(9);
  await page.getByLabel('Task state').selectOption('failed');
  await expect(page.getByText('No matching tasks')).toBeVisible();
});
test('remote-only WebRTC job computes on another browser, pause/resume and disconnect', async ({
  browser,
}) => {
  test.skip(
    process.env.HIVE_NO_ICE === '1',
    'Sandbox has no ICE candidates; direct path remains required in normal CI',
  );
  const a = await browser.newContext(),
    b = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const h = await a.newPage(),
      w = await b.newPage();
    await host(h, false);
    await join(w, h, 'Phone lab');
    await expect(h.getByText('Phone lab joined', { exact: false })).toBeVisible();
    await selectWork(h, 'Monte Carlo π');
    await h.getByLabel('Samples', { exact: true }).fill('200000');
    await h.getByLabel('Samples per task').fill('10000');
    await run(h);
    await expect(w.locator('.worker-metrics strong').first()).toHaveText('20');
    await w.screenshot({ path: 'test-results/worker.png', fullPage: true });
    await w.getByRole('button', { name: 'Pause contribution' }).click();
    await expect(w.getByRole('button', { name: 'Resume' })).toBeVisible();
    await h.getByRole('button', { name: 'Devices', exact: true }).click();
    await expect(h.getByText('paused', { exact: true }).first()).toBeVisible();
    await w.getByRole('button', { name: 'Resume' }).click();
    await expect(w.getByRole('button', { name: 'Pause contribution' })).toBeVisible();
    await w.getByRole('button', { name: 'Disconnect', exact: true }).click();
    await expect(h.getByText('disconnected', { exact: true }).first()).toBeVisible({
      timeout: 10000,
    });
  } finally {
    await a.close();
    await b.close();
  }
});
test('benchmark repeats are real and cancellation works', async ({ page }) => {
  await host(page);
  await page.getByRole('button', { name: 'Benchmarks', exact: true }).click();
  await page.getByLabel('Repeat count').selectOption('1');
  await page.getByRole('button', { name: 'Run benchmark' }).click();
  await expect(page.getByText('Runs complete')).toBeVisible({ timeout: 60000 });
  await expect(page.locator('tbody tr').first()).toContainText('Dynamic pull');
  await selectWork(page, 'Mandelbrot');
  await page.getByLabel('Width (px)').fill('2048');
  await page.getByLabel('Height (px)').fill('2048');
  await page.getByLabel('Iterations').fill('3000');
  await page.getByRole('button', { name: 'Start workload' }).click();
  await page.getByRole('button', { name: 'Cancel job' }).click();
  await expect(page.getByText('cancelled', { exact: true }).first()).toBeVisible();
});

test('explicit relay mode performs actual remote computations and pause/resume', async ({
  browser,
}) => {
  const a = await browser.newContext(),
    b = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const h = await a.newPage(),
      w = await b.newPage();
    await host(h, false);
    await join(w, h, 'Remote worker', true);
    await expect(h.getByText('Relay online', { exact: true })).toBeVisible();
    await selectWork(h, 'Mandelbrot');
    await h.getByLabel('Width (px)').fill('256');
    await h.getByLabel('Height (px)').fill('256');
    await h.getByLabel('Iterations').fill('100');
    await run(h);
    await expect(w.locator('.worker-metrics strong').first()).toHaveText('4');
    await expect(h.getByText('256.0 KB', { exact: true }).first()).toBeVisible();
    await h.evaluate(() => window.scrollTo(0, 0));
    await h.screenshot({ path: 'test-results/connected-cluster.png', fullPage: true });
    await w.screenshot({ path: 'test-results/worker.png', fullPage: true });
    await w.getByRole('button', { name: 'Pause contribution' }).click();
    await h.getByRole('button', { name: 'Devices', exact: true }).click();
    await expect(h.getByText('paused', { exact: true }).first()).toBeVisible();
    await w.getByRole('button', { name: 'Resume' }).click();
    await expect(h.getByText('ready', { exact: true }).first()).toBeVisible();
    await w.getByRole('button', { name: 'Disconnect', exact: true }).click();
    await expect(h.getByText('disconnected', { exact: true }).first()).toBeVisible();
  } finally {
    await a.close();
    await b.close();
  }
});
test('theme survives refresh and host mobile layout stays in bounds', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Switch to light theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.screenshot({ path: 'test-results/landing-light.png', fullPage: true });
  await host(page);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('relay worker drops during a job and host finishes requeued tasks', async ({ browser }) => {
  const a = await browser.newContext(),
    b = await browser.newContext(),
    c = await browser.newContext();
  try {
    const h = await a.newPage(),
      w = await b.newPage(),
      w2 = await c.newPage();
    await host(h);
    await join(w, h, 'Fault-injection peer', true);
    await join(w2, h, 'Second remote peer', true);
    await selectWork(h, 'Mandelbrot');
    await h.getByLabel('Width (px)').fill('1792');
    await h.getByLabel('Height (px)').fill('1280');
    await h.getByLabel('Iterations').fill('2400');
    await h.getByLabel('Tile (px)').fill('128');
    await h.getByRole('button', { name: 'Start workload' }).click();
    await expect
      .poll(async () => Number(await w.locator('.worker-metrics strong').nth(2).innerText()), {
        timeout: 20000,
        intervals: [25, 50, 100],
      })
      .toBeGreaterThan(0);
    await expect
      .poll(async () => Number(await w2.locator('.worker-metrics strong').first().innerText()), {
        timeout: 20000,
      })
      .toBeGreaterThan(0);
    await w.close();
    await expect(h.getByText('completed', { exact: true }).first()).toBeVisible({ timeout: 60000 });
    await expect
      .poll(async () =>
        Number(
          await h
            .locator('.job-panel .stats div')
            .filter({ has: h.getByText('Reassigned', { exact: true }) })
            .locator('dd')
            .innerText(),
        ),
      )
      .toBeGreaterThan(0);
    await expect(h.locator('.job-panel .job-progress strong')).toHaveText('100%');
  } finally {
    await a.close();
    await b.close();
    await c.close();
  }
});

test('restore an interrupted job from real IndexedDB and finish only remaining tasks', async ({
  page,
}) => {
  await host(page);
  // Persist a small known validated checkpoint using actual browser IndexedDB.
  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('hive-v1', 2);
      req.onsuccess = () => {
        const db = req.result;
        const t = db.transaction(['snapshots', 'taskResults'], 'readwrite');
        t.objectStore('snapshots').put({
          id: 'resume-test',
          config: { kind: 'primes', params: { start: 2, end: 2001, chunk: 1000 } },
          strategy: 'pull',
          createdAt: Date.now(),
          updatedAt: Date.now(),
          validated: 1,
        });
        const primes: number[] = [];
        for (let n = 2; n <= 1001; n++) {
          let prime = true;
          for (let i = 2; i * i <= n; i++)
            if (n % i === 0) {
              prime = false;
              break;
            }
          if (prime) primes.push(n);
        }
        t.objectStore('taskResults').put({
          jobId: 'resume-test',
          taskId: 'resume-test:0',
          buffer: Uint32Array.from(primes).buffer,
        });
        t.oncomplete = () => {
          db.close();
          resolve();
        };
        t.onerror = () => reject(t.error);
      };
      req.onerror = () => reject(req.error);
    });
  });
  await page.getByRole('button', { name: 'History', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Resume checkpoint' })).toBeVisible();
  await page.getByRole('button', { name: 'Resume checkpoint' }).click();
  await expect(page.getByText('completed', { exact: true }).first()).toBeVisible({
    timeout: 60000,
  });
  await expect(page.locator('.output-number strong')).toHaveText('303');
  await expect(
    page.getByText('Restored 1 validated tasks from checkpoint', { exact: true }),
  ).toBeVisible();
});
