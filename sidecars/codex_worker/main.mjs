/**
 * Antigravity sidecar: claim queued Codex tasks, stream progress, and wake
 * the originating conversation. The Antigravity host supplies sidecar_sdk.
 */
import { execFile, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { finished } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { SidecarApp, Response } from 'sidecar_sdk';
import { buildCodexArgs, DEFAULT_SANDBOX, effectiveSandbox } from '../../lib/codex_args.mjs';
import { resolveAgentApiInvocation, resolveCodexBinary } from '../../lib/executables.mjs';
import {
  assertConversationId,
  assertSessionId,
  assertTaskId,
  assertWorkspaceIsolatedFromDataDir,
  createStore,
  isFinishedStatus,
  realWorkspacePath,
} from '../../lib/store.mjs';

// The SDK permits unauthenticated requests if the host omits its UI token.
if (!process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN) {
  throw new Error('Antigravity did not provide a sidecar UI token; refusing to start the worker.');
}
const app = new SidecarApp();
const store = createStore();
const configuredConcurrency = Number(process.env.CODEX_BRIDGE_MAX_CONCURRENCY);
const MAX_CONCURRENCY = Number.isSafeInteger(configuredConcurrency) && configuredConcurrency > 0
  ? configuredConcurrency
  : 2;
const SUMMARY_MAX_CHARS = 2600;
const ORPHAN_EXIT_GRACE_MS = 250;
const activeRuns = new Map();
const wakeInFlight = new Map();

let cachedCodexPath = resolveCodexBinary();
let cachedAgentApiPath = resolveAgentApiInvocation().displayPath ?? null;

function report(error) {
  process.stderr.write(`[codex-bridge worker] ${error.message}\n`);
}

function buildWakeMessage(task) {
  const duration = typeof task.duration_sec === 'number' ? `${task.duration_sec}s` : '未知';
  const rawSummary = (task.summary || '(Codex 未返回最终文本摘要，请查看日志文件)').trim();
  const summary = rawSummary.length > SUMMARY_MAX_CHARS
    ? `${rawSummary.slice(0, SUMMARY_MAX_CHARS)}\n\n...（已截断，完整内容见输出文件）`
    : rawSummary;
  return [
    `[Codex Bridge 通知] 任务${task.status === 'completed' ? '已完成' : '执行失败'}`,
    `- 任务：${task.title} (\`${task.id}\`)`,
    `- 状态：${task.status}（退出码 ${task.exit_code ?? 'N/A'}，耗时 ${duration}）`,
    `- 目录：${task.cwd}`,
    task.codex_session_id ? `- Codex Session ID：\`${task.codex_session_id}\`` : null,
    `- 完整输出：${store.outputFilePath(task.id)}`,
    `- 详细日志：${store.logFilePath(task.id)}`,
    '',
    '### Codex 最终回复摘要',
    summary,
    '',
    '请核验 Codex 的执行结果再向用户汇报；需要继续同一会话时，可在原工作区派发并传入 `resume_session_id`。',
  ].filter((line) => line !== null).join('\n').replace(/\0/g, '�');
}

async function wakeConversation(task) {
  try {
    const id = assertConversationId(task.conversation_id);
    const invocation = resolveAgentApiInvocation();
    cachedAgentApiPath = invocation.displayPath ?? null;
    if (!invocation.bin) return { ok: false, detail: invocation.detail };

    const status = task.status === 'completed' ? '已完成' : '执行失败';
    const title = `${String(task.title || task.id).slice(0, 60)}`.replace(/[\r\n\0]/g, ' ');
    const args = [
      ...invocation.prefixArgs,
      'send-message',
      `--title=Codex ${status}: ${title}`,
      '--',
      id,
      buildWakeMessage(task),
    ];
    return await new Promise((resolve) => {
      execFile(invocation.bin, args, { windowsHide: true, timeout: 30_000, maxBuffer: 2 * 1024 * 1024 },
        (error, stdout, stderr) => {
          if (error) {
            // The exec error message can include the full argv and task summary.
            const detail = (stderr || `agentapi failed (${error.code ?? error.signal ?? 'unknown'})`).trim();
            resolve({ ok: false, detail: detail.slice(0, 600) });
            return;
          }
          let response;
          try {
            response = JSON.parse(stdout);
          } catch {
            // Some host versions return no JSON on success.
          }
          resolve(response?.error
            ? { ok: false, detail: String(response.error).slice(0, 600) }
            : { ok: true, detail: 'Message delivered via agentapi send-message' });
        });
    });
  } catch (error) {
    return { ok: false, detail: error.message };
  }
}

function wakeAndRecord(task) {
  const pending = wakeInFlight.get(task.id);
  if (pending) return pending;
  const wake = Promise.resolve().then(async () => {
    if (!existsSync(store.taskFilePath(task.id))) return { ok: false, detail: 'Task no longer exists.' };
    const result = await wakeConversation(task);
    if (existsSync(store.taskFilePath(task.id))) {
      store.updateTask(task.id, (current) => ({
        ...current,
        wake_status: result.ok ? 'sent' : 'error',
        wake_at: Date.now(),
        wake_detail: result.detail,
      }));
    }
    return result;
  }).finally(() => wakeInFlight.delete(task.id));
  wakeInFlight.set(task.id, wake);
  return wake;
}

function validPid(pid) {
  return Number.isInteger(pid) && pid > 0 && pid <= 0x7fffffff;
}

function processMayBeAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== 'ESRCH';
  }
}

