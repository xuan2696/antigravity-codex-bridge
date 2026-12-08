/**
 * Codex Bridge MCP Server (stdio, JSON-RPC 2.0, zero external dependencies).
 *
 * Exposes four tools to Antigravity:
 *   - codex_dispatch : Queue an async task for local Codex CLI via the codex_worker sidecar
 *   - codex_status   : Read task status, Codex session ID, final output, and log tail
 *   - codex_list     : List recent tasks with compact metadata
 *   - codex_cancel   : Request cancellation of a queued or running task
 */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { DEFAULT_SANDBOX, REASONING_EFFORTS, SANDBOX_MODES, assertReasoningEffort, effectiveSandbox } from '../lib/codex_args.mjs';
import {
  CONV_ID_RE,
  TASK_ID_RE,
  assertConversationId,
  assertSessionId,
  assertTaskId,
  assertWorkspaceIsolatedFromDataDir,
  createStore,
  realWorkspacePath,
} from '../lib/store.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PANEL_URI = 'ui://codex-bridge/panel.html';
const PANEL_MIME = 'text/html;profile=mcp-app';
const PANEL_FILE = join(__dirname, 'panel.html');
const PROTOCOL_VERSIONS = ['2025-03-26', '2024-11-05'];

const store = createStore();

function getWorkerStatus() {
  let hb;
  try {
    hb = store.readHeartbeat();
  } catch {
    // A diagnostic file must not make a successfully queued task look rejected.
    return { alive: false, info: null };
  }
  if (!Number.isFinite(hb?.updated_at)) {
    return { alive: false, info: null };
  }
  const ageMs = Date.now() - hb.updated_at;
  return { alive: ageMs < 20_000, age_ms: ageMs, info: hb };
}

function makeTaskId() {
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
    '_',
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
    String(now.getSeconds()).padStart(2, '0'),
  ].join('');
  return `cdx_${stamp}_${randomBytes(3).toString('hex')}`;
}

function readTaskDetail(task, tailLines) {
  return {
    id: task.id,
    reasoning_effort: task.reasoning_effort ?? null,
    output: store.readOutput(task.id) || task.summary || '',
    log_tail: store.readLogTail(task.id, tailLines),
  };
}

function buildPanelSnapshot(args = {}) {
  const selectedId = args.selected_id === undefined ? undefined : assertTaskId(args.selected_id);
  const taskId = args.task_id === undefined ? undefined : assertTaskId(args.task_id);
  if (selectedId && taskId && selectedId !== taskId) throw new Error('Conflicting task_id and selected_id.');

  const workerStatus = getWorkerStatus();
  const hb = workerStatus.info || {};
  const allTasks = store.listTasks();
  const counts = {
    all: allTasks.length,
    running: allTasks.filter((t) => t.status === 'running').length,
    queued: allTasks.filter((t) => t.status === 'queued').length,
    completed: allTasks.filter((t) => t.status === 'completed').length,
    failed: allTasks.filter((t) => t.status === 'failed').length,
    cancelled: allTasks.filter((t) => t.status === 'cancelled').length,
  };

  const statusFilter = args.status ? String(args.status).trim() : null;
  const filtered = allTasks
    .filter((t) => {
      if (!statusFilter || statusFilter === 'all') return true;
      if (statusFilter === 'running') return t.status === 'running' || t.status === 'queued';
      return t.status === statusFilter;
    })
    .slice(0, 50)
    .map((t) => ({
      id: t.id,
      title: t.title,
      status: t.status,
      cwd: t.cwd,
      reasoning_effort: t.reasoning_effort ?? null,
      codex_session_id: t.codex_session_id,
      created_at: t.created_at,
      started_at: t.started_at,
      finished_at: t.finished_at,
      duration_sec: t.duration_sec,
      exit_code: t.exit_code,
      wake_status: t.wake_status,
      wake_detail: t.wake_detail,
      last_event: t.last_event,
    }));

  let detail = null;
  if (taskId || selectedId) {
    const task = store.readTask(taskId || selectedId);
    if (task) detail = readTaskDetail(task, 80);
  }

  return {
    worker: {
      alive: workerStatus.alive,
      age_ms: workerStatus.age_ms ?? null,
      codex_path: hb.codex_path || null,
      active_count: hb.active_count ?? counts.running,
      max_concurrency: hb.max_concurrency ?? 2,
    },
    counts,
    tasks: filtered,
    detail,
  };
}

