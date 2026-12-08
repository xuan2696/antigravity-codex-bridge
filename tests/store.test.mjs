import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import test from 'node:test';
import {
  assertConversationId, assertSessionId, assertTaskId, assertWorkspaceIsolatedFromDataDir,
  createStore, realWorkspacePath,
} from '../lib/store.mjs';

const id = 'cdx_test_0123';
const uuid = '7e517408-3d51-465e-a63d-5452bfe2b20e';
const storeUrl = new URL('../lib/store.mjs', import.meta.url).href;

function fixture(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'codex-bridge-store-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const store = createStore(root);
  return { root, store };
}

test('ID validators accept exact task IDs, bounded conversation IDs and UUIDs', () => {
  assert.equal(assertTaskId(id), id);
  assert.equal(assertConversationId('AbCd_12-'), 'AbCd_12-');
  assert.equal(assertConversationId('a'.repeat(128)).length, 128);
  assert.equal(assertSessionId(uuid.toUpperCase()), uuid.toUpperCase());
  for (const value of [undefined, 123, 'cdx_', 'cdx_abc-2', 'cdx_x\n', `${id}\u2028`]) {
    assert.throws(() => assertTaskId(value), /task_id/);
  }
  for (const value of ['short', 'a'.repeat(129), 'collect me', 'abc&echo-ok', 'AbCd_12-\n']) {
    assert.throws(() => assertConversationId(value), /conversation_id/);
  }
  for (const value of ['latest', `--${uuid}`, `${uuid} `, uuid.replaceAll('-', ''), ` ${uuid}`]) {
    assert.throws(() => assertSessionId(value), /resume_session_id/);
  }
});

test('all task file paths reject traversal and are direct children of the task directory', (t) => {
  const { root, store } = fixture(t);
  for (const pathFor of [store.taskFilePath, store.logFilePath, store.outputFilePath, store.cancelFilePath, store.lockFilePath]) {
    for (const invalid of ['../secret', 'cdx_..\\secret', 'cdx_../secret', 'cdx_a:stream', '/cdx_file']) {
      assert.throws(() => pathFor(invalid), /task_id/);
    }
    const path = pathFor(id);
    assert.equal(relative(root, dirname(path)), 'tasks');
  }
});

test('writable workspaces cannot contain or be inside the queue directory', (t) => {
  const { root } = fixture(t);
  const queue = join(root, 'queue');
  const store = createStore(queue);
  const tasksDir = join(queue, 'tasks');
  const workspace = join(root, 'queue-project');
  mkdirSync(workspace);
  const overlap = /overlaps the Codex Bridge queue.*CODEX_BRIDGE_DATA_DIR/;
  assert.throws(() => assertWorkspaceIsolatedFromDataDir(queue, store.dataDir), overlap);
  assert.throws(() => assertWorkspaceIsolatedFromDataDir(root, store.dataDir), overlap);
  assert.throws(() => assertWorkspaceIsolatedFromDataDir(tasksDir, store.dataDir), overlap);
  const alternateSpelling = join(root, 'QUEUE');
  if (existsSync(alternateSpelling)) {
    assert.throws(() => assertWorkspaceIsolatedFromDataDir(alternateSpelling, store.dataDir), overlap);
  }
  assert.equal(assertWorkspaceIsolatedFromDataDir(workspace, store.dataDir), realWorkspacePath(workspace));
});

test('queue isolation resolves workspace, data and task directory links', (t) => {
  const { root } = fixture(t);
  const workspace = join(root, 'project');
  const data = join(workspace, 'queue');
  const other = join(root, 'other');
  const alias = join(root, 'alias');
  const dataAlias = join(root, 'data-alias');
  mkdirSync(data, { recursive: true });
  mkdirSync(other);
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  symlinkSync(workspace, alias, linkType);
  symlinkSync(data, dataAlias, linkType);
  const overlap = /overlaps the Codex Bridge queue/;
  assert.throws(() => assertWorkspaceIsolatedFromDataDir(alias, data), overlap);
  assert.throws(() => assertWorkspaceIsolatedFromDataDir(workspace, dataAlias), overlap);
  assert.equal(assertWorkspaceIsolatedFromDataDir(alias, other), realWorkspacePath(workspace));
  symlinkSync(workspace, join(other, 'tasks'), linkType);
  assert.throws(() => assertWorkspaceIsolatedFromDataDir(workspace, other), overlap);
});