function processTreeMayBeAlive(pid) {
  if (!validPid(pid)) return false;
  return (process.platform !== 'win32' && processMayBeAlive(-pid)) || processMayBeAlive(pid);
}

async function killProcessTree(pid) {
  if (!validPid(pid) || pid === process.pid) return;
  if (process.platform === 'win32') {
    const error = await new Promise((resolve) => {
      execFile('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 2000 }, resolve);
    });
    if (error) report(new Error(`taskkill failed for PID ${pid} (${error.code ?? error.signal ?? 'unknown'})`));
  } else {
    try {
      process.kill(-pid, 'SIGTERM');
    } catch (groupError) {
      try {
        process.kill(pid, 'SIGTERM');
      } catch (pidError) {
        const code = pidError.code === 'ESRCH' ? groupError.code : pidError.code;
        if (code !== 'ESRCH') report(new Error(`SIGTERM failed for PID ${pid} (${code ?? 'unknown'})`));
      }
    }
  }
}

function extractProgress(line, state) {
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    return null;
  }
  if (!event || typeof event !== 'object') return null;

  if (event.type === 'thread.started' || event.type === 'session.started') {
    try {
      state.sessionId = assertSessionId(event.thread_id ?? event.session_id);
      return `Session started (${state.sessionId.slice(0, 8)}...)`;
    } catch {
      return null;
    }
  }
  if (event.type === 'turn.started') return 'Codex thinking & planning...';
  if (event.type === 'turn.completed') return 'Codex turn completed';
  if (event.type === 'error' || event.type === 'turn.failed') {
    return `Error: ${String(event.message || event.error?.message || 'unknown').slice(0, 120)}`;
  }
  if (event.type !== 'item.started' && event.type !== 'item.completed') return null;
  const item = event.item ?? {};
  if (item.type === 'command_execution' && item.command) {
    const cmd = String(item.command).replace(/\s+/g, ' ').slice(0, 80);
    return `${event.type === 'item.started' ? 'Running' : 'Ran'}: ${cmd}`;
  }
  if (item.type === 'file_change' || item.type === 'patch_apply') {
    return `${event.type === 'item.started' ? 'Editing' : 'Edited'} files`;
  }
  if (item.type === 'agent_message' && item.text) {
    state.lastAgentMessage = String(item.text);
    return `Message: ${state.lastAgentMessage.replace(/\s+/g, ' ').slice(0, 90)}`;
  }
  if (item.type === 'reasoning' && item.text) {
    return `Reasoning: ${String(item.text).replace(/\s+/g, ' ').slice(0, 90)}`;
  }
  return null;
}