const TASK_ID_SCHEMA = { type: 'string', pattern: TASK_ID_RE.source };

const TOOLS = [
  {
    name: 'codex_dispatch',
    description:
      'Dispatch a coding, refactoring, debugging, testing, or code-review task asynchronously to the local Codex CLI. Returns immediately with a task_id while the background codex_worker sidecar runs Codex and automatically wakes up conversation_id with a concise summary upon completion.',
    inputSchema: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Short human-readable task title (shown in the side panel and wake-up notification).',
        },
        prompt: {
          type: 'string',
          description: 'Clear, self-contained instructions for Codex.',
        },
        cwd: {
          type: 'string',
          description: 'Absolute path to the working directory / repository where Codex should run.',
        },
        conversation_id: {
          type: 'string',
          pattern: CONV_ID_RE.source,
          description:
            'The Antigravity conversation ID that dispatched this task, so the sidecar wakes up this exact session on completion.',
        },
        model: {
          type: 'string',
          description:
            'Optional Codex model override. Omit to use the default configured in ~/.codex/config.toml.',
        },
        sandbox: {
          type: 'string',
          enum: SANDBOX_MODES,
          default: DEFAULT_SANDBOX,
          description:
            'Codex sandbox mode. Defaults to "workspace-write"; use "read-only" for reviews.',
        },
        reasoning_effort: {
          type: 'string',
          enum: REASONING_EFFORTS,
          description: 'Optional reasoning effort override. Leave unset to use the Codex configuration.',
        },
        resume_session_id: {
          type: 'string',
          description:
            'Optional Codex session UUID from a previous Bridge task in the same working directory.',
        },
        wake_on_complete: {
          type: 'boolean',
          description:
            'Whether the sidecar should automatically call agentapi send-message to wake conversation_id when Codex finishes. Defaults to true.',
        },
      },
      required: ['title', 'prompt', 'cwd', 'conversation_id'],
    },
  },
  {
    name: 'codex_status',
    description:
      'Get detailed status, Codex session ID, final output summary, wake-up delivery status, and recent log tail for a specific Codex task.',
    inputSchema: {
      type: 'object',
      properties: {
        task_id: {
          ...TASK_ID_SCHEMA,
          description: 'The task_id returned by codex_dispatch.',
        },
        tail_lines: {
          type: 'integer',
          description: 'Number of trailing log lines to include (default 40, max 200).',
        },
      },
      required: ['task_id'],
    },
  },
  {
    name: 'codex_list',
    description:
      'List recent Codex tasks with compact status metadata (without full logs) to keep token usage minimal.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'integer',
          description: 'Maximum number of recent tasks to return (default 15, max 50).',
        },
        status: {
          type: 'string',
          enum: ['queued', 'running', 'completed', 'failed', 'cancelled'],
          description: 'Optional filter by task status.',
        },
      },
    },
  },
  {
    name: 'codex_cancel',
    description: 'Request cancellation of a queued or currently running Codex task.',
    inputSchema: {
      type: 'object',
      properties: {
        task_id: {
          ...TASK_ID_SCHEMA,
          description: 'The task_id to cancel.',
        },
      },
      required: ['task_id'],
    },
  },
  {
    name: 'open_codex_bridge',
    title: 'Codex Bridge',
    description: 'Open the Codex Bridge live task monitor panel.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
    _meta: {
      ui: { resourceUri: PANEL_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'global', title: 'Codex Bridge' },
          { type: 'aux_pane', title: 'Codex Bridge' },
        ],
      },
    },
  },
  {
    name: 'app_codex_snapshot',
    title: 'Fetch Codex Bridge snapshot',
    description: 'Read live Codex Bridge worker heartbeat, task list, and optional selected task log.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string' },
        task_id: TASK_ID_SCHEMA,
        selected_id: TASK_ID_SCHEMA,
      },
    },
    _meta: {
      ui: { resourceUri: PANEL_URI, visibility: ['app'] },
    },
  },
  {
    name: 'app_codex_cancel',
    title: 'Cancel Codex task from panel',
    description: 'Request cancellation of a queued or running Codex task from the UI panel.',
    inputSchema: {
      type: 'object',
      properties: {
        task_id: TASK_ID_SCHEMA,
      },
      required: ['task_id'],
    },
    _meta: {
      ui: { resourceUri: PANEL_URI, visibility: ['app'] },
    },
  },
  {
    name: 'app_codex_clear_history',
    title: 'Clear finished Codex history',
    description: 'Remove completed, failed, and cancelled Codex tasks from history.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
    _meta: {
      ui: { resourceUri: PANEL_URI, visibility: ['app'] },
    },
  },
];

