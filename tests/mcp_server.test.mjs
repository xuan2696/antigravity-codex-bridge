import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { createStore, realWorkspacePath } from '../lib/store.mjs';

const server = fileURLToPath(new URL('../mcp/server.mjs', import.meta.url));
const session = '90eb821f-d376-415e-a0ab-95de85ff2b69';

function fixture(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'codex-bridge-mcp-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'workspace');
  const dataDir = join(root, 'queue');
  mkdirSync(cwd);
  return { root, cwd, dataDir, store: createStore(dataDir) };
}

function exchangeLines(dataDir, lines) {
  const input = join(dataDir, 'requests.jsonl');
  const output = join(dataDir, 'responses.jsonl');
  const errors = join(dataDir, 'stderr.txt');
  writeFileSync(input, lines.join('\n') + '\n');
  const files = [openSync(input, 'r'), openSync(output, 'w'), openSync(errors, 'w')];
  let child;
  try {
    child = spawnSync(process.execPath, [server], {
      env: { ...process.env, CODEX_BRIDGE_DATA_DIR: dataDir },
      stdio: files,
      timeout: 10_000,
      windowsHide: true,
    });
  } finally {
    files.forEach((fd) => closeSync(fd));
  }
  assert.ifError(child.error);
  assert.equal(child.status, 0, readFileSync(errors, 'utf8'));
  const raw = readFileSync(output, 'utf8').trim();
  return raw ? raw.split('\n').map((line) => JSON.parse(line)) : [];
}

const rpc = (request) => ({ jsonrpc: '2.0', ...request });

function exchange(dataDir, requests) {
  const responses = exchangeLines(dataDir, requests.map((request) => JSON.stringify(rpc(request))));
  assert.equal(responses.length, requests.filter(({ id }) => id !== undefined).length);
  assert.ok(responses.every(({ jsonrpc }) => jsonrpc === '2.0'));
  return responses.map(({ id, result, error }) => {
    assert.equal(error, undefined, `Unexpected JSON-RPC error for ${id}: ${JSON.stringify(error)}`);
    return result;
  });
}

const call = (id, name, args = {}) => ({ id, method: 'tools/call', params: { name, arguments: args } });
const resultBody = (result) => {
  assert.notEqual(result.isError, true, result.content?.[0]?.text);
  return JSON.parse(result.content[0].text);
};
const dispatchArgs = (cwd) => ({
  title: 'Local integration task',
  prompt: 'Inspect the temporary workspace only.',
  cwd,
  conversation_id: 'conversation_mock',
  wake_on_complete: false,
});

