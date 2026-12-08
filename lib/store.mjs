import { randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  createWriteStream,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

export const TASK_ID_RE = /^cdx_[A-Za-z0-9_]+$/;
export const CONV_ID_RE = /^[A-Za-z0-9_-]{8,128}$/;
export const SESSION_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TASKS_DIR_NAME = 'tasks';

function assertId(value, pattern, field) {
  if (typeof value !== 'string' || !pattern.test(value) || /[\r\n]/.test(value)) {
    throw new Error(`Invalid ${field}.`);
  }
  return value;
}

export const assertTaskId = (id) => assertId(id, TASK_ID_RE, 'task_id');
export const assertConversationId = (id) => assertId(id, CONV_ID_RE, 'conversation_id');
export function assertSessionId(id) {
  if (typeof id !== 'string' || !SESSION_UUID_RE.test(id) || /[\r\n]/.test(id)) {
    throw new Error('Invalid resume_session_id: expected a UUID.');
  }
  return id;
}

export function isFinishedStatus(status) {
  return status === 'completed' || status === 'failed' || status === 'cancelled';
}

export function realWorkspacePath(cwd) {
  if (typeof cwd !== 'string' || !isAbsolute(cwd)) {
    throw new Error('cwd must be an absolute working directory.');
  }
  try {
    const path = realpathSync(cwd);
    if (statSync(path).isDirectory()) return path;
  } catch {
    // Fall through to the workspace error shared by both callers.
  }
  throw new Error(`Working directory does not exist or is not a directory: ${cwd}`);
}

function isSameOrDescendant(parent, path) {
  const { dev, ino } = statSync(parent, { bigint: true });
  // On case-insensitive filesystems, real paths can still differ in spelling.
  for (let current = path; ; current = dirname(current)) {
    if (current === parent) return true;
    if (ino === 0n) {
      if (relative(parent, current) === '') return true;
    } else {
      const info = statSync(current, { bigint: true });
      if (info.dev === dev && info.ino === ino) return true;
    }
    if (dirname(current) === current) return false;
  }
}

export function assertWorkspaceIsolatedFromDataDir(cwd, dataDir) {
  const workspace = realWorkspacePath(cwd);
  const dataRoot = realWorkspacePath(resolve(dataDir));
  const tasksDir = join(dataRoot, TASKS_DIR_NAME);
  const overlapsWorkspace = (path) =>
    isSameOrDescendant(workspace, path) || isSameOrDescendant(path, workspace);
  if (overlapsWorkspace(dataRoot) ||
      (lstatIfPresent(tasksDir) && overlapsWorkspace(realWorkspacePath(tasksDir)))) {
    throw new Error('Writable workspace overlaps the Codex Bridge queue. Choose a specific project ' +
      'subdirectory, or set CODEX_BRIDGE_DATA_DIR to a directory outside the workspace.');
  }
  return workspace;
}

function lstatIfPresent(path) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function requireDirectory(path) {
  const info = lstatSync(path);
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw new Error(`Expected a directory, not a symbolic link or file: ${path}`);
  }
}

function unsafePath(message) {
  return Object.assign(new Error(message), { code: 'BRIDGE_UNSAFE_PATH' });
}

function regularFile(path) {
  const info = lstatIfPresent(path);
  if (info?.isSymbolicLink()) throw unsafePath(`Refusing symbolic link: ${path}`);
  if (info && (!info.isFile() || info.nlink !== 1)) {
    throw unsafePath(`Expected a regular file with one link: ${path}`);
  }
  return info;
}