function toolError(message) {
  return { isError: true, content: [{ type: 'text', text: message }] };
}

function requiredText(value, name) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${name} is required and must be a string.`);
  return value.trim();
}

function handleToolCall(name, args = {}) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Tool arguments must be an object.');
  if (name === 'codex_dispatch') {
    const title = requiredText(args.title, 'title');
    const prompt = requiredText(args.prompt, 'prompt');
    const cwd = realWorkspacePath(requiredText(args.cwd, 'cwd'));
    const conversationId = assertConversationId(args.conversation_id);
    const sandbox = effectiveSandbox(args.sandbox);
    if (sandbox !== 'read-only') assertWorkspaceIsolatedFromDataDir(cwd, store.dataDir);
    const model = args.model === undefined ? null : requiredText(args.model, 'model');
    const effort = args.reasoning_effort === undefined ? null : assertReasoningEffort(args.reasoning_effort);
    const resumeId = args.resume_session_id === undefined ? null : assertSessionId(args.resume_session_id);
    if (resumeId) store.assertResumeWorkspace(resumeId, cwd);
    if (args.wake_on_complete !== undefined && typeof args.wake_on_complete !== 'boolean') {
      throw new Error('wake_on_complete must be a boolean.');
    }
    const wakeOnComplete = args.wake_on_complete !== false;
    const id = makeTaskId();
    store.writeTask({
      id,
      title,
      prompt,
      cwd,
      cwd_is_canonical: true,
      conversation_id: conversationId,
      model,
      sandbox,
      reasoning_effort: effort,
      resume_session_id: resumeId,
      wake_on_complete: wakeOnComplete,
      status: 'queued',
      created_at: Date.now(),
      started_at: null,
      finished_at: null,
      duration_sec: null,
      exit_code: null,
      pid: null,
      codex_session_id: null,
      last_event: 'Queued; waiting for codex_worker sidecar',
      summary: null,
      wake_status: 'pending',
      wake_at: null,
      wake_detail: null,
    });

    const worker = getWorkerStatus();
    let note = worker.alive
      ? 'Task queued and codex_worker sidecar is online.'
      : 'Task queued, but codex_worker sidecar heartbeat was not detected. Make sure the codex-bridge plugin and Codex Bridge sidecar are enabled in Antigravity.';
    if (!wakeOnComplete) {
      note += ' Automatic wake-up is disabled. Check the result with codex_status or in the Codex Bridge panel.';
    } else if (worker.alive) {
      note += ' End your turn now and wait for automatic wake-up.';
    }
    const payload = {
      task_id: id,
      status: 'queued',
      cwd,
      conversation_id: conversationId,
      worker_alive: worker.alive,
      panel_link: '[Codex Bridge](sidecar://codex-bridge/codex_worker/)',
      note,
    };

    return {
      content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    };
  }

  if (name === 'codex_status') {
    const id = assertTaskId(args.task_id);
    const task = store.readTask(id);
    if (!task) return toolError(`Task not found: ${id}`);

    const tailLines = Math.min(200, Math.max(1, Number(args.tail_lines) || 40));
    const detail = readTaskDetail(task, tailLines);

    const result = {
      id: task.id,
      title: task.title,
      status: task.status,
      cwd: task.cwd,
      model: task.model || '(default from ~/.codex/config.toml)',
      sandbox: task.sandbox ?? DEFAULT_SANDBOX,
      reasoning_effort: detail.reasoning_effort,
      cancel_requested: store.isCancellationRequested(id),
      conversation_id: task.conversation_id,
      codex_session_id: task.codex_session_id,
      created_at: task.created_at,
      started_at: task.started_at,
      finished_at: task.finished_at,
      duration_sec: task.duration_sec,
      exit_code: task.exit_code,
      last_event: task.last_event,
      wake_status: task.wake_status,
      wake_detail: task.wake_detail,
      output_path: store.outputFilePath(id),
      log_path: store.logFilePath(id),
      final_output: detail.output,
      log_tail: detail.log_tail,
    };

    return {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
    };
  }

  if (name === 'codex_list') {
    const limit = Math.min(50, Math.max(1, Number(args.limit) || 15));
    const statusFilter = args.status ? String(args.status).trim() : null;
    const worker = getWorkerStatus();
    const tasks = store.listTasks()
      .filter((t) => (!statusFilter ? true : t.status === statusFilter))
      .slice(0, limit)
      .map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        cwd: t.cwd,
        reasoning_effort: t.reasoning_effort ?? null,
        codex_session_id: t.codex_session_id,
        duration_sec: t.duration_sec,
        exit_code: t.exit_code,
        wake_status: t.wake_status,
        last_event: t.last_event,
        created_at: t.created_at,
      }));

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({ worker_alive: worker.alive, count: tasks.length, tasks }, null, 2),
        },
      ],
    };
  }

  if (name === 'codex_cancel' || name === 'app_codex_cancel') {
    const id = assertTaskId(args.task_id);
    const payload = store.requestCancellation(id);
    if (!payload) return toolError(`Task not found: ${id}`);
    return {
      content: [{ type: 'text', text: JSON.stringify(payload) }],
      structuredContent: payload,
    };
  }

  if (name === 'open_codex_bridge') {
    const snapshot = buildPanelSnapshot({});
    return {
      content: [{ type: 'text', text: `Opened Codex Bridge (${snapshot.counts.all} tasks).` }],
      structuredContent: snapshot,
    };
  }

  if (name === 'app_codex_snapshot') {
    const snapshot = buildPanelSnapshot(args);
    return {
      content: [{ type: 'text', text: `Codex Bridge snapshot (${snapshot.counts.all} tasks).` }],
      structuredContent: snapshot,
    };
  }

  if (name === 'app_codex_clear_history') {
    const removed = store.clearFinishedTasks();
    return {
      content: [{ type: 'text', text: `Cleared ${removed} finished tasks.` }],
      structuredContent: { removed },
    };
  }

  return toolError(`Unknown tool: ${name}`);
}

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function rpcError(id, code, message) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

function handleRequest(msg, inBatch = false) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg) ||
      msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return rpcError(null, -32600, 'Invalid Request');
  }
  const { id, method, params } = msg;
  if ((id !== undefined && typeof id !== 'string' && !Number.isInteger(id)) ||
      (params !== undefined && (!params || typeof params !== 'object'))) {
    return rpcError(null, -32600, 'Invalid Request');
  }

  // Notifications have no id and expect no response.
  if (id === undefined) return;
  const success = (result) => ({ jsonrpc: '2.0', id, result });

  try {
    if (method === 'initialize') {
      if (inBatch) return rpcError(id, -32600, 'Initialize must be sent outside a batch.');
      const requested = params?.protocolVersion;
      return success({
        protocolVersion: PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0],
        capabilities: { tools: {}, resources: {} },
        serverInfo: { name: 'codex-bridge', version: '1.1.0' },
      });
    }

    if (method === 'ping') {
      return success({});
    }

    if (method === 'tools/list') {
      return success({ tools: TOOLS });
    }

    if (method === 'tools/call') {
      try {
        return success(handleToolCall(params?.name, params?.arguments));
      } catch (error) {
        return success(toolError(error.message));
      }
    }

    if (method === 'resources/list') {
      return success({
        resources: [
          {
            uri: PANEL_URI,
            name: 'Codex Bridge',
            description: 'Live Codex Bridge background task monitor UI',
            mimeType: PANEL_MIME,
            _meta: { ui: { prefersBorder: false } },
          },
        ],
      });
    }

    if (method === 'resources/read') {
      const uri = params?.uri;
      if (uri !== PANEL_URI) {
        return rpcError(id, -32602, `Unknown resource URI: ${uri}`);
      }
      const html = readFileSync(PANEL_FILE, 'utf-8');
      return success({
        contents: [
          {
            uri: PANEL_URI,
            mimeType: PANEL_MIME,
            text: html,
          },
        ],
      });
    }

    return rpcError(id, -32601, `Method not found: ${method}`);
  } catch (err) {
    return rpcError(id, -32603, String(err && err.message ? err.message : err));
  }
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    send(rpcError(null, -32700, 'Parse error'));
    return;
  }

  if (Array.isArray(parsed)) {
    if (parsed.length === 0) {
      send(rpcError(null, -32600, 'Invalid Request'));
      return;
    }
    const responses = parsed.map((msg) => handleRequest(msg, true)).filter(Boolean);
    if (responses.length > 0) send(responses);
  } else {
    const response = handleRequest(parsed);
    if (response) send(response);
  }
});