function buildChildEnv() {
  const env = { ...process.env };
  // Codex does not need the host's URLs or credentials, including the UI token.
  for (const name of Object.keys(env)) {
    if (/^ANTIGRAVITY_/i.test(name)) delete env[name];
  }
  // Keep loopback requests to local API gateways out of proxies.
  const noProxy = new Set([
    ...`${env.NO_PROXY || ''},${env.no_proxy || ''}`.split(',').map((part) => part.trim()).filter(Boolean),
    'localhost', '127.0.0.1', '::1',
  ]);
  env.NO_PROXY = env.no_proxy = [...noProxy].join(',');
  return env;
}

function settleTask(id, { code, event, sessionId, summary }) {
  return store.updateTask(id, (task) => {
    if (isFinishedStatus(task.status)) return null;
    const finishedAt = Date.now();
    const duration = task.started_at ? Math.max(0, Math.round((finishedAt - task.started_at) / 1000)) : 0;
    const cancelled = store.isCancellationRequested(id);
    const status = cancelled ? 'cancelled' : (code === 0 ? 'completed' : 'failed');
    return {
      ...task,
      status,
      duration_sec: duration,
      finished_at: finishedAt,
      exit_code: code,
      pid: null,
      codex_session_id: sessionId ?? task.codex_session_id,
      summary,
      last_event: cancelled
        ? (task.started_at ? 'Cancelled by user' : 'Cancelled before start')
        : (event || (code === 0 ? `Completed in ${duration}s` : `Failed (exit code ${code}) after ${duration}s`)),
      wake_status: cancelled || task.wake_on_complete === false ? 'skipped' : 'pending',
    };
  });
}

function collectFinalText(id, state) {
  try {
    return store.readOutput(id) || state.lastAgentMessage.trim() || store.readLogTail(id, 30);
  } catch (error) {
    report(error);
    return state.lastAgentMessage.trim();
  }
}

function monitorRun(task, child, log, logClosed) {
  const id = task.id;
  const state = { sessionId: null, lastAgentMessage: '', buffer: '', lastPersistAt: 0 };
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');

  return new Promise((resolve) => {
    child.stdout.on('data', (text) => {
      log.write(text);
      const lines = (state.buffer + text).split(/\r?\n/);
      state.buffer = lines.pop() || '';
      for (const line of lines) {
        const event = extractProgress(line, state);
        const now = Date.now();
        if (!event || now - state.lastPersistAt < 1500) continue;
        state.lastPersistAt = now;
        const sessionId = state.sessionId;
        try {
          store.updateTask(id, (current) => current.status === 'running' ? {
            ...current,
            codex_session_id: sessionId ?? current.codex_session_id,
            last_event: event,
          } : null);
        } catch (error) {
          report(error);
        }
      }
    });
    child.stderr.on('data', (text) => log.write(`[stderr] ${text}`));
    child.once('error', (error) => log.write(`\n[spawn error] ${error.message}\n`));
    child.stdin.on('error', (error) => log.write(`\n[stdin error] ${error.message}\n`));
    child.once('close', async (code, signal) => {
      if (state.buffer.trim()) extractProgress(state.buffer, state);
      log.end(`\n=== Finished (${new Date().toISOString()}) code=${code} signal=${signal} ===\n`);
      await logClosed;
      resolve({
        code: typeof code === 'number' ? code : -1,
        sessionId: state.sessionId,
        summary: collectFinalText(id, state),
      });
    });
    child.stdin.end(task.prompt, 'utf8');
  });
}

function cancelRun(run) {
  if (run.child?.pid && !run.cancelSignalled && run.child.exitCode === null && run.child.signalCode === null) {
    run.cancelSignalled = true;
    void killProcessTree(run.child.pid).catch(report);
  }
}

async function recoverOrphanedRun(id, run) {
  if (run.orphanResult === undefined) {
    const task = store.readTask(id);
    if (task?.status === 'running' && processTreeMayBeAlive(task.pid)) {
      await killProcessTree(task.pid);
      await delay(ORPHAN_EXIT_GRACE_MS);
      if (processTreeMayBeAlive(task.pid)) return;
    }
    run.orphanResult = task?.status === 'running'
      ? settleTask(id, { code: -1, event: 'Interrupted (codex_worker sidecar restarted)', summary: task.summary })
      : null;
  }
  store.releaseTask(id, run.owner);
  activeRuns.delete(id);
  const result = run.orphanResult;
  if (result?.wake_status === 'pending') await wakeAndRecord(result);
}