function openRegular(path, flags) {
  regularFile(path);
  const fd = openSync(path, flags | (constants.O_NOFOLLOW ?? 0), 0o600);
  try {
    const atPath = regularFile(path);
    const opened = fstatSync(fd);
    if (!atPath || atPath.dev !== opened.dev || atPath.ino !== opened.ino) {
      throw Object.assign(new Error(`File changed while opening: ${path}`), { code: 'BRIDGE_FILE_CHANGED' });
    }
    return fd;
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}

function readText(path) {
  for (let attempt = 0; ; attempt += 1) {
    let fd;
    try {
      fd = openRegular(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
      return readFileSync(fd, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return '';
      if (error.code !== 'BRIDGE_FILE_CHANGED' || attempt >= 2) throw error;
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  }
}

function readJson(path) {
  const text = readText(path);
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function unlinkFile(path) {
  try {
    if (regularFile(path)) unlinkSync(path);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

function writeJsonAtomic(path, value) {
  const tmp = `${path}.${randomUUID()}.tmp`;
  const fd = openSync(tmp, 'wx', 0o600);
  try {
    try {
      writeFileSync(fd, JSON.stringify(value, null, 2), 'utf8');
    } finally {
      closeSync(fd);
    }
    regularFile(path);
    renameSync(tmp, path);
  } finally {
    unlinkFile(tmp);
  }
}

function pidMayBeAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0 || pid > 0x7fffffff) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== 'ESRCH';
  }
}

const GUARD_OWNER_RE = /^([1-9][0-9]*)-[a-f0-9-]{36}$/;

function guardEntries(path) {
  const info = lstatIfPresent(path);
  if (!info) return [];
  if (info.isSymbolicLink() || !info.isDirectory()) throw unsafePath(`Refusing invalid task guard: ${path}`);
  try {
    return readdirSync(path);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

function removeEmptyGuard(path) {
  try {
    requireDirectory(path);
    rmdirSync(path);
  } catch (error) {
    if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error;
  }
}

export function createStore(
  dataDir = process.env.CODEX_BRIDGE_DATA_DIR ||
    join(homedir(), '.gemini', 'antigravity', 'scratch', 'codex-bridge-data'),
) {
  const requestedDir = resolve(dataDir);
  mkdirSync(requestedDir, { recursive: true, mode: 0o700 });
  requireDirectory(requestedDir);
  const dataRoot = realpathSync(requestedDir);
  const TASKS_DIR = join(dataRoot, TASKS_DIR_NAME);
  mkdirSync(TASKS_DIR, { recursive: true, mode: 0o700 });
  requireDirectory(TASKS_DIR);

  function checkRoot() {
    requireDirectory(dataRoot);
    requireDirectory(TASKS_DIR);
    if (realpathSync(TASKS_DIR) !== TASKS_DIR) {
      throw new Error('Task directory no longer resolves to its private location.');
    }
  }

  function taskPath(id, suffix) {
    assertTaskId(id);
    checkRoot();
    const path = join(TASKS_DIR, `${id}${suffix}`);
    if (dirname(path) !== TASKS_DIR) throw new Error('Task path is outside the store.');
    return path;
  }

  function checkedPath(id, suffix) {
    const path = taskPath(id, suffix);
    regularFile(path);
    return path;
  }

  const taskFilePath = (id) => checkedPath(id, '.json');
  const logFilePath = (id) => checkedPath(id, '.log');
  const outputFilePath = (id) => checkedPath(id, '.last_message.md');
  const cancelFilePath = (id) => checkedPath(id, '.cancel');
  const lockFilePath = (id) => checkedPath(id, '.lock');
  const localClaims = new Map();

  // A short lock orders cancellation, terminal writes and deletion. The longer
  // worker claim is separate so a running child never blocks a cancel request.
  function withTaskGuard(id, action) {
    const path = taskPath(id, '.guard');
    const owner = `${process.pid}-${randomUUID()}`;
    const ownerPath = join(path, owner);
    const deadline = Date.now() + 1000;
    const wait = new Int32Array(new SharedArrayBuffer(4));
    for (;;) {
      try {
        mkdirSync(path, { mode: 0o700 });
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        for (const entry of guardEntries(path)) {
          const match = GUARD_OWNER_RE.exec(entry);
          if (!match) throw unsafePath(`Refusing invalid task guard entry: ${path}`);
          if (!pidMayBeAlive(Number(match[1])) && guardEntries(path).includes(entry)) {
            unlinkFile(join(path, entry));
          }
        }
        removeEmptyGuard(path);
        if (Date.now() >= deadline) throw new Error(`Task storage is busy: ${id}`);
        Atomics.wait(wait, 0, 0, 10);
        continue;
      }
      try {
        requireDirectory(path);
        closeSync(openSync(ownerPath, 'wx', 0o600));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        if (Date.now() >= deadline) throw new Error(`Task storage is busy: ${id}`);
        continue;
      }
      try {
        // An empty guard may be reclaimed between mkdir and open. Only a
        // sole owner may enter; the owner's unique live entry pins the guard.
        const entries = guardEntries(path);
        if (entries.length === 1 && entries[0] === owner) return action();
      } finally {
        checkRoot();
        requireDirectory(path);
        unlinkFile(ownerPath);
        removeEmptyGuard(path);
      }
      if (Date.now() >= deadline) throw new Error(`Task storage is busy: ${id}`);
      Atomics.wait(wait, 0, 0, 10);
    }
  }

  function readTask(id) {
    const task = readJson(taskFilePath(id));
    return task?.id === id ? task : null;
  }

  function listTasks() {
    checkRoot();
    const tasks = [];
    for (const file of readdirSync(TASKS_DIR, { withFileTypes: true })) {
      if (!file.isFile() || !file.name.endsWith('.json')) continue;
      const id = file.name.slice(0, -5);
      if (!TASK_ID_RE.test(id)) continue;
      try {
        const task = readTask(id);
        if (task) tasks.push(task);
      } catch (error) {
        if (!['ENOENT', 'ELOOP', 'BRIDGE_UNSAFE_PATH', 'BRIDGE_FILE_CHANGED'].includes(error.code)) throw error;
      }
    }
    return tasks.sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
  }

  function writeTask(task) {
    return withTaskGuard(task.id, () => {
      const path = taskFilePath(task.id);
      if (regularFile(path)) throw new Error(`Task already exists: ${task.id}`);
      writeJsonAtomic(path, task);
      return task;
    });
  }

  function updateTask(id, mutate) {
    return withTaskGuard(id, () => {
      const task = readTask(id);
      if (!task) return null;
      const updated = mutate(task);
      if (updated == null) return null;
      if (updated?.id !== id) throw new Error('Task identity cannot be changed.');
      const path = taskFilePath(id);
      if (!regularFile(path)) return null;
      writeJsonAtomic(path, updated);
      return updated;
    });
  }

  function isCancellationRequested(id) {
    if (regularFile(cancelFilePath(id))) return true;
    // Honor a request already queued by a pre-1.1 installation.
    return readTask(id)?.cancel_requested === true;
  }

  function requestCancellation(id) {
    return withTaskGuard(id, () => {
      const task = readTask(id);
      if (!task) return null;
      const result = { task_id: id, status: task.status };
      if (isFinishedStatus(task.status)) return { ...result, note: 'Task already finished.' };
      const path = cancelFilePath(id);
      if (!regularFile(path)) closeSync(openSync(path, 'wx', 0o600));
      return { ...result, cancel_requested: true };
    });
  }

  function removeStaleLock(id) {
    const path = lockFilePath(id);
    if (!regularFile(path)) return false;
    const owner = readJson(path);
    if (pidMayBeAlive(owner?.pid)) return false;
    unlinkFile(path);
    return true;
  }

  function claimTask(id) {
    return withTaskGuard(id, () => {
      const task = readTask(id);
      if (!task || (task.status !== 'queued' && task.status !== 'running')) return null;
      const path = lockFilePath(id);
      removeStaleLock(id);
      let fd;
      try {
        fd = openSync(path, 'wx', 0o600);
      } catch (error) {
        if (error.code === 'EEXIST') return null;
        throw error;
      }
      const owner = Object.freeze({ pid: process.pid, created_at: Date.now() });
      try {
        try {
          writeFileSync(fd, JSON.stringify(owner), 'utf8');
        } finally {
          closeSync(fd);
        }
      } catch (error) {
        unlinkFile(path);
        throw error;
      }
      localClaims.set(id, owner);
      return owner;
    });
  }

  function releaseTask(id, owner) {
    assertTaskId(id);
    if (!owner || localClaims.get(id) !== owner) return false;
    return withTaskGuard(id, () => {
      const path = lockFilePath(id);
      const current = readJson(path);
      localClaims.delete(id);
      if (current?.pid !== owner.pid || current.created_at !== owner.created_at) return false;
      unlinkFile(path);
      return true;
    });
  }

  function clearFinishedTasks() {
    let removed = 0;
    for (const { id, status } of listTasks()) {
      if (!isFinishedStatus(status)) continue;
      removed += withTaskGuard(id, () => {
        if (!isFinishedStatus(readTask(id)?.status)) return 0;
        const paths = [logFilePath(id), outputFilePath(id), cancelFilePath(id), lockFilePath(id)];
        for (const path of paths) unlinkFile(path);
        unlinkFile(taskFilePath(id));
        return 1;
      });
    }
    return removed;
  }

  function assertResumeWorkspace(sessionId, cwd, { excludeId } = {}) {
    const session = assertSessionId(sessionId).toLowerCase();
    const workspace = realWorkspacePath(cwd);
    for (const prev of listTasks()) {
      if (prev.id === excludeId || prev.status === 'queued' ||
          typeof prev.codex_session_id !== 'string' || prev.codex_session_id.toLowerCase() !== session) {
        continue;
      }
      if (prev.cwd_is_canonical !== true && typeof prev.resume_session_id === 'string' &&
          prev.resume_session_id.toLowerCase() === session) {
        // Legacy resume records copied the requested UUID without verifying its workspace.
        continue;
      }
      let previousWorkspace;
      try {
        previousWorkspace = realWorkspacePath(prev.cwd);
      } catch {
        continue;
      }
      // A historical location recorded by this version was already canonical.
      if (prev.cwd_is_canonical === true && previousWorkspace !== prev.cwd) continue;
      if (previousWorkspace === workspace) return workspace;
    }
    throw new Error('resume_session_id is not bound to this working directory in Codex Bridge history.');
  }

  function heartbeatPath() {
    checkRoot();
    const path = join(dataRoot, 'worker.json');
    regularFile(path);
    return path;
  }

  return Object.freeze({
    dataDir: dataRoot,
    taskFilePath,
    logFilePath,
    outputFilePath,
    cancelFilePath,
    lockFilePath,
    readTask,
    listTasks,
    writeTask,
    updateTask,
    openLog(id) {
      const path = logFilePath(id);
      const fd = openRegular(path, constants.O_CREAT | constants.O_WRONLY | constants.O_APPEND);
      return createWriteStream(path, { fd, encoding: 'utf8' });
    },
    readOutput: (id) => readText(outputFilePath(id)).trim(),
    readLogTail: (id, maxLines = 40) =>
      readText(logFilePath(id)).split(/\r?\n/).slice(-Math.max(1, maxLines)).join('\n').trim(),
    isCancellationRequested,
    requestCancellation,
    claimTask,
    releaseTask,
    clearStaleLock: (id) => withTaskGuard(id, () => removeStaleLock(id)),
    clearFinishedTasks,
    assertResumeWorkspace,
    readHeartbeat: () => readJson(heartbeatPath()),
    writeHeartbeat: (value) => writeJsonAtomic(heartbeatPath(), value),
  });
}