test('task reads, writes, cancellation and cleanup refuse symbolic links', (t) => {
  const { root, store } = fixture(t);
  const target = join(root, 'untouched.txt');
  const outputPath = store.outputFilePath(id);
  const logPath = store.logFilePath(id);
  const taskPath = store.taskFilePath(id);
  const cancelPath = store.cancelFilePath(id);
  const lockPath = store.lockFilePath(id);
  writeFileSync(target, 'untouched');
  let linkTarget = target;
  let linkType = 'file';
  try {
    symlinkSync(target, outputPath, 'file');
  } catch (error) {
    if (process.platform !== 'win32' || !['EPERM', 'EACCES'].includes(error.code)) throw error;
    // Junctions expose the same lstat symlink check without requiring elevation.
    linkTarget = join(root, 'junction-target');
    linkType = 'junction';
    mkdirSync(linkTarget);
    symlinkSync(linkTarget, outputPath, linkType);
  }
  for (const path of [logPath, taskPath, cancelPath, lockPath]) symlinkSync(linkTarget, path, linkType);
  assert.throws(() => store.readTask(id), /symbolic link/);
  assert.throws(() => store.writeTask({ id }), /symbolic link/);
  assert.throws(() => store.openLog(id), /symbolic link/);
  assert.throws(() => store.readOutput(id), /symbolic link/);
  assert.throws(() => store.requestCancellation(id), /symbolic link/);
  assert.throws(() => store.clearStaleLock(id), /symbolic link/);
  assert.deepEqual(store.listTasks(), []);
  unlinkSync(taskPath);
  store.writeTask({ id, status: 'running' });
  assert.throws(() => store.requestCancellation(id), /symbolic link/);
  store.updateTask(id, (task) => ({ ...task, status: 'completed' }));
  assert.throws(() => store.clearFinishedTasks(), /symbolic link/);
  assert.equal(readFileSync(target, 'utf8'), 'untouched');
});

test('store refuses a symbolic task directory and skips hard-linked task records', (t) => {
  const { root, store } = fixture(t);
  const taskPath = store.taskFilePath(id);
  const original = join(root, 'outside.json');
  writeFileSync(original, JSON.stringify({ id, status: 'completed' }));
  linkSync(original, taskPath);
  assert.deepEqual(store.listTasks(), []);
  assert.throws(() => store.readTask(id), /one link/);
  rmSync(taskPath);

  const taskDir = dirname(taskPath);
  const outside = join(root, 'outside-dir');
  rmdirSync(taskDir);
  mkdirSync(outside);
  symlinkSync(outside, taskDir, process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => createStore(root), /symbolic link/);
  assert.throws(() => store.writeTask({ id }), /symbolic link/);
});

test('exclusive worker claims block a second process and reclaim a dead owner', (t) => {
  const { root, store } = fixture(t);
  store.writeTask({ id, status: 'queued' });

  function claimInChild(expectClaim) {
    const script = `
      import { createStore } from ${JSON.stringify(storeUrl)};
      const [path, id, expected] = process.argv.slice(1);
      const claim = createStore(path).claimTask(id);
      if (Boolean(claim) !== (expected === 'true')) throw new Error('Unexpected claim result');
    `;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', script, root, id, String(expectClaim)], {
      stdio: ['ignore', 'ignore', 'inherit'],
      timeout: 10_000,
    });
    assert.ifError(child.error);
    assert.equal(child.status, 0);
  }

  const first = store.claimTask(id);
  assert.deepEqual(JSON.parse(readFileSync(store.lockFilePath(id), 'utf8')), first);
  claimInChild(false);
  assert.equal(store.releaseTask(id, { ...first }), false);
  assert.equal(store.releaseTask(id, first), true);
  claimInChild(true); // Exits without releasing the claim.
  assert.equal(store.clearStaleLock(id), true);
  const second = store.claimTask(id);
  assert.ok(second);
  assert.equal(store.releaseTask(id, second), true);
});