function recoverOrphanedRunningTasks() {
  for (const [id, run] of activeRuns) {
    if (!run.orphan || run.recovering) continue;
    run.recovering = true;
    void recoverOrphanedRun(id, run).catch(report).finally(() => {
      run.recovering = false;
    });
  }
}

async function runClaimedTask(id, run) {
  let result;
  let log;
  let logClosed;
  try {
    const task = store.readTask(id);
    if (!task) return;

    if (task.status === 'running') {
      // Keep this claim through later polls until recovery confirms the old process is gone.
      run.orphan = true;
    } else if (task.status === 'queued') {
      if (store.isCancellationRequested(id)) {
        result = settleTask(id, { code: -1, summary: '' });
      } else {
        const cwd = task.resume_session_id == null
          ? realWorkspacePath(task.cwd)
          : store.assertResumeWorkspace(task.resume_session_id, task.cwd, { excludeId: id });
        if (cwd !== task.cwd) throw new Error('Working directory changed after dispatch. Dispatch the task again.');
        if (effectiveSandbox(task.sandbox ?? undefined) !== 'read-only') {
          assertWorkspaceIsolatedFromDataDir(cwd, store.dataDir);
        }
        assertConversationId(task.conversation_id);
        if (typeof task.prompt !== 'string' || !task.prompt.trim()) throw new Error('Invalid task prompt.');
        cachedCodexPath = resolveCodexBinary();
        if (!cachedCodexPath) {
          throw new Error('No native Codex CLI found. Install Codex or set CODEX_CLI_PATH to an absolute executable path.');
        }
        const args = buildCodexArgs({ ...task, cwd }, store.outputFilePath(id), {
          platform: process.platform,
          env: process.env,
        });
        const running = store.updateTask(id, (current) => {
          if (current.status !== 'queued' || store.isCancellationRequested(id)) return null;
          return {
            ...current,
            status: 'running',
            started_at: Date.now(),
            last_event: `Starting codex (${task.resume_session_id ? 'resume' : 'exec'})`,
          };
        });
        if (!running || store.isCancellationRequested(id)) {
          result = settleTask(id, { code: -1, summary: '' });
        } else {
          log = store.openLog(id);
          logClosed = finished(log).catch(report);
          log.write(`=== Codex Bridge Task ${id} ===\nTitle: ${task.title}\nCWD: ${cwd}\n` +
            `Args: ${JSON.stringify(args)}\nStarted: ${new Date(running.started_at).toISOString()}\n\n`);
          if (store.isCancellationRequested(id)) {
            log.end();
            await logClosed;
            result = settleTask(id, { code: -1, summary: '' });
          } else {
            run.child = spawn(cachedCodexPath, args, {
              cwd,
              env: buildChildEnv(),
              detached: process.platform !== 'win32',
              windowsHide: true,
              stdio: ['pipe', 'pipe', 'pipe'],
            });
            const childDone = monitorRun(task, run.child, log, logClosed);
            try {
              store.updateTask(id, (current) => ({
                ...current,
                pid: run.child.pid ?? null,
                last_event: `Spawned codex (${task.resume_session_id ? 'resume' : 'exec'})`,
              }));
              if (store.isCancellationRequested(id)) cancelRun(run);
            } catch (error) {
              report(error);
              cancelRun(run);
            }
            result = settleTask(id, await childDone);
          }
        }
      }
    }
  } catch (error) {
    if (log) {
      log.end();
      await logClosed;
    }
    result = settleTask(id, { code: -1, event: error.message, summary: error.message });
  } finally {
    if (!run.orphan) {
      activeRuns.delete(id);
      store.releaseTask(id, run.owner);
    }
  }

  if (result?.wake_status === 'pending') await wakeAndRecord(result);
}