test('real MCP process initializes, advertises tools and serves the panel resource', (t) => {
  const { dataDir } = fixture(t);
  const [init, list, panel] = exchange(dataDir, [
    { id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/list' },
    { id: 3, method: 'resources/read', params: { uri: 'ui://codex-bridge/panel.html' } },
  ]);
  assert.deepEqual(init.serverInfo, { name: 'codex-bridge', version: '1.1.0' });
  assert.equal(init.protocolVersion, '2024-11-05');
  assert.deepEqual(list.tools.map(({ name }) => name), [
    'codex_dispatch', 'codex_status', 'codex_list', 'codex_cancel', 'open_codex_bridge',
    'app_codex_snapshot', 'app_codex_cancel', 'app_codex_clear_history',
  ]);
  const dispatch = list.tools[0].inputSchema.properties;
  assert.equal(dispatch.sandbox.default, 'workspace-write');
  assert.deepEqual(dispatch.reasoning_effort.enum, ['low', 'medium', 'high', 'xhigh', 'ultra']);

  const sent = [];
  const parent = { postMessage: (message) => sent.push(message) };
  let receive;
  const html = panel.contents[0].text;
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  runInNewContext(script, {
    document: { getElementById: () => ({ addEventListener() {} }) },
    window: {
      parent,
      addEventListener(type, listener) {
        assert.equal(type, 'message');
        receive = listener;
      },
    },
    setTimeout: () => 1,
  });
  assert.equal(sent[0].method, 'ui/initialize');
  const ping = { jsonrpc: '2.0', id: 999, method: 'ping' };
  receive({ data: ping, source: {} });
  assert.equal(sent.length, 1);
  receive({ data: ping, source: parent });
  assert.equal(sent.length, 2);
  assert.equal(sent[1].id, 999);
});

test('MCP initialize returns the requested supported version or the newest supported version', (t) => {
  const { dataDir } = fixture(t);
  for (const [requested, expected] of [
    ['2024-11-05', '2024-11-05'],
    ['2025-03-26', '2025-03-26'],
    ['2099-01-01', '2025-03-26'],
  ]) {
    const [initialize] = exchange(dataDir, [
      { id: 1, method: 'initialize', params: { protocolVersion: requested } },
    ]);
    assert.equal(initialize.protocolVersion, expected);
  }
});

test('JSON-RPC batches collect request responses and errors while notifications stay silent', (t) => {
  const { dataDir } = fixture(t);
  const notifications = [rpc({ method: 'notifications/initialized' }), rpc({ method: 'notifications/unknown' })];
  const mixed = [
    rpc({ id: 0, method: 'ping' }),
    ...notifications,
    null,
    rpc({ method: 7 }),
    rpc({ id: null, method: 'ping' }),
    rpc({ id: 'unknown', method: 'does/not/exist' }),
    rpc({ id: 'batch-init', method: 'initialize', params: { protocolVersion: '2025-03-26' } }),
    rpc({ id: 'list', method: 'tools/list' }),
  ];
  const responses = exchangeLines(dataDir, [
    JSON.stringify(rpc({ id: 'init', method: 'initialize', params: { protocolVersion: '2025-03-26' } })),
    JSON.stringify([]),
    JSON.stringify(mixed),
    JSON.stringify(notifications),
    JSON.stringify([rpc({ id: 'single', method: 'ping' })]),
    '[',
    JSON.stringify(rpc({ id: 1, method: 'ping' })),
  ]);
  assert.equal(responses.length, 6);
  const [initialize, empty, batch, single, parseError, ping] = responses;
  const invalid = rpc({ id: null, error: { code: -32600, message: 'Invalid Request' } });
  assert.equal(initialize.result.protocolVersion, '2025-03-26');
  assert.deepEqual(empty, invalid);
  assert.ok(Array.isArray(batch));
  assert.deepEqual(batch.slice(0, -1), [
    rpc({ id: 0, result: {} }),
    invalid,
    invalid,
    invalid,
    rpc({ id: 'unknown', error: { code: -32601, message: 'Method not found: does/not/exist' } }),
    rpc({ id: 'batch-init', error: { code: -32600, message: 'Initialize must be sent outside a batch.' } }),
  ]);
  assert.equal(batch.at(-1).id, 'list');
  assert.ok(batch.at(-1).result.tools.some(({ name }) => name === 'codex_dispatch'));
  assert.deepEqual(single, [rpc({ id: 'single', result: {} })]);
  assert.deepEqual(parseError, rpc({ id: null, error: { code: -32700, message: 'Parse error' } }));
  assert.deepEqual(ping, rpc({ id: 1, result: {} }));
});

test('dispatch persists safe defaults and status, snapshots and cancel share the same store', (t) => {
  const { root, cwd, dataDir, store } = fixture(t);
  const [accepted] = exchange(dataDir, [
    call(1, 'codex_dispatch', { ...dispatchArgs(cwd), reasoning_effort: 'high' }),
  ]);
  const { task_id: id, status, worker_alive: online, note } = resultBody(accepted);
  assert.match(id, /^cdx_[A-Za-z0-9_]+$/);
  assert.equal(status, 'queued');
  assert.equal(online, false);
  assert.match(note, /heartbeat was not detected/);
  assert.match(note, /Automatic wake-up is disabled.*codex_status.*Codex Bridge panel/);
  assert.equal(store.readTask(id).sandbox, 'workspace-write');
  assert.equal(store.readTask(id).reasoning_effort, 'high');
  const unrelated = join(root, 'unrelated.txt');
  writeFileSync(unrelated, 'other user data');
  store.updateTask(id, (task) => ({ ...task, log_path: unrelated, output_path: unrelated }));
  const original = readFileSync(store.taskFilePath(id), 'utf8');
  writeFileSync(store.logFilePath(id), 'line 1\nline 2');
  writeFileSync(store.outputFilePath(id), 'output');

  const [detail, snapshot, cancel, appCancel, after, list] = exchange(dataDir, [
    call(2, 'codex_status', { task_id: id, tail_lines: 1 }),
    call(3, 'app_codex_snapshot', { selected_id: id }),
    call(4, 'codex_cancel', { task_id: id }),
    call(5, 'app_codex_cancel', { task_id: id }),
    call(6, 'codex_status', { task_id: id }),
    call(7, 'codex_list'),
  ]);
  const payload = resultBody(detail);
  assert.equal(payload.cwd, realWorkspacePath(cwd));
  assert.equal(payload.sandbox, 'workspace-write');
  assert.equal(payload.reasoning_effort, 'high');
  assert.equal(payload.final_output, 'output');
  assert.equal(payload.log_tail, 'line 2');
  assert.equal(payload.output_path, store.outputFilePath(id));
  assert.equal(payload.log_path, store.logFilePath(id));
  assert.equal(snapshot.structuredContent.tasks[0].reasoning_effort, 'high');
  assert.equal(snapshot.structuredContent.detail.reasoning_effort, 'high');
  assert.equal(snapshot.structuredContent.detail.output, 'output');
  assert.deepEqual(resultBody(cancel), { task_id: id, status: 'queued', cancel_requested: true });
  assert.deepEqual(appCancel.structuredContent, resultBody(cancel));
  assert.equal(resultBody(after).cancel_requested, true);
  assert.equal(resultBody(list).tasks[0].reasoning_effort, 'high');
  assert.equal(readFileSync(store.taskFilePath(id), 'utf8'), original);
  assert.equal(store.isCancellationRequested(id), true);
});

test('all task lookup and cancellation tools reject invalid task IDs', (t) => {
  const { dataDir } = fixture(t);
  const results = exchange(dataDir, [
    call(1, 'codex_status', { task_id: '../worker' }),
    call(2, 'codex_cancel', { task_id: 'cdx_a\\..\\worker' }),
    call(3, 'app_codex_cancel', { task_id: ' cdx_task' }),
    call(4, 'app_codex_snapshot', { selected_id: '../worker' }),
    call(5, 'app_codex_snapshot', { task_id: 99 }),
  ]);
  for (const result of results) {
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /Invalid task_id/);
  }
});

