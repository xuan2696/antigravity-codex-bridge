import { assertSessionId } from './store.mjs';

export const DEFAULT_SANDBOX = 'workspace-write';
export const SANDBOX_MODES = Object.freeze(['read-only', DEFAULT_SANDBOX, 'danger-full-access']);
export const REASONING_EFFORTS = Object.freeze(['low', 'medium', 'high', 'xhigh', 'ultra']);

export function effectiveSandbox(value = DEFAULT_SANDBOX) {
  if (!SANDBOX_MODES.includes(value)) throw new Error(`Invalid sandbox. Expected: ${SANDBOX_MODES.join(', ')}.`);
  return value;
}

export function assertReasoningEffort(value) {
  if (!REASONING_EFFORTS.includes(value)) {
    throw new Error(`Invalid reasoning_effort. Expected: ${REASONING_EFFORTS.join(', ')}.`);
  }
  return value;
}

export function buildCodexArgs(task, outputPath, { platform, env = {} } = {}) {
  const sandbox = effectiveSandbox(task.sandbox ?? undefined);
  const resumeId = task.resume_session_id == null ? null : assertSessionId(task.resume_session_id);
  const args = resumeId
    ? ['exec', '-C', task.cwd, '-s', sandbox, 'resume', '--skip-git-repo-check', '--json', '-o', outputPath]
    : ['exec', '--skip-git-repo-check', '-C', task.cwd, '-s', sandbox, '--json', '-o', outputPath];

  if (task.model) args.push('-m', task.model);
  if (task.reasoning_effort != null) {
    args.push('-c', `model_reasoning_effort="${assertReasoningEffort(task.reasoning_effort)}"`);
  }
  if (resumeId) args.push('-c', `sandbox_mode="${sandbox}"`);

  const winSandboxMode = env.CODEX_BRIDGE_WINDOWS_SANDBOX ?? 'inherit';
  if (platform === 'win32' && sandbox !== 'danger-full-access' &&
      (winSandboxMode === 'unelevated' || winSandboxMode === 'elevated')) {
    args.push('-c', `windows.sandbox="${winSandboxMode}"`);
  }
  if (resumeId) args.push(resumeId);
  args.push('-');
  return args;
}