function pollQueue() {
  for (const [id, run] of activeRuns) {
    try {
      if (store.isCancellationRequested(id)) cancelRun(run);
    } catch (error) {
      report(error);
    }
  }
  for (const task of store.listTasks().reverse()) {
    if (activeRuns.size >= MAX_CONCURRENCY) break;
    if (activeRuns.has(task.id) || (task.status !== 'queued' && task.status !== 'running')) continue;
    try {
      const owner = store.claimTask(task.id);
      if (!owner) continue;
      const run = { owner, child: null, cancelSignalled: false };
      activeRuns.set(task.id, run);
      void runClaimedTask(task.id, run).catch(report);
    } catch (error) {
      report(error);
    }
  }
  recoverOrphanedRunningTasks();
}

function writeHeartbeat() {
  store.writeHeartbeat({
    pid: process.pid,
    updated_at: Date.now(),
    codex_path: cachedCodexPath,
    agentapi_path: cachedAgentApiPath,
    active_count: activeRuns.size,
    max_concurrency: MAX_CONCURRENCY,
  });
}

function guardedInterval(callback, ms) {
  const safeCall = () => {
    try {
      callback();
    } catch (error) {
      report(error);
    }
  };
  safeCall();
  return setInterval(safeCall, ms);
}

function taskMetadata(task) {
  return {
    id: task.id,
    title: task.title,
    status: task.status,
    cwd: task.cwd,
    model: task.model ?? null,
    sandbox: task.sandbox ?? DEFAULT_SANDBOX,
    reasoning_effort: task.reasoning_effort ?? null,
    codex_session_id: task.codex_session_id,
    created_at: task.created_at,
    started_at: task.started_at,
    finished_at: task.finished_at,
    duration_sec: task.duration_sec,
    exit_code: task.exit_code,
    last_event: task.last_event,
    wake_status: task.wake_status,
    wake_at: task.wake_at,
    wake_detail: task.wake_detail,
  };
}

function apiError(status, error) {
  return new Response(JSON.stringify({ error }), { status, contentType: 'application/json' });
}

function taskRoute(path, handler) {
  app.api(path, async (data) => {
    let id;
    try {
      id = assertTaskId(data?.id);
    } catch (error) {
      return apiError(400, error.message);
    }
    const task = store.readTask(id);
    return task ? handler(task) : apiError(404, 'Task not found.');
  }, 'POST');
}

app.page('/', () => readFileSync(new URL('./index.html', import.meta.url), 'utf8'));

app.api('/api/tasks', (data) => {
  const all = store.listTasks();
  const counts = { all: all.length, running: 0, queued: 0, completed: 0, failed: 0, cancelled: 0 };
  const filter = data?.status;
  for (const task of all) {
    if (Object.hasOwn(counts, task.status) && task.status !== 'all') counts[task.status] += 1;
  }
  const filtered = all.filter((task) => !filter || filter === 'all' || task.status === filter ||
    (filter === 'running' && task.status === 'queued'));
  return {
    worker: {
      pid: process.pid,
      codex_path: cachedCodexPath,
      active_count: activeRuns.size,
      max_concurrency: MAX_CONCURRENCY,
    },
    counts,
    tasks: filtered.slice(0, 50).map(taskMetadata),
  };
}, 'POST');

taskRoute('/api/task', (task) => ({
  task: taskMetadata(task),
  output: store.readOutput(task.id) || task.summary || '',
  log_tail: store.readLogTail(task.id, 160),
}));

taskRoute('/api/wake', async (task) => {
  if (task.status !== 'completed' && task.status !== 'failed') {
    return apiError(409, 'Only completed or failed tasks can wake a conversation.');
  }
  const result = await wakeAndRecord(task);
  return result.ok ? result : apiError(502, result.detail);
});

taskRoute('/api/cancel', (task) => {
  const result = store.requestCancellation(task.id);
  if (!result) return apiError(404, 'Task not found.');
  const run = activeRuns.get(task.id);
  if (run && result.cancel_requested) cancelRun(run);
  return { ok: true, ...result };
});

app.api('/api/clear', () => ({ ok: true, removed: store.clearFinishedTasks() }), 'POST');

await app.run();
guardedInterval(writeHeartbeat, 3000);
guardedInterval(pollQueue, 1000);
