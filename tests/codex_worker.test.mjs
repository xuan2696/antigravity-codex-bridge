import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { register, syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createStore } from '../lib/store.mjs';

const workerUrl = new URL('../sidecars/codex_worker/main.mjs', import.meta.url);
const windows = process.platform === 'win32';
const dataModule = (source) => `data:text/javascript,${encodeURIComponent(source)}`;

async function waitFor(condition, label) {
  const until = Date.now() + 3000;
  while (!condition()) {
    assert.ok(Date.now() < until, `Timed out waiting for ${label}`);
    await delay(10);
  }
}

function installSdkStub(t) {
  const key = 'codex-bridge-worker-test';
  const routes = new Map();
  const stub = {
    SidecarApp: class {
      page() {}
      api(path, handler) { routes.set(path, handler); }
      async run() {}
    },
    Response: class {
      constructor(body, options) { Object.assign(this, { body }, options); }
    },
  };
  const symbol = Symbol.for(key);
  globalThis[symbol] = stub;
  t.after(() => { delete globalThis[symbol]; });
  const sdkUrl = dataModule(`export const { SidecarApp, Response } = globalThis[Symbol.for(${JSON.stringify(key)})];`);
  register(dataModule(`
    export function resolve(specifier, context, next) {
      if (specifier === 'sidecar_sdk' && context.parentURL === ${JSON.stringify(workerUrl.href)}) {
        return { url: ${JSON.stringify(sdkUrl)}, shortCircuit: true };
      }
      return next(specifier, context);
    }
  `), import.meta.url);
  return routes;
}