test('cleans an interrupted transaction guard without deleting a live worker claim', (t) => {
  const { root, store } = fixture(t);
  store.writeTask({ id, status: 'running' });
  const owner = store.claimTask(id);
  const guard = join(root, 'tasks', `${id}.guard`);
  const fakeDeadPid = 2147483647;
  mkdirSync(guard);
  writeFileSync(join(guard, `${fakeDeadPid}-${uuid}`), '');
  assert.equal(store.requestCancellation(id).cancel_requested, true);
  assert.equal(existsSync(guard), false);
  assert.equal(store.clearStaleLock(id), false);
  assert.equal(store.releaseTask(id, owner), true);
});

test('cancellation is independent of task snapshots and cleanup cannot resurrect history', (t) => {
  const { root, store } = fixture(t);
  const unrelatedPath = join(root, 'user-file.txt');
  writeFileSync(unrelatedPath, 'keep me');
  const task = { id, status: 'running', output_path: unrelatedPath, log_path: unrelatedPath };
  store.writeTask(task);
  const owner = store.claimTask(id);
  const oldSnapshot = store.readTask(id);
  assert.equal(store.requestCancellation(id).cancel_requested, true);
  assert.deepEqual(store.readTask(id), oldSnapshot);

  store.updateTask(id, () => ({ ...oldSnapshot, last_event: 'progress' }));
  assert.equal(store.isCancellationRequested(id), true);
  assert.equal(store.readOutput(id), '');
  assert.equal(store.readLogTail(id), '');
  writeFileSync(store.logFilePath(id), 'line 1\nline 2');
  writeFileSync(store.outputFilePath(id), 'final output');
  assert.equal(store.readLogTail(id, 1), 'line 2');
  store.updateTask(id, (latest) => ({
    ...latest, status: store.isCancellationRequested(id) ? 'cancelled' : 'completed',
  }));
  assert.deepEqual(store.requestCancellation(id), { task_id: id, status: 'cancelled', note: 'Task already finished.' });
  assert.equal(store.clearFinishedTasks(), 1);
  assert.equal(store.releaseTask(id, owner), false);
  assert.equal(store.updateTask(id, () => assert.fail('A deleted task must not be updated')), null);
  assert.equal(store.requestCancellation(id), null);
  for (const path of [store.taskFilePath(id), store.logFilePath(id), store.outputFilePath(id),
    store.cancelFilePath(id), store.lockFilePath(id)]) assert.equal(existsSync(path), false);
  assert.equal(readFileSync(unrelatedPath, 'utf8'), 'keep me');
});

test('resume history is bound to the canonical workspace and cannot match the task itself', (t) => {
  const { root, store } = fixture(t);
  const workspace = join(root, 'repo');
  const other = join(root, 'other');
  const alias = join(root, 'alias');
  mkdirSync(workspace);
  mkdirSync(other);
  symlinkSync(workspace, alias, process.platform === 'win32' ? 'junction' : 'dir');
  store.writeTask({ id, status: 'completed', cwd: workspace, codex_session_id: uuid });
  assert.equal(store.assertResumeWorkspace(uuid.toUpperCase(), alias), realWorkspacePath(workspace));
  assert.throws(() => store.assertResumeWorkspace(uuid, other), /not bound/);
  assert.throws(() => store.assertResumeWorkspace(uuid, alias, { excludeId: id }), /not bound/);
});

test('replacing a previously canonical workspace with a link cannot move its session binding', (t) => {
  const { root, store } = fixture(t);
  const workspace = join(root, 'repo');
  const other = join(root, 'other');
  mkdirSync(workspace);
  mkdirSync(other);
  store.writeTask({
    id, status: 'completed', cwd: realWorkspacePath(workspace), cwd_is_canonical: true, codex_session_id: uuid,
  });
  rmdirSync(workspace);
  symlinkSync(other, workspace, process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => store.assertResumeWorkspace(uuid, other), /not bound/);
});

test('an unverified legacy resume record is not fresh evidence of a session binding', (t) => {
  const { root, store } = fixture(t);
  store.writeTask({ id, status: 'failed', cwd: root, codex_session_id: uuid, resume_session_id: uuid });
  assert.throws(() => store.assertResumeWorkspace(uuid, root), /not bound/);
});