test('an unsafe heartbeat is treated as offline and cannot mask a queued dispatch', (t) => {
  const { cwd, dataDir, store } = fixture(t);
  symlinkSync(cwd, join(dataDir, 'worker.json'), process.platform === 'win32' ? 'junction' : 'dir');
  const [accepted] = exchange(dataDir, [call(1, 'codex_dispatch', dispatchArgs(cwd))]);
  const result = resultBody(accepted);
  assert.equal(result.worker_alive, false);
  assert.equal(store.readTask(result.task_id).status, 'queued');
});

test('dispatch rejects writable workspace overlap before writing a task and permits read-only overlap', (t) => {
  const { root, cwd, dataDir, store } = fixture(t);
  const tasksDir = join(dataDir, 'tasks');
  const [parent, equal, tasks, readOnly, disjoint] = exchange(dataDir, [
    call(1, 'codex_dispatch', dispatchArgs(root)),
    call(2, 'codex_dispatch', { ...dispatchArgs(dataDir), sandbox: 'workspace-write' }),
    call(3, 'codex_dispatch', { ...dispatchArgs(tasksDir), sandbox: 'danger-full-access' }),
    call(4, 'codex_dispatch', { ...dispatchArgs(root), sandbox: 'read-only' }),
    call(5, 'codex_dispatch', dispatchArgs(cwd)),
  ]);
  for (const result of [parent, equal, tasks]) {
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /CODEX_BRIDGE_DATA_DIR/);
  }
  assert.equal(store.readTask(resultBody(readOnly).task_id).sandbox, 'read-only');
  assert.equal(store.readTask(resultBody(disjoint).task_id).sandbox, 'workspace-write');
  assert.equal(store.listTasks().length, 2);
});

test('online dispatch reports whether it will wake the conversation', (t) => {
  const { cwd, dataDir, store } = fixture(t);
  store.writeHeartbeat({ updated_at: Date.now() });
  const [disabled, enabled] = exchange(dataDir, [
    call(1, 'codex_dispatch', dispatchArgs(cwd)),
    call(2, 'codex_dispatch', { ...dispatchArgs(cwd), wake_on_complete: true }),
  ]).map(resultBody);
  assert.equal(disabled.worker_alive, true);
  assert.match(disabled.note, /Automatic wake-up is disabled.*codex_status.*Codex Bridge panel/);
  assert.equal(store.readTask(disabled.task_id).wake_on_complete, false);
  assert.equal(enabled.worker_alive, true);
  assert.match(enabled.note, /wait for automatic wake-up/);
  assert.equal(store.readTask(enabled.task_id).wake_on_complete, true);
});

test('dispatch rejects malformed options and prevents resuming across workspaces', (t) => {
  const { root, cwd, dataDir, store } = fixture(t);
  const otherCwd = join(root, 'different workspace');
  mkdirSync(otherCwd);
  store.writeTask({ id: 'cdx_history', status: 'completed', cwd, codex_session_id: session });
  const args = dispatchArgs(cwd);
  const [badConv, badSession, badEffort, badSandbox, unknown, other, same] = exchange(dataDir, [
    call(1, 'codex_dispatch', { ...args, conversation_id: 'not a valid conversation' }),
    call(2, 'codex_dispatch', { ...args, resume_session_id: '--latest' }),
    call(3, 'codex_dispatch', { ...args, reasoning_effort: 'very-high' }),
    call(4, 'codex_dispatch', { ...args, sandbox: null }),
    call(5, 'codex_dispatch', { ...args, resume_session_id: '00000000-0000-0000-0000-000000000000' }),
    call(6, 'codex_dispatch', { ...args, cwd: otherCwd, resume_session_id: session }),
    call(7, 'codex_dispatch', { ...args, sandbox: 'read-only', resume_session_id: session }),
  ]);
  for (const [result, match] of [
    [badConv, /conversation_id/], [badSession, /resume_session_id/], [badEffort, /reasoning_effort/],
    [badSandbox, /sandbox/], [unknown, /not bound/], [other, /not bound/],
  ]) {
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, match);
  }
  const accepted = store.readTask(resultBody(same).task_id);
  assert.equal(accepted.sandbox, 'read-only');
  assert.equal(accepted.resume_session_id, session);
  assert.equal(accepted.codex_session_id, null);
  assert.equal(store.listTasks().length, 2);
});