test('worker queue and sidebar API enforce isolation, orphan recovery and single flight wakeup', async (t) => {
  const tmp = realpathSync(tmpdir());
  const root = mkdtempSync(join(tmp, 'codex-bridge-worker-'));
  t.after(() => {
    assert.equal(dirname(realpathSync(root)), tmp);
    rmSync(root, { force: true, recursive: true });
  });
  const store = createStore(join(root, 'queue'));
  const routes = installSdkStub(t);
  const env = {
    CODEX_BRIDGE_DATA_DIR: store.dataDir,
    CODEX_BRIDGE_MAX_CONCURRENCY: '2',
    CODEX_HOME: root,
    CODEX_CLI_PATH: process.execPath,
    ANTIGRAVITY_AGENTAPI_EXE: process.execPath,
    ANTIGRAVITY_SIDECAR_UI_TOKEN: 'test-ui-token',
  };
  const originalEnv = Object.entries(env).map(([key]) => [key, process.env[key]]);
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of originalEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const orphanPid = 2147483645;
  const deadOwnerPid = 2147483646;
  const claimedPid = 2147483644;
  const orphanTarget = windows ? orphanPid : -orphanPid;
  let orphanAlive = true;
  let orphanProbes = 0;
  const signals = [];
  const commandResults = [];
  const notify = [];
  const starts = [];
  const realKill = process.kill;
  const kill = t.mock.method(process, 'kill', (pid, signal) => {
    if (![orphanPid, -orphanPid, deadOwnerPid, claimedPid, -claimedPid].includes(pid)) return realKill(pid, signal);
    if (pid === orphanTarget) {
      if (signal === 0) orphanProbes += 1;
      else signals.push([pid, signal]);
      if (orphanAlive) return true;
    }
    throw Object.assign(new Error('Process not found'), { code: 'ESRCH' });
  });
  const exec = t.mock.method(childProcess, 'execFile', (bin, args, options, callback) => {
    if (bin === 'taskkill.exe') {
      assert.deepEqual(args, ['/PID', String(orphanPid), '/T', '/F']);
      signals.push([orphanTarget, 'taskkill']);
      commandResults.push(callback);
      return;
    }
    assert.equal(bin, process.execPath);
    assert.deepEqual(args.slice(0, 2), ['agentapi', 'send-message']);
    assert.ok(args.includes('conversation_test'));
    notify.push(callback);
  });
  const spawn = t.mock.method(childProcess, 'spawn', (bin, args, options) => {
    const child = new EventEmitter();
    child.pid = claimedPid;
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    starts.push({ bin, args, options, child });
    return child;
  });
  syncBuiltinESMExports();
  t.after(() => {
    kill.mock.restore();
    exec.mock.restore();
    spawn.mock.restore();
    syncBuiltinESMExports();
  });

  const intervals = new Map();
  const timer = t.mock.method(globalThis, 'setInterval', (callback, ms) => intervals.set(ms, callback));
  try {
    await import(workerUrl.href);
  } finally {
    timer.mock.restore();
  }
  const poll = intervals.get(1000);
  assert.equal(typeof poll, 'function');
  const seed = (id, fields) => store.writeTask({
    id, status: 'queued', cwd: realpathSync(root), title: 'Worker test', prompt: 'Synthetic task',
    conversation_id: 'conversation_test', wake_on_complete: false, ...fields,
  });
  const claim = (id) => JSON.parse(readFileSync(store.lockFilePath(id), 'utf8'));

  await t.test('rejects overlapping legacy queued tasks before spawn in both writable modes', () => {
    for (const [suffix, sandbox] of [['default', undefined], ['full', 'danger-full-access']]) {
      const id = `cdx_overlap_${suffix}`;
      seed(id, { sandbox });
      poll();
      const task = store.readTask(id);
      assert.equal(task.status, 'failed');
      assert.match(task.last_event, /CODEX_BRIDGE_DATA_DIR/);
      assert.equal(starts.length, 0);
      assert.equal(existsSync(store.lockFilePath(id)), false);
    }
  });

  await t.test('holds the orphan claim until the old process tree is gone and never touches a live owner', async () => {
    const id = 'cdx_orphan';
    const protectedId = 'cdx_live_worker';
    seed(id, { status: 'running', pid: orphanPid });
    writeFileSync(store.lockFilePath(id), JSON.stringify({ pid: deadOwnerPid, created_at: 1 }));
    seed(protectedId, { status: 'running', pid: claimedPid });
    const liveOwner = { pid: process.pid, created_at: 2 };
    writeFileSync(store.lockFilePath(protectedId), JSON.stringify(liveOwner));
    poll();
    const owner = claim(id);
    assert.notEqual(owner.pid, deadOwnerPid);
    assert.deepEqual(signals, [[orphanTarget, windows ? 'taskkill' : 'SIGTERM']]);
    if (windows) commandResults[0](Object.assign(new Error('Synthetic termination failure'), { code: 1 }));
    await waitFor(() => orphanProbes >= 2, 'post-termination liveness probe');
    assert.equal(store.readTask(id).status, 'running');
    assert.deepEqual(claim(id), owner);

    poll();
    assert.equal(signals.length, 2);
    orphanAlive = false;
    if (windows) {
      await delay(300);
      poll();
      assert.equal(store.readTask(id).status, 'running');
      assert.deepEqual(claim(id), owner);
      assert.equal(signals.length, 2);
      commandResults[1](null);
    }
    await waitFor(() => store.readTask(id).status === 'failed', 'orphan settlement');
    assert.match(store.readTask(id).last_event, /sidecar restarted/);
    assert.equal(store.readTask(id).pid, null);
    assert.equal(existsSync(store.lockFilePath(id)), false);
    assert.equal(store.readTask(protectedId).status, 'running');
    assert.deepEqual(claim(protectedId), liveOwner);
  });

  await t.test('settles an orphan with no live PID without starting or terminating a process', () => {
    const id = 'cdx_missing_process';
    const previousSignals = signals.length;
    seed(id, { status: 'running', pid: orphanPid });
    poll();
    assert.equal(store.readTask(id).status, 'failed');
    assert.equal(signals.length, previousSignals);
    assert.equal(starts.length, 0);
    assert.equal(existsSync(store.lockFilePath(id)), false);
  });

  await t.test('read-only overlap can run and concurrent manual requests share the automatic wake', async () => {
    const id = 'cdx_read_only';
    seed(id, { sandbox: 'read-only', wake_on_complete: true });
    poll();
    assert.equal(starts.length, 1);
    const { bin, args, child } = starts[0];
    assert.equal(bin, process.execPath);
    assert.equal(args[args.indexOf('-s') + 1], 'read-only');
    child.emit('close', 0, null);
    await waitFor(() => notify.length === 1, 'automatic wake');
    assert.equal(store.readTask(id).status, 'completed');
    assert.equal(store.readTask(id).wake_status, 'pending');

    const manualWake = routes.get('/api/wake');
    const first = manualWake({ id });
    const second = manualWake({ id });
    await Promise.resolve();
    assert.equal(notify.length, 1);
    notify[0](null, '{}', '');
    const [a, b] = await Promise.all([first, second]);
    assert.deepEqual(a, b);
    assert.equal(a.ok, true);
    assert.equal(store.readTask(id).wake_status, 'sent');
    assert.equal(notify.length, 1);

    const later = manualWake({ id });
    await waitFor(() => notify.length === 2, 'later manual wake');
    notify[1](null, '{}', '');
    assert.equal((await later).ok, true);
  });
});
